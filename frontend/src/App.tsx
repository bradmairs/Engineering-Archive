import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { api, ApiError } from "./api/client";
import ErrorBoundary from "./components/ErrorBoundary";
import NavBar from "./components/NavBar";
import { OutboxBanner, useOutboxSync } from "./components/OutboxStatus";
import { cachedUser, cacheUser, clearOfflineCache } from "./lib/offlineCache";
import { AuthProvider, RequireAdmin } from "./lib/AuthContext";
// Login and Share are on the unauthenticated critical path (first paint
// before we even know if there's a session) — loaded eagerly. Every
// route behind the login wall is lazy-loaded per-route, so a session
// only downloads the page it's actually looking at instead of the whole
// app's JS up front.
import Login from "./pages/Login";
import Share from "./pages/Share";

const MediaUpload = lazy(() => import("./components/MediaUpload"));
const Account = lazy(() => import("./pages/Account"));
const AssetDetail = lazy(() => import("./pages/AssetDetail"));
const Assets = lazy(() => import("./pages/Assets"));
const AuditLog = lazy(() => import("./pages/AuditLog"));
const AssetLabels = lazy(() => import("./pages/AssetLabels"));
const Compare = lazy(() => import("./pages/Compare"));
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

  useEffect(() => {
    if (me) cacheUser(me);
  }, [me]);
  const offlineUser = !me && error && !(error instanceof ApiError && error.status === 401) ? cachedUser() : null;
  useOutboxSync(me?.role === "admin");

  // Ask again as soon as there's a signal, rather than waiting for a tap.
  useEffect(() => {
    if (!offlineUser) return;
    const again = () => void refetch();
    window.addEventListener("online", again);
    const timer = setInterval(again, 30_000);
    return () => {
      window.removeEventListener("online", again);
      clearInterval(timer);
    };
  }, [!!offlineUser, refetch]); // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) return null;

  // "Can't reach the server" isn't "signed out": asking for a password then only misleads.
  if (!me && error && !(error instanceof ApiError && error.status === 401)) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 py-8 text-center">
        <h1 className="text-xl font-semibold">Can't reach the archive</h1>
        <p className="max-w-sm text-sm text-slate-500">
          The server isn't answering. You may be out of signal, or it's restarting. You're still signed in.
          {offlineUser?.role === "admin" && " You can still take photos below: they're kept on this device and upload when it's back."}
        </p>
        <button onClick={() => refetch()} disabled={isFetching} className="btn-primary">
          {isFetching ? "Trying…" : "Try again"}
        </button>
        {offlineUser?.role === "admin" && (
          <div className="mt-4 w-full max-w-lg text-left">
            <Suspense fallback={null}>
              <MediaUpload />
            </Suspense>
          </div>
        )}
      </div>
    );
  }

  if (!me) {
    return <Login onSuccess={() => refetch()} />;
  }

  async function logout() {
    await api.auth.logout();
    clearOfflineCache();
    queryClient.clear();
    refetch();
  }

  return (
    <AuthProvider user={me}>
      <div className="min-h-screen">
        <div className="contents print:hidden">
        <NavBar username={me.username} role={me.role} onLogout={logout} />
        <OutboxBanner />
        </div>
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
              <Route path="/assets/labels" element={<AssetLabels />} />
              <Route path="/compare" element={<Compare />} />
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
