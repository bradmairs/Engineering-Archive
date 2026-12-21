import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { api, ApiError } from "./api/client";
import ErrorBoundary from "./components/ErrorBoundary";
import NavBar from "./components/NavBar";
import { AuthProvider, RequireAdmin } from "./lib/AuthContext";
// Login and Share are on the unauthenticated critical path (first paint
// before we even know if there's a session) — loaded eagerly. Every
// route behind the login wall is lazy-loaded per-route, so a session
// only downloads the page it's actually looking at instead of the whole
// app's JS up front.
import Login from "./pages/Login";
import Share from "./pages/Share";

const Account = lazy(() => import("./pages/Account"));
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
const Drawings = lazy(() => import("./pages/Drawings"));
const DrawingDetail = lazy(() => import("./pages/DrawingDetail"));
const DrawingSetUpload = lazy(() => import("./pages/DrawingSetUpload"));
const DrawingSetReview = lazy(() => import("./pages/DrawingSetReview"));
const System = lazy(() => import("./pages/System"));
const Trash = lazy(() => import("./pages/Trash"));
const Upload = lazy(() => import("./pages/Upload"));
const Users = lazy(() => import("./pages/Users"));

export default function App() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const isPublicShareRoute = location.pathname.startsWith("/share/");

  const {
    data: me,
    isLoading,
    error,
    isFetching,
    refetch,
  } = useQuery({ queryKey: ["auth", "me"], queryFn: api.auth.me, retry: false, enabled: !isPublicShareRoute });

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

  // "Can't reach the server" isn't "signed out": asking for a password then only misleads.
  if (!me && error && !(error instanceof ApiError && error.status === 401)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-xl font-semibold">Can't reach the archive</h1>
        <p className="max-w-sm text-sm text-slate-500">
          The server isn't answering. It may be restarting or updating; you're still signed in.
        </p>
        <button onClick={() => refetch()} disabled={isFetching} className="btn-primary">
          {isFetching ? "Trying…" : "Try again"}
        </button>
      </div>
    );
  }

  if (!me) {
    return <Login onSuccess={() => refetch()} />;
  }

  async function logout() {
    await api.auth.logout();
    queryClient.clear();
    refetch();
  }

  return (
    <AuthProvider user={me}>
      <div className="min-h-screen">
        <NavBar username={me.username} role={me.role} onLogout={logout} />
        <main className="mx-auto max-w-7xl px-4 py-6">
          <ErrorBoundary key={location.pathname}>
          <Suspense fallback={<p className="text-slate-500">Loading…</p>}>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/gallery" element={<Gallery />} />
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
              <Route path="/drawings" element={<Drawings />} />
              <Route path="/drawings/new" element={<RequireAdmin><DrawingDetail /></RequireAdmin>} />
              <Route path="/drawings/:id" element={<DrawingDetail />} />
              <Route path="/drawings/sets/new" element={<RequireAdmin><DrawingSetUpload /></RequireAdmin>} />
              <Route path="/drawings/sets/:id" element={<DrawingSetReview />} />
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
                path="/system"
                element={
                  <RequireAdmin>
                    <System />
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
              <Route path="*" element={<p className="text-slate-500">There's nothing at this address.</p>} />
            </Routes>
          </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </AuthProvider>
  );
}
