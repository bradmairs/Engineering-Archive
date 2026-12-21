import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import type { ScanRun } from "../api/types";

interface ScanProblem {
  path: string;
  message: string;
  code?: string;
}

function problems(run: ScanRun): ScanProblem[] {
  try {
    return run.errors ? (JSON.parse(run.errors) as ScanProblem[]) : [];
  } catch {
    return [];
  }
}

export default function ScanButton({ target, label }: { target: "MEDIA" | "FILES"; label: string }) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      let allowMassRemoval = false;
      for (;;) {
        const run = await runScan(allowMassRemoval);
        const [problem] = problems(run);
        if (run.status !== "FAILED") return run;
        if (problem?.code !== "MASS_REMOVAL" || allowMassRemoval) throw new Error(problem?.message ?? "The scan failed.");
        const goAhead = window.confirm(
          `${problem.message}\n\nIf you really did delete those files from the NAS, choose OK to remove them from the archive too. This can't be undone.`,
        );
        if (!goAhead) throw new Error("Nothing was removed. Check the NAS, then scan again.");
        allowMassRemoval = true;
      }
    },
    onSuccess: (run) => {
      const changes = [
        run.filesAdded && `${run.filesAdded} added`,
        run.filesUpdated && `${run.filesUpdated} updated`,
        run.filesRemoved && `${run.filesRemoved} removed`,
        problems(run).length && `${problems(run).length} couldn't be read`,
      ].filter(Boolean);
      setMessage(changes.length ? `Scan done: ${changes.join(", ")}` : "Scan done: nothing new");
      queryClient.invalidateQueries();
    },
    onError: (err: Error) => {
      setMessage(apiErrorMessage(err, err.message));
      queryClient.invalidateQueries({ queryKey: ["scan-runs"] });
    },
  });

  async function runScan(allowMassRemoval: boolean): Promise<ScanRun> {
    setMessage("Scanning…");
    const { id } = await api.scan.trigger(target, allowMassRemoval);
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const run = await api.scan.get(id);
      if (run.status !== "RUNNING") return run;
      setMessage(`Scanning… ${run.filesScanned} checked`);
    }
  }

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
        className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
      >
        {label}
      </button>
      {message && <span className="text-xs text-slate-500">{message}</span>}
    </div>
  );
}
