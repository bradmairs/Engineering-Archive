import { type FormEvent, useState } from "react";
import { api } from "../api/client";
import { Logo } from "../components/Logo";

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      const result = await api.auth.login(username, password);
      if ("requiresTotp" in result) {
        setChallengeToken(result.challengeToken);
      } else {
        onSuccess();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(
        message.startsWith("429")
          ? "Too many attempts. Please wait a few minutes and try again."
          : "Invalid username or password.",
      );
    } finally {
      setPending(false);
    }
  }

  async function handleCodeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!challengeToken) return;
    setPending(true);
    setError(null);
    try {
      await api.auth.verifyTotp(challengeToken, code);
      onSuccess();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(
        message.startsWith("429")
          ? "Too many attempts. Please wait a few minutes and try again."
          : message.startsWith("401")
            ? useRecovery
              ? "That code isn't right, or it has been used already."
              : "Invalid code — check your authenticator app and try again."
            : "This sign-in attempt expired — go back and log in again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      {challengeToken ? (
        <form onSubmit={handleCodeSubmit} className="glass w-full max-w-sm space-y-4 rounded-lg p-6">
          <div className="flex items-center gap-3">
            <Logo className="h-12 w-12" />
            <h1 className="text-lg font-semibold text-brand-700 dark:text-brand-400">Siris Engineering Archive</h1>
          </div>
          <p className="text-sm text-slate-500">{useRecovery ? "Enter one of your recovery codes. Each works once." : "Enter the 6-digit code from your authenticator app."}</p>

          {error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
              {error}
            </p>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Authentication code</label>
            {useRecovery ? (
              <input
                required
                autoFocus
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="xxxx-xxxx-xxxx"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-center font-mono dark:border-slate-700 dark:bg-slate-900"
              />
            ) : (
            <input
              required
              autoFocus
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-center text-lg tracking-[0.4em] dark:border-slate-700 dark:bg-slate-900"
            />
            )}
          </div>

          <button
            type="submit"
            disabled={pending || (useRecovery ? code.replace(/[^a-z0-9]/gi, "").length !== 12 : code.length !== 6)}
            className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
          >
            {pending ? "Verifying…" : "Verify"}
          </button>

          <button
            type="button"
            onClick={() => {
              setUseRecovery((v) => !v);
              setCode("");
              setError(null);
            }}
            className="w-full text-center text-xs text-brand-600 hover:underline"
          >
            {useRecovery ? "Use the authenticator app instead" : "Lost your authenticator app? Use a recovery code"}
          </button>

          <button
            type="button"
            onClick={() => {
              setChallengeToken(null);
              setUseRecovery(false);
              setCode("");
              setError(null);
            }}
            className="w-full text-center text-xs text-slate-500 hover:underline"
          >
            ← Back
          </button>
        </form>
      ) : (
        <form onSubmit={handlePasswordSubmit} className="glass w-full max-w-sm space-y-4 rounded-lg p-6">
          <div className="flex items-center gap-3">
            <Logo className="h-12 w-12" />
            <h1 className="text-lg font-semibold text-brand-700 dark:text-brand-400">Siris Engineering Archive</h1>
          </div>

          {error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
              {error}
            </p>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Username</label>
            <input
              required
              autoFocus
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Password</label>
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={pending}
            className="w-full rounded-full bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50 shadow-glow"
          >
            {pending ? "Signing in…" : "Sign in"}
          </button>
        </form>
      )}
    </div>
  );
}
