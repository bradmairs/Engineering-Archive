import { Route, Routes } from "react-router-dom";
import NavBar from "./components/NavBar";
import AssetDetail from "./pages/AssetDetail";
import Assets from "./pages/Assets";
import Dashboard from "./pages/Dashboard";
import Duplicates from "./pages/Duplicates";
import Files from "./pages/Files";
import Gallery from "./pages/Gallery";
import Integrations from "./pages/Integrations";
import MapView from "./pages/MapView";
import MediaDetail from "./pages/MediaDetail";
import Review from "./pages/Review";
import Search from "./pages/Search";

export default function App() {
  return (
    <div className="min-h-screen">
      <NavBar />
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
        </Routes>
      </main>
    </div>
  );
}
