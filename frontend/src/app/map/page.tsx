"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ArrowLeft, Play, LayoutDashboard, Car, Loader2, Grid, Activity, Store, Building2, Briefcase, GraduationCap, Route as RouteIcon, Trash2, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import axios from "axios";

import TripGenerationPreview from "@/components/TripGenerationPreview";
import { ITE_RATES } from "@/lib/ite-rates";
import Blueprint2DEditor, { CustomRouteItem, MapBuildingItem, OsmEdge, OsmNetworkData, RoadModItem } from "@/components/Blueprint2DEditor";

const RealMapEditor = dynamic(() => import("@/components/RealMapEditor"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[540px] bg-slate-950 rounded-2xl border border-slate-800 flex items-center justify-center text-slate-400 text-xs font-mono">
      Loading interactive street map...
    </div>
  ),
});

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001";

export default function GridConfigPage() {
  const router = useRouter();
  const [gridSize, setGridSize] = useState<number>(5);
  const [gridLength, setGridLength] = useState<number>(200);
  const [trafficLevel, setTrafficLevel] = useState<"low" | "medium" | "high">("medium");
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [error, setError] = useState("");
  const [disruption, setDisruption] = useState("none");
  const [disruptionRoads, setDisruptionRoads] = useState(2);
  const [selectedEdges, setSelectedEdges] = useState<string[]>([]);
  const [buildings, setBuildings] = useState<any[]>([]);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [editorMode, setEditorMode] = useState<"routes" | "width" | "buildings" | "blockages">("routes");
  const [bldgType, setBldgType] = useState<string>("hospital");
  const [bldgSize, setBldgSize] = useState<number>(150);
  const [bldgProposed, setBldgProposed] = useState<boolean>(true);
  const [controllerType, setControllerType] = useState<string>("max_pressure");
  const [cityScenario, setCityScenario] = useState<string>("osm_map");

  // Real-map → 2D Blueprint Outline state
  const [osmBbox, setOsmBbox] = useState<[number, number, number, number] | null>(null);
  const [osmNetwork, setOsmNetwork] = useState<OsmNetworkData | null>(null);
  const [loadingOsm, setLoadingOsm] = useState<boolean>(false);
  const [customRoutes, setCustomRoutes] = useState<CustomRouteItem[]>([]);
  const [routeVehicleCount, setRouteVehicleCount] = useState<number>(40);
  const [routeVtype, setRouteVtype] = useState<"car" | "bus" | "emergency">("car");
  const [originEdge, setOriginEdge] = useState<OsmEdge | null>(null);
  const [computingRoute, setComputingRoute] = useState<boolean>(false);
  const [roadMods, setRoadMods] = useState<Record<string, RoadModItem>>({});
  const [selectedRoadId, setSelectedRoadId] = useState<string | null>(null);
  const [abWidthCompare, setAbWidthCompare] = useState<boolean>(true);

  const isRealMap = cityScenario === "osm_map";

  const handleLoadOsmArea = async (bbox: [number, number, number, number]) => {
    setLoadingOsm(true);
    setError("");
    try {
      const { data } = await axios.post<OsmNetworkData>(`${API_URL}/api/osm/network`, { bbox }, { timeout: 150000 });
      setOsmBbox(bbox);
      setOsmNetwork(data);
      setCustomRoutes([]);
      setSelectedEdges([]);
      setBuildings([]);
      setRoadMods({});
      setSelectedRoadId(null);
      setOriginEdge(null);
      setSelectedCell(null);
      setEditorMode("routes");
    } catch (err: any) {
      setError(err?.response?.data?.detail || err?.message || "Failed to load OpenStreetMap roads.");
    } finally {
      setLoadingOsm(false);
    }
  };

  const handleSelectRoadForRoute = async (edge: OsmEdge) => {
    if (!osmBbox) return;
    if (!originEdge) {
      setOriginEdge(edge);
      setError("");
      return;
    }
    if (originEdge.id === edge.id) {
      setOriginEdge(null);
      return;
    }
    setComputingRoute(true);
    setError("");
    try {
      const { data } = await axios.post<{
        from_edge?: string;
        to_edge?: string;
        edge_ids: string[];
        distance_m: number;
        travel_time_s: number;
        coords: [number, number][];
      }>(
        `${API_URL}/api/osm/route`,
        {
          bbox: osmBbox,
          from_edge: originEdge.id,
          to_edge: edge.id,
          blocked_roads: selectedEdges,
        },
        { timeout: 15000 }
      );
      setCustomRoutes(prev => [
        ...prev,
        {
          id: `route_${Date.now()}`,
          name: `${originEdge.name} → ${edge.name}`.slice(0, 48) || `Route ${prev.length + 1}`,
          from_edge: data.from_edge || originEdge.id,
          to_edge: data.to_edge || edge.id,
          from_name: originEdge.name,
          to_name: edge.name,
          edge_ids: data.edge_ids,
          coords: data.coords,
          distance_m: data.distance_m,
          vehicle_count: routeVehicleCount,
          vtype: routeVtype,
        },
      ]);
      setOriginEdge(null);
    } catch (err: any) {
      setError(
        err?.response?.data?.detail ||
          "No legal driving path connects these two road segments (check one-way directions or blockages)."
      );
      setOriginEdge(null);
    } finally {
      setComputingRoute(false);
    }
  };

  const handleSelectRoadForWidth = (edge: OsmEdge) => {
    setSelectedRoadId(edge.id);
    if (!roadMods[edge.id]) {
      setRoadMods(prev => ({
        ...prev,
        [edge.id]: {
          edge_id: edge.id,
          name: edge.name,
          orig_lanes: edge.lanes,
          orig_lane_width_m: edge.lane_width_m,
          orig_speed_mps: edge.speed_mps,
          lanes: edge.lanes,
          lane_width_m: edge.lane_width_m,
          speed_mps: edge.speed_mps,
        },
      }));
    }
  };

  const handleUpdateRoadMod = (edgeId: string, patch: Partial<RoadModItem>) => {
    setRoadMods(prev => {
      const current = prev[edgeId];
      if (!current) return prev;
      return { ...prev, [edgeId]: { ...current, ...patch } };
    });
  };

  const handleResetRoadMod = (edgeId: string) => {
    setRoadMods(prev => {
      const next = { ...prev };
      delete next[edgeId];
      return next;
    });
    if (selectedRoadId === edgeId) setSelectedRoadId(null);
  };

  const handlePlaceMapBuilding = (lat: number, lng: number, edgeId: string, roadName: string) => {
    const id = `bldg_map_${Date.now()}`;
    const newBuilding: MapBuildingItem = {
      id,
      land_use: "hospital",
      size: 150,
      cell: roadName || edgeId,
      lat,
      lng,
      edge_id: edgeId,
      enabled: true,
      proposed: true,
    };
    setBuildings(prev => [...prev, newBuilding]);
    setSelectedCell(id);
    setBldgType("hospital");
    setBldgSize(150);
    setBldgProposed(true);
  };

  const handleCellSelect = (cellId: string | null) => {
    setSelectedCell(cellId);
    if (cellId) {
      const existing = buildings.find(b => b.id === cellId || b.cell === cellId);
      if (existing) {
        setBldgType(existing.land_use);
        setBldgSize(existing.size);
        setBldgProposed(existing.proposed);
      } else {
        setBldgType("hospital");
        setBldgSize(150);
        setBldgProposed(true);
      }
    }
  };

  const handleUpdateBuilding = (field: string, value: any) => {
    if (!selectedCell) return;
    
    if (field === "land_use") setBldgType(value);
    if (field === "size") setBldgSize(value);
    if (field === "proposed") setBldgProposed(value);

    setBuildings(prev => {
      const existing = prev.find(b => b.id === selectedCell || b.cell === selectedCell);
      if (existing) {
        return prev.map(b => (b.id === selectedCell || b.cell === selectedCell) ? { ...b, [field]: value } : b);
      } else {
        return [...prev, {
          id: `bldg_${selectedCell}`,
          land_use: field === 'land_use' ? value : 'hospital',
          size: field === 'size' ? value : 150,
          cell: selectedCell,
          enabled: true,
          proposed: field === 'proposed' ? value : true
        }];
      }
    });
  };

  const handleRemoveBuilding = () => {
    if (!selectedCell) return;
    setBuildings(prev => prev.filter(b => b.id !== selectedCell && b.cell !== selectedCell));
    setSelectedCell(null);
  };

  const handleRunBengaluru = async () => {
    setLoading(true);
    setError("");
    setStatusMsg("Submitting Bengaluru demo…");
    try {
      const { data } = await axios.post<{ id: string }>(
        `${API_URL}/api/demos/bengaluru/jobs`, undefined, { timeout: 30000 },
      );
      router.push(`/simulate/${data.id}/results`);
    } catch {
      setError("Could not start the Bengaluru demo. Check that the Traffic Lab API is running.");
      setLoading(false);
    }
  };

  const handleRunSimulation = async () => {
    if (isRealMap && !osmBbox) {
      setError("Load an area on the map first using 'Load Real Streets Here'.");
      return;
    }

    setLoading(true);
    setError("");
    setStatusMsg("Submitting simulation…");

    try {
      const jobsUrl = `${API_URL}/api/simulation-jobs`;
      const { data: submitted } = await axios.post<{ id: string }>(jobsUrl, {
        grid_x: gridSize,
        grid_y: gridSize,
        grid_length: gridLength,
        traffic_level: trafficLevel,
        disruption: disruption,
        disruption_roads: disruptionRoads,
        blocked_roads: selectedEdges,
        buildings,
        custom_routes: isRealMap ? customRoutes.map(r => ({
          id: r.id,
          name: r.name,
          from_edge: r.from_edge,
          to_edge: r.to_edge,
          edge_ids: r.edge_ids,
          coords: r.coords,
          vehicle_count: r.vehicle_count,
          vtype: r.vtype,
        })) : [],
        road_modifications: Object.values(roadMods)
          .filter(m => m.lanes !== m.orig_lanes || Math.abs(m.lane_width_m - m.orig_lane_width_m) > 0.05 ||
            Math.abs(m.speed_mps - m.orig_speed_mps) > 0.05)
          .map(m => ({
            edge_id: m.edge_id,
            lanes: m.lanes,
            lane_width_m: m.lane_width_m,
            speed_mps: m.speed_mps,
          })),
        ab_width_compare: abWidthCompare,
        bbox: isRealMap ? osmBbox : null,
        simulation_steps: isRealMap ? (osmNetwork && osmNetwork.edge_count > 3000 ? 150 : 240) : 600,
        controller_type: controllerType,
        city_scenario: cityScenario,
      }, { timeout: 30000 });

      const jobUrl = `${jobsUrl}/${submitted.id}`;
      setStatusMsg("Queued");
      let transientPollFailures = 0;
      while (true) {
        try {
          const { data: job } = await axios.get<{
            status: "queued" | "running" | "completed" | "failed";
            error: string | null;
          }>(jobUrl, { timeout: 30000 });
          transientPollFailures = 0;
          if (job.status === "failed") {
            throw new Error(job.error || "Simulation failed. Check the backend logs.");
          }
          if (job.status === "completed") break;

          setStatusMsg(job.status === "running" ? "Running simulation…" : "Queued");
        } catch (pollErr: any) {
          const isHttpError = Boolean(pollErr?.response);
          if (isHttpError || !axios.isAxiosError(pollErr) || transientPollFailures >= 4) {
            throw pollErr;
          }
          transientPollFailures += 1;
        }
        await new Promise(resolve => setTimeout(resolve, 750));
      }

      router.push(`/simulate/${submitted.id}/results`);
      
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.detail || err.message || "Failed to connect to simulation server");
      setLoading(false);
    }
  };

  return (
    <div suppressHydrationWarning className="min-h-screen w-screen flex flex-col bg-slate-950 overflow-y-auto relative items-center justify-start py-24 px-4">
      
      {/* Floating Header */}
      <header className="fixed top-4 left-4 right-4 z-[1000] flex justify-between">
        <div className="glass px-4 py-3 rounded-xl flex items-center gap-4 border border-slate-700/50 shadow-xl">
          <Link href="/" className="text-slate-400 hover:text-white transition">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="h-5 w-px bg-slate-700" />
          <h1 className="font-bold text-white tracking-tight">traffic-labs — Interactive Map &amp; Route Studio</h1>
        </div>
        
        <div className="flex gap-3">
          <Link href="/dashboard" className="glass px-4 py-2 rounded-xl text-slate-300 font-medium hover:text-white transition flex items-center gap-2 border border-slate-700/50 shadow-xl">
            <LayoutDashboard className="w-4 h-4" /> Dashboard
          </Link>
        </div>
      </header>

      <section className="z-10 mb-4 flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-800 bg-slate-900 px-5 py-4">
        <div>
          <h2 className="font-semibold text-white">Bengaluru MG Road demo</h2>
          <p className="text-sm text-slate-300">Compare widening and signal changes using published BBMP directional counts.</p>
        </div>
        <button type="button" disabled={loading} onClick={handleRunBengaluru}
          className="flex items-center gap-2 rounded-lg bg-cyan-700 px-4 py-2 text-sm font-bold text-white hover:bg-cyan-600 disabled:opacity-50">
          <Play className="h-4 w-4" /> Run Bengaluru demo
        </button>
      </section>

      {/* Main Config Panel - Two Columns */}
      <div className="z-[10] max-w-7xl w-full grid grid-cols-1 lg:grid-cols-12 gap-8 my-auto relative pt-6">
        
        {/* Left Column: Parameters Panel */}
        <div className="lg:col-span-4 bg-slate-900/60 backdrop-blur-xl p-6 rounded-3xl border border-slate-800/80 shadow-2xl relative flex flex-col justify-between min-h-[500px]">
          <div className="space-y-6">
            <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
              <div className="p-2.5 bg-traffix-primary/10 rounded-xl border border-traffix-primary/20">
                <Grid className="w-5 h-5 text-traffix-primary" />
              </div>
              <div>
                <h2 className="text-sm font-black text-white uppercase tracking-wider">Parameters</h2>
                <p className="text-slate-500 text-[9px] uppercase tracking-wider font-mono">Digital Twin Configurator</p>
              </div>
            </div>

            {/* City Layout Select */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Map Mode / Network</label>
              <select
                value={cityScenario}
                onChange={(e) => {
                  const next = e.target.value;
                  setCityScenario(next);
                  if (next !== "osm_map" && (editorMode === "routes" || editorMode === "width")) {
                    setEditorMode("buildings");
                  }
                }}
                className="bg-slate-950 border border-slate-850 text-white rounded-xl p-3 text-xs focus:outline-none focus:border-traffix-primary transition w-full"
              >
                <option value="osm_map">Real City Map (OpenStreetMap + Routes)</option>
                <option value="grid">Synthetic Grid Layout</option>
                <option value="downtown_cbd">Synthetic Downtown CBD</option>
                <option value="railway_hub">Synthetic Railway Ring Hub</option>
                <option value="random_city">Synthetic Organic Topology</option>
              </select>
            </div>

            {/* Controller Select */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">AI Traffic Signal Coordinator</label>
              <select
                value={controllerType}
                onChange={(e) => setControllerType(e.target.value)}
                className="bg-slate-950 border border-slate-850 text-white rounded-xl p-3 text-xs focus:outline-none focus:border-traffix-primary transition w-full"
              >
                <option value="auto">Auto-Benchmark: Best AI Model for Area</option>
                <option value="max_pressure">Baseline: Max-Pressure (Queue-based)</option>
                <option value="fixed">Fallback: Fixed Time Cycle</option>
                <option value="dqn">RL Phase 3: Single-Agent DQN</option>
                <option value="marl">RL Phase 4: Shared-Policy MARL</option>
                <option value="hybrid">RL Phase 5: Hybrid Safety Agent</option>
              </select>
            </div>

            {/* Grid Sliders (shown only for synthetic grid) */}
            {!isRealMap && (
              <>
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Grid Blocks (NxN)</label>
                    <span className="text-emerald-400 font-mono font-bold text-xs">{gridSize} x {gridSize}</span>
                  </div>
                  <input 
                    type="range" min="3" max="15" step="1" 
                    value={gridSize} onChange={(e) => setGridSize(parseInt(e.target.value))}
                    className="w-full accent-traffix-primary"
                  />
                  <p className="text-[8px] text-slate-500 mt-1 uppercase font-mono tracking-wider">Intersections along X and Y axes</p>
                </div>

                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Block Length</label>
                    <span className="text-emerald-400 font-mono font-bold text-xs">{gridLength}m</span>
                  </div>
                  <input 
                    type="range" min="100" max="500" step="50" 
                    value={gridLength} onChange={(e) => setGridLength(parseInt(e.target.value))}
                    className="w-full accent-traffix-primary"
                  />
                  <p className="text-[8px] text-slate-500 mt-1 uppercase font-mono tracking-wider">Distance between intersections</p>
                </div>
              </>
            )}

            {/* Background Traffic button group */}
            <div>
              <label className="block text-[10px] font-bold text-slate-400 mb-2 uppercase tracking-widest font-mono">Background Traffic</label>
              <div className="grid grid-cols-3 gap-2">
                {(['low', 'medium', 'high'] as const).map((level) => (
                  <button
                    key={level}
                    onClick={() => setTrafficLevel(level)}
                    className={`py-2 px-1 text-xs font-bold rounded-lg capitalize border transition-all ${
                      trafficLevel === level 
                        ? 'bg-traffix-primary/20 border-traffix-primary text-traffix-primary' 
                        : 'bg-slate-950 border-slate-850 text-slate-500 hover:border-slate-700 hover:text-slate-300'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-slate-850">
            {error && (
              <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-xs text-rose-400">
                {error}
              </div>
            )}
            <button 
              onClick={handleRunSimulation}
              disabled={loading}
              className="w-full py-3.5 bg-traffix-primary hover:bg-blue-600 text-white font-extrabold rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed glow text-xs uppercase tracking-wider relative z-10"
            >
              {loading ? (
                <div className="flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span role="status">{statusMsg}</span>
                </div>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>{isRealMap ? "Simulate Area & Traffic" : "Generate & Simulate Grid"}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right Column: Work Canvas + Properties Inspector */}
        <div className="lg:col-span-8 bg-slate-900/60 backdrop-blur-xl p-6 rounded-3xl border border-slate-800/80 shadow-2xl relative flex flex-col gap-6 min-h-[540px]">

          {/* Mode Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">
                {isRealMap
                  ? osmNetwork
                    ? "Step 2: 2D Outline Blueprint (Width-Aware)"
                    : "Step 1: Select Map Area"
                  : "Synthetic Digital Twin Canvas"}
              </span>
              {isRealMap && osmNetwork && (
                <button
                  type="button"
                  onClick={() => {
                    setOsmNetwork(null);
                    setOriginEdge(null);
                    setSelectedRoadId(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-600 text-[10px] font-mono text-slate-300 transition"
                >
                  ← Change Map Area
                </button>
              )}
            </div>
            <div className="flex flex-wrap bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1">
              {isRealMap && osmNetwork && (
                <>
                  <button
                    onClick={() => { setEditorMode("routes"); setSelectedCell(null); setSelectedRoadId(null); }}
                    className={`px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all ${
                      editorMode === "routes"
                        ? "bg-traffix-primary text-white shadow"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    🛣️ Routes ({customRoutes.length})
                  </button>
                  <button
                    onClick={() => { setEditorMode("width"); setSelectedCell(null); setOriginEdge(null); }}
                    className={`px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all ${
                      editorMode === "width"
                        ? "bg-traffix-primary text-white shadow"
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    ↔️ Road Width ({Object.values(roadMods).filter(m => m.lanes !== m.orig_lanes || Math.abs(m.lane_width_m - m.orig_lane_width_m) > 0.05 ||
            Math.abs(m.speed_mps - m.orig_speed_mps) > 0.05).length})
                  </button>
                </>
              )}
              {(!isRealMap || osmNetwork) && (
                <>
                  <button
                    onClick={() => { setEditorMode("buildings"); setSelectedCell(null); setOriginEdge(null); setSelectedRoadId(null); }}
                    className={`px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all ${
                      editorMode === "buildings" 
                        ? "bg-traffix-primary text-white shadow" 
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    🏢 Buildings ({buildings.length})
                  </button>
                  <button
                    onClick={() => { setEditorMode("blockages"); setSelectedCell(null); setOriginEdge(null); setSelectedRoadId(null); }}
                    className={`px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider rounded-lg transition-all ${
                      editorMode === "blockages" 
                        ? "bg-traffix-primary text-white shadow" 
                        : "text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    🚧 Blockages ({selectedEdges.length})
                  </button>
                </>
              )}
            </div>
          </div>

          {isRealMap ? (
            !osmNetwork ? (
              <RealMapEditor
                apiUrl={API_URL}
                loadingNetwork={loadingOsm}
                onExtractOutline={handleLoadOsmArea}
                onStatusError={setError}
              />
            ) : (
            <div className="flex flex-col gap-5">
              <Blueprint2DEditor
                network={osmNetwork}
                editorMode={editorMode}
                roadMods={roadMods}
                selectedRoadId={selectedRoadId}
                onSelectRoadForWidth={handleSelectRoadForWidth}
                originEdge={originEdge}
                computingRoute={computingRoute}
                onSelectRoadForRoute={handleSelectRoadForRoute}
                customRoutes={customRoutes}
                blockedEdges={selectedEdges}
                onToggleBlockEdge={(edgeId) =>
                  setSelectedEdges(prev =>
                    prev.includes(edgeId) ? prev.filter(id => id !== edgeId) : [...prev, edgeId]
                  )
                }
                buildings={buildings}
                onPlaceBuildingAt={handlePlaceMapBuilding}
              />

              {/* Inspector Panel below 2D Blueprint */}
              <div className="bg-slate-950/60 border border-slate-800/80 rounded-2xl p-4">
                {editorMode === "width" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
                        <span className="text-xs font-bold uppercase tracking-wider text-white">
                          Road Width &amp; Lane Geometry Editor
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1.5 text-[10px] font-mono text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={abWidthCompare}
                            onChange={(e) => setAbWidthCompare(e.target.checked)}
                            className="accent-emerald-500"
                          />
                          A/B Compare (Baseline = Original Width, Optimised = Edited Width)
                        </label>
                        {Object.keys(roadMods).length > 0 && (
                          <button
                            type="button"
                            onClick={() => { setRoadMods({}); setSelectedRoadId(null); }}
                            className="text-[10px] font-mono font-bold text-slate-400 hover:text-white uppercase"
                          >
                            Reset All Roads
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedRoadId && roadMods[selectedRoadId] ? (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center bg-slate-900/80 border border-slate-800 rounded-xl p-4">
                        <div className="md:col-span-3 flex items-center justify-between">
                          <div>
                            <p className="text-xs font-bold text-white">{roadMods[selectedRoadId].name}</p>
                            <p className="text-[10px] font-mono text-slate-400">
                              Original: {roadMods[selectedRoadId].orig_lanes} lane(s) × {roadMods[selectedRoadId].orig_lane_width_m.toFixed(1)}m ·{" "}
                              Total now:{" "}
                              <strong className="text-emerald-400">
                                {(roadMods[selectedRoadId].lanes * roadMods[selectedRoadId].lane_width_m).toFixed(1)}m
                              </strong>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleResetRoadMod(selectedRoadId)}
                            className="text-[10px] text-rose-400 hover:underline font-bold uppercase"
                          >
                            Reset Road
                          </button>
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] font-mono mb-1">
                            <span className="text-slate-400">Lanes</span>
                            <span className="text-cyan-400 font-bold">{roadMods[selectedRoadId].lanes}</span>
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={6}
                            step={1}
                            value={roadMods[selectedRoadId].lanes}
                            onChange={(e) => handleUpdateRoadMod(selectedRoadId, { lanes: parseInt(e.target.value) })}
                            className="w-full accent-cyan-500"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] font-mono mb-1">
                            <span className="text-slate-400">Lane Width</span>
                            <span className="text-emerald-400 font-bold">{roadMods[selectedRoadId].lane_width_m.toFixed(1)}m</span>
                          </div>
                          <input
                            type="range"
                            min={2.4}
                            max={4.6}
                            step={0.2}
                            value={roadMods[selectedRoadId].lane_width_m}
                            onChange={(e) => handleUpdateRoadMod(selectedRoadId, { lane_width_m: parseFloat(e.target.value) })}
                            className="w-full accent-emerald-500"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-[11px] font-mono mb-1">
                            <span className="text-slate-400">Speed Limit</span>
                            <span className="text-amber-400 font-bold">{Math.round(roadMods[selectedRoadId].speed_mps * 3.6)} km/h</span>
                          </div>
                          <input
                            type="range"
                            min={20}
                            max={90}
                            step={5}
                            value={Math.round(roadMods[selectedRoadId].speed_mps * 3.6)}
                            onChange={(e) => handleUpdateRoadMod(selectedRoadId, { speed_mps: parseInt(e.target.value) / 3.6 })}
                            className="w-full accent-amber-500"
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 font-mono">
                        Click any road segment in the 2D outline above to widen/narrow its lanes, lane width (m), or speed limit.
                      </p>
                    )}
                  </div>
                )}

                {editorMode === "routes" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <RouteIcon className="w-4 h-4 text-blue-400" />
                        <span className="text-xs font-bold uppercase tracking-wider text-white">Route Builder Settings</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono uppercase text-slate-400">Vehicles:</span>
                          <input
                            type="range"
                            min={10}
                            max={150}
                            step={5}
                            value={routeVehicleCount}
                            onChange={(e) => setRouteVehicleCount(parseInt(e.target.value))}
                            className="w-24 accent-blue-500"
                          />
                          <span className="text-xs font-mono font-bold text-emerald-400 w-8">{routeVehicleCount}</span>
                        </div>
                        <select
                          value={routeVtype}
                          onChange={(e) => setRouteVtype(e.target.value as "car" | "bus" | "emergency")}
                          className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-white"
                        >
                          <option value="car">Passenger Cars</option>
                          <option value="bus">Public Buses</option>
                          <option value="emergency">Emergency Vehicles</option>
                        </select>
                      </div>
                    </div>

                    {customRoutes.length === 0 ? (
                      <p className="text-xs text-slate-400 font-mono">
                        Routes are optional — click <strong>Simulate Area &amp; Traffic</strong> directly to analyze all intersections, or click Origin → Destination on the map to track a specific route.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto">
                        {customRoutes.map((r, idx) => (
                          <div key={r.id} className="flex items-center justify-between p-3 bg-slate-900/90 border border-slate-800 rounded-xl">
                            <div className="min-w-0 pr-2">
                              <p className="text-xs font-bold text-white truncate">#{idx + 1} · {r.name}</p>
                              <p className="text-[10px] text-slate-400 font-mono">
                                {Math.round(r.distance_m)}m · {r.vehicle_count} {r.vtype}(s)
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setCustomRoutes(prev => prev.filter(item => item.id !== r.id))}
                              className="p-1.5 text-slate-500 hover:text-rose-400 transition"
                              title="Remove route"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {editorMode === "buildings" && (
                  <div className="space-y-3">
                    {selectedCell && buildings.some(b => b.id === selectedCell) ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                        <div className="space-y-3">
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-blue-400 uppercase font-mono">Edit Map Building</span>
                            <button onClick={() => setSelectedCell(null)} className="text-[10px] text-slate-400 hover:text-white uppercase font-bold">Done</button>
                          </div>
                          <select
                            value={bldgType}
                            onChange={(e) => handleUpdateBuilding("land_use", e.target.value)}
                            className="w-full bg-slate-900 border border-slate-800 rounded-xl p-2.5 text-xs text-white"
                          >
                            <option value="hospital">Hospital (ITE 610)</option>
                            <option value="shopping_center">Shopping Center (ITE 820)</option>
                            <option value="multifamily">Multifamily Housing (ITE 220)</option>
                            <option value="office">General Office (ITE 710)</option>
                            <option value="elementary_school">Elementary School (ITE 520)</option>
                          </select>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-400">Scale: {bldgSize} {ITE_RATES[bldgType]?.unit}</span>
                            <button onClick={handleRemoveBuilding} className="text-rose-400 hover:underline font-bold">Delete</button>
                          </div>
                          <input
                            type="range"
                            min={bldgType === "shopping_center" ? 20 : 50}
                            max={bldgType === "shopping_center" ? 300 : 1000}
                            step={bldgType === "shopping_center" ? 10 : 25}
                            value={bldgSize}
                            onChange={(e) => handleUpdateBuilding("size", parseInt(e.target.value))}
                            className="w-full accent-traffix-primary"
                          />
                        </div>
                        <TripGenerationPreview devType={bldgType} quantity={bldgSize} />
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-slate-400 font-mono">
                          Click anywhere on the loaded map to drop a building ({buildings.length} placed).
                        </span>
                        {buildings.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {buildings.map(b => (
                              <button
                                key={b.id}
                                onClick={() => handleCellSelect(b.id)}
                                className="px-2.5 py-1 bg-slate-900 border border-slate-800 hover:border-blue-500 rounded-lg text-xs text-white capitalize"
                              >
                                {b.land_use.replace("_", " ")} ({b.size})
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {editorMode === "blockages" && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300 font-mono">
                      {selectedEdges.length > 0
                        ? `${selectedEdges.length} street segment(s) blocked — traffic will detour around them.`
                        : "Click any street segment on the 2D outline above to close it during simulation."}
                    </span>
                    {selectedEdges.length > 0 && (
                      <button
                        onClick={() => setSelectedEdges([])}
                        className="text-rose-400 hover:text-rose-300 font-bold uppercase text-[10px]"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            )
          ) : (
          <div className="flex flex-col md:flex-row gap-6 flex-1">
          {/* Canvas Section */}
          <div className="w-full md:w-[280px] flex flex-col items-center justify-start border-b md:border-b-0 md:border-r border-slate-800 pb-6 md:pb-0 md:pr-6">

            {/* Always Visible SVG Map Grid */}
            <div className="bg-slate-950/80 backdrop-blur-md p-4 rounded-2xl border border-slate-900 flex flex-col items-center shadow-inner relative overflow-hidden my-auto">
              <div className="absolute top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-blue-500/40 to-transparent" />
              
              <div className="w-full flex justify-between items-center mb-4 px-1 text-[8px] text-slate-650 font-mono">
                <div className="flex items-center gap-1">
                  <span className="relative flex h-1 w-1">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-1 w-1 bg-emerald-500"></span>
                  </span>
                  <span className="text-emerald-500 uppercase tracking-widest font-bold">Resolver Active</span>
                </div>
                <div className="uppercase tracking-widest font-bold">
                  Nodes: {gridSize * gridSize}
                </div>
              </div>

              <InteractiveGridPicker 
                gridSize={gridSize}
                selectedEdges={selectedEdges}
                onToggleEdge={(edgeId) => {
                  setSelectedEdges(prev => 
                    prev.includes(edgeId) ? prev.filter(id => id !== edgeId) : [...prev, edgeId]
                  );
                }}
                editorMode={editorMode === "blockages" ? "blockages" : "buildings"}
                buildings={buildings}
                selectedCell={selectedCell}
                onSelectCell={handleCellSelect}
              />
            </div>

            <p className="text-[9px] text-slate-500 mt-4 text-center font-mono uppercase tracking-wider">
              {editorMode === "buildings" 
                ? "Click block to place building"
                : "Click street to toggle blockage"}
            </p>
          </div>

          {/* Properties Inspector Section */}
          <div className="flex-1 flex flex-col justify-start">
            <div className="mb-4">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Properties Inspector</span>
              <div className="h-px bg-slate-800 w-full mt-2.5" />
            </div>

            {editorMode === "buildings" && (
              <div className="h-full flex flex-col justify-between">
                {selectedCell === null ? (
                  <div className="space-y-4">
                    <div className="p-6 bg-slate-950/40 rounded-xl border border-slate-900 text-center">
                      <p className="text-xs text-slate-500 uppercase tracking-wider font-mono">Select cell on map grid to configure buildings</p>
                    </div>
                    
                    {/* Display active list of buildings */}
                    {buildings.length > 0 && (
                      <div className="space-y-2.5">
                        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Placed Developments ({buildings.length})</label>
                        <div className="max-h-[220px] overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                          {buildings.map((b) => (
                            <div 
                              key={b.id} 
                              onClick={() => handleCellSelect(b.cell)}
                              className="flex justify-between items-center p-3 bg-slate-950/60 border border-slate-850 hover:border-slate-700 rounded-xl transition cursor-pointer"
                            >
                              <div className="flex items-center gap-3">
                                <div className="p-1.5 bg-slate-950 rounded-lg border border-slate-900">
                                  {getBuildingIcon(b.land_use, "w-4 h-4")}
                                </div>
                                <div>
                                  <p className="text-xs font-bold text-white capitalize">{b.land_use.replace("_", " ")}</p>
                                  <p className="text-[9px] text-slate-500 font-mono uppercase tracking-wider">Cell {b.cell} · {b.size} {ITE_RATES[b.land_use]?.unit || "Units"}</p>
                                </div>
                              </div>
                              <div className="flex items-center gap-3">
                                <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                                  b.proposed 
                                    ? "bg-amber-500/10 text-amber-400 border border-amber-500/20" 
                                    : "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                                }`}>
                                  {b.proposed ? "Proposed" : "Existing"}
                                </span>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBuildings(prev => prev.filter(item => item.id !== b.id));
                                    if (selectedCell === b.cell) setSelectedCell(null);
                                  }}
                                  className="text-xs text-slate-500 hover:text-rose-400 transition px-1"
                                >
                                  ✕
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  // Selected cell configuration form
                  <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
                    <div className="flex justify-between items-center bg-slate-950 p-2.5 rounded-lg border border-slate-900">
                      <span className="text-[10px] font-mono font-bold text-traffix-primary uppercase tracking-widest">Active Selector: Cell {selectedCell}</span>
                      <button 
                        onClick={() => setSelectedCell(null)}
                        className="text-[10px] text-slate-500 hover:text-white uppercase tracking-wider font-bold"
                      >
                        Deselect
                      </button>
                    </div>

                    {!buildings.some(b => b.cell === selectedCell) ? (
                      <button
                        onClick={() => handleUpdateBuilding("land_use", "hospital")}
                        className="w-full py-4 bg-slate-950 border border-slate-800 hover:border-slate-700 text-slate-350 hover:text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 uppercase tracking-wider"
                      >
                        Add Building to Cell {selectedCell}
                      </button>
                    ) : (
                      <div className="space-y-4">
                        {/* Development Type Select Cards */}
                        <div className="flex flex-col gap-1.5">
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Building Type</label>
                          <div className="space-y-1.5">
                            {[
                              { value: "hospital", label: "Hospital", sub: "ITE 610 · Per Bed", icon: <Activity className="w-4 h-4 text-rose-400" />, activeBg: "bg-rose-500/10 border-rose-500/30 text-rose-400" },
                              { value: "shopping_center", label: "Shopping Center", sub: "ITE 820 · Per 1k sqft", icon: <Store className="w-4 h-4 text-amber-400" />, activeBg: "bg-amber-500/10 border-amber-500/30 text-amber-400" },
                              { value: "multifamily", label: "Multifamily Housing", sub: "ITE 220 · Per Unit", icon: <Building2 className="w-4 h-4 text-emerald-400" />, activeBg: "bg-emerald-500/10 border-emerald-500/30 text-emerald-400" },
                              { value: "office", label: "General Office", sub: "ITE 710 · Per 1k sqft", icon: <Briefcase className="w-4 h-4 text-sky-400" />, activeBg: "bg-sky-500/10 border-sky-500/30 text-sky-400" },
                              { value: "elementary_school", label: "School", sub: "ITE 520 · Per Student", icon: <GraduationCap className="w-4 h-4 text-violet-400" />, activeBg: "bg-violet-500/10 border-violet-500/30 text-violet-400" }
                            ].map((type) => {
                              const isSelected = bldgType === type.value;
                              return (
                                <button
                                  key={type.value}
                                  onClick={() => handleUpdateBuilding("land_use", type.value)}
                                  className={`w-full flex items-center justify-between p-2.5 rounded-xl border text-left transition-all ${
                                    isSelected 
                                      ? type.activeBg 
                                      : "bg-slate-950 border-slate-900 text-slate-500 hover:border-slate-800 hover:text-slate-300"
                                  }`}
                                >
                                  <div className="flex items-center gap-3">
                                    <div className="p-1.5 rounded-lg bg-slate-900 border border-slate-850">
                                      {type.icon}
                                    </div>
                                    <div>
                                      <p className="text-xs font-bold">{type.label}</p>
                                      <p className="text-[9px] text-slate-500 font-mono">{type.sub}</p>
                                    </div>
                                  </div>
                                  {isSelected && (
                                    <div className="w-1.5 h-1.5 rounded-full bg-current" />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Status Toggle: Existing vs Proposed */}
                        <div className="flex flex-col gap-1.5">
                          <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">Development Status</label>
                          <div className="grid grid-cols-2 gap-3">
                            <button
                              onClick={() => handleUpdateBuilding("proposed", false)}
                              className={`py-2 text-[10px] uppercase tracking-wider font-bold rounded-lg border transition-all ${
                                !bldgProposed 
                                  ? 'bg-blue-500/20 border-blue-500 text-blue-400 font-extrabold' 
                                  : 'bg-slate-950 border-slate-850 text-slate-500 hover:border-slate-750'
                              }`}
                            >
                              Existing Building
                            </button>
                            <button
                              onClick={() => handleUpdateBuilding("proposed", true)}
                              className={`py-2 text-[10px] uppercase tracking-wider font-bold rounded-lg border transition-all ${
                                bldgProposed 
                                  ? 'bg-amber-500/20 border-amber-500 text-amber-400 font-extrabold' 
                                  : 'bg-slate-950 border-slate-850 text-slate-500 hover:border-slate-750'
                              }`}
                            >
                              New Construction
                            </button>
                          </div>
                        </div>

                        {/* Scale size range */}
                        <div>
                          <div className="flex justify-between items-center mb-1">
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest font-mono">
                              Scale ({ITE_RATES[bldgType]?.unit || "Units"})
                            </label>
                            <span className="text-traffix-primary font-mono font-bold text-xs">
                              {bldgSize} {ITE_RATES[bldgType]?.unit || "units"}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={bldgType === "hospital" ? 50 : bldgType === "shopping_center" ? 20 : 50}
                            max={bldgType === "hospital" ? 500 : bldgType === "shopping_center" ? 300 : 1000}
                            step={bldgType === "shopping_center" ? 10 : 25}
                            value={bldgSize}
                            onChange={(e) => handleUpdateBuilding("size", parseInt(e.target.value))}
                            className="w-full accent-traffix-primary"
                          />
                        </div>

                        {/* Remove building button */}
                        <button
                          onClick={handleRemoveBuilding}
                          className="w-full py-2 bg-rose-950/20 border border-rose-900/30 hover:border-rose-700 text-rose-400 rounded-lg text-[10px] uppercase tracking-wider font-bold transition mt-2"
                        >
                          Delete Building
                        </button>

                        <div className="pt-2 border-t border-slate-800">
                          <TripGenerationPreview devType={bldgType} quantity={bldgSize} />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {editorMode === "blockages" && (
              <div className="space-y-4">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 mb-2.5 uppercase tracking-widest font-mono">Disruption Scenario</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { value: 'none', label: 'No Disruption', emoji: '✅' },
                      { value: 'construction', label: 'Construction', emoji: '🚧' },
                      { value: 'festival', label: 'Festival', emoji: '🎪' },
                      { value: 'road_blockage', label: 'Road Blockage', emoji: '🚫' },
                      { value: 'road_extension', label: 'Road Extension', emoji: '🔨' },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        onClick={() => setDisruption(opt.value)}
                        className={`py-2 px-2 text-[10px] font-bold rounded-xl border transition-all flex items-center gap-2 ${
                          disruption === opt.value 
                            ? opt.value === 'none' 
                              ? 'bg-emerald-500/20 border-emerald-500 text-emerald-400 font-extrabold'
                              : 'bg-red-500/20 border-red-500 text-red-400 font-extrabold'
                            : 'bg-slate-950 border-slate-850 text-slate-500 hover:border-slate-700'
                        }`}
                      >
                        <span className="text-xs">{opt.emoji}</span> <span className="uppercase tracking-wider text-[9px]">{opt.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {disruption !== 'none' && selectedEdges.length === 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <div className="flex justify-between items-center mb-1">
                      <label className="text-[10px] font-bold text-red-300 uppercase tracking-widest font-mono">Affected Roads (Random)</label>
                      <span className="text-red-400 font-mono font-bold text-xs">{disruptionRoads} roads</span>
                    </div>
                    <input 
                      type="range" min="1" max="6" step="1" 
                      value={disruptionRoads} onChange={(e) => setDisruptionRoads(parseInt(e.target.value))}
                      className="w-full accent-red-500"
                    />
                  </div>
                )}

                {selectedEdges.length > 0 && (
                  <div className="p-4 bg-slate-950/60 border border-slate-900 rounded-xl text-center space-y-2">
                    <p className="text-xs text-rose-400 font-bold uppercase tracking-wider font-mono">Custom Blockages Active</p>
                    <p className="text-[10px] text-slate-500 uppercase font-mono tracking-wider">{selectedEdges.length} street segments blocked manually</p>
                    <button 
                      onClick={() => setSelectedEdges([])}
                      className="text-[10px] text-slate-400 hover:text-white underline transition font-mono uppercase tracking-wider block mx-auto font-bold"
                    >
                      Clear all custom blockages
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          </div>
          )}
        </div>
      </div>

      {/* Decorative Grid Background */}
      <div className="absolute inset-0 z-[1] opacity-20 pointer-events-none bg-[url('https://transparenttextures.com/patterns/cubes.png')]" />

    </div>
  );
}

function renderBuildingIcon(type: string, cell: any, step: number, proposed: boolean) {
  const scale = step > 45 ? 1.0 : 0.8;
  const centerOffset = 10 * scale;
  const color = proposed ? "#f59e0b" : "#3b82f6";
  const fillCol = proposed ? "rgba(245, 158, 11, 0.2)" : "rgba(59, 130, 246, 0.2)";

  return (
    <g className="pointer-events-none" transform={`translate(${cell.x + cell.w / 2 - centerOffset}, ${cell.y + cell.h / 2 - centerOffset}) scale(${scale})`}>
      {type === "hospital" && (
        <>
          <circle cx="10" cy="10" r="9" fill={fillCol} stroke={color} strokeWidth="1.5" />
          <path d="M10,5 L10,15 M5,10 L15,10" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
      {type === "shopping_center" && (
        <>
          <rect x="2" y="6" width="16" height="11" rx="1.5" fill={fillCol} stroke={color} strokeWidth="1.5" />
          <path d="M1,6 L19,6 M4,6 L6,2 L14,2 L16,6 M7,11 L13,11" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {type === "multifamily" && (
        <>
          <rect x="4" y="2" width="12" height="16" rx="1.5" fill={fillCol} stroke={color} strokeWidth="1.5" />
          <path d="M7,5 L9,5 M11,5 L13,5 M7,9 L9,9 M11,9 L13,9 M7,13 L9,13 M11,13 L13,13" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {type === "office" && (
        <>
          <rect x="3" y="5" width="14" height="13" rx="1.5" fill={fillCol} stroke={color} strokeWidth="1.5" />
          <path d="M7,5 L7,2 L13,2 L13,5 M3,10 L17,10 M10,10 L10,14" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {type === "elementary_school" && (
        <>
          <path d="M10,2 L18,7 L18,17 L2,17 L2,7 Z" fill={fillCol} stroke={color} strokeWidth="1.5" />
          <rect x="7" y="11" width="6" height="6" rx="1" fill="#ffffff" />
          <circle cx="10" cy="5.5" r="1.5" fill="#ffffff" />
        </>
      )}
    </g>
  );
}

function getBuildingIcon(type: string, className?: string) {
  const cls = className || "w-4 h-4";
  switch (type) {
    case "hospital": return <Activity className={`${cls} text-rose-400`} />;
    case "shopping_center": return <Store className={`${cls} text-amber-400`} />;
    case "multifamily": return <Building2 className={`${cls} text-emerald-400`} />;
    case "office": return <Briefcase className={`${cls} text-sky-400`} />;
    case "elementary_school": return <GraduationCap className={`${cls} text-violet-400`} />;
    default: return <Grid className={cls} />;
  }
}

function InteractiveGridPicker({ 
  gridSize, 
  selectedEdges, 
  onToggleEdge,
  editorMode,
  buildings,
  selectedCell,
  onSelectCell
}: { 
  gridSize: number; 
  selectedEdges: string[]; 
  onToggleEdge: (edgeId: string) => void;
  editorMode: "blockages" | "buildings";
  buildings: any[];
  selectedCell: string | null;
  onSelectCell: (cellId: string | null) => void;
}) {
  const size = Math.min(gridSize, 7);
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const width = 240;
  const height = 240;
  const padding = 20;
  const step = (width - 2 * padding) / (size - 1);

  // Generate all horizontal and vertical edge segments
  const segments: Array<{ id: string; altId: string; x1: number; y1: number; x2: number; y2: number }> = [];
  // Generate all cells
  const cells: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];

  for (let r = 0; r < size; r++) {
    const sumoY = size - 1 - r; // Invert Y axis to match SUMO Cartesian grid
    for (let c = 0; c < size; c++) {
      const nodeName = `${LETTERS[c]}${sumoY}`;
      
      // Horizontal edge to right neighbor
      if (c < size - 1) {
        const rightNode = `${LETTERS[c+1]}${sumoY}`;
        segments.push({
          id: `${nodeName}${rightNode}`,
          altId: `${rightNode}${nodeName}`,
          x1: padding + c * step,
          y1: padding + r * step,
          x2: padding + (c + 1) * step,
          y2: padding + r * step,
        });
      }

      // Vertical edge to bottom neighbor in SVG (which is sumoY - 1 in SUMO)
      if (r < size - 1) {
        const bottomNode = `${LETTERS[c]}${sumoY - 1}`;
        segments.push({
          id: `${nodeName}${bottomNode}`,
          altId: `${bottomNode}${nodeName}`,
          x1: padding + c * step,
          y1: padding + r * step,
          x2: padding + c * step,
          y2: padding + (r + 1) * step,
        });
      }

      // Cell block (between grid intersections)
      if (c < size - 1 && r < size - 1) {
        const cellId = `${LETTERS[c]}${sumoY - 1}`;
        cells.push({
          id: cellId,
          x: padding + c * step,
          y: padding + r * step,
          w: step,
          h: step
        });
      }
    }
  }

  // Helper to find building in a cell
  const getBuilding = (cellId: string) => {
    return buildings.find(b => b.cell === cellId && b.enabled);
  };

  return (
    <svg width={width} height={height} className="select-none">
      {/* Render Cells */}
      {cells.map((cell) => {
        const bldg = getBuilding(cell.id);
        const isSelected = selectedCell === cell.id;
        
        let fillColor = "transparent";
        let strokeColor = "rgba(51, 65, 85, 0.3)"; // slate-700
        
        if (bldg) {
          if (bldg.proposed) {
            fillColor = "rgba(245, 158, 11, 0.25)"; // orange/gold for proposed
            strokeColor = "rgba(245, 158, 11, 0.6)";
          } else {
            fillColor = "rgba(59, 130, 246, 0.15)"; // blue for existing
            strokeColor = "rgba(59, 130, 246, 0.4)";
          }
        }
        
        if (isSelected) {
          strokeColor = "#3b82f6"; // bright focus border
        }

        return (
          <g key={cell.id} onClick={() => editorMode === "buildings" && onSelectCell(isSelected ? null : cell.id)}>
            <rect
              x={cell.x + 3}
              y={cell.y + 3}
              width={cell.w - 6}
              height={cell.h - 6}
              fill={fillColor}
              stroke={strokeColor}
              strokeWidth={isSelected ? 2 : 1}
              rx={4}
              className={`transition-all duration-200 ${
                editorMode === "buildings" ? "cursor-pointer hover:fill-slate-800/40 hover:stroke-slate-500" : ""
              }`}
            />
            {bldg && renderBuildingIcon(bldg.land_use, cell, step, bldg.proposed)}
          </g>
        );
      })}

      {/* Render Grid Segments */}
      {segments.map((seg) => {
        const isSelected = selectedEdges.includes(seg.id) || selectedEdges.includes(seg.altId);
        return (
          <g key={seg.id} onClick={() => editorMode === "blockages" && onToggleEdge(seg.id)}>
            <line
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke="transparent"
              strokeWidth={14}
              className={editorMode === "blockages" ? "cursor-pointer" : "pointer-events-none"}
            />
            <line
              x1={seg.x1}
              y1={seg.y1}
              x2={seg.x2}
              y2={seg.y2}
              stroke={isSelected ? "#ef4444" : "#3b82f6"}
              strokeWidth={isSelected ? 6 : 3}
              className={`transition-all duration-200 ${
                editorMode === "blockages" ? "hover:stroke-yellow-400 cursor-pointer" : ""
              }`}
            />
          </g>
        );
      })}

      {/* Render Intersection Nodes */}
      {Array.from({ length: size }).map((_, r) =>
        Array.from({ length: size }).map((_, c) => (
          <circle
            key={`node-${r}-${c}`}
            cx={padding + c * step}
            cy={padding + r * step}
            r={4}
            fill="#94a3b8"
            className="pointer-events-none"
          />
        ))
      )}
    </svg>
  );
}
