"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Crosshair } from "lucide-react";

export interface OutlineEdgeItem {
  id: string;
  path: number[][];
  lanes: number;
  total_width_m: number;
  road_class?: string;
}

export interface FocusedJunction {
  id: string;
  name: string;
  lat: number;
  lng: number;
  kind?: string;
}

interface BlueprintReplayProps {
  baselineTrajectories: Record<string, number[][]>;
  optimizedTrajectories: Record<string, number[][]>;
  baselineStepStats?: number[][];
  intelligentStepStats?: number[][];
  baselineSignalStates?: Record<string, number[]>;
  intelligentSignalStates?: Record<string, number[]>;
  baselineRoute: number[][];
  optimizedRoute: number[][];
  baselineOutlineGeometry?: OutlineEdgeItem[];
  outlineGeometry?: OutlineEdgeItem[];
  disruptedRoads?: number[][][];
  intersectionNodes?: Record<string, number[]>;
  modifiedEdgeIds?: string[];
  showOptimized: boolean;
  focusedJunction?: FocusedJunction | null;
  onClearFocus?: () => void;
}

const DEFAULT_WIDTH = 960;
const DEFAULT_HEIGHT = 550;
const PAD = 34;

const CLASS_RANK: Record<string, number> = {
  motorway: 6,
  trunk: 5,
  primary: 4,
  secondary: 3,
  tertiary: 2,
  unclassified: 1,
  residential: 1,
  service: 0,
  road: 1,
};

function getOutlineRank(edge: OutlineEdgeItem): number {
  if (edge.road_class && edge.road_class in CLASS_RANK) return CLASS_RANK[edge.road_class];
  if (edge.lanes >= 3) return 4;
  if (edge.lanes >= 2) return 3;
  return 1;
}

function vehicleColor(speed: number, vtypeCode: number, vid: string): string {
  if (vid === "TARGET_CAR") return "#3b82f6";
  if (vtypeCode === 2) return "#ec4899";
  if (vtypeCode === 1) return "#a855f7";
  if (speed < 0) return "#10b981";
  if (speed < 0.5) return "#ef4444";
  if (speed < 3.5) return "#f59e0b";
  return "#10b981";
}

function getStateAt(pts: number[][], t: number) {
  if (!pts || pts.length === 0) return null;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][2] < t) lo = mid + 1;
    else hi = mid;
  }
  const cand = pts[lo];
  const prev = lo > 0 ? pts[lo - 1] : cand;
  const nearest = Math.abs(prev[2] - t) < Math.abs(cand[2] - t) ? prev : cand;
  if (Math.abs(nearest[2] - t) > 2.2) return null;
  return {
    lat: nearest[0],
    lng: nearest[1],
    speed: nearest[3] ?? -1,
    vtypeCode: nearest[4] ?? 0,
  };
}

function niceScaleBar(metersPerPx: number): { px: number; label: string } {
  const targetMeters = metersPerPx * 90;
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  let chosen = steps[0];
  for (const s of steps) {
    if (s <= targetMeters * 1.45) chosen = s;
  }
  return {
    px: chosen / Math.max(1e-6, metersPerPx),
    label: chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`,
  };
}

export default function BlueprintReplay({
  baselineTrajectories,
  optimizedTrajectories,
  baselineStepStats = [],
  intelligentStepStats = [],
  baselineSignalStates = {},
  intelligentSignalStates = {},
  baselineRoute,
  optimizedRoute,
  baselineOutlineGeometry = [],
  outlineGeometry = [],
  disruptedRoads = [],
  intersectionNodes = {},
  modifiedEdgeIds = [],
  showOptimized,
  focusedJunction = null,
  onClearFocus,
}: BlueprintReplayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [dims, setDims] = useState({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
  const [time, setTime] = useState(0);
  const [maxTime, setMaxTime] = useState(240);
  const [speedMultiplier, setSpeedMultiplier] = useState(2);
  const [isPlaying, setIsPlaying] = useState(true);
  const [focusCorridor, setFocusCorridor] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 }, dims: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT } });
  viewRef.current = { zoom, pan, dims };
  const [dragging, setDragging] = useState<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  const activeTraj = showOptimized ? optimizedTrajectories : baselineTrajectories;
  const activeStats = showOptimized ? intelligentStepStats : baselineStepStats;
  const activeSignals = showOptimized ? intelligentSignalStates : baselineSignalStates;
  const activeRoute = showOptimized ? optimizedRoute : baselineRoute;
  const activeOutline =
    !showOptimized && baselineOutlineGeometry.length > 0 ? baselineOutlineGeometry : outlineGeometry;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncSize = () => {
      const w = Math.max(320, Math.round(el.clientWidth));
      const h = Math.max(320, Math.round(el.clientHeight));
      setDims((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    let maxT = 0;
    if (activeTraj) {
      for (const pts of Object.values(activeTraj)) {
        for (const pt of pts) {
          if (pt[2] > maxT) maxT = pt[2];
        }
      }
    }
    setMaxTime(maxT || 240);
    setTime(0);
  }, [activeTraj, showOptimized]);

  useEffect(() => {
    if (!focusedJunction) return;
    const [fx, fy] = proj.toCanvas(focusedJunction.lat, focusedJunction.lng);
    const targetZoom = Math.max(zoom, 4.0);
    setZoom(targetZoom);
    setPan({
      x: -(fx - dims.width / 2) * targetZoom,
      y: -(fy - dims.height / 2) * targetZoom,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedJunction?.id]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setTime((prev) => {
        const next = prev + dt * speedMultiplier * 6;
        return next >= maxTime ? 0 : next;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, maxTime, speedMultiplier]);

  // Compute 1:1 projection bounds (either focused around active traffic/route or whole network)
  const proj = useMemo(() => {
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;

    const expand = (lat: number, lng: number) => {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    };

    if (focusCorridor && activeRoute.length > 0) {
      for (const [lat, lng] of activeRoute) expand(lat, lng);
    }
    if (focusCorridor && activeTraj) {
      const vals = Object.values(activeTraj);
      for (let i = 0; i < Math.min(vals.length, 250); i++) {
        const pts = vals[i];
        if (pts.length > 0) {
          expand(pts[0][0], pts[0][1]);
          expand(pts[pts.length - 1][0], pts[pts.length - 1][1]);
        }
      }
    }

    if (!Number.isFinite(minLat) || !focusCorridor) {
      minLat = Infinity; maxLat = -Infinity; minLng = Infinity; maxLng = -Infinity;
      for (const edge of activeOutline) {
        for (const [lat, lng] of edge.path) expand(lat, lng);
      }
    }

    if (!Number.isFinite(minLat)) {
      minLat = 0; maxLat = 0.01; minLng = 0; maxLng = 0.01;
    }

    const dLat = Math.max(0.002, (maxLat - minLat) * 0.14);
    const dLng = Math.max(0.002, (maxLng - minLng) * 0.14);
    minLat -= dLat; maxLat += dLat;
    minLng -= dLng; maxLng += dLng;

    const cosLat = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180) || 1;
    const spanX = Math.max(1e-5, (maxLng - minLng) * cosLat);
    const spanY = Math.max(1e-5, maxLat - minLat);
    const scale = Math.min((dims.width - 2 * PAD) / spanX, (dims.height - 2 * PAD) / spanY);
    const offsetX = (dims.width - spanX * scale) / 2;
    const offsetY = (dims.height - spanY * scale) / 2;

    const toCanvas = (lat: number, lng: number): [number, number] => [
      offsetX + (lng - minLng) * cosLat * scale,
      dims.height - (offsetY + (lat - minLat) * scale),
    ];

    const metersPerPixel = (spanY * 111111) / Math.max(1, spanY * scale);
    return { toCanvas, metersPerPixel };
  }, [activeOutline, activeRoute, activeTraj, focusCorridor, dims.width, dims.height]);

  // Precompute canvas polylines + bounding boxes once per projection/outline
  const preparedOutline = useMemo(() => {
    const modSet = new Set(modifiedEdgeIds);
    const items = activeOutline
      .filter((edge) => edge.path && edge.path.length >= 2)
      .map((edge) => {
        const pts = edge.path.map(([lat, lng]) => proj.toCanvas(lat, lng));
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [px, py] of pts) {
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
        return {
          edge,
          pts,
          minX,
          minY,
          maxX,
          maxY,
          rank: getOutlineRank(edge),
          isMod: modSet.has(edge.id),
        };
      });
    items.sort((a, b) => a.rank - b.rank);
    return items;
  }, [activeOutline, modifiedEdgeIds, proj]);

  // Compute live frame stats & vehicle positions
  const frame = useMemo(() => {
    const vehicles: Array<{ id: string; x: number; y: number; color: string; r: number }> = [];
    let stopped = 0;
    let speedSum = 0;

    if (activeTraj) {
      for (const [vid, pts] of Object.entries(activeTraj)) {
        const st = getStateAt(pts, time);
        if (!st) continue;
        const [x, y] = proj.toCanvas(st.lat, st.lng);
        if (st.speed >= 0 && st.speed < 0.5) stopped += 1;
        if (st.speed >= 0) speedSum += st.speed;
        vehicles.push({
          id: vid,
          x,
          y,
          color: vehicleColor(st.speed, st.vtypeCode, vid),
          r: vid === "TARGET_CAR" ? 6 : st.vtypeCode === 1 ? 5 : st.vtypeCode === 2 ? 5.5 : 3.6,
        });
      }
    }

    const stepIdx = Math.min(activeStats.length - 1, Math.max(0, Math.floor(time)));
    const statRow = activeStats[stepIdx];
    const activeCount = statRow ? statRow[1] : vehicles.length;
    const haltedCount = statRow ? statRow[2] : stopped;
    const avgKmh = statRow
      ? statRow[3]
      : vehicles.length > 0
      ? Number(((speedSum / vehicles.length) * 3.6).toFixed(1))
      : 0;

    return { vehicles, activeCount, haltedCount, avgKmh };
  }, [activeTraj, activeStats, proj, time]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = dims.width * dpr;
    canvas.height = dims.height * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#050c1a";
    ctx.fillRect(0, 0, dims.width, dims.height);

    // Engineering Blueprint Grid
    ctx.strokeStyle = "rgba(56, 189, 248, 0.06)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= dims.width; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, dims.height);
      ctx.stroke();
    }
    for (let y = 0; y <= dims.height; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(dims.width, y);
      ctx.stroke();
    }

    const viewMinX = (0 - dims.width / 2 - pan.x) / zoom + dims.width / 2 - 40 / zoom;
    const viewMaxX = (dims.width - dims.width / 2 - pan.x) / zoom + dims.width / 2 + 40 / zoom;
    const viewMinY = (0 - dims.height / 2 - pan.y) / zoom + dims.height / 2 - 40 / zoom;
    const viewMaxY = (dims.height - dims.height / 2 - pan.y) / zoom + dims.height / 2 + 40 / zoom;

    ctx.save();
    ctx.translate(dims.width / 2 + pan.x, dims.height / 2 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-dims.width / 2, -dims.height / 2);
    ctx.lineJoin = "round";

    const isMega = preparedOutline.length > 3000;
    const pxPerM = zoom / Math.max(1e-6, proj.metersPerPixel);
    const hasFocus = Boolean(focusedJunction);

    // 1. Roads scaled by real total_width_m * pxPerM without giant round blobs
    ctx.globalAlpha = hasFocus ? 0.35 : 1.0;
    for (const item of preparedOutline) {
      if (item.maxX < viewMinX || item.minX > viewMaxX || item.maxY < viewMinY || item.minY > viewMaxY) {
        continue;
      }
      const { edge, pts, rank, isMod } = item;
      const physScreenW = Math.min(24, edge.total_width_m || 6.4) * pxPerM;
      const minScreenW =
        rank >= 5 ? 2.0 :
        rank === 4 ? 1.5 :
        rank === 3 ? 1.1 :
        isMega && pxPerM < 0.06 ? 0.5 : 0.75;
      const screenW = Math.max(minScreenW, Math.min(24, physScreenW));
      const worldW = screenW / zoom;

      ctx.lineCap = screenW > 4.0 ? "round" : "butt";
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.strokeStyle = isMod && showOptimized ? "#047857" : showOptimized ? "#193a5e" : "#1e293b";
      ctx.lineWidth = worldW;
      ctx.stroke();

      if (isMod && showOptimized) {
        ctx.strokeStyle = "#34d399";
        ctx.lineWidth = 1.6 / zoom;
        ctx.stroke();
      }
    }

    // 2. Blocked / Disrupted Roads
    ctx.lineCap = "round";
    for (const road of disruptedRoads) {
      if (road.length < 2) continue;
      ctx.beginPath();
      const [rx0, ry0] = proj.toCanvas(road[0][0], road[0][1]);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < road.length; i++) {
        const [rx, ry] = proj.toCanvas(road[i][0], road[i][1]);
        ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 4 / zoom;
      ctx.stroke();
    }

    // 3. Custom / Target Route Path
    if (activeRoute.length > 1) {
      ctx.beginPath();
      const [tx0, ty0] = proj.toCanvas(activeRoute[0][0], activeRoute[0][1]);
      ctx.moveTo(tx0, ty0);
      for (let i = 1; i < activeRoute.length; i++) {
        const [tx, ty] = proj.toCanvas(activeRoute[i][0], activeRoute[i][1]);
        ctx.lineTo(tx, ty);
      }
      ctx.strokeStyle = showOptimized ? "rgba(34, 197, 94, 0.8)" : "rgba(239, 68, 68, 0.7)";
      ctx.lineWidth = 3.2 / zoom;
      ctx.stroke();
    }

    // 4. Traffic Signals (Live Red / Green / Yellow phase colors; dim non-focused when spotlight active)
    const sigIdx = Math.floor(time / 2);
    for (const [tid, coord] of Object.entries(intersectionNodes)) {
      const [ix, iy] = proj.toCanvas(coord[0], coord[1]);
      if (ix < viewMinX || ix > viewMaxX || iy < viewMinY || iy > viewMaxY) continue;
      const isTarget = focusedJunction?.id === tid;
      ctx.globalAlpha = hasFocus ? (isTarget ? 1.0 : 0.16) : 1.0;
      const phases = activeSignals[tid];
      const code = phases && phases.length > 0 ? phases[Math.min(phases.length - 1, sigIdx)] : 1;
      const sigColor = code === 2 ? "#f59e0b" : code === 1 ? "#10b981" : "#ef4444";

      ctx.fillStyle = code === 1 ? "rgba(16, 185, 129, 0.22)" : code === 2 ? "rgba(245, 158, 11, 0.22)" : "rgba(239, 68, 68, 0.22)";
      ctx.beginPath();
      ctx.arc(ix, iy, (isTarget ? 10 : 6.5) / zoom, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = sigColor;
      ctx.beginPath();
      ctx.arc(ix, iy, (isTarget ? 4.5 : 3.0) / zoom, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Moving Vehicles
    ctx.globalAlpha = hasFocus ? 0.45 : 1.0;
    for (const v of frame.vehicles) {
      if (v.x < viewMinX || v.x > viewMaxX || v.y < viewMinY || v.y > viewMaxY) continue;
      ctx.fillStyle = v.color;
      ctx.beginPath();
      ctx.arc(v.x, v.y, v.r / zoom, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#020617";
      ctx.lineWidth = 1 / zoom;
      ctx.stroke();
    }

    // 6. Clear Start & End Route Markers (drawn on top, zoom-invariant)
    if (activeRoute.length > 1) {
      const drawEndpoint = (coord: number[], label: string, fill: string, halo: string) => {
        const [ex, ey] = proj.toCanvas(coord[0], coord[1]);
        ctx.save();
        ctx.translate(ex, ey);
        ctx.scale(1 / zoom, 1 / zoom);

        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.font = "bold 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        const tw = ctx.measureText(label).width;
        const pw = tw + 10;
        const ph = 16;
        ctx.fillStyle = "rgba(2, 6, 23, 0.92)";
        ctx.beginPath();
        ctx.roundRect(10, -ph / 2, pw, ph, 4);
        ctx.fill();
        ctx.strokeStyle = fill;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "middle";
        ctx.fillText(label, 15, 0.5);
        ctx.restore();
      };

      drawEndpoint(activeRoute[0], "START", "#10b981", "rgba(16, 185, 129, 0.28)");
      drawEndpoint(activeRoute[activeRoute.length - 1], "END", "#f43f5e", "rgba(244, 63, 94, 0.28)");
    }

    // 7. Focused Junction Spotlight (when user clicks a signal / bottleneck in the analysis below)
    if (focusedJunction) {
      ctx.globalAlpha = 1.0;
      const [fx, fy] = proj.toCanvas(focusedJunction.lat, focusedJunction.lng);
      const isSignal = focusedJunction.kind === "traffic_light" || Boolean(intersectionNodes[focusedJunction.id]);
      const ringColor = isSignal ? "#22d3ee" : "#f59e0b";
      const phases = activeSignals[focusedJunction.id];
      const code = phases && phases.length > 0 ? phases[Math.min(phases.length - 1, sigIdx)] : null;
      const coreColor = code === 2 ? "#f59e0b" : code === 1 ? "#10b981" : code === 0 ? "#ef4444" : ringColor;

      ctx.save();
      ctx.translate(fx, fy);
      ctx.scale(1 / zoom, 1 / zoom);

      ctx.fillStyle = isSignal ? "rgba(34, 211, 238, 0.18)" : "rgba(245, 158, 11, 0.2)";
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();

      const lbl = focusedJunction.name.length > 34 ? `${focusedJunction.name.slice(0, 34)}…` : focusedJunction.name;
      ctx.font = "bold 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      const pw = ctx.measureText(lbl).width + 14;
      ctx.fillStyle = "rgba(2, 6, 23, 0.94)";
      ctx.beginPath();
      ctx.roundRect(18, -11, pw, 22, 6);
      ctx.fill();
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, 25, 0.5);
      ctx.restore();
    }

    ctx.restore();
  }, [
    dims.width,
    dims.height,
    preparedOutline,
    activeRoute,
    activeSignals,
    disruptedRoads,
    frame.vehicles,
    intersectionNodes,
    pan,
    proj,
    showOptimized,
    time,
    zoom,
    focusedJunction,
  ]);

  const zoomAround = useCallback((clientX: number, clientY: number, factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const { zoom: curZoom, pan: curPan, dims: curDims } = viewRef.current;
    const sx = ((clientX - rect.left) / rect.width) * curDims.width;
    const sy = ((clientY - rect.top) / rect.height) * curDims.height;

    const nextZoom = Math.max(0.6, Math.min(40, Number((curZoom * factor).toFixed(3))));
    const wx = (sx - curDims.width / 2 - curPan.x) / curZoom + curDims.width / 2;
    const wy = (sy - curDims.height / 2 - curPan.y) / curZoom + curDims.height / 2;
    const nextPan = {
      x: sx - curDims.width / 2 - (wx - curDims.width / 2) * nextZoom,
      y: sy - curDims.height / 2 - (wy - curDims.height / 2) * nextZoom,
    };
    viewRef.current = { zoom: nextZoom, pan: nextPan, dims: curDims };
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      zoomAround(e.clientX, e.clientY, factor);
    };
    el.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => el.removeEventListener("wheel", onNativeWheel);
  }, [zoomAround]);

  const scaleBar = niceScaleBar(proj.metersPerPixel / zoom);

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[390px] sm:h-[430px] rounded-2xl overflow-hidden border border-slate-800 bg-[#050c1a] shadow-2xl select-none overscroll-contain"
    >
      <canvas
        ref={canvasRef}
        className="w-full h-full block cursor-grab active:cursor-grabbing"
        onMouseDown={(e) => setDragging({ sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y })}
        onMouseMove={(e) => {
          if (dragging) {
            setPan({ x: dragging.ox + (e.clientX - dragging.sx), y: dragging.oy + (e.clientY - dragging.sy) });
          }
        }}
        onMouseUp={() => setDragging(null)}
        onMouseLeave={() => setDragging(null)}
      />

      {/* Live Telemetry & Signal Legend HUD */}
      <div className="absolute top-4 left-4 bg-slate-950/90 backdrop-blur-md border border-slate-800 rounded-xl p-3 text-xs font-mono space-y-1.5 shadow-xl pointer-events-none">
        <div className="flex items-center justify-between gap-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">
            2D Width-Aware Blueprint Replay
          </div>
          <div className="flex items-center gap-2 text-[9px] text-cyan-300">
            <span>{scaleBar.label}</span>
            <div className="h-1 border-x border-b border-cyan-400" style={{ width: `${Math.max(20, Math.min(110, scaleBar.px))}px` }} />
          </div>
        </div>
        <div className="flex items-center gap-3 text-slate-200">
          <span>Active: <strong>{frame.activeCount}</strong></span>
          <span className="text-rose-400">Stopped: <strong>{frame.haltedCount}</strong></span>
          <span className="text-emerald-400">Speed: <strong>{frame.avgKmh} km/h</strong></span>
        </div>
        <div className="flex items-center gap-3 pt-1 border-t border-slate-800 text-[10px] text-slate-400">
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />Green / Free</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Slow</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-red-500" />Red / Stop</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" />Your Route</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-400 ring-1 ring-white" />Start</span>
          <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500 ring-1 ring-white" />End</span>
        </div>
      </div>

      {/* Top-Right Zoom & Corridor Focus Controls */}
      <div className="absolute top-4 right-4 flex items-center gap-2">
        {focusedJunction && onClearFocus && (
          <button
            type="button"
            onClick={() => {
              onClearFocus();
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="px-3 py-1.5 bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-500/60 rounded-xl text-xs font-mono font-bold text-cyan-200 shadow-lg"
          >
            ✕ Clear Spotlight ({focusedJunction.name.slice(0, 18)})
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setFocusCorridor((v) => !v);
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          className="px-3 py-1.5 bg-slate-950/90 hover:bg-slate-900 border border-slate-700 rounded-xl text-xs font-mono font-bold text-white flex items-center gap-1.5 shadow-lg"
        >
          <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
          {focusCorridor ? "Corridor Focus (Show Full)" : "Full Map (Focus Corridor)"}
        </button>
        <div className="flex items-center gap-1 bg-slate-950/90 border border-slate-800 rounded-xl p-1">
          <button
            type="button"
            onClick={() => {
              const el = containerRef.current;
              if (!el) return;
              const r = el.getBoundingClientRect();
              zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1.4);
            }}
            className="p-1.5 text-slate-300 hover:text-white"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const el = containerRef.current;
              if (!el) return;
              const r = el.getBoundingClientRect();
              zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.4);
            }}
            className="p-1.5 text-slate-300 hover:text-white"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
            className="p-1.5 text-slate-300 hover:text-white"
            title="Reset zoom"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom Playback Scrubber */}
      <div className="absolute bottom-4 left-4 right-4 bg-slate-950/90 backdrop-blur-md border border-slate-800 rounded-2xl p-3.5 flex items-center gap-4 shadow-2xl">
        <button
          type="button"
          onClick={() => setIsPlaying((p) => !p)}
          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg text-xs transition"
        >
          {isPlaying ? "⏸ Pause" : "▶ Play"}
        </button>
        <button
          type="button"
          onClick={() => setTime(0)}
          className="p-2 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white"
          title="Restart"
        >
          ↺
        </button>
        <input
          type="range"
          min={0}
          max={maxTime}
          value={time}
          onChange={(e) => setTime(Number(e.target.value))}
          className="flex-1 accent-blue-500 cursor-pointer"
        />
        <div className="flex items-center gap-1 bg-slate-900 p-1 rounded-lg">
          {[1, 2, 5].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSpeedMultiplier(m)}
              className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold transition ${
                speedMultiplier === m ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {m}x
            </button>
          ))}
        </div>
        <div className="text-emerald-400 font-mono text-sm font-bold min-w-[52px] text-right">
          {Math.floor(time)}s
        </div>
      </div>
    </div>
  );
}
