import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api/client";
import NavBar from "./components/NavBar";
import { AuthProvider, RequireAdmin } from "./lib/AuthContext";
import Account from "./pages/Account";
import AssetDetail from "./pages/AssetDetail";
import Assets from "./pages/Assets";
import AuditLog from "./pages/AuditLog";
import Dashboard from "./pages/Dashboard";
import Duplicates from "./pages/Duplicates";
import Files from "./pages/Files";
import Gallery from "./pages/Gallery";
import Integrations from "./pages/Integrations";
import Login from "./pages/Login";
import MapView from "./pages/MapView";
import MediaDetail from "./pages/MediaDetail";
import FileReview from "./pages/FileReview";
import Review from "./pages/Review";
import Search from "./pages/Search";
import Share from "./pages/Share";
import Standards from "./pages/Standards";
import StandardsDetail from "./pages/StandardsDetail";
import StandardsView from "./pages/StandardsView";
import Trash from "./pages/Trash";
import Upload from "./pages/Upload";
import Users from "./pages/Users";

export default function App() {
  const queryClient = useQueryClient();
  const location = useLocation();
  const isPublicShareRoute = location.pathname.startsWith("/share/");

  const {
    data: me,
    isLoading,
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
        </main>
      </div>
    </AuthProvider>
  );
}
