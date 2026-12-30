import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, apiErrorMessage } from "../api/client";

export default function BulkMediaActionsBar({
  selectedIds,
  onClear,
}: {
  selectedIds: string[];
  onClear: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: assets } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });
  const [tagInput, setTagInput] = useState("");

  function invalidateAndClear() {
    queryClient.invalidateQueries({ queryKey: ["media"] });
    queryClient.invalidateQueries({ queryKey: ["search"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
    onClear();
  }

  const showError = (err: Error) => window.alert(apiErrorMessage(err, "That didn't work. Please try again."));

  const bulkAssign = useMutation({
    mutationFn: (assetId: string | null) => api.media.bulkAssign(selectedIds, assetId),
    onSuccess: invalidateAndClear,
    onError: showError,
  });

  const bulkReview = useMutation({
    mutationFn: (needsReview: boolean) => api.media.bulkReview(selectedIds, needsReview),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["review-queue"] });
      invalidateAndClear();
    },
    onError: showError,
  });

  const bulkTag = useMutation({
    mutationFn: (tagNames: string[]) => api.media.bulkTag(selectedIds, tagNames),
    onSuccess: () => {
      setTagInput("");
      invalidateAndClear();
    },
    onError: showError,
  });

  const bulkDelete = useMutation({
    mutationFn: () => api.media.bulkDelete(selectedIds),
    onSuccess: invalidateAndClear,
    onError: showError,
  });

  if (!selectedIds.length) return null;

  return (
    <div className="sticky top-16 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm dark:border-brand-900 dark:bg-brand-950/40">
      <span className="font-medium">{selectedIds.length} selected</span>

      <select
        defaultValue=""
        onChange={(e) => {
          if (e.target.value === "__unassign__") bulkAssign.mutate(null);
          else if (e.target.value) bulkAssign.mutate(e.target.value);
          e.target.value = "";
        }}
        disabled={bulkAssign.isPending}
        className="rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
      >
        <option value="" disabled>
          Assign to…
        </option>
        <option value="__unassign__">Unassign</option>
        {assets?.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const tags = tagInput
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
          if (tags.length) bulkTag.mutate(tags);
        }}
        className="flex items-center gap-1"
      >
        <input
          value={tagInput}
          onChange={(e) => setTagInput(e.target.value)}
          placeholder="Add tag(s), comma-separated"
          className="w-44 rounded-md border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900"
        />
        <button
          type="submit"
          disabled={bulkTag.isPending || !tagInput.trim()}
          className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-white disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Tag
        </button>
      </form>

      <button
        onClick={() => bulkReview.mutate(false)}
        disabled={bulkReview.isPending}
        className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-white disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        Mark reviewed
      </button>
      <button
        onClick={() => bulkReview.mutate(true)}
        disabled={bulkReview.isPending}
        title="Put these back in Review, to name or tag them"
        className="rounded-md border border-slate-300 px-2 py-1 text-xs hover:bg-white disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800"
      >
        Back to Review
      </button>

      <button
        onClick={() => {
          if (
            window.confirm(
              `Move ${selectedIds.length} item(s) to the Trash? You can restore them from there.`,
            )
          ) {
            bulkDelete.mutate();
          }
        }}
        disabled={bulkDelete.isPending}
        className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30"
      >
        Delete
      </button>

      {selectedIds.length === 2 && (
        <Link to={`/compare?a=${selectedIds[0]}&b=${selectedIds[1]}`} className="text-xs text-brand-600 hover:underline">
          Compare
        </Link>
      )}

      <button onClick={onClear} className="ml-auto text-xs text-slate-500 hover:underline">
        Clear selection
      </button>
    </div>
  );
}
