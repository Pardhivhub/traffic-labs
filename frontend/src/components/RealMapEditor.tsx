"use client";

import React, { useEffect, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Rectangle,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import axios from "axios";
import { Search, Loader2, SquareDashedMousePointer, Move, LocateFixed } from "lucide-react";

interface RealMapAreaPickerProps {
  apiUrl: string;
  loadingNetwork: boolean;
  onExtractOutline: (bbox: [number, number, number, number]) => void;
  onStatusError: (msg: string) => void;
}

const CITY_PRESETS = [
  { label: "Yelahanka (30km)", lat: 13.1007, lng: 77.5963, zoom: 11, bbox: [77.3193, 12.8307, 77.8733, 13.3707] as [number, number, number, number] },
  { label: "Bengaluru MG Rd", lat: 12.9756, lng: 77.6066, zoom: 16, bbox: null },
  { label: "San Francisco", lat: 37.7920, lng: -122.4000, zoom: 16, bbox: null },
  { label: "NYC Midtown", lat: 40.7549, lng: -73.9840, zoom: 16, bbox: null },
  { label: "London Soho", lat: 51.5136, lng: -0.1365, zoom: 16, bbox: null },
];

function MapController({
  targetView,
  onReady,
}: {
  targetView: { lat: number; lng: number; zoom: number } | null;
  onReady: (map: L.Map) => void;
}) {
  const map = useMap();

  useEffect(() => {
    onReady(map);
  }, [map, onReady]);

  useEffect(() => {
    if (targetView) {
      map.setView([targetView.lat, targetView.lng], targetView.zoom, { animate: true });
    }
  }, [targetView, map]);

  return null;
}

function AreaBoxDrawer({
  drawMode,
  selectedBox,
  onChangeBox,
}: {
  drawMode: boolean;
  selectedBox: [number, number, number, number] | null;
  onChangeBox: (bbox: [number, number, number, number] | null) => void;
}) {
  const [dragStart, setDragStart] = useState<L.LatLng | null>(null);
  const [dragEnd, setDragEnd] = useState<L.LatLng | null>(null);
  const map = useMap();

  useEffect(() => {
    if (drawMode) {
      map.dragging.disable();
    } else {
      map.dragging.enable();
    }
  }, [drawMode, map]);

  useMapEvents({
    mousedown(e) {
      if (!drawMode) return;
      setDragStart(e.latlng);
      setDragEnd(e.latlng);
      onChangeBox(null);
    },
    mousemove(e) {
      if (drawMode && dragStart) {
        setDragEnd(e.latlng);
      }
    },
    mouseup() {
      if (drawMode && dragStart && dragEnd) {
        const bounds = L.latLngBounds(dragStart, dragEnd);
        const spanLat = bounds.getNorth() - bounds.getSouth();
        const spanLng = bounds.getEast() - bounds.getWest();
        if (spanLat > 0.0008 && spanLng > 0.0008) {
          onChangeBox([
            Number(bounds.getWest().toFixed(5)),
            Number(bounds.getSouth().toFixed(5)),
            Number(bounds.getEast().toFixed(5)),
            Number(bounds.getNorth().toFixed(5)),
          ]);
        }
      }
      setDragStart(null);
      setDragEnd(null);
    },
  });

  if (dragStart && dragEnd) {
    return (
      <Rectangle
        bounds={[
          [dragStart.lat, dragStart.lng],
          [dragEnd.lat, dragEnd.lng],
        ]}
        pathOptions={{ color: "#10b981", weight: 2, fillOpacity: 0.18 }}
      />
    );
  }

  if (selectedBox) {
    return (
      <Rectangle
        bounds={[
          [selectedBox[1], selectedBox[0]],
          [selectedBox[3], selectedBox[2]],
        ]}
        pathOptions={{ color: "#10b981", weight: 2.5, dashArray: "6 4", fillOpacity: 0.15 }}
      />
    );
  }

  return null;
}

export default function RealMapEditor({
  apiUrl,
  loadingNetwork,
  onExtractOutline,
  onStatusError,
}: RealMapAreaPickerProps) {
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [targetView, setTargetView] = useState<{ lat: number; lng: number; zoom: number } | null>(null);
  const [drawMode, setDrawMode] = useState(true);
  const [selectedBox, setSelectedBox] = useState<[number, number, number, number] | null>(null);

  const clampBox = (bbox: [number, number, number, number]): [number, number, number, number] => {
    const [w, s, e, n] = bbox;
    const spanLat = n - s;
    const spanLng = e - w;
    // Allow regional boxes up to 35km radius (0.68 deg); only clamp if > 0.68 deg
    if (spanLat <= 0.68 && spanLng <= 0.68) {
      return [
        Number(w.toFixed(5)),
        Number(s.toFixed(5)),
        Number(e.toFixed(5)),
        Number(n.toFixed(5)),
      ];
    }
    const cLat = (s + n) / 2;
    const cLng = (w + e) / 2;
    const maxLat = 0.54;
    const maxLng = 0.554;
    return [
      Number((cLng - maxLng / 2).toFixed(5)),
      Number((cLat - maxLat / 2).toFixed(5)),
      Number((cLng + maxLng / 2).toFixed(5)),
      Number((cLat + maxLat / 2).toFixed(5)),
    ];
  };

  const handleExtract = () => {
    onStatusError("");
    if (selectedBox) {
      onExtractOutline(clampBox(selectedBox));
      return;
    }
    if (!mapInstance) return;
    const b = mapInstance.getBounds();
    const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
    // If zoomed out very far, clamp default view to ~1.2km neighborhood unless user drew/selected a region
    const cLat = (s + n) / 2;
    const cLng = (w + e) / 2;
    const maxLat = 0.011;
    const maxLng = 0.013;
    onExtractOutline([
      Number((e - w > maxLng ? cLng - maxLng / 2 : w).toFixed(5)),
      Number((n - s > maxLat ? cLat - maxLat / 2 : s).toFixed(5)),
      Number((e - w > maxLng ? cLng + maxLng / 2 : e).toFixed(5)),
      Number((n - s > maxLat ? cLat + maxLat / 2 : n).toFixed(5)),
    ]);
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    onStatusError("");
    try {
      const { data } = await axios.get<{ results: Array<{ display_name: string; lat: number; lng: number }> }>(
        `${apiUrl}/api/osm/geocode`,
        { params: { q: searchQuery.trim() }, timeout: 20000 }
      );
      if (data.results && data.results.length > 0) {
        const hit = data.results[0];
        setSelectedBox(null);
        setTargetView({ lat: hit.lat, lng: hit.lng, zoom: 16 });
      } else {
        onStatusError("No matching location found.");
      }
    } catch {
      onStatusError("Place search failed. Try a preset city or pan manually.");
    } finally {
      setSearching(false);
    }
  };

  return (
    <div className="flex flex-col gap-3 w-full">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center gap-2 justify-between bg-slate-950/90 border border-slate-800 rounded-2xl p-2.5">
        <form onSubmit={handleSearch} className="flex items-center gap-1.5 flex-1 min-w-[200px]">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search city or street..."
              className="w-full bg-slate-900 border border-slate-800 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl transition"
          >
            {searching ? "..." : "Go"}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          {CITY_PRESETS.map((city) => (
            <button
              key={city.label}
              type="button"
              onClick={() => {
                setSelectedBox(city.bbox);
                setTargetView({ lat: city.lat, lng: city.lng, zoom: city.zoom });
              }}
              className={`px-2.5 py-1.5 border text-[11px] font-medium rounded-lg transition ${
                city.bbox
                  ? "bg-emerald-950/60 hover:bg-emerald-900/70 border-emerald-700/60 text-emerald-300 font-bold"
                  : "bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300"
              }`}
            >
              {city.label}
            </button>
          ))}
        </div>
      </div>

      {/* Draw vs Pan Toggle + Extract 2D Outline CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800">
        <div className="flex items-center gap-2">
          <div className="flex bg-slate-900 p-0.5 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setDrawMode(true)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition ${
                drawMode ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <SquareDashedMousePointer className="w-3.5 h-3.5" />
              Draw Box
            </button>
            <button
              type="button"
              onClick={() => setDrawMode(false)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition ${
                !drawMode ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Move className="w-3.5 h-3.5" />
              Pan Map
            </button>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {selectedBox
              ? "Area box selected — click Generate 2D Outline"
              : drawMode
              ? "Drag on the map to select an area (or click Generate directly)"
              : "Drag to pan, then switch to Draw Box"}
          </span>
        </div>

        <button
          type="button"
          onClick={handleExtract}
          disabled={loadingNetwork}
          className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold rounded-xl transition flex items-center gap-1.5 shadow-lg shadow-emerald-900/30"
        >
          {loadingNetwork ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Map Agent Extracting Outline...
            </>
          ) : (
            <>
              <LocateFixed className="w-3.5 h-3.5" />
              {selectedBox ? "Generate 2D Outline from Box" : "Generate 2D Outline from View"}
            </>
          )}
        </button>
      </div>

      {/* Area Selection Map */}
      <div className={`relative w-full h-[460px] rounded-2xl overflow-hidden border border-slate-800 shadow-2xl ${drawMode ? "cursor-crosshair" : ""}`}>
        <MapContainer center={[37.7920, -122.4000]} zoom={16} className="w-full h-full z-0">
          <MapController targetView={targetView} onReady={setMapInstance} />
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            className="traffic-osm-dark-tiles"
          />
          <AreaBoxDrawer drawMode={drawMode} selectedBox={selectedBox} onChangeBox={setSelectedBox} />
        </MapContainer>
      </div>

      <style jsx global>{`
        .traffic-osm-dark-tiles {
          filter: invert(100%) hue-rotate(180deg) brightness(92%) contrast(92%);
        }
      `}</style>
    </div>
  );
}
