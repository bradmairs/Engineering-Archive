import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { useEffect } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import { Link } from "react-router-dom";
import { api } from "../api/client";

// Leaflet's default marker icon URLs assume a classic asset pipeline and
// break under Vite's bundling unless re-pointed at the bundled images.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

function FitBounds({ positions }: { positions: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (positions.length === 0) return;
    if (positions.length === 1) {
      map.setView(positions[0], 15);
    } else {
      map.fitBounds(positions, { padding: [40, 40] });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(positions)]);
  return null;
}

export default function MapView() {
  const { data: assets, isLoading } = useQuery({ queryKey: ["assets"], queryFn: () => api.assets.list() });

  const located = (assets ?? []).filter((a) => a.lat !== null && a.lon !== null);
  const positions: [number, number][] = located.map((a) => [a.lat!, a.lon!]);

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">Map</h1>
      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : located.length === 0 ? (
        <p className="text-slate-500">
          No assets have a location set yet. Add a latitude/longitude on an asset to see it here.
        </p>
      ) : (
        <div className="h-[70vh] overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
          <MapContainer center={positions[0]} zoom={13} style={{ height: "100%", width: "100%" }}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <FitBounds positions={positions} />
            {located.map((a) => (
              <Marker key={a.id} position={[a.lat!, a.lon!]}>
                <Popup>
                  <div className="text-sm">
                    <div className="font-medium">{a.name}</div>
                    {a.assetType && <div className="text-xs text-slate-500">{a.assetType.label}</div>}
                    <div className="mt-1 text-xs text-slate-500">
                      {a._count?.mediaItems ?? 0} media · {a._count?.fileDocuments ?? 0} files
                    </div>
                    <Link to={`/assets/${a.id}`} className="text-xs text-brand-600 hover:underline">
                      View asset →
                    </Link>
                  </div>
                </Popup>
              </Marker>
            ))}
          </MapContainer>
        </div>
      )}
    </div>
  );
}
