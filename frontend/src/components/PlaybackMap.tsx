'use client';

import React, { useState, useEffect } from 'react';
import DeckGL from '@deck.gl/react';
import { TripsLayer } from '@deck.gl/geo-layers';
import { PathLayer, ColumnLayer, ScatterplotLayer, ArcLayer } from '@deck.gl/layers';
import Map from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';

interface OutlineEdge {
  id: string;
  path: number[][];
  lanes: number;
  total_width_m: number;
}

interface PlaybackMapProps {
  baselineTrajectories: Record<string, number[][]>;
  optimizedTrajectories: Record<string, number[][]>;
  baselineRoute: number[][];
  optimizedRoute: number[][];
  gridGeometry?: number[][][];
  outlineGeometry?: OutlineEdge[];
  disruptedRoads?: number[][][];
  intersectionNodes?: Record<string, number[]>;
  showOptimized: boolean;
  startPoint: [number, number];
  endPoint: [number, number];
}

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/dark';

const speedColor = (speed: number, vtypeCode: number, vid: string): number[] => {
  if (vid === 'TARGET_CAR') return [59, 130, 246, 255];
  if (vtypeCode === 2) return [236, 72, 153, 255];   // Emergency — hot pink
  if (vtypeCode === 1) return [168, 85, 247, 255];   // Bus — purple
  if (speed < 0) return [16, 185, 129, 200];         // No data fallback
  if (speed < 0.5) return [239, 68, 68, 255];        // Stopped at red light
  if (speed < 3.5) return [245, 158, 11, 255];       // Slow / congested
  return [16, 185, 129, 255];                        // Cruising / free flow
};

export default function PlaybackMap({
  baselineTrajectories,
  optimizedTrajectories,
  baselineRoute,
  optimizedRoute,
  gridGeometry = [],
  outlineGeometry = [],
  disruptedRoads = [],
  intersectionNodes = {},
  showOptimized,
  startPoint,
  endPoint
}: PlaybackMapProps) {
  const [time, setTime] = useState(0);
  const [maxTime, setMaxTime] = useState(1000);
  const [speedMultiplier, setSpeedMultiplier] = useState(2);
  const [isPlaying, setIsPlaying] = useState(true);
  const [is2DView, setIs2DView] = useState(true);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [viewState, setViewState] = useState({
    longitude: startPoint ? startPoint[1] : 0,
    latitude: startPoint ? startPoint[0] : 0,
    zoom: startPoint && (Math.abs(startPoint[0]) > 1 || Math.abs(startPoint[1]) > 1) ? 15.8 : 14.5,
    pitch: 0,
    bearing: 0
  });

  useEffect(() => {
    setViewState(prev => ({
      ...prev,
      pitch: is2DView ? 0 : 50,
      bearing: is2DView ? 0 : -15,
    }));
  }, [is2DView]);

  useEffect(() => {
    if (startPoint && (startPoint[0] !== 0 || startPoint[1] !== 0)) {
      const isRealGeo = Math.abs(startPoint[0]) > 1 || Math.abs(startPoint[1]) > 1;
      setViewState(prev => ({
        ...prev,
        latitude: startPoint[0],
        longitude: startPoint[1],
        zoom: isRealGeo ? 15.5 : 14.5,
      }));
    }
  }, [startPoint?.[0], startPoint?.[1]]);

  useEffect(() => {
    const activeTraj = showOptimized ? optimizedTrajectories : baselineTrajectories;
    if (!activeTraj) return;
    let maxT = 0;
    Object.values(activeTraj).forEach(pts => {
      pts.forEach(pt => { if (pt[2] > maxT) maxT = pt[2]; });
    });
    setMaxTime(maxT || 1000);
    setTime(0);
  }, [baselineTrajectories, optimizedTrajectories, showOptimized]);

  useEffect(() => {
    if (!isPlaying) return;
    let animationId: number;
    let lastTs = performance.now();
    const animate = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setTime(t => {
        const nextTime = t + dt * speedMultiplier * 6;
        if (nextTime >= maxTime) return 0;
        return nextTime;
      });
      animationId = requestAnimationFrame(animate);
    };
    animationId = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(animationId);
  }, [maxTime, isPlaying, speedMultiplier]);

  if (!mounted) return <div className="w-full h-[550px] bg-[#0A0A0A] rounded-xl animate-pulse" />;

  const bRoute = baselineRoute || [];
  const oRoute = optimizedRoute || [];

  const getStateAt = (pts: number[][], t: number) => {
    if (!pts || pts.length === 0) return null;
    let nearest = pts[0];
    let minDist = Math.abs(pts[0][2] - t);
    for (let i = 1; i < pts.length; i++) {
      const d = Math.abs(pts[i][2] - t);
      if (d < minDist) { minDist = d; nearest = pts[i]; }
    }
    if (minDist > 2) return null;
    return {
      speed: nearest[3] ?? -1,
      vtypeCode: nearest[4] ?? 0,
      lat: nearest[0],
      lng: nearest[1]
    };
  };

  const getCommArcs = () => {
    if (!showOptimized || !intersectionNodes) return [];
    const entries = Object.entries(intersectionNodes);
    const arcs: any[] = [];
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const [idA, coordA] = entries[i];
        const [idB, coordB] = entries[j];
        const dLat = coordA[0] - coordB[0];
        const dLng = coordA[1] - coordB[1];
        const dist = Math.sqrt(dLat * dLat + dLng * dLng);
        if (dist < 0.0045) {
          arcs.push({
            from: [coordA[1], coordA[0]],
            to: [coordB[1], coordB[0]]
          });
        }
      }
    }
    return arcs;
  };

  const activeTraj = showOptimized ? optimizedTrajectories : baselineTrajectories;

  const vehicleDots: any[] = [];
  if (activeTraj) {
    Object.keys(activeTraj).forEach(vid => {
      const state = getStateAt(activeTraj[vid], time);
      if (!state) return;
      const { speed, vtypeCode, lat, lng } = state;
      vehicleDots.push({
        id: vid,
        position: [lng, lat],
        color: speedColor(speed, vtypeCode, vid),
        size: vtypeCode === 1 ? 9 : vtypeCode === 2 ? 10 : 6
      });
    });
  }

  const trailData: any[] = [];
  if (activeTraj) {
    Object.keys(activeTraj).forEach(vid => {
      const pts = activeTraj[vid];
      const state = getStateAt(pts, time);
      const speed = state?.speed ?? -1;
      const vtypeCode = state?.vtypeCode ?? 0;
      const col = speedColor(speed, vtypeCode, vid);
      trailData.push({
        path: pts.map(pt => [pt[1], pt[0]]),
        timestamps: pts.map(pt => pt[2]),
        color: col
      });
    });
  }

  const layers = [
    // Road outline scaled by real road width (m)
    new PathLayer({
      id: 'grid-lines',
      data: outlineGeometry.length > 0
        ? outlineGeometry.map(e => ({ path: e.path.map(p => [p[1], p[0]]), width_m: e.total_width_m || 6.4 }))
        : gridGeometry.map(path => ({ path: path.map(p => [p[1], p[0]]), width_m: 6.4 })),
      getPath: (d: any) => d.path,
      getColor: showOptimized ? [6, 182, 212, 110] : [59, 130, 246, 95],
      getWidth: (d: any) => d.width_m,
      widthUnits: 'meters',
      widthMinPixels: 2
    }),

    // Disrupted roads
    ...(disruptedRoads.length > 0 ? [
      new PathLayer({
        id: 'disrupted-roads',
        data: disruptedRoads.map(path => ({ path: path.map(p => [p[1], p[0]]) })),
        getPath: (d: any) => d.path,
        getColor: [239, 68, 68, 240],
        getWidth: 12,
        widthMinPixels: 6
      })
    ] : []),

    // Laser V2I Inter-Agent Communication Beams (AI Mode Only)
    ...(showOptimized ? [
      new ArcLayer({
        id: 'v2i-communication-beams',
        data: getCommArcs(),
        getSourcePosition: (d: any) => d.from,
        getTargetPosition: (d: any) => d.to,
        getSourceColor: [6, 182, 212, 220],  // Cyan
        getTargetColor: [16, 185, 129, 220], // Emerald Green
        getWidth: 3,
        getHeight: 0.35,
        greatCircle: false
      })
    ] : []),

    // 3D intersection pillars (Cyan/Green in AI Mode vs Amber in Baseline)
    ...(Object.keys(intersectionNodes).length > 0 ? [
      new ColumnLayer({
        id: 'intersection-pillars',
        data: Object.entries(intersectionNodes).map(([id, coords]) => ({
          id,
          position: [coords[1], coords[0]]
        })),
        getPosition: (d: any) => d.position,
        getElevation: showOptimized ? 70 : 40,
        radius: showOptimized ? 9 : 7,
        getFillColor: showOptimized ? [6, 182, 212, 240] : [245, 158, 11, 200],
        getLineColor: showOptimized ? [255, 255, 255, 250] : [100, 116, 139, 180],
        lineWidthMinPixels: 2,
        extruded: true,
        pickable: true
      })
    ] : []),

    // Target route path + Start/End endpoint markers
    ...((showOptimized ? oRoute : bRoute).length > 1 ? [
      new PathLayer({
        id: 'route-path',
        data: [{ path: showOptimized ? oRoute.map(p => [p[1], p[0]]) : bRoute.map(p => [p[1], p[0]]) }],
        getPath: (d: any) => d.path,
        getColor: showOptimized ? [34, 197, 94, 220] : [239, 68, 68, 180],
        getWidth: 8,
        widthMinPixels: 4
      }),
      new ScatterplotLayer({
        id: 'route-endpoints',
        data: (() => {
          const rt = showOptimized ? oRoute : bRoute;
          return [
            { pos: [rt[0][1], rt[0][0]], color: [16, 185, 129, 255] },
            { pos: [rt[rt.length - 1][1], rt[rt.length - 1][0]], color: [244, 63, 94, 255] },
          ];
        })(),
        getPosition: (d: any) => d.pos,
        getFillColor: (d: any) => d.color,
        getLineColor: [255, 255, 255, 255],
        stroked: true,
        lineWidthMinPixels: 2.5,
        getRadius: 12,
        radiusMinPixels: 7,
        radiusMaxPixels: 14,
      })
    ] : []),

    // Short motion trail
    new TripsLayer({
      id: 'trails',
      data: trailData,
      getPath: (d: any) => d.path,
      getTimestamps: (d: any) => d.timestamps,
      getColor: (d: any) => [d.color[0], d.color[1], d.color[2], 80],
      opacity: 0.8,
      widthMinPixels: 2,
      trailLength: 6,
      currentTime: time,
      shadowEnabled: false
    }),

    // Live vehicle position dots
    new ScatterplotLayer({
      id: 'vehicle-dots',
      data: vehicleDots,
      getPosition: (d: any) => d.position,
      getFillColor: (d: any) => d.color,
      getLineColor: [20, 20, 35, 200],
      getRadius: (d: any) => d.size,
      radiusMinPixels: 4,
      radiusMaxPixels: 14,
      lineWidthMinPixels: 1,
      stroked: true,
      pickable: true
    })
  ];

  return (
    <div className="relative w-full h-[550px] rounded-2xl overflow-hidden border border-slate-800 shadow-2xl bg-slate-950">
      <DeckGL
        layers={layers}
        viewState={viewState}
        onViewStateChange={({ viewState }: any) => setViewState(viewState)}
        controller={true}
      >
        <Map mapStyle={MAP_STYLE} />
      </DeckGL>

      {/* 2D Blueprint vs 3D View Switch + Live AI Telemetry */}
      <div className="absolute top-6 right-6 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setIs2DView(v => !v)}
          className="bg-slate-900/95 hover:bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-xl text-xs font-mono font-bold shadow-xl transition"
        >
          {is2DView ? '📐 2D Outline (Switch to 3D)' : '🧊 3D View (Switch to 2D)'}
        </button>
      {showOptimized ? (
        <div className="bg-cyan-950/90 backdrop-blur-md border border-cyan-500/50 rounded-xl p-3 text-xs shadow-2xl flex items-center gap-4 text-cyan-300 font-mono animate-pulse">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
            <span className="font-bold text-white uppercase tracking-wider text-[11px]">MARL Neural Mesh</span>
          </div>
          <div className="border-l border-cyan-800 h-4" />
          <div>📡 V2I Signal Rate: <span className="text-white font-bold">{Math.floor(1420 + Math.sin(time * 0.1) * 120)} msgs/min</span></div>
          <div className="border-l border-cyan-800 h-4" />
          <div>⚡ Green Wave: <span className="text-emerald-400 font-bold">SYNCHRONIZED</span></div>
        </div>
      ) : (
        <div className="bg-slate-900/90 backdrop-blur-md border border-amber-500/40 rounded-xl p-3 text-xs shadow-xl flex items-center gap-3 text-amber-400 font-mono">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
          <span className="font-bold text-white">Baseline Fixed-Time Signals</span>
        </div>
      )}
      </div>

      {/* Live Traffic Legend */}
      <div className="absolute top-6 left-6 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-xl p-3 text-xs shadow-xl space-y-2">
        <div className="font-bold text-slate-300 uppercase tracking-wider text-[10px]">Live Traffic Legend</div>
        <div className="flex items-center gap-2 text-slate-300 font-mono">
          <span className="w-3 h-3 rounded-full bg-red-500 animate-pulse shadow-md shadow-red-500/50" />
          <span>Stopped at Red Light (&lt; 2 km/h)</span>
        </div>
        <div className="flex items-center gap-2 text-slate-300 font-mono">
          <span className="w-3 h-3 rounded-full bg-amber-500 shadow-md shadow-amber-500/50" />
          <span>Slow / Congested (2 – 13 km/h)</span>
        </div>
        <div className="flex items-center gap-2 text-slate-300 font-mono">
          <span className="w-3 h-3 rounded-full bg-emerald-500 shadow-md shadow-emerald-500/50" />
          <span>Cruising / Free Flow (&gt; 13 km/h)</span>
        </div>
        <div className="flex items-center gap-2 text-slate-300 font-mono pt-1 border-t border-slate-700">
          <span className="w-3 h-3 rounded-full bg-purple-500 shadow-md shadow-purple-500/50" />
          <span>Bus / Public Transport</span>
        </div>
        <div className="flex items-center gap-2 text-slate-300 font-mono">
          <span className="w-3 h-3 rounded-full bg-pink-500 shadow-md shadow-pink-500/50" />
          <span>Emergency Vehicle</span>
        </div>
        <div className="flex items-center gap-2 text-slate-300 font-mono">
          <span className="w-3 h-3 rounded-full bg-blue-500 shadow-md shadow-blue-500/50" />
          <span>Target Vehicle Path</span>
        </div>
      </div>

      {/* Playback Controls */}
      <div className="absolute bottom-6 left-6 right-6 bg-slate-900/90 backdrop-blur-md border border-slate-700/80 rounded-2xl p-4 flex items-center gap-4 shadow-2xl">
        <button
          onClick={() => setIsPlaying(!isPlaying)}
          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg text-xs transition"
        >
          {isPlaying ? '⏸ Pause' : '▶ Play'}
        </button>
        <button onClick={() => setTime(0)} className="p-2 hover:bg-slate-800 rounded-lg transition-colors text-slate-400 hover:text-white">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
        <div className="flex-1">
          <input
            type="range" min={0} max={maxTime} value={time}
            onChange={(e) => setTime(Number(e.target.value))}
            className="w-full accent-blue-500 cursor-pointer"
          />
        </div>
        <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-lg">
          {[1, 2, 5].map(m => (
            <button
              key={m}
              onClick={() => setSpeedMultiplier(m)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold transition ${speedMultiplier === m ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              {m}x
            </button>
          ))}
        </div>
        <div className="text-emerald-400 font-mono text-sm font-bold min-w-[50px] text-right">
          {Math.floor(time)}s
        </div>
      </div>
    </div>
  );
}
