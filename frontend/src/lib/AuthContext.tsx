import { createContext, type ReactNode, useContext } from "react";
import type { AuthUser } from "../api/types";

const AuthContext = createContext<AuthUser | null>(null);

export function AuthProvider({ user, children }: { user: AuthUser; children: ReactNode }) {
  return <AuthContext.Provider value={user}>{children}</AuthContext.Provider>;
}

/** The signed-in user, plus a convenience `isAdmin` flag — most call sites only need that. */
export function useAuth(): AuthUser & { isAdmin: boolean } {
  const user = useContext(AuthContext);
  if (!user) throw new Error("useAuth() called outside an AuthProvider");
  return { ...user, isAdmin: user.role === "admin" };
}

/** Route guard for admin-only pages — the API already 403s these for a viewer, this just avoids showing a broken page. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
        Your account is read-only — this page requires an admin login.
      </div>
    );
  }
  return <>{children}</>;
}
