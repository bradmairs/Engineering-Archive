import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api/client";
import type { Role } from "../api/types";
import { formatDateTime } from "../lib/format";

export default function Users() {
  const queryClient = useQueryClient();
  const { data: users } = useQuery({ queryKey: ["users"], queryFn: api.users.list });
  const { data: me } = useQuery({ queryKey: ["auth", "me"], queryFn: api.auth.me });

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [error, setError] = useState<string | null>(null);

  const createUser = useMutation({
    mutationFn: () => api.users.create(username, password, role),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setUsername("");
      setPassword("");
      setRole("viewer");
      setError(null);
    },
    onError: () => setError("Could not create that login — username may already be taken."),
  });

  const removeUser = useMutation({
    mutationFn: (id: string) => api.users.remove(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
    onError: (err: Error) => window.alert(err.message),
  });

  const updateRole = useMutation({
    mutationFn: ({ id, role }: { id: string; role: Role }) => api.users.updateRole(id, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["users"] }),
    onError: (err: Error) => window.alert(err.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setError(null);
    createUser.mutate();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="min-w-0">
        <h1 className="mb-4 text-xl font-semibold">Users</h1>
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="bg-slate-100 text-left text-slate-500 dark:bg-slate-900">
              <tr>
                <th className="px-3 py-2">Username</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Created</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {users?.map((u) => (
                <tr key={u.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="px-3 py-2">
                    {u.username}
                    {u.username === me?.username && (
                      <span className="ml-2 rounded-full bg-brand-100 px-2 py-0.5 text-xs text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                        You
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={u.role}
                      disabled={u.username === me?.username || updateRole.isPending}
                      onChange={(e) => updateRole.mutate({ id: u.id, role: e.target.value as Role })}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900"
                    >
                      <option value="admin">Admin</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </td>
                  <td className="px-3 py-2 text-slate-500">{formatDateTime(u.createdAt)}</td>
                  <td className="px-3 py-2 text-right">
                    {u.username !== me?.username && (
                      <button
                        onClick={() => {
                          if (window.confirm(`Delete the login "${u.username}"? This can't be undone.`)) {
                            removeUser.mutate(u.id);
                          }
                        }}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex items-center gap-4">
          <Link to="/audit-log" className="text-sm text-brand-600 hover:underline">
            View audit log →
          </Link>
          <a href={api.backup.url()} className="text-sm text-brand-600 hover:underline">
            Download database backup →
          </a>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
        <h2 className="mb-3 text-sm font-semibold">Add login</h2>
        <form onSubmit={submit} className="space-y-2">
          {error && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-950/30 dark:text-red-400">
              {error}
            </p>
          )}
          <input
            required
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <input
            required
            type="password"
            placeholder="Password (min 8 characters)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="viewer">Viewer (read-only)</option>
            <option value="admin">Admin</option>
          </select>
          <button
            type="submit"
            disabled={createUser.isPending}
            className="w-full rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            Create login
          </button>
        </form>
      </div>
    </div>
  );
}
