import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api, apiErrorMessage } from "../api/client";
import QrCode from "../components/QrCode";
import RecoveryCodes from "../components/RecoveryCodes";
import { formatDateTime } from "../lib/format";

export default function Account() {
  const queryClient = useQueryClient();
  const { data: sessions } = useQuery({ queryKey: ["auth", "sessions"], queryFn: api.auth.sessions.list });
  const { data: totpStatus } = useQuery({ queryKey: ["auth", "2fa", "status"], queryFn: api.auth.totp.status });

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

  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpError, setTotpError] = useState<string | null>(null);
  const [disablePassword, setDisablePassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [showDisableForm, setShowDisableForm] = useState(false);

  const startTotpSetup = useMutation({
    mutationFn: () => api.auth.totp.setup(),
    onSuccess: (data) => {
      setTotpSetup(data);
      setTotpCode("");
      setTotpError(null);
    },
  });

  const confirmTotpSetup = useMutation({
    mutationFn: () => api.auth.totp.enable(totpCode),
    onSuccess: ({ recoveryCodes: codes }) => {
      setRecoveryCodes(codes);
      queryClient.invalidateQueries({ queryKey: ["auth", "2fa", "status"] });
      setTotpSetup(null);
      setTotpCode("");
      setTotpError(null);
    },
    onError: () => setTotpError("That code didn't match — check your authenticator app and try again."),
  });

  const disableTotp = useMutation({
    mutationFn: () => api.auth.totp.disable(disablePassword),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth", "2fa", "status"] });
      setShowDisableForm(false);
      setDisablePassword("");
      setTotpError(null);
    },
    onError: () => setTotpError("Current password is incorrect."),
  });

  const renewCodes = useMutation({
    mutationFn: (password: string) => api.auth.totp.newRecoveryCodes(password),
    onSuccess: ({ recoveryCodes: codes }) => {
      queryClient.invalidateQueries({ queryKey: ["auth", "2fa", "status"] });
      setRecoveryCodes(codes);
      setTotpError(null);
      setDisablePassword("");
      setShowDisableForm(false);
    },
    onError: (err) => setTotpError(apiErrorMessage(err, "Couldn't make new codes.")),
  });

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

      <div className="glass rounded-lg p-4">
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
            className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
          >
            {changePassword.isPending ? "Changing…" : "Change password"}
          </button>
        </form>
      </div>

      <div className="glass rounded-lg p-4">
        <h2 className="mb-3 text-sm font-semibold">Two-factor authentication</h2>

        {totpError && (
          <p className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
            {totpError}
          </p>
        )}

        {recoveryCodes && (
          <div className="mb-3">
            <RecoveryCodes codes={recoveryCodes} onDone={() => setRecoveryCodes(null)} />
          </div>
        )}

        {totpSetup ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Scan this with your authenticator app (Google Authenticator, 1Password, Authy, etc.), or type the key in.
            </p>
            <QrCode text={totpSetup.otpauthUrl} label="QR code for your authenticator app" />
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">Setup key</label>
              <code className="block break-all rounded-md border border-slate-300 bg-slate-50 px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                {totpSetup.secret}
              </code>
            </div>
            <a href={totpSetup.otpauthUrl} className="block text-xs text-brand-600 hover:underline">
              On this phone? Open it in your authenticator app
            </a>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">
                Enter the 6-digit code it shows to confirm
              </label>
              <input
                required
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-center text-lg tracking-[0.4em] dark:border-slate-700 dark:bg-slate-900"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => confirmTotpSetup.mutate()}
                disabled={confirmTotpSetup.isPending || totpCode.length !== 6}
                className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
              >
                {confirmTotpSetup.isPending ? "Confirming…" : "Confirm"}
              </button>
              <button
                onClick={() => {
                  setTotpSetup(null);
                  setTotpError(null);
                }}
                className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : totpStatus?.enabled ? (
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Two-factor authentication is <span className="font-medium text-brand-600">on</span>. A code from your
              authenticator app is required at every login.
            </p>
            <p className={`text-sm ${totpStatus.recoveryCodesLeft < 3 ? "text-amber-700 dark:text-amber-300" : "text-slate-500"}`}>
              {totpStatus.recoveryCodesLeft
                ? `${totpStatus.recoveryCodesLeft} recovery code${totpStatus.recoveryCodesLeft === 1 ? "" : "s"} left, for signing in without the app.`
                : "You have no recovery codes. Without them, losing your phone locks you out."}
            </p>
            {showDisableForm ? (
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-medium text-slate-500">Current password</label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={disablePassword}
                    onChange={(e) => setDisablePassword(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <button
                  onClick={() => renewCodes.mutate(disablePassword)}
                  disabled={renewCodes.isPending || !disablePassword}
                  className="btn-secondary"
                >
                  New recovery codes
                </button>
                <button
                  onClick={() => disableTotp.mutate()}
                  disabled={disableTotp.isPending || !disablePassword}
                  className="rounded-full border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900 dark:hover:bg-red-950/30"
                >
                  {disableTotp.isPending ? "Turning off…" : "Turn off 2FA"}
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setShowDisableForm(true);
                  setTotpError(null);
                }}
                className="rounded-full border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                New recovery codes or turn off…
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Two-factor authentication is off — a login only needs your password.
            </p>
            <button
              onClick={() => startTotpSetup.mutate()}
              disabled={startTotpSetup.isPending}
              className="rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
            >
              {startTotpSetup.isPending ? "Starting…" : "Enable"}
            </button>
          </div>
        )}
      </div>

      <div className="glass rounded-lg p-4">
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
