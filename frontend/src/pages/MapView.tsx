import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeafletEvent } from "leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet.markercluster/dist/MarkerCluster.css";
import "leaflet.markercluster/dist/MarkerCluster.Default.css";
import markerIcon2x from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { useEffect, useMemo, useState } from "react";
import { CircleMarker, GeoJSON as GeoJsonLayer, MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import MarkerClusterGroup from "react-leaflet-cluster";
import { Link } from "react-router-dom";
import type { Asset, MediaGeoItem } from "../api/types";
import { api } from "../api/client";
import { useAuth } from "../lib/AuthContext";
import { SEVERITY_COLOR } from "../lib/defects";
import { formatDate } from "../lib/format";

/** Best-effort GeoJSON parse for Asset.serviceAreaGeoJson — invalid/malformed text is just skipped, never thrown. */
function parseServiceArea(raw: string | null): GeoJSON.GeoJsonObject | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GeoJSON.GeoJsonObject;
  } catch {
    return null;
  }
}

/** Flattens a Polygon/MultiPolygon (bare or Feature-wrapped) into [lat, lon] pairs, for fitting the map to it. */
function extractLatLngs(geojson: GeoJSON.GeoJsonObject): [number, number][] {
  const geometry = geojson.type === "Feature" ? (geojson as GeoJSON.Feature).geometry : geojson;
  const points: [number, number][] = [];
  const rings: number[][][] =
    geometry.type === "Polygon"
      ? (geometry as GeoJSON.Polygon).coordinates
      : geometry.type === "MultiPolygon"
        ? (geometry as GeoJSON.MultiPolygon).coordinates.flat()
        : [];
  for (const ring of rings) {
    for (const [lon, lat] of ring) points.push([lat, lon]);
  }
  return points;
}

// Leaflet's default marker icon URLs assume a classic asset pipeline and
// break under Vite's bundling unless re-pointed at the bundled images.
delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

// Small teal dot for individual geotagged photos/videos, kept visually
// distinct from the default pin used for asset (site) locations.
const photoIcon = L.divIcon({
  className: "",
  html: '<span style="display:block;width:14px;height:14px;border-radius:9999px;background:#0d9488;border:2px solid white;box-shadow:0 0 2px rgba(0,0,0,0.5);"></span>',
  iconSize: [14, 14],
  iconAnchor: [7, 7],
  popupAnchor: [0, -7],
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
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  const { data: assets, isLoading: assetsLoading } = useQuery({
    queryKey: ["assets"],
    queryFn: () => api.assets.list(),
  });
  const [showDefects, setShowDefects] = useState(true);
  const { data: defects } = useQuery({
    queryKey: ["defects", { status: "open,monitoring" }],
    queryFn: () => api.defects.list({ status: "open,monitoring" }),
  });
  const locatedDefects = (defects ?? []).filter((d) => d.lat != null && d.lon != null);
  const { data: geoMedia, isLoading: mediaLoading } = useQuery({
    queryKey: ["media", "geo"],
    queryFn: () => api.media.geo(),
  });

  const movePin = useMutation({
    mutationFn: ({ id, gpsLat, gpsLon }: { id: string; gpsLat: number; gpsLon: number }) =>
      api.media.update(id, { gpsLat, gpsLon }),
    onSuccess: (updated) => {
      queryClient.setQueryData<{ items: MediaGeoItem[] } | undefined>(["media", "geo"], (prev) =>
        prev
          ? {
              items: prev.items.map((m) =>
                m.id === updated.id
                  ? { ...m, gpsLat: updated.gpsLat!, gpsLon: updated.gpsLon!, locationName: updated.locationName }
                  : m,
              ),
            }
          : prev,
      );
    },
    onError: () => {
      window.alert("Couldn't move the pin — reloading its position.");
      queryClient.invalidateQueries({ queryKey: ["media", "geo"] });
    },
  });

  const locatedAssets = (assets ?? []).filter((a) => a.lat !== null && a.lon !== null);
  const locatedMedia = geoMedia?.items ?? [];

  const serviceAreas = useMemo(
    () =>
      (assets ?? [])
        .map((a) => ({ asset: a, geojson: parseServiceArea(a.serviceAreaGeoJson) }))
        .filter((x): x is { asset: Asset; geojson: GeoJSON.GeoJsonObject } => x.geojson !== null),
    [assets],
  );

  const positions: [number, number][] = [
    ...locatedAssets.map((a): [number, number] => [a.lat!, a.lon!]),
    ...locatedMedia.map((m): [number, number] => [m.gpsLat, m.gpsLon]),
    ...serviceAreas.flatMap((s) => extractLatLngs(s.geojson)),
  ];
  const isLoading = assetsLoading || mediaLoading;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Map</h1>
        {locatedDefects.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showDefects} onChange={(e) => setShowDefects(e.target.checked)} />
            Show {locatedDefects.length} unresolved defect{locatedDefects.length === 1 ? "" : "s"}
          </label>
        )}
      </div>
      {isLoading ? (
        <p className="text-slate-500">Loading…</p>
      ) : positions.length === 0 ? (
        <p className="text-slate-500">
          Nothing to show yet. Add a latitude/longitude on an asset, or scan in some geotagged photos, to see them
          here.
        </p>
      ) : (
        <div className="glass h-[70vh] overflow-hidden rounded-lg">
          <MapContainer center={positions[0]} zoom={13} style={{ height: "100%", width: "100%" }}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <FitBounds positions={positions} />
            {serviceAreas.map(({ asset, geojson }) => (
              <GeoJsonLayer
                key={asset.id}
                data={geojson}
                pathOptions={{ color: asset.assetType?.color ?? "#1d4ed8", weight: 2, fillOpacity: 0.15 }}
                onEachFeature={(_feature, layer) => {
                  layer.bindPopup(
                    `<div class="text-sm"><div class="font-medium">${asset.name} — service area</div></div>`,
                  );
                }}
              />
            ))}
            {locatedAssets.map((a) => (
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
            <MarkerClusterGroup chunkedLoading maxClusterRadius={50}>
              {locatedMedia.map((m) => (
                <Marker
                  key={m.id}
                  position={[m.gpsLat, m.gpsLon]}
                  icon={photoIcon}
                  draggable={isAdmin}
                  eventHandlers={
                    isAdmin
                      ? {
                          dragend: (e: LeafletEvent) => {
                            const { lat, lng } = (e.target as L.Marker).getLatLng();
                            movePin.mutate({ id: m.id, gpsLat: lat, gpsLon: lng });
                          },
                        }
                      : undefined
                  }
                >
                  <Popup>
                    <div className="text-sm">
                      {m.kind === "PHOTO" && (
                        <img
                          src={api.media.thumbnailUrl(m.id)}
                          alt={m.fileName}
                          className="mb-2 h-24 w-32 rounded object-cover"
                        />
                      )}
                      <div className="font-medium">{m.fileName}</div>
                      <div className="text-xs text-slate-500">
                        {formatDate(m.capturedAt)}
                        {m.locationName ? ` · ${m.locationName}` : ""}
                      </div>
                      {m.asset && <div className="text-xs text-slate-500">{m.asset.name}</div>}
                      {isAdmin && <div className="mt-1 text-[11px] text-slate-400">Drag the pin to correct its location.</div>}
                      <Link to={`/media/${m.id}`} className="text-xs text-brand-600 hover:underline">
                        View {m.kind === "PHOTO" ? "photo" : "video"} →
                      </Link>
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MarkerClusterGroup>
            {showDefects &&
              locatedDefects.map((d) => (
                <CircleMarker
                  key={d.id}
                  center={[d.lat!, d.lon!]}
                  radius={9}
                  pathOptions={{ color: "#fff", weight: 2, fillColor: SEVERITY_COLOR[d.severity], fillOpacity: 0.95 }}
                >
                  <Popup>
                    <div className="text-sm">
                      <div className="text-[10px] font-semibold uppercase" style={{ color: SEVERITY_COLOR[d.severity] }}>
                        {d.severity} · {d.status}
                      </div>
                      <div className="font-medium">{d.title}</div>
                      {d.asset && (
                        <Link to={`/assets/${d.asset.id}`} className="text-xs text-brand-600 hover:underline">
                          {d.asset.name} →
                        </Link>
                      )}
                    </div>
                  </Popup>
                </CircleMarker>
              ))}
          </MapContainer>
        </div>
      )}
    </div>
  );
}
