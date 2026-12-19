"use client";

import { useEffect, useState } from "react";
import { MapContainer, TileLayer, useMapEvents, Rectangle } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Fix leaflet icon issue in Next.js
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png",
  iconUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png",
  shadowUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png",
});

interface Props {
  onBboxChange: (bbox: [number, number, number, number] | null) => void;
}

function SelectionTool({ onBboxChange }: { onBboxChange: (bbox: [number, number, number, number] | null) => void }) {
  const [startPoint, setStartPoint] = useState<L.LatLng | null>(null);
  const [endPoint, setEndPoint] = useState<L.LatLng | null>(null);

  const map = useMapEvents({
    mousedown(e) {
      setStartPoint(e.latlng);
      setEndPoint(e.latlng);
      onBboxChange(null);
    },
    mousemove(e) {
      if (startPoint) {
        setEndPoint(e.latlng);
      }
    },
    mouseup(e) {
      if (startPoint && endPoint) {
        const bounds = L.latLngBounds(startPoint, endPoint);
        const bbox: [number, number, number, number] = [
          bounds.getWest(),
          bounds.getSouth(),
          bounds.getEast(),
          bounds.getNorth()
        ];
        onBboxChange(bbox);
      }
      setStartPoint(null);
    }
  });

  if (!startPoint || !endPoint) return null;

  return (
    <Rectangle
      bounds={[[startPoint.lat, startPoint.lng], [endPoint.lat, endPoint.lng]]}
      pathOptions={{ color: '#3b82f6', weight: 2, fillOpacity: 0.2 }}
    />
  );
}

export default function SimulationMap({ onBboxChange }: Props) {
  return (
    <div className="w-full h-full rounded-2xl overflow-hidden border border-slate-700 glow">
      <MapContainer
        center={[37.7749, -122.4194]} // Default San Francisco
        zoom={13}
        className="w-full h-full z-0 cursor-crosshair"
        dragging={false} // Disable dragging to allow selection
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          className="map-tiles"
        />
        <SelectionTool onBboxChange={onBboxChange} />
      </MapContainer>
      
      {/* Dark mode styling for tiles via CSS filter */}
      <style jsx global>{`
        .map-tiles {
          filter: invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%);
        }
      `}</style>
    </div>
  );
}
