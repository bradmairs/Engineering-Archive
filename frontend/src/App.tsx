import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Route, Routes } from "react-router-dom";
import { api } from "./api/client";
import NavBar from "./components/NavBar";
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
import Review from "./pages/Review";
import Search from "./pages/Search";
import Upload from "./pages/Upload";
import Users from "./pages/Users";

export default function App() {
  const queryClient = useQueryClient();
  const {
    data: me,
    isLoading,
    refetch,
  } = useQuery({ queryKey: ["auth", "me"], queryFn: api.auth.me, retry: false });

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
    <div className="min-h-screen">
      <NavBar username={me.username} onLogout={logout} />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/gallery" element={<Gallery />} />
          <Route path="/map" element={<MapView />} />
          <Route path="/review" element={<Review />} />
          <Route path="/media/:id" element={<MediaDetail />} />
          <Route path="/assets" element={<Assets />} />
          <Route path="/assets/:id" element={<AssetDetail />} />
          <Route path="/files" element={<Files />} />
          <Route path="/duplicates" element={<Duplicates />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/search" element={<Search />} />
          <Route path="/account" element={<Account />} />
          <Route path="/upload" element={<Upload />} />
          <Route path="/users" element={<Users />} />
          <Route path="/audit-log" element={<AuditLog />} />
        </Routes>
      </main>
    </div>
  );
}
