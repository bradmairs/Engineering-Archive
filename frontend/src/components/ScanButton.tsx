import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";

export default function ScanButton({ target, label }: { target: "MEDIA" | "FILES"; label: string }) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => api.scan.trigger(target),
    onSuccess: () => {
      setMessage("Scan started…");
      setTimeout(() => {
        queryClient.invalidateQueries();
        setMessage(null);
      }, 4000);
    },
    onError: (err: Error) => setMessage(err.message),
  });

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
