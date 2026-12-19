"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ZoomIn, ZoomOut, RotateCcw, Navigation, Search, Crosshair, Layers } from "lucide-react";

export interface OsmEdge {
  id: string;
  name: string;
  lanes: number;
  lane_width_m: number;
  total_width_m: number;
  speed_mps: number;
  length_m: number;
  road_class?: string;
  oneway?: boolean;
  coords: [number, number][];
  xy_coords: [number, number][];
}

export interface OsmSignal {
  id: string;
  lat: number;
  lng: number;
  x: number;
  y: number;
}

export interface OsmNetworkData {
  edge_count: number;
  signal_count: number;
  center: [number, number];
  bounds: [number, number, number, number];
  xy_bounds: [number, number, number, number];
  edges: OsmEdge[];
  signals: OsmSignal[];
}

export interface CustomRouteItem {
  id: string;
  name: string;
  from_edge: string;
  to_edge: string;
  from_name: string;
  to_name: string;
  edge_ids: string[];
  coords: [number, number][];
  distance_m: number;
  vehicle_count: number;
  vtype: "car" | "bus" | "emergency";
}

export interface RoadModItem {
  edge_id: string;
  name: string;
  orig_lanes: number;
  orig_lane_width_m: number;
  orig_speed_mps: number;
  lanes: number;
  lane_width_m: number;
  speed_mps: number;
}

export interface MapBuildingItem {
  id: string;
  land_use: string;
  size: number;
  cell: string;
  lat?: number;
  lng?: number;
  edge_id?: string;
  enabled: boolean;
  proposed: boolean;
}

interface Blueprint2DEditorProps {
  network: OsmNetworkData;
  editorMode: "routes" | "width" | "buildings" | "blockages";
  roadMods: Record<string, RoadModItem>;
  selectedRoadId: string | null;
  onSelectRoadForWidth: (edge: OsmEdge) => void;
  originEdge: OsmEdge | null;
  computingRoute: boolean;
  onSelectRoadForRoute: (edge: OsmEdge) => void;
  customRoutes: CustomRouteItem[];
  blockedEdges: string[];
  onToggleBlockEdge: (edgeId: string) => void;
  buildings: MapBuildingItem[];
  onPlaceBuildingAt: (lat: number, lng: number, edgeId: string, roadName: string) => void;
}

interface PreparedEdge {
  edge: OsmEdge;
  pts: [number, number][];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  rank: number;
}

interface SnapTarget {
  edge: OsmEdge;
  snapX: number;
  snapY: number;
  snapLat: number;
  snapLng: number;
  angleRad: number;
}

const ROUTE_COLORS = ["#3b82f6", "#10b981", "#a855f7", "#f59e0b", "#ec4899", "#06b6d4"];
const DEFAULT_WIDTH = 920;
const DEFAULT_HEIGHT = 500;
const PAD = 32;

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

function getRoadRank(edge: OsmEdge): number {
  if (edge.road_class && edge.road_class in CLASS_RANK) {
    return CLASS_RANK[edge.road_class];
  }
  if (edge.lanes >= 3 || edge.speed_mps >= 18) return 4;
  if (edge.lanes >= 2 || edge.speed_mps >= 13) return 3;
  return 1;
}

function niceScaleBar(metersPerPx: number): { meters: number; px: number; label: string } {
  const targetMeters = metersPerPx * 95;
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  let chosen = steps[0];
  for (const s of steps) {
    if (s <= targetMeters * 1.45) chosen = s;
  }
  return {
    meters: chosen,
    px: chosen / Math.max(1e-6, metersPerPx),
    label: chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`,
  };
}

function projectPointToSeg(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { d2: number; t: number; cx: number; cy: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return { d2: (px - x1) ** 2 + (py - y1) ** 2, t: 0, cx: x1, cy: y1 };
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return { d2: (px - cx) ** 2 + (py - cy) ** 2, t, cx, cy };
}

export default function Blueprint2DEditor({
  network,
  editorMode,
  roadMods,
  selectedRoadId,
  onSelectRoadForWidth,
  originEdge,
  computingRoute,
  onSelectRoadForRoute,
  customRoutes,
  blockedEdges,
  onToggleBlockEdge,
  buildings,
  onPlaceBuildingAt,
}: Blueprint2DEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [dims, setDims] = useState({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewRef = useRef({ zoom: 1, pan: { x: 0, y: 0 }, dims: { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT } });
  viewRef.current = { zoom, pan, dims };
  const [dragging, setDragging] = useState<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [snapTarget, setSnapTarget] = useState<SnapTarget | null>(null);
  const [originPinWorld, setOriginPinWorld] = useState<[number, number] | null>(null);
  const [showSignals, setShowSignals] = useState(true);
  const [showMinorAtOverview, setShowMinorAtOverview] = useState(true);
  const [roadSearch, setRoadSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);

  // Sync canvas/SVG dimensions 1:1 with container CSS box so geometry never stretches or drifts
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

  // Reset camera when loading a new network
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSnapTarget(null);
    setOriginPinWorld(null);
    setRoadSearch("");
  }, [network]);

  useEffect(() => {
    if (!originEdge) setOriginPinWorld(null);
  }, [originEdge]);

  const proj = useMemo(() => {
    const [minX, minY, maxX, maxY] = network.xy_bounds || [0, 0, 100, 100];
    const spanX = Math.max(10, maxX - minX);
    const spanY = Math.max(10, maxY - minY);
    const scale = Math.min((dims.width - 2 * PAD) / spanX, (dims.height - 2 * PAD) / spanY);
    const offsetX = (dims.width - spanX * scale) / 2;
    const offsetY = (dims.height - spanY * scale) / 2;

    const toSvg = (x: number, y: number): [number, number] => [
      offsetX + (x - minX) * scale,
      dims.height - (offsetY + (y - minY) * scale),
    ];

    const latLngToSvg = (lat: number, lng: number): [number, number] => {
      const [sLat, sLng, nLat, nLng] = network.bounds;
      const fx = nLng > sLng ? (lng - sLng) / (nLng - sLng) : 0.5;
      const fy = nLat > sLat ? (lat - sLat) / (nLat - sLat) : 0.5;
      return toSvg(minX + fx * spanX, minY + fy * spanY);
    };

    return { toSvg, latLngToSvg, scale };
  }, [network, dims.width, dims.height]);

  // Precompute world coordinates, bounding boxes, and hierarchy rank once per network/resize
  const preparedEdges = useMemo(() => {
    const byId = new Map<string, PreparedEdge>();
    const list: PreparedEdge[] = [];
    for (const edge of network.edges) {
      const pts = (edge.xy_coords || []).map(([x, y]) => proj.toSvg(x, y));
      if (pts.length < 2) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [px, py] of pts) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      const item: PreparedEdge = { edge, pts, minX, minY, maxX, maxY, rank: getRoadRank(edge) };
      list.push(item);
      byId.set(edge.id, item);
    }
    // Draw minor streets first, arterials on top so intersections render crisply
    list.sort((a, b) => a.rank - b.rank);
    return { list, byId };
  }, [network.edges, proj]);

  const preparedSignals = useMemo(
    () => network.signals.map((sig) => ({ sig, pt: proj.toSvg(sig.x, sig.y) })),
    [network.signals, proj]
  );

  // Named road search index for quick jump-to-street
  const searchResults = useMemo(() => {
    const q = roadSearch.trim().toLowerCase();
    if (q.length < 2) return [];
    const seenNames = new Set<string>();
    const matches: PreparedEdge[] = [];
    for (let i = preparedEdges.list.length - 1; i >= 0; i--) {
      const item = preparedEdges.list[i];
      const name = item.edge.name;
      if (!name || name === item.edge.id || name.startsWith("-")) continue;
      const lower = name.toLowerCase();
      if (!lower.includes(q) || seenNames.has(lower)) continue;
      seenNames.add(lower);
      matches.push(item);
      if (matches.length >= 6) break;
    }
    return matches;
  }, [roadSearch, preparedEdges.list]);

  const getEffectiveRoad = useCallback(
    (edge: OsmEdge) => {
      const mod = roadMods[edge.id];
      const lanes = mod ? mod.lanes : edge.lanes;
      const laneWidth = mod ? mod.lane_width_m : edge.lane_width_m;
      const totalWidth = lanes * laneWidth;
      const speedMps = mod ? mod.speed_mps : edge.speed_mps;
      return { lanes, laneWidth, totalWidth, speedMps, modified: Boolean(mod) };
    },
    [roadMods]
  );

  const jumpToEdge = (item: PreparedEdge) => {
    const cx = (item.minX + item.maxX) / 2;
    const cy = (item.minY + item.maxY) / 2;
    const span = Math.max(20, item.maxX - item.minX, item.maxY - item.minY);
    const targetZoom = Math.max(3.5, Math.min(28, (Math.min(dims.width, dims.height) * 0.35) / span));
    setZoom(Number(targetZoom.toFixed(2)));
    setPan({
      x: -(cx - dims.width / 2) * targetZoom,
      y: -(cy - dims.height / 2) * targetZoom,
    });
    const midIdx = Math.floor(item.pts.length / 2);
    const midCoord = item.edge.coords[Math.floor(item.edge.coords.length / 2)] || item.edge.coords[0];
    setSnapTarget({
      edge: item.edge,
      snapX: item.pts[midIdx][0],
      snapY: item.pts[midIdx][1],
      snapLat: midCoord?.[0] ?? 0,
      snapLng: midCoord?.[1] ?? 0,
      angleRad: 0,
    });
    setSearchFocused(false);
  };

  // Draw crisp 60fps CAD Blueprint Canvas with hierarchy scaling, viewport culling, and direction/snap indicators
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

    // Subtle CAD grid aligned to canvas pixels
    ctx.strokeStyle = "rgba(56, 189, 248, 0.06)";
    ctx.lineWidth = 1;
    const gridStep = 36;
    for (let x = 0; x <= dims.width; x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, dims.height);
      ctx.stroke();
    }
    for (let y = 0; y <= dims.height; y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(dims.width, y);
      ctx.stroke();
    }

    // Visible world bounds for fast viewport culling
    const viewMinX = (0 - dims.width / 2 - pan.x) / zoom + dims.width / 2 - 40 / zoom;
    const viewMaxX = (dims.width - dims.width / 2 - pan.x) / zoom + dims.width / 2 + 40 / zoom;
    const viewMinY = (0 - dims.height / 2 - pan.y) / zoom + dims.height / 2 - 40 / zoom;
    const viewMaxY = (dims.height - dims.height / 2 - pan.y) / zoom + dims.height / 2 + 40 / zoom;

    ctx.save();
    ctx.translate(dims.width / 2 + pan.x, dims.height / 2 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-dims.width / 2, -dims.height / 2);
    ctx.lineJoin = "round";

    const blockedSet = new Set(blockedEdges);
    const hoveredId = snapTarget?.edge.id ?? null;
    const isMega = network.edges.length > 3000;
    const effectivePxPerM = proj.scale * zoom;

    const screenToWorldW = (screenPx: number) => screenPx / zoom;

    const drawRoadPath = (pts: [number, number][]) => {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
    };

    const specialEdges: PreparedEdge[] = [];

    // Pass 1: Road hierarchy & outer casing / asphalt fill
    for (const item of preparedEdges.list) {
      if (item.maxX < viewMinX || item.minX > viewMaxX || item.maxY < viewMinY || item.minY > viewMaxY) {
        continue;
      }

      const { edge, pts, rank } = item;
      const eff = getEffectiveRoad(edge);
      const isBlocked = blockedSet.has(edge.id);
      const isOrigin = originEdge?.id === edge.id;
      const isSelected = selectedRoadId === edge.id;
      const isHovered = hoveredId === edge.id;

      if (isBlocked || isOrigin || isSelected || isHovered || eff.modified) {
        specialEdges.push(item);
        continue;
      }

      // Skip cluttered minor residential alleys at city-wide zoom if user toggled them off
      if (!showMinorAtOverview && isMega && rank <= 1 && effectivePxPerM < 0.08) {
        continue;
      }

      // True physical width in screen px blended with hierarchy minimum (no giant ink blobs)
      const physScreenW = eff.totalWidth * effectivePxPerM;
      const minScreenW =
        rank >= 5 ? 2.1 :
        rank === 4 ? 1.65 :
        rank === 3 ? 1.2 :
        rank === 2 ? 0.85 :
        isMega && effectivePxPerM < 0.05 ? 0.45 : 0.7;
      const screenW = Math.max(minScreenW, Math.min(26, physScreenW));
      const worldW = screenToWorldW(screenW);

      ctx.lineCap = screenW > 4.5 ? "round" : "butt";

      // Casing when zoomed in to street level
      if (screenW >= 4.2) {
        drawRoadPath(pts);
        ctx.strokeStyle = "#081226";
        ctx.lineWidth = worldW + screenToWorldW(1.5);
        ctx.stroke();
      }

      drawRoadPath(pts);
      if (rank >= 5) {
        ctx.strokeStyle = "#295284";
      } else if (rank === 4) {
        ctx.strokeStyle = "#214672";
      } else if (rank === 3) {
        ctx.strokeStyle = "#1a385c";
      } else if (isMega && effectivePxPerM < 0.05) {
        ctx.strokeStyle = "rgba(51, 85, 130, 0.48)";
      } else {
        ctx.strokeStyle = "#152d4b";
      }
      ctx.lineWidth = worldW;
      ctx.stroke();

      // Subtle lane / centerline markings at street-level zoom
      if (screenW >= 6.5 && eff.lanes > 1) {
        ctx.setLineDash([screenToWorldW(5), screenToWorldW(5)]);
        ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
        ctx.lineWidth = screenToWorldW(0.8);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Pass 2: Modified, blocked, selected, origin, and hovered roads on top
    for (const item of specialEdges) {
      const { edge, pts } = item;
      const eff = getEffectiveRoad(edge);
      const isBlocked = blockedSet.has(edge.id);
      const isOrigin = originEdge?.id === edge.id;
      const isSelected = selectedRoadId === edge.id;
      const isHovered = hoveredId === edge.id;

      const physScreenW = eff.totalWidth * effectivePxPerM;
      const screenW = Math.max(isHovered || isSelected ? 4.2 : 3.0, Math.min(28, physScreenW));
      const worldW = screenToWorldW(screenW);
      ctx.lineCap = "round";

      drawRoadPath(pts);
      ctx.strokeStyle = isBlocked
        ? "#991b1b"
        : isHovered
        ? "#0284c7"
        : isSelected
        ? "#0ea5e9"
        : isOrigin
        ? "#059669"
        : eff.totalWidth >= edge.total_width_m
        ? "#047857"
        : "#b45309";
      ctx.lineWidth = worldW + screenToWorldW(2.0);
      ctx.stroke();

      drawRoadPath(pts);
      ctx.strokeStyle = isBlocked
        ? "#ef4444"
        : isHovered
        ? "#38bdf8"
        : isSelected
        ? "#7dd3fc"
        : isOrigin
        ? "#34d399"
        : "#34d399";
      ctx.lineWidth = screenToWorldW(1.8);
      ctx.stroke();

      // Directional arrow along hovered or origin edge so user sees driving direction cleanly
      if ((isHovered || isOrigin) && pts.length >= 2) {
        const mid = Math.floor((pts.length - 1) / 2);
        const [ax, ay] = pts[mid];
        const [bx, by] = pts[mid + 1];
        const ang = Math.atan2(by - ay, bx - ax);
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        const arrowSz = screenToWorldW(5.5);
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(arrowSz, 0);
        ctx.lineTo(-arrowSz * 0.75, -arrowSz * 0.6);
        ctx.lineTo(-arrowSz * 0.4, 0);
        ctx.lineTo(-arrowSz * 0.75, arrowSz * 0.6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Pass 3: Traffic signals (small & crisp)
    if (showSignals) {
      const sigScreenR = isMega ? Math.min(3.2, Math.max(1.1, 0.9 + Math.log2(Math.max(1, zoom)) * 0.55)) : Math.min(4.0, Math.max(2.0, 2.2 + zoom * 0.2));
      const sigR = screenToWorldW(sigScreenR);
      ctx.fillStyle = "#22d3ee";
      for (const { pt } of preparedSignals) {
        if (pt[0] < viewMinX || pt[0] > viewMaxX || pt[1] < viewMinY || pt[1] > viewMaxY) continue;
        ctx.beginPath();
        ctx.arc(pt[0], pt[1], sigR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }, [
    dims.width,
    dims.height,
    preparedEdges,
    preparedSignals,
    zoom,
    pan,
    roadMods,
    blockedEdges,
    originEdge,
    selectedRoadId,
    snapTarget,
    network.edges.length,
    proj.scale,
    showSignals,
    showMinorAtOverview,
    getEffectiveRoad,
  ]);

  // Convert DOM client coordinates to blueprint base world coordinates (exact 1:1 with canvas & SVG)
  const clientToWorld = (clientX: number, clientY: number): [number, number] | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * dims.width;
    const sy = ((clientY - rect.top) / rect.height) * dims.height;
    const wx = (sx - dims.width / 2 - pan.x) / zoom + dims.width / 2;
    const wy = (sy - dims.height / 2 - pan.y) / zoom + dims.height / 2;
    return [wx, wy];
  };

  // Pinpoint snap-to-road solver: returns exact snapped world point, interpolated lat/lng, and direction angle
  const findNearestSnapAt = (wx: number, wy: number): SnapTarget | null => {
    const hitTol = 11 / zoom;
    const hitTolSq = hitTol * hitTol;
    const tieTolSq = (2.5 / zoom) ** 2;
    const isMega = network.edges.length > 3000;
    const effectivePxPerM = proj.scale * zoom;

    let best: SnapTarget | null = null;
    let bestScore = Infinity;
    let bestRawD2 = Infinity;

    for (const item of preparedEdges.list) {
      if (!showMinorAtOverview && isMega && item.rank <= 1 && effectivePxPerM < 0.08) {
        continue;
      }
      if (wx < item.minX - hitTol || wx > item.maxX + hitTol || wy < item.minY - hitTol || wy > item.maxY + hitTol) {
        continue;
      }
      const pts = item.pts;
      const coords = item.edge.coords;
      for (let i = 0; i < pts.length - 1; i++) {
        const res = projectPointToSeg(wx, wy, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (res.d2 > hitTolSq) continue;
        // Prefer major roads only when essentially equidistant (< 2.5px apart)
        const rankBonus = res.d2 < bestRawD2 + tieTolSq ? item.rank * (0.25 / (zoom * zoom)) : 0;
        const score = res.d2 - rankBonus;
        if (score < bestScore) {
          bestScore = score;
          bestRawD2 = Math.min(bestRawD2, res.d2);
          const c1 = coords[i] || coords[0];
          const c2 = coords[i + 1] || c1;
          const snapLat = c1 ? c1[0] + res.t * ((c2?.[0] ?? c1[0]) - c1[0]) : 0;
          const snapLng = c1 ? c1[1] + res.t * ((c2?.[1] ?? c1[1]) - c1[1]) : 0;
          const angleRad = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
          best = {
            edge: item.edge,
            snapX: res.cx,
            snapY: res.cy,
            snapLat,
            snapLng,
            angleRad,
          };
        }
      }
    }
    return best;
  };

  const handleEdgeAction = (hit: SnapTarget) => {
    const { edge, snapX, snapY, snapLat, snapLng } = hit;
    if (editorMode === "routes") {
      if (!originEdge) setOriginPinWorld([snapX, snapY]);
      onSelectRoadForRoute(edge);
    } else if (editorMode === "width") {
      onSelectRoadForWidth(edge);
    } else if (editorMode === "blockages") {
      onToggleBlockEdge(edge.id);
    } else if (editorMode === "buildings") {
      onPlaceBuildingAt(snapLat, snapLng, edge.id, edge.name);
    }
  };

  const zoomAround = useCallback((clientX: number, clientY: number, factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const { zoom: curZoom, pan: curPan, dims: curDims } = viewRef.current;
    const sx = ((clientX - rect.left) / rect.width) * curDims.width;
    const sy = ((clientY - rect.top) / rect.height) * curDims.height;

    const nextZoom = Math.max(0.65, Math.min(60, Number((curZoom * factor).toFixed(3))));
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

  const hoveredEdge = snapTarget?.edge ?? null;
  const inspectedEdge = hoveredEdge || (selectedRoadId ? preparedEdges.byId.get(selectedRoadId)?.edge || null : null);
  const inspectedInfo = inspectedEdge ? getEffectiveRoad(inspectedEdge) : null;
  const scaleBar = niceScaleBar(1 / Math.max(1e-6, proj.scale * zoom));

  return (
    <div className="flex flex-col gap-2.5 w-full">
      {/* Mode Hint + Road Search + Zoom Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-950/80 border border-slate-800 text-[11px] font-mono">
        <div className="flex items-center gap-2 text-slate-300 min-w-0">
          <Navigation className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          {editorMode === "routes" ? (
            computingRoute ? (
              <span className="text-blue-400">Computing route along 2D street network...</span>
            ) : originEdge ? (
              <span className="text-emerald-400 truncate">
                Origin: <strong>{originEdge.name}</strong> — click destination road on 2D outline
              </span>
            ) : (
              <span>(Optional) Click <strong>Origin → Destination</strong> to track a route, or switch to <strong>Buildings / Width</strong> or <strong>Simulate</strong> directly.</span>
            )
          ) : editorMode === "width" ? (
            <span>Click any road on the 2D outline to change its <strong>lanes</strong>, <strong>width (m)</strong>, and <strong>speed</strong>.</span>
          ) : editorMode === "buildings" ? (
            <span>Click any point along a road to snap a building &amp; generate ITE trips.</span>
          ) : (
            <span>Click any road on the 2D outline to toggle closure (red = blocked).</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Quick Road Name Jump */}
          <div className="relative">
            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={roadSearch}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => {
                setRoadSearch(e.target.value);
                setSearchFocused(true);
              }}
              placeholder="Jump to street..."
              className="w-36 sm:w-44 bg-slate-900 border border-slate-800 rounded-lg pl-6 pr-2 py-1 text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
            />
            {searchFocused && searchResults.length > 0 && (
              <div className="absolute right-0 mt-1 w-64 bg-slate-950 border border-slate-700 rounded-xl shadow-2xl z-30 overflow-hidden">
                {searchResults.map((item) => (
                  <button
                    key={item.edge.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      jumpToEdge(item);
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-slate-800/90 flex items-center justify-between gap-2 border-b border-slate-900 last:border-0"
                  >
                    <span className="text-[11px] text-slate-200 truncate">{item.edge.name}</span>
                    <span className="text-[9px] text-cyan-400 shrink-0">{item.edge.lanes}L · {item.edge.total_width_m.toFixed(0)}m</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowSignals((v) => !v)}
            className={`px-2 py-1 rounded-lg border text-[10px] font-bold transition ${
              showSignals ? "bg-cyan-950/70 border-cyan-700/60 text-cyan-300" : "bg-slate-900 border-slate-800 text-slate-500"
            }`}
            title="Toggle traffic signal markers"
          >
            Signals
          </button>

          {network.edges.length > 3000 && (
            <button
              type="button"
              onClick={() => setShowMinorAtOverview((v) => !v)}
              className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 transition ${
                showMinorAtOverview ? "bg-slate-800 border-slate-700 text-slate-200" : "bg-blue-950/70 border-blue-700/60 text-blue-300"
              }`}
              title="Toggle minor side streets when zoomed out"
            >
              <Layers className="w-3 h-3" />
              {showMinorAtOverview ? "All Roads" : "Arterials Only"}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const el = containerRef.current;
              if (!el) return;
              const r = el.getBoundingClientRect();
              zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1.45);
            }}
            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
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
              zoomAround(r.left + r.width / 2, r.top + r.height / 2, 1 / 1.45);
            }}
            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800"
            title="Reset view"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive 60fps 1:1 CAD 2D Blueprint Canvas + Exact Aligned SVG Overlay */}
      <div
        ref={containerRef}
        className={`relative w-full h-[500px] rounded-2xl overflow-hidden border border-slate-800 bg-[#050c1a] shadow-inner select-none overscroll-contain ${
          hoveredEdge ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"
        }`}
        onMouseDown={(e) => {
          if (e.button === 0) {
            setDragging({ sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y, moved: false });
          }
        }}
        onMouseMove={(e) => {
          if (dragging) {
            const dx = e.clientX - dragging.sx;
            const dy = e.clientY - dragging.sy;
            const moved = dragging.moved || dx * dx + dy * dy > 36;
            if (moved !== dragging.moved) {
              setDragging({ ...dragging, moved });
            }
            if (moved) {
              setPan({ x: dragging.ox + dx, y: dragging.oy + dy });
            }
            return;
          }
          const world = clientToWorld(e.clientX, e.clientY);
          if (world) {
            setSnapTarget(findNearestSnapAt(world[0], world[1]));
          }
        }}
        onMouseUp={(e) => {
          const wasClick = dragging && !dragging.moved;
          setDragging(null);
          if (wasClick) {
            const world = clientToWorld(e.clientX, e.clientY);
            if (world) {
              const hit = findNearestSnapAt(world[0], world[1]);
              if (hit) handleEdgeAction(hit);
            }
          }
        }}
        onMouseLeave={() => {
          setDragging(null);
          setSnapTarget(null);
        }}
      >
        <canvas ref={canvasRef} className="w-full h-full block" />

        {/* Exact 1:1 SVG overlay matching container dims */}
        <svg
          viewBox={`0 0 ${dims.width} ${dims.height}`}
          className="absolute inset-0 w-full h-full pointer-events-none"
        >
          <g
            transform={`translate(${dims.width / 2 + pan.x}, ${dims.height / 2 + pan.y}) scale(${zoom}) translate(${-dims.width / 2}, ${-dims.height / 2})`}
          >
            {customRoutes.map((route, idx) => {
              const routeColor = ROUTE_COLORS[idx % ROUTE_COLORS.length];
              const pts: string[] = [];
              let firstPt: [number, number] | null = null;
              let lastPt: [number, number] | null = null;
              for (const eid of route.edge_ids) {
                const geom = preparedEdges.byId.get(eid);
                if (geom) {
                  for (const [sx, sy] of geom.pts) {
                    if (!firstPt) firstPt = [sx, sy];
                    lastPt = [sx, sy];
                    pts.push(`${sx.toFixed(2)},${sy.toFixed(2)}`);
                  }
                }
              }
              if (pts.length < 2) return null;
              return (
                <g key={route.id}>
                  <polyline
                    points={pts.join(" ")}
                    fill="none"
                    stroke={routeColor}
                    strokeWidth={Math.max(2, 4) / zoom}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity={0.95}
                  />
                  {firstPt && (
                    <g transform={`translate(${firstPt[0]}, ${firstPt[1]}) scale(${1 / zoom})`}>
                      <circle r={6.5} fill="#10b981" stroke="#ffffff" strokeWidth={1.5} />
                      <text y={3} textAnchor="middle" fontSize="8" fontWeight="bold" fill="#ffffff">S</text>
                    </g>
                  )}
                  {lastPt && (
                    <g transform={`translate(${lastPt[0]}, ${lastPt[1]}) scale(${1 / zoom})`}>
                      <circle r={6.5} fill="#f43f5e" stroke="#ffffff" strokeWidth={1.5} />
                      <text y={3} textAnchor="middle" fontSize="8" fontWeight="bold" fill="#ffffff">E</text>
                    </g>
                  )}
                </g>
              );
            })}

            {originEdge && (originPinWorld || preparedEdges.byId.get(originEdge.id)?.pts[0]) && (() => {
              const pt = originPinWorld || preparedEdges.byId.get(originEdge.id)!.pts[0];
              return (
                <g transform={`translate(${pt[0]}, ${pt[1]}) scale(${1 / zoom})`}>
                  <circle r={9} fill="rgba(16, 185, 129, 0.28)" />
                  <circle r={5.5} fill="#10b981" stroke="#ffffff" strokeWidth={2} />
                </g>
              );
            })()}

            {/* Precision Snap-to-Road Crosshair */}
            {snapTarget && (
              <g transform={`translate(${snapTarget.snapX}, ${snapTarget.snapY}) scale(${1 / zoom})`}>
                <circle r={10} fill="rgba(56, 189, 248, 0.18)" stroke="#38bdf8" strokeWidth={1.5} />
                <line x1={-13} y1={0} x2={13} y2={0} stroke="#38bdf8" strokeWidth={1} strokeOpacity={0.75} />
                <line x1={0} y1={-13} x2={0} y2={13} stroke="#38bdf8" strokeWidth={1} strokeOpacity={0.75} />
                <circle r={3} fill="#ffffff" stroke="#0284c7" strokeWidth={1.5} />
              </g>
            )}

            {buildings
              .filter((b) => b.lat !== undefined && b.lng !== undefined)
              .map((b) => {
                const [bx, by] = proj.latLngToSvg(b.lat!, b.lng!);
                return (
                  <g key={b.id} transform={`translate(${bx}, ${by}) scale(${1 / zoom})`}>
                    <rect
                      x={-8}
                      y={-8}
                      width={16}
                      height={16}
                      rx={4}
                      fill={b.proposed ? "#f59e0b" : "#3b82f6"}
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <text x={0} y={3} textAnchor="middle" fontSize="8" fontWeight="bold" fill="#020617">
                      {b.land_use.slice(0, 1).toUpperCase()}
                    </text>
                  </g>
                );
              })}
          </g>
        </svg>

        {/* Top-Left Metric Scale Bar + Zoom Readout */}
        <div className="absolute top-3 left-3 flex items-center gap-2.5 bg-slate-950/90 backdrop-blur-md border border-slate-800 rounded-xl px-3 py-1.5 text-[10px] font-mono text-slate-300 pointer-events-none">
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between text-[9px] text-cyan-400">
              <span>{scaleBar.label}</span>
              <span className="ml-2 text-slate-500">{zoom.toFixed(1)}x</span>
            </div>
            <div
              className="h-1.5 border-x border-b border-cyan-400"
              style={{ width: `${Math.max(24, Math.min(130, scaleBar.px))}px` }}
            />
          </div>
          {snapTarget && (
            <span className="flex items-center gap-1 pl-2 border-l border-slate-800 text-emerald-300">
              <Crosshair className="w-3 h-3" />
              Snapped
            </span>
          )}
        </div>

        {/* Live Road Width & Spec Readout */}
        <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 bg-slate-950/90 backdrop-blur-md border border-slate-800 rounded-xl px-3.5 py-2 text-[11px] font-mono pointer-events-none">
          {inspectedEdge && inspectedInfo ? (
            <div className="flex flex-wrap items-center gap-3 text-slate-200">
              <span className="font-bold text-white">{inspectedEdge.name}</span>
              {inspectedEdge.road_class && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[9px] uppercase">
                  {inspectedEdge.road_class}
                </span>
              )}
              <span className="text-cyan-400">
                {inspectedInfo.lanes} lane{inspectedInfo.lanes > 1 ? "s" : ""} × {inspectedInfo.laneWidth.toFixed(1)}m ={" "}
                <strong>{inspectedInfo.totalWidth.toFixed(1)}m wide</strong>
              </span>
              <span className="text-slate-400">{Math.round(inspectedInfo.speedMps * 3.6)} km/h</span>
              <span className="text-slate-500">{Math.round(inspectedEdge.length_m)}m long</span>
              {inspectedEdge.oneway && (
                <span className="text-amber-400 text-[10px]">1-way</span>
              )}
              {inspectedInfo.modified && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">MODIFIED</span>
              )}
            </div>
          ) : (
            <div className="text-slate-400">
              2D CAD Outline: <strong className="text-slate-200">{network.edge_count.toLocaleString()}</strong> roads ·{" "}
              <strong className="text-cyan-400">{network.signal_count}</strong> signals · Metric scale
            </div>
          )}
          <div className="text-[10px] text-slate-500">Scroll at cursor to zoom · Drag to pan</div>
        </div>
      </div>
    </div>
  );
}
