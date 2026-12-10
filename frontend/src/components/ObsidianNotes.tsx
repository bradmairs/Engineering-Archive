import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import { useAuth } from "../lib/AuthContext";

const INPUT = "w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";
const VAULT_KEY = "obsidianVault";

function savedVault(): string {
  try {
    return localStorage.getItem(VAULT_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Links from an asset or drawing to notes in Obsidian, opened via obsidian:// URLs. */
export default function ObsidianNotes(target: { assetId: string } | { drawingId: string }) {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const key = ["note-links", target];
  const { data: links } = useQuery({ queryKey: key, queryFn: () => api.noteLinks.list(target) });

  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [vault, setVault] = useState(savedVault);
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const isUrl = note.trim().toLowerCase().startsWith("obsidian://");

  const create = useMutation({
    mutationFn: (url: string) => api.noteLinks.create({ ...target, url, label: label.trim() || undefined }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: key });
      setNote("");
      setLabel("");
      setAdding(false);
    },
    onError: (err) => setError(apiErrorMessage(err, "Couldn't add that link.")),
  });

  const remove = useMutation({
    mutationFn: api.noteLinks.remove,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const text = note.trim();
    if (!text) return;
    if (isUrl) return create.mutate(text);
    if (!vault.trim()) return setError("Enter your vault's name, or paste the note's Obsidian URL instead.");
    try {
      localStorage.setItem(VAULT_KEY, vault.trim());
    } catch {
      // not remembered, still used
    }
    create.mutate(`obsidian://open?vault=${encodeURIComponent(vault.trim())}&file=${encodeURIComponent(text)}`);
  }

  if (!isAdmin && !links?.length) return null;

  return (
    <div className="glass rounded-lg p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold">Obsidian notes</h2>
        {isAdmin && !adding && (
          <button onClick={() => setAdding(true)} className="text-xs text-brand-600 hover:underline">
            + Link a note
          </button>
        )}
      </div>

      {links?.length ? (
        <ul className="space-y-1 text-sm">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2">
              {l.url.startsWith("obsidian://") && (
                <a href={l.url} className="min-w-0 truncate text-brand-600 hover:underline" title={l.url}>
                  {l.label}
                </a>
              )}
              {isAdmin && (
                <button
                  onClick={() => remove.mutate(l.id)}
                  className="shrink-0 text-xs text-slate-400 hover:text-red-600"
                  aria-label={`Unlink ${l.label}`}
                >
                  Unlink
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        !adding && <p className="text-sm text-slate-500">No notes linked.</p>
      )}

      {adding && (
        <form onSubmit={submit} className="mt-3 space-y-2">
          <p className="text-xs text-slate-500">
            In Obsidian, right-click a note → <strong>Copy Obsidian URL</strong> and paste it here, or type the note's
            path inside your vault (e.g. <code>Work/Sites/Hillcrest PS</code>).
          </p>
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} placeholder="obsidian://… or note path" className={INPUT} />
          {!isUrl && note.trim() && (
            <input value={vault} onChange={(e) => setVault(e.target.value)} placeholder="Vault name (remembered on this browser)" className={INPUT} />
          )}
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional — defaults to the note's name)" className={INPUT} />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!note.trim() || create.isPending}
              className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
            >
              Link note
            </button>
            <button
              type="button"
              onClick={() => {
                setAdding(false);
                setError(null);
              }}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
