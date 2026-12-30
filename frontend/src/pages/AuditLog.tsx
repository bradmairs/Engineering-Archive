import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { formatDateTime } from "../lib/format";

const ACTION_LABELS: Record<string, string> = {
  "media.reassign": "Reassigned media",
  "media.retag": "Retagged media",
  "media.rename": "Renamed media file",
  "media.delete": "Moved media to trash",
  "media.bulk-assign": "Bulk-reassigned media",
  "media.bulk-review": "Marked media reviewed or to review",
  "media.bulk-tag": "Bulk-tagged media",
  "media.bulk-delete": "Bulk-moved media to trash",
  "media.upload": "Uploaded media",
  "asset.create": "Created asset",
  "asset.update": "Updated asset",
  "asset.delete": "Moved asset to trash",
  "asset.restore": "Restored asset from trash",
  "asset.purge": "Permanently deleted asset",
  "asset.import-csv": "Imported assets from CSV",
  "inspection.create": "Recorded an inspection",
  "inspection.update": "Edited an inspection",
  "inspection.delete": "Deleted an inspection",
  "file.delete": "Moved file to Trash",
  "file.restore": "Restored file",
  "file.purge": "Deleted file permanently",
  "backup.create": "Made a backup",
  "backup.download": "Downloaded a backup",
  "api-key.create": "Created API key",
  "api-key.revoke": "Revoked API key",
  "user.reset-2fa": "Reset a user's 2FA",
  "media.fix-times": "Corrected photo times",
  "asset.mark-inspected": "Marked asset inspected",
  "asset-type.delete": "Deleted asset type",
  "media.restore": "Restored media from trash",
  "media.purge": "Permanently deleted media",
  "file.reassign": "Reassigned file",
  "file.link-revision": "Linked file revision",
  "file.unlink-revision": "Unlinked file revision",
  "file.ocr": "Extracted text (OCR)",
  "share-link.create": "Created share link",
  "share-link.revoke": "Revoked share link",
  "user.create": "Created login",
  "user.delete": "Deleted login",
  "user.update-role": "Changed login role",
  "auth.login-success": "Logged in",
  "auth.login-failed": "Failed login attempt",
};

function summarize(detailJson: string | null): string {
  if (!detailJson) return "";
  try {
    const detail = JSON.parse(detailJson) as Record<string, unknown>;
    return Object.entries(detail)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`)
      .join(" · ");
  } catch {
    return "";
  }
}

export default function AuditLog() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({
    queryKey: ["audit-log", page],
    queryFn: () => api.auditLog.list({ page, pageSize: 50 }),
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">Audit log</h1>
      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : !data?.items.length ? (
        <p className="text-slate-500">No activity recorded yet.</p>
      ) : (
        <>
          <div className="glass overflow-x-auto rounded-lg">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-3 py-2">When</th>
                  <th className="px-3 py-2">Who</th>
                  <th className="px-3 py-2">Action</th>
                  <th className="px-3 py-2">Detail</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((entry) => (
                  <tr
                    key={entry.id}
                    className={`border-t border-slate-100 dark:border-slate-800 ${
                      entry.action === "auth.login-failed" ? "bg-red-50 dark:bg-red-950/20" : ""
                    }`}
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-slate-500">
                      {formatDateTime(entry.createdAt)}
                    </td>
                    <td className="px-3 py-2">{entry.username}</td>
                    <td
                      className={`px-3 py-2 ${
                        entry.action === "auth.login-failed" ? "font-medium text-red-700 dark:text-red-400" : ""
                      }`}
                    >
                      {ACTION_LABELS[entry.action] ?? entry.action}
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">{summarize(entry.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-2 text-sm">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-md border border-slate-300 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                Prev
              </button>
              <span>
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-md border border-slate-300 px-2 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
