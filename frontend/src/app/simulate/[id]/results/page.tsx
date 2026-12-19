"use client";

import React, { useState, useEffect, useRef } from "react";
import { useSearchParams, useRouter, useParams } from "next/navigation";
import dynamic from "next/dynamic";
import axios from "axios";
import {
  ArrowLeft, Car, RefreshCw, BarChart2, FileText,
  Clock, TrendingDown, Gauge, Users, Activity, Zap, Loader2,
} from "lucide-react";
import Link from "next/link";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001";
const EMPTY_OBJ: Record<string, any> = {};
const EMPTY_ARR: any[] = [];

import SimulationExplanation from "@/components/SimulationExplanation";
import BengaluruReport, { type BengaluruDemo } from "@/components/BengaluruReport";

const PlaybackMap = dynamic(() => import("@/components/PlaybackMap"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[550px] bg-slate-900 rounded-2xl flex items-center justify-center text-slate-400 font-mono text-sm">
      ⏳ Loading 3D WebGL Vehicle Trajectory Visualiser...
    </div>
  ),
});

const BlueprintReplay = dynamic(() => import("@/components/BlueprintReplay"), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[550px] bg-slate-900 rounded-2xl flex items-center justify-center text-slate-400 font-mono text-sm">
      ⏳ Loading 2D Width-Aware Blueprint Replay...
    </div>
  ),
});

export default function ResultsPage() {
  const searchParams = useSearchParams();
  const paramsRoute = useParams<{ id?: string }>();
  const router = useRouter();
  const [resultsData, setResultsData] = useState<any>(null);
  const [loadingJob, setLoadingJob] = useState(true);
  const [jobError, setJobError] = useState("");
  const [replayData, setReplayData] = useState<any>(null);
  const [replayError, setReplayError] = useState("");
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [showOptimized, setShowOptimized] = useState(true);
  const [replayMode, setReplayMode] = useState<"blueprint" | "3d">("blueprint");
  const [juncFilter, setJuncFilter] = useState<"all" | "traffic_light" | "unsignalized">("all");
  const [focusedJunction, setFocusedJunction] = useState<{ id: string; name: string; lat: number; lng: number; kind?: string } | null>(null);
  const [pinMap, setPinMap] = useState(true);
  const replayRef = useRef<HTMLDivElement | null>(null);

  const handleFocusJunction = (j: { id: string; name: string; lat?: number | null; lng?: number | null; kind?: string }) => {
    if (j.lat == null || j.lng == null) return;
    setFocusedJunction((prev) => (prev?.id === j.id ? null : { id: j.id, name: j.name, lat: j.lat!, lng: j.lng!, kind: j.kind }));
    setReplayMode("blueprint");
    if (!pinMap) {
      replayRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  useEffect(() => {
    const jobId = paramsRoute?.id;
    const request = new AbortController();
    setLoadingJob(true);
    setJobError("");
    setResultsData(null);
    setReplayData(null);
    setReplayError("");
    const jobUrl = `${API_URL}/api/simulation-jobs/${jobId}`;
    async function loadResult() {
      const options = { timeout: 30000, signal: request.signal };
      while (!request.signal.aborted) {
        const { data: job } = await axios.get(jobUrl, options);
        if (job.status === "failed") throw new Error(job.error || "Simulation failed");
        if (job.status === "completed") {
          const { data } = await axios.get(`${jobUrl}/result`, options);
          setResultsData(data);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    loadResult()
      .catch((error: unknown) => {
        if (!request.signal.aborted) setJobError(error instanceof Error ? error.message : "Could not load simulation");
      })
      .finally(() => {
        if (!request.signal.aborted) setLoadingJob(false);
      });
    return () => request.abort();
  }, [paramsRoute?.id]);

  async function loadReplay() {
    setLoadingReplay(true);
    setReplayError("");
    try {
      const { data } = await axios.get(
        `${API_URL}/api/simulation-jobs/${paramsRoute?.id}/replay`, { timeout: 120000 },
      );
      setReplayData(data);
    } catch {
      setReplayError("Replay could not be loaded. Try again.");
    } finally {
      setLoadingReplay(false);
    }
  }

  // Backend response fields
  const bd               = resultsData?.baseline_duration        ?? 0;
  const od               = resultsData?.intelligent_duration      ?? 0;
  const btl              = resultsData?.baseline_delay            ?? 0;
  const otl              = resultsData?.intelligent_delay         ?? 0;
  const baselineSpeed    = resultsData?.baseline_average_speed    ?? 0;
  const optimizedSpeed   = resultsData?.intelligent_average_speed ?? 0;
  const queueReduction   = resultsData?.queue_reduction_pct       ?? 0;
  const delayReduction   = resultsData?.delay_reduction_pct       ?? 0;
  const waitingReduction = resultsData?.waiting_reduction_pct     ?? 0;
  const stopsReduction   = resultsData?.stops_reduction_pct       ?? 0;
  const throughputChange = resultsData?.throughput_change_pct     ?? 0;
  const veh              = resultsData?.vehicles                  ?? 0;
  const ecoMetrics       = resultsData?.eco_metrics               ?? {};
  const aiReport         = resultsData?.ai_report                 ?? "";
  const iteDemand: any[] = resultsData?.ite_demand                ?? [];

  const timeSaved   = Math.max(0, bd - od);
  const speedChange = baselineSpeed > 0
    ? ((optimizedSpeed - baselineSpeed) / baselineSpeed * 100)
    : 0;

  const mapCenter = resultsData?.map_center;
  const slat = parseFloat(searchParams.get("slat") || "0") || mapCenter?.[0] || 0;
  const slng = parseFloat(searchParams.get("slng") || "0") || mapCenter?.[1] || 0;
  const elat = parseFloat(searchParams.get("elat") || "0") || mapCenter?.[0] || 0;
  const elng = parseFloat(searchParams.get("elng") || "0") || mapCenter?.[1] || 0;

  const baselineTrajectories  = replayData?.baseline_trajectories                                    ?? EMPTY_OBJ;
  const optimizedTrajectories = replayData?.optimized_trajectories ?? replayData?.intelligent_trajectories ?? EMPTY_OBJ;
  const baselineStepStats     = replayData?.baseline_step_stats                                      ?? EMPTY_ARR;
  const intelligentStepStats  = replayData?.intelligent_step_stats                                   ?? EMPTY_ARR;
  const baselineSignalStates  = replayData?.baseline_signal_states                                   ?? EMPTY_OBJ;
  const intelligentSignalStates = replayData?.intelligent_signal_states                              ?? EMPTY_OBJ;
  const baselineRoute   = resultsData?.baseline_route   ?? EMPTY_ARR;
  const optimizedRoute  = resultsData?.optimized_route  ?? EMPTY_ARR;
  const gridGeometry        = resultsData?.grid_geometry         ?? EMPTY_ARR;
  const baselineOutlineGeometry = resultsData?.baseline_outline_geometry ?? EMPTY_ARR;
  const outlineGeometry     = resultsData?.outline_geometry      ?? EMPTY_ARR;
  const disruptedRoads      = resultsData?.disrupted_roads       ?? EMPTY_ARR;
  const intersectionNodes   = resultsData?.intersection_nodes    ?? EMPTY_OBJ;
  const losData             = resultsData?.los                   ?? resultsData?.los_data ?? EMPTY_OBJ;
  const targetRouteMetrics  = resultsData?.target_route_metrics  ?? EMPTY_OBJ;
  const roadModsApplied: any[] = resultsData?.road_modifications_applied ?? EMPTY_ARR;
  const abWidthCompare: boolean = Boolean(resultsData?.ab_width_compare);
  const selectedController: string = resultsData?.selected_controller ?? "max_pressure";
  const modelLeaderboard: any[] = resultsData?.model_leaderboard ?? EMPTY_ARR;
  const intersectionAnalytics: any[] = resultsData?.intersection_analytics ?? EMPTY_ARR;
  const benchmarkStatus = resultsData?.benchmark_status;
  const comparisons = resultsData?.scenario_comparisons ?? EMPTY_ARR;
  const constructionImpact: any = resultsData?.construction_impact ?? EMPTY_OBJ;
  const engineeringRecs: any[] = resultsData?.engineering_recommendations ?? EMPTY_ARR;
  const filteredIntersections = juncFilter === "all"
    ? intersectionAnalytics
    : intersectionAnalytics.filter((j: any) => j.kind === juncFilter);

  if (jobError) {
    return <main className="p-8 text-white"><p role="alert">{jobError}</p><Link href="/map">Back to map</Link></main>;
  }

  if (loadingJob) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center gap-3 font-mono text-sm">
        <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
        <span>Loading simulation results...</span>
      </div>
    );
  }

  const demo = resultsData?.demo as BengaluruDemo | undefined;
  const explanationPanel = paramsRoute?.id ? (
    <SimulationExplanation key={paramsRoute.id} jobUrl={`${API_URL}/api/simulation-jobs/${paramsRoute.id}`} />
  ) : null;
  if (demo) {
    return (
      <BengaluruReport demo={demo}>
        {explanationPanel}
        <section className="overflow-hidden rounded-xl border border-slate-700 bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <h2 className="font-semibold">Vehicle replay · seed {demo.seeds[0]}</h2>
              <p className="text-sm text-slate-400">Baseline and combined intervention</p>
            </div>
            {replayData ? (
              <div className="flex gap-2">
                <button type="button" aria-pressed={!showOptimized}
                  className="rounded-md border border-slate-600 px-3 py-2 text-sm aria-pressed:bg-cyan-800"
                  onClick={() => setShowOptimized(false)}>Baseline</button>
                <button type="button" aria-pressed={showOptimized}
                  className="rounded-md border border-slate-600 px-3 py-2 text-sm aria-pressed:bg-cyan-800"
                  onClick={() => setShowOptimized(true)}>Widening + signals</button>
              </div>
            ) : (
              <button type="button" disabled={loadingReplay} onClick={loadReplay}
                className="rounded-lg bg-cyan-700 px-4 py-2 text-sm font-semibold disabled:opacity-50">
                {loadingReplay ? "Loading replay…" : "Load vehicle replay"}
              </button>
            )}
            {replayError && <p role="alert" className="text-sm text-red-300">{replayError}</p>}
          </div>
          {replayData && (
            <BlueprintReplay
              baselineTrajectories={baselineTrajectories}
              optimizedTrajectories={optimizedTrajectories}
              baselineStepStats={baselineStepStats}
              intelligentStepStats={intelligentStepStats}
              baselineSignalStates={baselineSignalStates}
              intelligentSignalStates={intelligentSignalStates}
              baselineRoute={baselineRoute}
              optimizedRoute={optimizedRoute}
              baselineOutlineGeometry={baselineOutlineGeometry}
              outlineGeometry={outlineGeometry}
              disruptedRoads={disruptedRoads}
              intersectionNodes={intersectionNodes}
              modifiedEdgeIds={roadModsApplied.map((mod) => mod.edge_id)}
              showOptimized={showOptimized}
            />
          )}
        </section>
      </BengaluruReport>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans selection:bg-blue-600">

      {/* Header */}
      <header className="h-16 border-b border-slate-800 bg-slate-900/80 px-6 flex items-center justify-between sticky top-0 z-50 backdrop-blur-md">
        <div className="flex items-center gap-4">
          <Link href="/map" className="p-2 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-300 transition">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="font-bold text-lg text-white">🚦 traffic-labs — Intelligent Traffic Impact Assessment</h1>
            <p className="text-xs text-slate-400">Microscopic SUMO Simulation · Adaptive Signal Coordination · Network Performance Analysis</p>
          </div>
        </div>
        <button
          onClick={() => router.push("/map")}
          className="flex items-center gap-2 bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg text-sm font-semibold transition"
        >
          <RefreshCw className="w-4 h-4" /> Reconfigure Grid
        </button>
      </header>

      <main className="p-6 max-w-7xl mx-auto space-y-6">
        {explanationPanel}

        {resultsData?.baseline_completed_trips != null && (
          <p className="text-sm text-slate-300">
            Completed trips: {resultsData.baseline_completed_trips} → {resultsData.comparison_completed_trips}.
            Unfinished trips on the network: {resultsData.baseline_unfinished_trips ?? "—"} → {resultsData.comparison_unfinished_trips ?? "—"}.
            Matched trips for time loss: {resultsData.matched_trips}. Seed: {resultsData.seed}.
          </p>
        )}
        {/* === SUMO Network Performance Audit Banner === */}
        <div className="bg-gradient-to-br from-slate-900 to-slate-800 border border-slate-700 p-6 rounded-2xl shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2 text-xs uppercase tracking-wider font-bold text-blue-400">
              <Activity className="w-4 h-4" /> SUMO Network Performance Audit
            </div>
            <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-mono font-bold uppercase">
              Active Model: {selectedController}
            </span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Stat label="Baseline Avg Travel Time" value={bd > 0 ? `${bd.toFixed(1)}s` : "—"} />
            <Stat label="Optimised Avg Travel Time" value={od > 0 ? `${od.toFixed(1)}s` : "—"} highlight />
            <Stat label="Baseline Avg Time Loss" value={btl > 0 ? `${btl.toFixed(1)}s` : "—"} />
            <Stat label="Optimised Avg Time Loss" value={otl > 0 ? `${otl.toFixed(1)}s` : "—"} highlight />
            <Stat label="Baseline Avg Speed" value={baselineSpeed > 0 ? `${baselineSpeed.toFixed(2)} m/s` : "—"} />
            <Stat label="Optimised Avg Speed" value={optimizedSpeed > 0 ? `${optimizedSpeed.toFixed(2)} m/s` : "—"} highlight />
            <Stat label="Vehicles Completed" value={veh > 0 ? veh.toString() : "—"} />
            <Stat
              label="Throughput Change"
              value={throughputChange !== 0 ? `${throughputChange > 0 ? "+" : ""}${throughputChange.toFixed(1)}%` : "—"}
              highlight={throughputChange > 0}
            />
          </div>
        </div>

        {/* === Simulation Screening Grades & Engineering Impact Banner === */}
        {(losData?.baseline || targetRouteMetrics?.route_name || roadModsApplied.length > 0 || disruptedRoads.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* HCM LOS Conversion */}
            {losData?.baseline && (
              <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-lg flex flex-col justify-between">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 mb-2">
                  Simulation Screening Grades
                </div>
                <div className="flex items-center gap-3">
                  <div className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-center">
                    <div className="text-[10px] text-slate-500 uppercase">Baseline</div>
                    <div className="text-lg font-black text-amber-400">{losData.baseline.grade}</div>
                    <div className="text-[10px] text-slate-400">{losData.baseline.delay_sec}s delay</div>
                  </div>
                  <span className="text-slate-500 font-bold text-lg">→</span>
                  <div className="px-3 py-2 rounded-xl bg-emerald-950/40 border border-emerald-700/50 text-center">
                    <div className="text-[10px] text-emerald-400 uppercase">Optimised</div>
                    <div className="text-lg font-black text-emerald-300">{losData.intelligent?.grade || "—"}</div>
                    <div className="text-[10px] text-emerald-200/80">{losData.intelligent?.delay_sec ?? "—"}s delay</div>
                  </div>
                </div>
                <div className="text-[11px] text-slate-400 mt-2">
                  {losData.basis || "Grades are based on simulated trip time loss."}
                </div>
              </div>
            )}

            {/* Your Drawn Route Comparison */}
            {targetRouteMetrics?.route_name && (
              <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-lg flex flex-col justify-between">
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-400 mb-1">
                  Your Drawn Route ({Math.round(targetRouteMetrics.distance_m || 0)}m)
                </div>
                <div className="text-xs font-semibold text-white truncate mb-2">{targetRouteMetrics.route_name}</div>
                <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-2.5">
                    <div className="text-[10px] text-slate-500">Baseline</div>
                    <div className="text-base font-black text-white">{targetRouteMetrics.baseline_time_s}s</div>
                    <div className="text-[10px] text-amber-400">{targetRouteMetrics.baseline_delay_s}s delay</div>
                  </div>
                  <div className="bg-blue-950/30 border border-blue-700/50 rounded-xl p-2.5">
                    <div className="text-[10px] text-blue-300">Optimised</div>
                    <div className="text-base font-black text-emerald-400">{targetRouteMetrics.optimised_time_s}s</div>
                    <div className="text-[10px] text-emerald-300">{targetRouteMetrics.optimised_delay_s}s delay</div>
                  </div>
                </div>
              </div>
            )}

            {/* Applied Road Width & Closure Edits */}
            {(roadModsApplied.length > 0 || disruptedRoads.length > 0) && (
              <div className="bg-slate-900 border border-slate-800 p-5 rounded-2xl shadow-lg flex flex-col justify-between">
                <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-400 mb-2">
                  2D Blueprint Edits Applied {abWidthCompare ? "(A/B Width Test)" : ""}
                </div>
                <div className="space-y-1.5 max-h-24 overflow-y-auto text-xs font-mono">
                  {roadModsApplied.map((m: any) => (
                    <div key={m.edge_id} className="text-slate-200">
                      <span className="font-bold text-white">{m.name}:</span>{" "}
                      <span className="text-slate-400">{m.orig_lanes}L ({m.orig_width_m}m)</span> →{" "}
                      <span className="text-emerald-400 font-bold">{m.new_lanes}L ({m.new_width_m}m)</span>
                    </div>
                  ))}
                  {disruptedRoads.length > 0 && (
                    <div className="text-rose-400 font-bold">
                      {disruptedRoads.length} road segment(s) closed / rerouted
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* === Sticky Pinned Map & Playback Controls === */}
        <div
          ref={replayRef}
          className={
            pinMap
              ? "sticky top-16 z-30 bg-slate-950/95 backdrop-blur-md pt-1 pb-3 -mx-2 px-2 space-y-2.5 border-b border-slate-800/70"
              : "space-y-3"
          }
        >
        {/* === Playback Mode Toggle === */}
        <div className="flex flex-wrap justify-between items-center gap-3 bg-slate-900 px-4 py-2.5 rounded-xl border border-slate-800">
          <div className="flex items-center gap-3">
            <BarChart2 className="text-blue-400 w-5 h-5" />
            <div>
              <span className="font-bold text-sm">Replay Mode: </span>
              <span className="text-slate-400 text-xs sm:text-sm">
                {showOptimized ? "Comparison" : "Fixed-Time Baseline"}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPinMap((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                pinMap
                  ? "bg-cyan-950/80 border-cyan-600/60 text-cyan-200"
                  : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
              }`}
              title="Keep map visible while scrolling"
            >
              {pinMap ? "📌 Map Pinned" : "Pin Map"}
            </button>
            <div className="flex gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
              <button
                onClick={() => setReplayMode("blueprint")}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${replayMode === "blueprint" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"}`}
              >
                📐 2D Blueprint
              </button>
              <button
                onClick={() => setReplayMode("3d")}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${replayMode === "3d" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"}`}
              >
                🗺️ 3D City Map
              </button>
            </div>
            <div className="flex gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
              <button
                onClick={() => setShowOptimized(false)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${!showOptimized ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"}`}
              >
                Baseline
              </button>
              <button
                onClick={() => setShowOptimized(true)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold transition ${showOptimized ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"}`}
              >
                Optimised
              </button>
            </div>
          </div>
        </div>

        {/* === 2D Blueprint or 3D DeckGL Replay === */}
        <div className="rounded-2xl overflow-hidden border border-slate-800 shadow-2xl bg-slate-900">
          {!replayData ? (
            <div className="p-6">
              <button type="button" disabled={loadingReplay} onClick={loadReplay}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold disabled:opacity-50">
                {loadingReplay ? "Loading replay…" : "Load vehicle replay"}
              </button>
              {replayError && <p role="alert" className="mt-2 text-sm text-red-300">{replayError}</p>}
            </div>
          ) : replayMode === "blueprint" && outlineGeometry.length > 0 ? (
            <BlueprintReplay
              baselineTrajectories={baselineTrajectories}
              optimizedTrajectories={optimizedTrajectories}
              baselineStepStats={baselineStepStats}
              intelligentStepStats={intelligentStepStats}
              baselineSignalStates={baselineSignalStates}
              intelligentSignalStates={intelligentSignalStates}
              baselineRoute={baselineRoute}
              optimizedRoute={optimizedRoute}
              baselineOutlineGeometry={baselineOutlineGeometry}
              outlineGeometry={outlineGeometry}
              disruptedRoads={disruptedRoads}
              intersectionNodes={intersectionNodes}
              modifiedEdgeIds={roadModsApplied.map((m: any) => m.edge_id)}
              showOptimized={showOptimized}
              focusedJunction={focusedJunction}
              onClearFocus={() => setFocusedJunction(null)}
            />
          ) : (
            <PlaybackMap
              baselineTrajectories={baselineTrajectories}
              optimizedTrajectories={optimizedTrajectories}
              baselineRoute={baselineRoute}
              optimizedRoute={optimizedRoute}
              gridGeometry={gridGeometry}
              outlineGeometry={outlineGeometry}
              disruptedRoads={disruptedRoads}
              intersectionNodes={intersectionNodes}
              showOptimized={showOptimized}
              startPoint={[slat || 0, slng || 0]}
              endPoint={[elat || 0, elng || 0]}
            />
          )}
        </div>
        </div>

        {/* === KPI Cards === */}
        {/* === KPI Cards === */}
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <Card
            icon={<Clock className="text-blue-400" />}
            title="Travel Time Saved"
            value={timeSaved > 0 ? `${timeSaved.toFixed(1)}s` : (bd > 0 ? "0.0s" : "—")}
            sub={timeSaved > 0 ? "per vehicle avg" : (od > bd && bd > 0 ? `Baseline faster (+${(od - bd).toFixed(1)}s)` : "No improvement")}
            highlight={timeSaved > 0}
          />
          <Card
            icon={<TrendingDown className="text-emerald-400" />}
            title={delayReduction < 0 ? "Time Loss Increase" : "Time Loss Reduction"}
            value={delayReduction !== 0 ? `${delayReduction > 0 ? "-" : "+"}${Math.abs(delayReduction).toFixed(1)}%` : (bd > 0 ? "0.0%" : "—")}
            sub="SUMO timeLoss metric"
            highlight={delayReduction > 0}
          />
          <Card
            icon={<Activity className="text-yellow-400" />}
            title={queueReduction < 0 ? "Queue Increase" : "Queue Reduction"}
            value={queueReduction !== 0 ? `${queueReduction > 0 ? "-" : "+"}${Math.abs(queueReduction).toFixed(1)}%` : (bd > 0 ? "0.0%" : "—")}
            sub="Avg vehicles waiting"
            highlight={queueReduction > 0}
          />
          <Card
            icon={<Zap className="text-purple-400" />}
            title={waitingReduction < 0 ? "Waiting Time Increase" : "Waiting Time Reduction"}
            value={waitingReduction !== 0 ? `${waitingReduction > 0 ? "-" : "+"}${Math.abs(waitingReduction).toFixed(1)}%` : (bd > 0 ? "0.0%" : "—")}
            sub="Mean wait per completed trip"
            highlight={waitingReduction > 0}
          />
          <Card
            icon={<Users className="text-orange-400" />}
            title={stopsReduction < 0 ? "Stops Increase" : "Stops Reduction"}
            value={stopsReduction !== 0 ? `${stopsReduction > 0 ? "-" : "+"}${Math.abs(stopsReduction).toFixed(1)}%` : (bd > 0 ? "0.0%" : "—")}
            sub="Vehicle stop events"
            highlight={stopsReduction > 0}
          />
          <Card
            icon={<Gauge className="text-cyan-400" />}
            title="Speed Change"
            value={speedChange !== 0 ? `${speedChange > 0 ? "+" : ""}${speedChange.toFixed(1)}%` : (bd > 0 ? "0.0%" : "—")}
            sub={`${baselineSpeed.toFixed(2)} → ${optimizedSpeed.toFixed(2)} m/s`}
            highlight={speedChange > 0}
          />
        </div>

        {/* === Emissions & Sustainability === */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-emerald-950/30 border border-slate-800 p-6 rounded-2xl shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="text-xs uppercase tracking-wider font-bold text-emerald-400 flex items-center gap-2">
              <Zap className="w-4 h-4" /> Estimated Fuel and CO₂ Savings
            </div>
            <span className="text-xs text-slate-400">Estimated from matched trip time loss and a fixed idle fuel rate</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-slate-950/80 border border-slate-800/80 p-4 rounded-xl">
              <div className="text-[11px] text-slate-400 uppercase tracking-wider">Fuel Consumption Saved</div>
              <div className="text-2xl font-black text-emerald-400 mt-1">
                {ecoMetrics?.fuel_saved_litres !== undefined ? `${ecoMetrics.fuel_saved_litres} L` : `${Math.max(0, ((btl - otl) * 0.00035)).toFixed(2)} L`}
              </div>
              <div className="text-xs text-slate-500 mt-1">Based on ~0.00035 L/s idle fuel consumption rate</div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800/80 p-4 rounded-xl">
              <div className="text-[11px] text-slate-400 uppercase tracking-wider">CO₂ Emissions Abated</div>
              <div className="text-2xl font-black text-emerald-400 mt-1">
                {ecoMetrics?.co2_saved_kg !== undefined ? `${ecoMetrics.co2_saved_kg} kg` : `${Math.max(0, ((btl - otl) * 0.00035 * 2.31)).toFixed(2)} kg`}
              </div>
              <div className="text-xs text-slate-500 mt-1">2.31 kg CO₂ / litre fuel equivalent</div>
            </div>
            <div className="bg-slate-950/80 border border-slate-800/80 p-4 rounded-xl">
              <div className="text-[11px] text-slate-400 uppercase tracking-wider">Idle Emissions Cut</div>
              <div className="text-2xl font-black text-emerald-400 mt-1">
                {delayReduction > 0 ? `-${delayReduction.toFixed(1)}%` : "0.0%"}
              </div>
              <div className="text-xs text-slate-500 mt-1">Matched-trip time-loss reduction</div>
            </div>
          </div>
        </div>

        {/* === ITE Demand (shown only if buildings were added) === */}
        {iteDemand.length > 0 && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-xl">
            <div className="flex items-center gap-2 text-yellow-400 font-bold text-sm uppercase tracking-wider mb-4">
              <Car className="w-5 h-5" /> ITE Trip Generation — Proposed Development Impact
            </div>
            <div className="space-y-3">
              {iteDemand.map((item: any, i: number) => (
                <div key={i} className="grid grid-cols-4 gap-4 bg-slate-950 border border-slate-800 p-4 rounded-xl">
                  <div>
                    <div className="text-xs text-slate-400 uppercase mb-1">Land Use</div>
                    <div className="font-bold text-white flex items-center gap-2">
                      <span>{item.land_use} (ITE {item.ite_code})</span>
                      <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider ${
                        item.proposed 
                          ? "bg-amber-500/10 text-amber-400 border border-amber-500/20" 
                          : "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                      }`}>
                        {item.proposed ? "Proposed" : "Existing"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">{item.size} {item.unit}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xs text-slate-400 uppercase mb-1">Peak</div>
                    <div className="text-xl font-black text-white">{item.peak}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xs text-slate-400 uppercase mb-1">Total Trips</div>
                    <div className="text-xl font-black text-white">{item.total_trips}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-xs text-slate-400 uppercase mb-1">In / Out</div>
                    <div className="text-xl font-black text-white">{item.incoming} / {item.outgoing}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* === AI Model Comparison Leaderboard (when Auto-Benchmark ran) === */}
        {modelLeaderboard.length > 1 && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="text-xs uppercase tracking-wider font-bold text-cyan-400 flex items-center gap-2">
                <Zap className="w-4 h-4" /> AI Model Selection Leaderboard (Auto-Benchmarked on This Area)
              </div>
              <span className="text-xs font-mono text-cyan-300 font-bold">
                {benchmarkStatus === "insufficient_data" ? "Insufficient completed trips" :
                 benchmarkStatus === "baseline_retained" ? "Fixed-time baseline retained" :
                 `Selected: ${selectedController.toUpperCase()}`}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {modelLeaderboard.map((m: any, idx: number) => {
                const isBest = benchmarkStatus === "selected" && m.controller === selectedController;
                return (
                  <div
                    key={m.controller}
                    className={`p-4 rounded-xl border ${
                      isBest
                        ? "bg-emerald-950/30 border-emerald-500/60"
                        : "bg-slate-950 border-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-white">#{idx + 1} {m.label}</span>
                      {isBest && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase">
                          BEST
                        </span>
                      )}
                    </div>
                    <div className="space-y-1 text-xs font-mono text-slate-300">
                      <div>Matched time loss: <strong className="text-white">{m.average_delay == null ? "—" : `${m.average_delay}s`}</strong></div>
                      <div>Completed trips: <strong>{m.vehicles_completed}</strong></div>
                      {m.status === "fewer_completions" && <div className="text-amber-300">Fewer trips than baseline</div>}
                      <div>Travel: <strong className="text-white">{m.average_duration == null ? "—" : `${m.average_duration}s`}</strong></div>
                      <div>Speed: <strong className="text-cyan-400">{m.average_speed} m/s</strong></div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {comparisons.length > 0 && (
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h2 className="mb-3 font-bold">Scenario comparisons</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr><th>Change tested</th><th>Time loss (s)</th><th>Completed trips</th><th>Matched trips</th></tr></thead>
                <tbody>{comparisons.map((row: any) => (
                  <tr key={row.label} className="border-t border-slate-800">
                    <td className="py-2">{row.label}</td>
                    <td>{row.reference_delay == null ? "Insufficient data" : `${row.reference_delay} → ${row.alternative_delay}`}</td>
                    <td>{row.reference_completed} → {row.alternative_completed}</td>
                    <td>{row.matched_trips}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}

        {/* === Construction Impact + AI Civil-Engineering Action Plan === */}
        {(constructionImpact?.added_peak_trips > 0 || engineeringRecs.length > 0) && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs uppercase tracking-wider font-bold text-amber-400 flex items-center gap-2">
                <FileText className="w-4 h-4" /> Construction Traffic Impact &amp; AI Civil-Engineering Plan
              </div>
              {constructionImpact?.added_peak_trips > 0 && (
                <div className="px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-mono font-bold">
                  +{constructionImpact.added_peak_trips} Peak Trips ({constructionImpact.simulated_proposed_trips} within simulation demand window)
                </div>
              )}
            </div>

            {engineeringRecs.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {engineeringRecs.map((rec: any, idx: number) => {
                  const canFocus = Boolean(rec.junction_id && rec.lat != null && rec.lng != null);
                  const isFocused = focusedJunction?.id === rec.junction_id;
                  return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canFocus}
                    onClick={() => canFocus && handleFocusJunction({ id: rec.junction_id, name: rec.location, lat: rec.lat, lng: rec.lng, kind: rec.category === "new_signal" ? "unsignalized" : undefined })}
                    className={`text-left bg-slate-950 border p-4 rounded-xl space-y-1.5 transition ${
                      isFocused
                        ? "border-cyan-400 ring-1 ring-cyan-400/50"
                        : canFocus
                        ? "border-slate-800 hover:border-cyan-500/60 cursor-pointer"
                        : "border-slate-800 cursor-default"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-white">{rec.action}</span>
                      <span className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                        rec.priority === "HIGH"
                          ? "bg-rose-500/20 text-rose-300 border border-rose-500/30"
                          : rec.priority === "MEDIUM"
                          ? "bg-amber-500/20 text-amber-300 border border-amber-500/30"
                          : "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                      }`}>
                        {rec.priority}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-cyan-300 truncate flex items-center justify-between gap-2">
                      <span className="truncate">@ {rec.location}</span>
                      {canFocus && (
                        <span className="text-[10px] text-cyan-400 shrink-0">
                          {isFocused ? "Focused ✓" : "Click to spotlight →"}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">{rec.evidence}</div>
                    <div className="text-xs text-slate-300 pt-1">{rec.reason}</div>
                  </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* === All Intersections & Unsignalized Bottlenecks Table === */}
        {intersectionAnalytics.length > 0 && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs uppercase tracking-wider font-bold text-blue-400 flex items-center gap-2">
                  <Gauge className="w-4 h-4" /> Intersection &amp; Bottleneck Stop-Time Audit ({filteredIntersections.length})
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Per-junction average stopped time, speed, and peak queue across both Traffic Lights and Unsignalized Junctions.
                </p>
              </div>
              <div className="flex gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-xs font-bold">
                {(["all", "traffic_light", "unsignalized"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setJuncFilter(f)}
                    className={`px-2.5 py-1 rounded-md transition ${
                      juncFilter === f ? "bg-blue-600 text-white" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {f === "all" ? "All" : f === "traffic_light" ? "Traffic Lights" : "Unsignalized"}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-800 rounded-xl">
              <table className="w-full text-left text-xs font-mono">
                <thead className="bg-slate-950 text-slate-400 uppercase text-[10px] sticky top-0">
                  <tr>
                    <th className="px-3 py-2.5">Intersection / Road</th>
                    <th className="px-3 py-2.5">Control</th>
                    <th className="px-3 py-2.5 text-right">Base Stop</th>
                    <th className="px-3 py-2.5 text-right">Opt Stop</th>
                    <th className="px-3 py-2.5 text-right">Speed (B → O)</th>
                    <th className="px-3 py-2.5 text-right">Peak Q</th>
                    <th className="px-3 py-2.5 text-center">Stopped-wait grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 bg-slate-950/40">
                  {filteredIntersections.map((j: any) => {
                    const improved = j.opt_wait_s < j.base_wait_s - 0.5;
                    const isFocused = focusedJunction?.id === j.id;
                    return (
                      <tr
                        key={j.id}
                        onClick={() => handleFocusJunction(j)}
                        className={`cursor-pointer transition ${
                          isFocused ? "bg-cyan-950/60" : "hover:bg-slate-900/60"
                        }`}
                      >
                        <td className="px-3 py-2 text-slate-200 max-w-[240px] truncate" title={`Click to spotlight ${j.name}`}>
                          <span className={isFocused ? "text-cyan-300 font-bold" : ""}>{j.name}</span>
                        </td>
                        <td className="px-3 py-2">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                            j.kind === "traffic_light"
                              ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                              : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                          }`}>
                            {j.kind === "traffic_light" ? "Signal" : "No Signal"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right text-slate-400">{j.base_wait_s}s</td>
                        <td className={`px-3 py-2 text-right font-bold ${improved ? "text-emerald-400" : "text-white"}`}>
                          {j.opt_wait_s}s
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300">
                          {j.base_speed_kmh} → <span className="text-cyan-400">{j.opt_speed_kmh}</span> km/h
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300">{j.opt_peak_queue} veh</td>
                        <td className="px-3 py-2 text-center">
                          <span className="text-slate-400">{j.base_los}</span> →{" "}
                          <span className="font-bold text-emerald-300">{j.opt_los}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* === AI Report === */}
        {aiReport && (
          <div className="bg-slate-900 border border-slate-800 p-6 rounded-2xl shadow-xl">
            <div className="flex items-center gap-2 text-purple-400 font-bold text-sm uppercase tracking-wider mb-4">
              <FileText className="w-5 h-5" /> Traffic Impact Advisory Report (AI Generated)
            </div>
            <div className="bg-slate-950 p-5 rounded-xl border border-slate-800/80 font-mono text-xs text-slate-300 whitespace-pre-wrap leading-relaxed max-h-96 overflow-y-auto">
              {aiReport}
            </div>
          </div>
        )}

      </main>
    </div>
  );
}

function Stat({ label, value, highlight = false }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="bg-slate-950 border border-slate-800 p-4 rounded-xl">
      <div className="text-xs text-slate-500 uppercase tracking-wider mb-1">{label}</div>
      <div className={`text-xl font-black ${highlight ? "text-emerald-400" : "text-white"}`}>{value}</div>
    </div>
  );
}

function Card({ icon, title, value, sub, highlight }: {
  icon: React.ReactNode; title: string; value: string; sub: string; highlight: boolean;
}) {
  return (
    <div className={`bg-slate-900 border p-5 rounded-xl flex flex-col gap-3 ${highlight ? "border-slate-700" : "border-slate-800 opacity-70"}`}>
      <div className="p-2 bg-slate-950 rounded-lg border border-slate-800 w-fit">{icon}</div>
      <div>
        <div className="text-xs text-slate-400 font-medium uppercase tracking-wider">{title}</div>
        <div className="text-2xl font-black text-white my-1">{value}</div>
        <div className="text-xs text-slate-500">{sub}</div>
      </div>
    </div>
  );
}
