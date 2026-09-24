import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import { formatDateTime } from "../lib/format";

export default function Trash() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["trash"], queryFn: api.trash.list });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["trash"] });
    queryClient.invalidateQueries({ queryKey: ["media"] });
    queryClient.invalidateQueries({ queryKey: ["assets"] });
    queryClient.invalidateQueries({ queryKey: ["stats"] });
  };

  const restoreMedia = useMutation({ mutationFn: api.trash.restoreMedia, onSuccess: invalidate });
  const purgeMedia = useMutation({ mutationFn: api.trash.purgeMedia, onSuccess: invalidate });
  const restoreAsset = useMutation({ mutationFn: api.trash.restoreAsset, onSuccess: invalidate });
  const purgeAsset = useMutation({ mutationFn: api.trash.purgeAsset, onSuccess: invalidate });

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">Trash</h1>
      <p className="mb-4 text-sm text-slate-500">
        Deleted media and assets stay here for {data?.retentionDays ?? 30} days before being permanently removed,
        in case something was deleted by mistake.
      </p>

      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : (
        <div className="space-y-8">
          <section>
            <h2 className="mb-3 text-sm font-semibold text-slate-500">Media ({data?.media.length ?? 0})</h2>
            {data?.media.length ? (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                    <tr>
                      <th className="px-3 py-2">File</th>
                      <th className="px-3 py-2">Kind</th>
                      <th className="px-3 py-2">Deleted</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.media.map((m) => (
                      <tr key={m.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-3 py-2">
                          <div className="font-medium">{m.fileName}</div>
                          <div className="text-[11px] text-slate-400">{m.relPath}</div>
                        </td>
                        <td className="px-3 py-2">{m.kind}</td>
                        <td className="px-3 py-2 text-slate-500">{formatDateTime(m.deletedAt)}</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            onClick={() => restoreMedia.mutate(m.id)}
                            className="mr-3 text-xs text-brand-600 hover:underline"
                          >
                            Restore
                          </button>
                          <button
                            onClick={() => {
                              if (window.confirm(`Permanently delete "${m.fileName}"? This can't be undone.`)) {
                                purgeMedia.mutate(m.id);
                              }
                            }}
                            className="text-xs text-red-600 hover:underline"
                          >
                            Delete forever
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No deleted media.</p>
            )}
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold text-slate-500">Assets ({data?.assets.length ?? 0})</h2>
            {data?.assets.length ? (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[420px] text-sm">
                  <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                    <tr>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Deleted</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.assets.map((a) => (
                      <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-3 py-2">{a.name}</td>
                        <td className="px-3 py-2 text-slate-500">{formatDateTime(a.deletedAt)}</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            onClick={() => restoreAsset.mutate(a.id)}
                            className="mr-3 text-xs text-brand-600 hover:underline"
                          >
                            Restore
                          </button>
                          <button
                            onClick={() => {
                              if (window.confirm(`Permanently delete "${a.name}"? This can't be undone.`)) {
                                purgeAsset.mutate(a.id);
                              }
                            }}
                            className="text-xs text-red-600 hover:underline"
                          >
                            Delete forever
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">No deleted assets.</p>
            )}
          </section>
        </div>
      )}

      <Link to="/audit-log" className="mt-6 inline-block text-sm text-brand-600 hover:underline">
        View audit log →
      </Link>
    </div>
  );
}
