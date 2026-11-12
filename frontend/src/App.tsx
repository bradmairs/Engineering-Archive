import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api/client";
import NavBar from "./components/NavBar";
import OfflineSync from "./components/OfflineSync";
import { AuthProvider, RequireAdmin } from "./lib/AuthContext";
// Login and Share are on the unauthenticated critical path (first paint
// before we even know if there's a session) — loaded eagerly. Every
// route behind the login wall is lazy-loaded per-route, so a session
// only downloads the page it's actually looking at instead of the whole
// app's JS up front.
import Login from "./pages/Login";
import Share from "./pages/Share";

const Account = lazy(() => import("./pages/Account"));
const Ask = lazy(() => import("./pages/Ask"));
const Compare = lazy(() => import("./pages/Compare"));
const Defects = lazy(() => import("./pages/Defects"));
const AssetDetail = lazy(() => import("./pages/AssetDetail"));
const Assets = lazy(() => import("./pages/Assets"));
const AuditLog = lazy(() => import("./pages/AuditLog"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Duplicates = lazy(() => import("./pages/Duplicates"));
const Files = lazy(() => import("./pages/Files"));
const FileReview = lazy(() => import("./pages/FileReview"));
const Gallery = lazy(() => import("./pages/Gallery"));
const Integrations = lazy(() => import("./pages/Integrations"));
const MapView = lazy(() => import("./pages/MapView"));
const MediaDetail = lazy(() => import("./pages/MediaDetail"));
const Review = lazy(() => import("./pages/Review"));
const Search = lazy(() => import("./pages/Search"));
const Standards = lazy(() => import("./pages/Standards"));
const StandardsDetail = lazy(() => import("./pages/StandardsDetail"));
const StandardsView = lazy(() => import("./pages/StandardsView"));
const Trash = lazy(() => import("./pages/Trash"));
const Upload = lazy(() => import("./pages/Upload"));
const Users = lazy(() => import("./pages/Users"));

const CACHED_USER_KEY = "ea.lastUser";

function forgetCachedUser() {
  try {
    localStorage.removeItem(CACHED_USER_KEY);
  } catch {
    // storage unavailable — nothing to forget
  }
}

/**
 * Who's logged in. With no connection at all (a site visit with no signal),
 * fall back to the last signed-in user so the app still opens and photos can
 * be queued; the server still checks the real session when they upload.
 */
async function loadMe() {
  try {
    const me = await api.auth.me();
    try {
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(me));
    } catch {
      // storage unavailable — offline start just won't work
    }
    return me;
  } catch (err) {
    if (err instanceof TypeError || !navigator.onLine) {
      try {
        const cached = localStorage.getItem(CACHED_USER_KEY);
        if (cached) return JSON.parse(cached) as Awaited<ReturnType<typeof api.auth.me>>;
      } catch {
        // fall through to the login page
      }
    }
    throw err;
  }
}

export default function App() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const isPublicShareRoute = location.pathname.startsWith("/share/");

  const {
    data: me,
    isLoading,
    refetch,
  } = useQuery({ queryKey: ["auth", "me"], queryFn: loadMe, retry: false, enabled: !isPublicShareRoute });

  // A guest share link needs no login at all — render it standalone,
  // before the auth check below (which would otherwise bounce them to Login).
  if (isPublicShareRoute) {
    return (
      <Routes>
        <Route path="/share/:token" element={<Share />} />
      </Routes>
    );
  }

  if (isLoading) return null;

  if (!me) {
    return <Login onSuccess={() => refetch()} />;
  }

  async function logout() {
    await api.auth.logout();
    forgetCachedUser();
    queryClient.clear();
    refetch();
  }

  return (
    <AuthProvider user={me}>
      <div className="min-h-screen">
        <NavBar username={me.username} role={me.role} onLogout={logout} />
        <OfflineSync />
        <main className="mx-auto max-w-7xl px-4 py-6">
          <Suspense fallback={<p className="text-slate-500">Loading…</p>}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/gallery" element={<Gallery />} />
              <Route path="/ask" element={<Ask />} />
              <Route path="/defects" element={<Defects />} />
              <Route path="/compare" element={<Compare />} />
              <Route path="/map" element={<MapView />} />
              <Route
                path="/review"
                element={
                  <RequireAdmin>
                    <Review />
                  </RequireAdmin>
                }
              />
              <Route
                path="/file-review"
                element={
                  <RequireAdmin>
                    <FileReview />
                  </RequireAdmin>
                }
              />
              <Route path="/media/:id" element={<MediaDetail />} />
              <Route path="/assets" element={<Assets />} />
              <Route path="/assets/:id" element={<AssetDetail />} />
              <Route path="/files" element={<Files />} />
              <Route path="/standards" element={<Standards />} />
              <Route path="/standards/new" element={<RequireAdmin><StandardsDetail /></RequireAdmin>} />
              <Route path="/standards/:id" element={<StandardsView />} />
              <Route path="/standards/:id/edit" element={<RequireAdmin><StandardsDetail /></RequireAdmin>} />
              <Route path="/duplicates" element={<Duplicates />} />
              <Route
                path="/integrations"
                element={
                  <RequireAdmin>
                    <Integrations />
                  </RequireAdmin>
                }
              />
              <Route path="/search" element={<Search />} />
              <Route path="/account" element={<Account />} />
              <Route
                path="/upload"
                element={
                  <RequireAdmin>
                    <Upload />
                  </RequireAdmin>
                }
              />
              <Route
                path="/users"
                element={
                  <RequireAdmin>
                    <Users />
                  </RequireAdmin>
                }
              />
              <Route
                path="/audit-log"
                element={
                  <RequireAdmin>
                    <AuditLog />
                  </RequireAdmin>
                }
              />
              <Route
                path="/trash"
                element={
                  <RequireAdmin>
                    <Trash />
                  </RequireAdmin>
                }
              />
            </Routes>
          </Suspense>
        </main>
      </div>
    </AuthProvider>
  );
}
