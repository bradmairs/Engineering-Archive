import type { LeafletEvent, LeafletMouseEvent, Marker as LeafletMarker } from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import "../lib/leafletSetup";

const FALLBACK_CENTER: [number, number] = [-37.81, 144.96];

function ClickToPlace({ onPick }: { onPick: (lat: number, lon: number) => void }) {
  useMapEvents({ click: (e: LeafletMouseEvent) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function Recenter({ center }: { center: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    // Only when the pin lands off-screen (typed coordinates, "use asset location"); a click never moves the map.
    if (center && !map.getBounds().contains(center)) map.setView(center, Math.max(map.getZoom(), 15));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [center?.[0], center?.[1]]);
  return null;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** Click the map to drop the pin, drag it to adjust. `near` centres the map when nothing is placed yet. */
export default function LocationPicker({
  value,
  onChange,
  near,
}: {
  value: { lat: number; lon: number } | null;
  onChange: (lat: number, lon: number) => void;
  near?: [number, number] | null;
}) {
  const pin: [number, number] | null = value ? [value.lat, value.lon] : null;
  const pick = (lat: number, lon: number) => onChange(round(lat), round(lon));
  return (
    <MapContainer
      center={pin ?? near ?? FALLBACK_CENTER}
      zoom={pin || near ? 15 : 9}
      className="h-64 w-full rounded-md"
      scrollWheelZoom={false}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClickToPlace onPick={pick} />
      <Recenter center={pin ?? near ?? null} />
      {pin && (
        <Marker
          position={pin}
          draggable
          eventHandlers={{
            dragend: (e: LeafletEvent) => {
              const { lat, lng } = (e.target as LeafletMarker).getLatLng();
              pick(lat, lng);
            },
          }}
        />
      )}
    </MapContainer>
  );
}
