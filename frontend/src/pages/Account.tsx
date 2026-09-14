import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../api/client";
import { formatDateTime } from "../lib/format";

export default function Account() {
  const queryClient = useQueryClient();
  const { data: sessions } = useQuery({ queryKey: ["auth", "sessions"], queryFn: api.auth.sessions.list });

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const changePassword = useMutation({
    mutationFn: () => api.auth.changePassword(currentPassword, newPassword),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setFormError(null);
      setSuccess(true);
    },
    onError: () => setFormError("Current password is incorrect."),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setSuccess(false);
    if (newPassword.length < 8) {
      setFormError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError("New passwords don't match.");
      return;
    }
    setFormError(null);
    changePassword.mutate();
  }

  const revokeSession = useMutation({
    mutationFn: (id: string) => api.auth.sessions.revoke(id),
    onSuccess: (_data, id) => {
      const wasCurrent = sessions?.find((s) => s.id === id)?.current;
      if (wasCurrent) {
        window.location.href = "/";
        return;
      }
      queryClient.invalidateQueries({ queryKey: ["auth", "sessions"] });
    },
  });

  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-xl font-semibold">Account</h1>

      <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Change password</h2>
        <form onSubmit={submit} className="space-y-2">
          {formError && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
              {formError}
            </p>
          )}
          {success && (
            <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-400">
              Password changed. Your other sessions have been signed out.
            </p>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Current password</label>
            <input
              required
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">New password</label>
            <input
              required
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Confirm new password</label>
            <input
              required
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>
          <button
            type="submit"
            disabled={changePassword.isPending}
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {changePassword.isPending ? "Changing…" : "Change password"}
          </button>
        </form>
      </div>

      <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Active sessions</h2>
        <ul className="space-y-2">
          {sessions?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-slate-600 dark:text-slate-300">
                Signed in {formatDateTime(s.createdAt)}
                {s.current && (
                  <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                    This device
                  </span>
                )}
                <span className="ml-2 text-xs text-slate-400">expires {formatDateTime(s.expiresAt)}</span>
              </span>
              <button
                onClick={() => revokeSession.mutate(s.id)}
                disabled={revokeSession.isPending}
                className="shrink-0 text-xs text-red-600 hover:underline disabled:opacity-50"
              >
                {s.current ? "Sign out" : "Revoke"}
              </button>
            </li>
          ))}
          {!sessions?.length && <li className="text-sm text-slate-500">No active sessions.</li>}
        </ul>
      </div>
    </div>
  );
}
