"""API Route Handlers for Simulation Execution and Health Checks."""

import os
import shutil
import tempfile
import logging
import xml.etree.ElementTree as ET
from pathlib import Path
from threading import Lock
from typing import Any, List, Optional

import requests
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from api.schemas import SimulationRequest, SimulationResult
from standards.hcm_los import compare_los, get_los
from standards.eco_metrics import calculate_eco
from standards.ite_trips import (
    calculate_building_demand,
    create_building_trips,
    create_custom_route_trips,
)
from engine.network_builder import (
    generate_network,
    read_network,
    get_edges,
    generate_random_routes,
    generate_corridor_cross_traffic,
)
from engine.simulation_runner import run_simulation
from engine.city_scenarios import generate_city_network
from engine.osm_network import (
    extract_outline_geometry,
    ensure_osm_network,
    extract_network_preview,
    get_or_build_preview,
    read_cached_net,
    compute_shortest_route,
    apply_road_modifications,
    xy_to_latlon,
)
from agents.llm_advisor import (
    generate_ai_report,
    compute_construction_impact,
    build_engineering_recommendations,
)

from controllers.fixed_time import FixedTimeController
from controllers.max_pressure import MaxPressureController

logger = logging.getLogger(__name__)
router = APIRouter()
simulation_lock = Lock()


class OsmNetworkRequest(BaseModel):
    bbox: List[float]


class OsmRouteRequest(BaseModel):
    bbox: List[float]
    from_edge: str
    to_edge: str
    blocked_roads: List[str] = Field(default_factory=list)


@router.get("/api/osm/geocode")
def geocode_place(q: str = Query(..., min_length=2)):
    """Search real-world places via OpenStreetMap Nominatim."""
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": q, "format": "json", "limit": 5},
            headers={"User-Agent": "traffic-labs/1.0"},
            timeout=10,
        )
        if not resp.ok:
            raise HTTPException(502, "Geocoding service unavailable.")
        results = [
            {
                "display_name": item.get("display_name", ""),
                "lat": float(item["lat"]),
                "lng": float(item["lon"]),
            }
            for item in resp.json()
        ]
        return {"results": results}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, f"Geocoding error: {exc}") from exc


@router.post("/api/osm/network")
def get_osm_network(req: OsmNetworkRequest):
    """Fetch OpenStreetMap roads and traffic lights for a bounding box."""
    try:
        net_file = ensure_osm_network(req.bbox)
        preview = get_or_build_preview(net_file)
        if preview["edge_count"] == 0:
            raise ValueError("No drivable roads found in the selected region.")
        return preview
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to load OSM network")
        raise HTTPException(500, str(exc)) from exc


@router.post("/api/osm/route")
def preview_osm_route(req: OsmRouteRequest):
    """Compute a snapped shortest driving route between two OSM road segments."""
    try:
        net_file = ensure_osm_network(req.bbox)
        net = read_cached_net(net_file)
        return compute_shortest_route(net, req.from_edge, req.to_edge, req.blocked_roads)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to compute OSM route")
        raise HTTPException(500, str(exc)) from exc


@router.post("/api/simulate", response_model=SimulationResult)
def simulate(req: SimulationRequest) -> SimulationResult:
    """Run dual comparative baseline vs intelligent traffic simulation."""
    with simulation_lock:
        if req.city_scenario == "bengaluru_demo":
            from demo.bengaluru import run_demo

            return run_demo()
        return run_comparison(req)


_CONTROLLER_LABELS = {
    "fixed": "Fixed-Time Cycle",
    "max_pressure": "Max-Pressure (Adaptive)",
    "dqn": "Single-Agent DQN",
    "marl": "Shared-Policy MARL",
    "hybrid": "Hybrid MARL + Max-Pressure",
}


def _build_controller(controller_type: str, opt_net_file: Path, opt_net: Any):
    """Instantiate the requested traffic signal controller cleanly."""
    model_dir = Path(__file__).resolve().parent.parent / "models"
    if controller_type == "fixed":
        return FixedTimeController()
    if controller_type == "max_pressure":
        return MaxPressureController()
    if controller_type == "dqn":
        from controllers.dqn_controller import DQNController

        dqn_path = model_dir / "dqn_best.pt"
        return DQNController(model_path=str(dqn_path) if dqn_path.exists() else None)
    if controller_type == "marl":
        from controllers.marl_controller import MARLController

        marl_path = model_dir / "marl_best.pt"
        ctrl = MARLController(model_path=str(marl_path) if marl_path.exists() else None)
        ctrl.set_topology(str(opt_net_file), net=opt_net)
        return ctrl
    if controller_type == "hybrid":
        from controllers.hybrid import HybridController

        marl_path = model_dir / "marl_best.pt"
        ctrl = HybridController(model_path=str(marl_path) if marl_path.exists() else None)
        ctrl.set_topology(str(opt_net_file), net=opt_net)
        return ctrl
    return MaxPressureController()


def _build_intersection_analytics(base_metrics, intelligent_metrics, limit: int = 30) -> List[dict]:
    """Merge Baseline and Optimised per-junction telemetry (signalized & unsignalized)."""
    base_j = base_metrics.get_junction_summary()
    opt_j = intelligent_metrics.get_junction_summary()
    all_ids = set(base_j.keys()) | set(opt_j.keys())
    rows: List[dict] = []

    for jid in all_ids:
        b = base_j.get(jid)
        o = opt_j.get(jid)
        ref = o or b
        if not ref:
            continue
        b_wait = b["avg_wait_s"] if b else 0.0
        o_wait = o["avg_wait_s"] if o else 0.0
        b_spd = b["avg_speed_kmh"] if b else 0.0
        o_spd = o["avg_speed_kmh"] if o else 0.0
        b_q = b["peak_queue"] if b else 0
        o_q = o["peak_queue"] if o else 0
        rows.append({
            "id": jid,
            "name": ref["name"],
            "kind": ref["kind"],
            "lat": ref["lat"],
            "lng": ref["lng"],
            "base_wait_s": b_wait,
            "opt_wait_s": o_wait,
            "base_speed_kmh": b_spd,
            "opt_speed_kmh": o_spd,
            "base_peak_queue": b_q,
            "opt_peak_queue": o_q,
            "base_los": get_los(b_wait)[0] if b else None,
            "opt_los": get_los(o_wait)[0] if o else None,
            "vehicles": max(b["vehicles"] if b else 0, o["vehicles"] if o else 0),
            "min_lanes": ref["min_lanes"],
            "approaches": ref["approaches"],
        })

    rows.sort(
        key=lambda r: (
            1 if r["vehicles"] >= 2 else 0,
            max(r["base_peak_queue"], r["opt_peak_queue"]),
            max(r["base_wait_s"], r["opt_wait_s"]) * min(r["vehicles"], 10),
            r["vehicles"],
        ),
        reverse=True,
    )
    return rows[:limit]


def _outline_from_preview(preview: dict, road_modifications: Optional[List[Any]] = None) -> tuple:
    """Build outline_geometry, intersection_nodes, and map_center instantly from cached preview JSON."""
    mods_by_edge = {m.edge_id: m for m in (road_modifications or []) if getattr(m, "edge_id", None)}
    outline_geometry = []
    for e in preview.get("edges", []):
        eid = e["id"]
        mod = mods_by_edge.get(eid)
        lanes = mod.lanes if mod else e["lanes"]
        lane_w = mod.lane_width_m if mod else e["lane_width_m"]
        outline_geometry.append({
            "id": eid,
            "path": e["coords"],
            "lanes": lanes,
            "total_width_m": round(lanes * lane_w, 2),
            "road_class": e.get("road_class", "road"),
        })
    intersection_nodes = {
        s["id"]: [s["lat"], s["lng"]]
        for s in preview.get("signals", [])
    }
    return [], outline_geometry, intersection_nodes, preview.get("center")


def _collect_focus_points_xy(net, req: SimulationRequest) -> List[tuple]:
    """Gather metric (x, y) focus points from user routes and buildings for localized cross-traffic."""
    pts: List[tuple] = []
    for cr in req.custom_routes:
        for eid in (cr.edge_ids[:1] + cr.edge_ids[len(cr.edge_ids) // 2 : len(cr.edge_ids) // 2 + 1] + cr.edge_ids[-1:]):
            if net.hasEdge(eid):
                shape = net.getEdge(eid).getShape()
                if shape:
                    pts.append(shape[len(shape) // 2])
        if not cr.edge_ids and net.hasEdge(cr.from_edge):
            shape = net.getEdge(cr.from_edge).getShape()
            if shape:
                pts.append(shape[0])
    for b in req.buildings:
        if b.edge_id and net.hasEdge(b.edge_id):
            shape = net.getEdge(b.edge_id).getShape()
            if shape:
                pts.append(shape[0])
        elif b.lat is not None and b.lng is not None and net.hasGeoProj():
            pts.append(net.convertLonLat2XY(b.lng, b.lat))
    return pts


def _matched_trip_metrics(metrics, cohort) -> dict:
    trips = [metrics.completed_vehicles[vehicle] for vehicle in cohort]
    total_delay = sum(trip["delay"] for trip in trips)
    return {
        "average_delay": round(total_delay / len(trips), 2),
        "average_duration": round(sum(trip["duration"] for trip in trips) / len(trips), 2),
        "matched_total_delay": round(total_delay, 2),
    }


def run_comparison(req: SimulationRequest) -> SimulationResult:
    work_dir = Path(tempfile.mkdtemp(prefix="traffic_lab_"))

    try:
        base_net_file = work_dir / "network_base.net.xml"
        opt_net_file = work_dir / "network_opt.net.xml"
        baseline_routes = work_dir / "baseline.rou.xml"
        corridor_trips = work_dir / "corridor.trips.xml"
        building_trips = work_dir / "building.trips.xml"
        custom_trips = work_dir / "custom.trips.xml"

        # 1. Topology Generation (with optional Before/After Road-Width A/B split)
        cached_osm_net = None
        if req.city_scenario == "osm_map" and req.bbox:
            cached_osm_net = ensure_osm_network(req.bbox)
            base_net_file = cached_osm_net
            base_net = read_cached_net(cached_osm_net)
        elif req.city_scenario and req.city_scenario != "grid":
            generate_city_network(
                scenario=req.city_scenario,
                net_file=base_net_file,
                seed=req.seed
            )
            base_net = read_network(base_net_file)
        else:
            generate_network(
                base_net_file,
                req.grid_x,
                req.grid_y,
                req.grid_length
            )
            base_net = read_network(base_net_file)

        road_modifications_applied: List[dict] = []
        for mod in req.road_modifications:
            if base_net.hasEdge(mod.edge_id):
                edge_obj = base_net.getEdge(mod.edge_id)
                olanes = edge_obj.getLaneNumber()
                owidth = float(edge_obj.getLane(0).getWidth()) if olanes > 0 else 3.2
                road_modifications_applied.append({
                    "edge_id": mod.edge_id,
                    "name": edge_obj.getName() or mod.edge_id,
                    "orig_lanes": olanes,
                    "orig_width_m": round(olanes * owidth, 2),
                    "new_lanes": mod.lanes,
                    "new_width_m": round(mod.lanes * mod.lane_width_m, 2),
                })

        if req.road_modifications:
            apply_road_modifications(base_net_file, req.road_modifications, opt_net_file)
            opt_net = read_network(opt_net_file)
            if not req.ab_width_compare:
                base_net_file = opt_net_file
                base_net = opt_net
        else:
            opt_net_file = base_net_file
            opt_net = base_net

        # 2. Background Demand + Corridor Cross-Traffic around User Routes & Buildings
        edge_count = len(get_edges(base_net))
        is_large_net = req.city_scenario == "osm_map" or edge_count > 400
        sim_steps = req.simulation_steps
        if is_large_net:
            if edge_count > 3000:
                sim_steps = max(sim_steps, 150)
                density_map = {"low": 1.0, "medium": 0.45, "high": 0.25}
                max_dist = 1800.0
            else:
                density_map = {"low": 2.0, "medium": 0.85, "high": 0.4}
                max_dist = 1500.0
            min_dist = 250.0
        else:
            density_map = {"low": 3.0, "medium": 1.2, "high": 0.35}
            min_dist = None
            max_dist = None

        density = density_map.get(req.traffic_level, 1.2)
        demand_end = max(60, int(sim_steps * 0.65)) if is_large_net else sim_steps

        generate_random_routes(
            base_net_file,
            baseline_routes,
            duration=demand_end,
            density=density,
            min_distance=min_dist,
            max_distance=max_dist,
            seed=req.seed,
        )

        # 3. ITE Building, Corridor Cross-Traffic & Custom Route Trips
        demand = calculate_building_demand(req.buildings, req.peak)
        for item in demand:
            fraction = demand_end / 3600
            total = round(item["total_trips"] * fraction)
            incoming = round(total * item["incoming"] / item["total_trips"]) if item["total_trips"] else 0
            item.update(simulated_incoming=incoming, simulated_outgoing=total - incoming,
                        demand_window_seconds=demand_end)
        create_building_trips(
            base_net,
            req.buildings,
            demand,
            building_trips,
            req.grid_x,
            req.grid_y,
            float(req.grid_length),
            get_edges,
            demand_end,
            seed=req.seed,
        )

        route_list = [str(baseline_routes), str(building_trips)]
        if is_large_net:
            focus_pts = _collect_focus_points_xy(base_net, req)
            if focus_pts:
                corridor_count = {"low": 60, "medium": 130, "high": 220}.get(req.traffic_level, 130)
                if generate_corridor_cross_traffic(
                    base_net, focus_pts, corridor_trips, duration=sim_steps, count=corridor_count, radius_m=950.0, seed=req.seed + 35
                ) > 0:
                    route_list.append(str(corridor_trips))

        if req.custom_routes:
            custom_count = create_custom_route_trips(
                base_net,
                req.custom_routes,
                custom_trips,
                duration=sim_steps,
                seed=req.seed + 59,
            )
            if custom_count > 0:
                route_list.append(str(custom_trips))

        route_files = ",".join(route_list)

        target_id = "TARGET_CAR" if req.custom_routes else None
        max_cap = max(sim_steps, 720) if req.custom_routes else None

        def simulate_variant(name, network_file, network, routes, controller, collect_replay=True):
            return run_simulation(
                network_file, routes, work_dir / f"{name}.tripinfo.xml", sim_steps,
                controller=controller, net=network, blocked_roads=req.blocked_roads,
                seed=req.seed, collect_replay=collect_replay,
                target_vehicle_id=target_id, max_duration=max_cap,
            )

        baseline, base_brain, base_metrics = simulate_variant(
            "baseline", base_net_file, base_net, route_files, FixedTimeController()
        )
        auto = req.controller_type == "auto"
        candidates = ["max_pressure", "dqn", "marl", "hybrid"] if auto else [req.controller_type]
        packs = {}
        for ctrl_name in candidates:
            packs[ctrl_name] = simulate_variant(
                f"candidate_{ctrl_name}", opt_net_file, opt_net, route_files,
                _build_controller(ctrl_name, opt_net_file, opt_net),
            )

        base_completed = baseline["vehicles_completed"]
        completion_eligible = {
            name for name, (summary, _, _) in packs.items()
            if summary["vehicles_completed"] >= base_completed
        }
        cohort = set(base_metrics.completed_vehicles)
        if auto:
            for name in sorted(completion_eligible):
                cohort.intersection_update(packs[name][2].completed_vehicles)
        else:
            cohort.intersection_update(packs[candidates[0]][2].completed_vehicles)
        cohort = sorted(cohort)
        has_comparison = len(cohort) >= 5
        model_leaderboard = []
        for name, (summary, _, metrics) in packs.items():
            eligible = not auto or name in completion_eligible
            matched = _matched_trip_metrics(metrics, cohort) if eligible and has_comparison else None
            model_leaderboard.append({
                "controller": name,
                "label": _CONTROLLER_LABELS.get(name, name.upper()),
                "average_delay": matched["average_delay"] if matched else None,
                "average_duration": matched["average_duration"] if matched else None,
                "average_speed": summary["average_speed"],
                "vehicles_completed": summary["vehicles_completed"],
                "eligible": eligible and has_comparison,
                "status": ("fewer_completions" if not eligible else
                           "eligible" if has_comparison else "insufficient_data"),
            })

        model_leaderboard.sort(key=lambda row: (
            not row["eligible"],
            row["average_delay"] if row["average_delay"] is not None else float("inf"),
            -row["vehicles_completed"],
            row["average_duration"] if row["average_duration"] is not None else float("inf"),
            row["controller"],
        ))
        benchmark_status = "manual" if has_comparison else "insufficient_data"
        selected_controller = candidates[0]
        comparison_is_baseline = False
        if auto:
            comparison_is_baseline = True
            if has_comparison:
                best = model_leaderboard[0]
                base_delay = _matched_trip_metrics(base_metrics, cohort)["average_delay"]
                throughput_win = (
                    best["vehicles_completed"] >= base_completed * 1.10
                    and best["average_delay"] is not None
                    and best["average_delay"] <= base_delay * 1.05
                )
                if best["eligible"] and (best["average_delay"] < base_delay or throughput_win):
                    selected_controller = best["controller"]
                    comparison_is_baseline = False
                    benchmark_status = "selected"
                else:
                    benchmark_status = "baseline_retained"
            if comparison_is_baseline:
                selected_controller = "fixed"

        if comparison_is_baseline:
            intelligent, brain, intelligent_metrics = baseline.copy(), base_brain, base_metrics
        else:
            intelligent, brain, intelligent_metrics = packs[selected_controller]
        baseline, intelligent = baseline.copy(), intelligent.copy()
        if has_comparison:
            baseline.update(_matched_trip_metrics(base_metrics, cohort))
            intelligent.update(_matched_trip_metrics(intelligent_metrics, cohort))

        los = compare_los(baseline["average_delay"], intelligent["average_delay"]) if has_comparison else {}
        if los:
            los["basis"] = "SUMO trip time loss on matched completed trips. Screening indicator only."
        eco = calculate_eco(
            {"total_network_delay": baseline["matched_total_delay"]},
            {"total_network_delay": intelligent["matched_total_delay"]},
        ) if has_comparison else {}
        if comparison_is_baseline:
            opt_net = base_net

        # Relative reductions for dashboard KPIs
        base_queue = baseline.get("average_queue", 0.0)
        opt_queue = intelligent.get("average_queue", 0.0)
        queue_reduction = round(((base_queue - opt_queue) / base_queue * 100.0), 1) if base_queue > 0 else 0.0

        base_wait = baseline.get("average_waiting", 0.0)
        opt_wait = intelligent.get("average_waiting", 0.0)
        waiting_reduction = round(((base_wait - opt_wait) / base_wait * 100.0), 1) if base_wait > 0 else 0.0

        base_stops = baseline.get("average_stops", 0.0)
        opt_stops = intelligent.get("average_stops", 0.0)
        stops_reduction = round(((base_stops - opt_stops) / base_stops * 100.0), 1) if base_stops > 0 else 0.0

        base_veh = baseline.get("vehicles_completed", 0)
        opt_veh = intelligent.get("vehicles_completed", 0)
        throughput_change = round(((opt_veh - base_veh) / base_veh * 100.0), 1) if base_veh > 0 else 0.0

        # Attribution runs vary one factor at a time against the with-development fixed-time baseline.
        scenario_comparisons = []

        def add_comparison(label, reference, alternative):
            matched = sorted(set(reference.completed_vehicles) & set(alternative.completed_vehicles))
            scenario_comparisons.append({
                "label": label,
                "reference_completed": reference.completed,
                "alternative_completed": alternative.completed,
                "matched_trips": len(matched),
                "reference_delay": _matched_trip_metrics(reference, matched)["average_delay"] if len(matched) >= 5 else None,
                "alternative_delay": _matched_trip_metrics(alternative, matched)["average_delay"] if len(matched) >= 5 else None,
            })

        if any(item["proposed"] for item in demand):
            proposed_ids = {item["building_id"] for item in demand if item["proposed"]}
            no_build_file = work_dir / "no_build.trips.xml"
            no_build_tree = ET.parse(building_trips)
            root = no_build_tree.getroot()
            for trip in root.findall("trip"):
                building_id = trip.get("id", "").removeprefix("BLDG_").rsplit("_", 2)[0]
                if building_id in proposed_ids:
                    root.remove(trip)
            no_build_tree.write(no_build_file, encoding="utf-8", xml_declaration=True)
            no_build_routes = ",".join(str(no_build_file) if path == str(building_trips) else path for path in route_list)
            _, _, no_build = simulate_variant(
                "no_build", base_net_file, base_net, no_build_routes, FixedTimeController(), collect_replay=False
            )
            add_comparison("Proposed development only", no_build, base_metrics)

        if req.road_modifications and req.ab_width_compare:
            edited_net_file = work_dir / "network_opt.net.xml"
            edited_net = read_network(edited_net_file) if comparison_is_baseline else opt_net
            if req.controller_type == "fixed":
                geometry_only = intelligent_metrics
            else:
                _, _, geometry_only = simulate_variant(
                    "geometry_only", edited_net_file, edited_net, route_files, FixedTimeController(), collect_replay=False
                )
            add_comparison("Road edits only", base_metrics, geometry_only)
            if selected_controller != "fixed":
                _, _, signals_only = simulate_variant(
                    "signals_only", base_net_file, base_net, route_files,
                    _build_controller(selected_controller, base_net_file, base_net), collect_replay=False,
                )
                add_comparison("Signal control only", base_metrics, signals_only)
                add_comparison("Road edits and signal control", base_metrics, intelligent_metrics)
        elif selected_controller != "fixed":
            add_comparison("Signal control only", base_metrics, intelligent_metrics)

        # Per-intersection screening telemetry and report.
        intersection_analytics = _build_intersection_analytics(base_metrics, intelligent_metrics)
        construction_impact = compute_construction_impact(
            baseline, demand, intelligent.get("completed_building_trips", {})
        )
        applied_modifications = [] if comparison_is_baseline else road_modifications_applied
        engineering_recommendations = build_engineering_recommendations(
            intersection_analytics,
            construction_impact,
            selected_controller,
            applied_modifications,
        )

        construction_impact["simulated_proposed_trips"] = sum(
            item["simulated_incoming"] + item["simulated_outgoing"] for item in demand if item["proposed"]
        )
        ai_report = ""
        if has_comparison and os.environ.get("TRAFFIC_LAB_AI_REPORT", "1") != "0":
            ai_report = generate_ai_report(
                baseline,
                intelligent,
                los,
                demand,
                eco,
                intersection_analytics=intersection_analytics,
                construction_impact=construction_impact,
                engineering_recommendations=engineering_recommendations,
                model_leaderboard=model_leaderboard,
                selected_controller=selected_controller,
            )

        # 8. Geometry & Coordinate Extraction for 2D/3D Playback (instant preview reuse for OSM networks)
        if cached_osm_net is not None:
            osm_preview = get_or_build_preview(cached_osm_net)
            grid_geometry, outline_geometry, intersection_nodes, map_center = _outline_from_preview(
                osm_preview, [] if comparison_is_baseline else req.road_modifications
            )
            if req.road_modifications and req.ab_width_compare:
                _, baseline_outline_geometry, _, _ = _outline_from_preview(osm_preview, None)
            else:
                baseline_outline_geometry = outline_geometry
        else:
            grid_geometry, outline_geometry, intersection_nodes, map_center = extract_outline_geometry(opt_net)
            if req.road_modifications and req.ab_width_compare:
                _, baseline_outline_geometry, _, _ = extract_outline_geometry(base_net)
            else:
                baseline_outline_geometry = outline_geometry

        disrupted_roads = []
        for edge_id in req.blocked_roads:
            if opt_net.hasEdge(edge_id):
                edge = opt_net.getEdge(edge_id)
                disrupted_roads.append([list(xy_to_latlon(opt_net, pt[0], pt[1])) for pt in edge.getShape()])

        primary_route_coords = req.custom_routes[0].coords if req.custom_routes else []
        baseline_route = primary_route_coords or [[pt[0], pt[1]] for pt in base_metrics.trajectories.get("TARGET_CAR", [])]
        optimized_route = primary_route_coords or [[pt[0], pt[1]] for pt in intelligent_metrics.trajectories.get("TARGET_CAR", [])]

        # Per-route / TARGET_CAR metrics comparison (fallback to trajectory if still en-route at sim end)
        b_target = base_metrics.all_vehicles_info.get("TARGET_CAR")
        o_target = intelligent_metrics.all_vehicles_info.get("TARGET_CAR")
        target_route_metrics: dict = {}
        route_dist_m = 0.0
        if req.custom_routes:
            for eid in req.custom_routes[0].edge_ids:
                if opt_net.hasEdge(eid):
                    route_dist_m += opt_net.getEdge(eid).getLength()
        if b_target and o_target:
            target_route_metrics = {
                "route_name": req.custom_routes[0].name if req.custom_routes else "Target Vehicle",
                "baseline_time_s": round(b_target["duration"], 1),
                "optimised_time_s": round(o_target["duration"], 1),
                "baseline_delay_s": round(b_target["delay"], 1),
                "optimised_delay_s": round(o_target["delay"], 1),
                "distance_m": round(max(b_target["route_length"], o_target["route_length"], route_dist_m), 1),
                "completed_both": bool(b_target["arrived"] and o_target["arrived"]),
            }
        elif "TARGET_CAR" in base_metrics.trajectories and "TARGET_CAR" in intelligent_metrics.trajectories:
            bt = base_metrics.trajectories["TARGET_CAR"]
            ot = intelligent_metrics.trajectories["TARGET_CAR"]
            b_stopped = sum(1 for pt in bt if pt[3] < 0.5)
            o_stopped = sum(1 for pt in ot if pt[3] < 0.5)
            target_route_metrics = {
                "route_name": req.custom_routes[0].name if req.custom_routes else "Target Vehicle",
                "baseline_time_s": round(float(bt[-1][2] - bt[0][2]), 1) if bt else 0.0,
                "optimised_time_s": round(float(ot[-1][2] - ot[0][2]), 1) if ot else 0.0,
                "baseline_delay_s": round(float(b_stopped), 1),
                "optimised_delay_s": round(float(o_stopped), 1),
                "distance_m": round(route_dist_m, 1),
                "completed_both": False,
            }

        brain_metrics = brain.get_metrics()

        return SimulationResult(
            success=True,
            baseline_duration=baseline["average_duration"],
            baseline_delay=baseline["average_delay"],
            intelligent_duration=intelligent["average_duration"],
            intelligent_delay=intelligent["average_delay"],
            vehicles=intelligent["vehicles_completed"],
            baseline_completed_building_trips=baseline["completed_building_trips"],
            intelligent_completed_building_trips=intelligent["completed_building_trips"],
            baseline_network_delay=baseline["total_network_delay"],
            intelligent_network_delay=intelligent["total_network_delay"],
            baseline_average_speed=baseline["average_speed"],
            intelligent_average_speed=intelligent["average_speed"],
            queue_reduction_pct=queue_reduction,
            delay_reduction_pct=eco.get("delay_reduction_pct", 0),
            waiting_reduction_pct=waiting_reduction,
            stops_reduction_pct=stops_reduction,
            throughput_change_pct=throughput_change,
            signal_count=brain_metrics.get("signal_count", 0),
            signal_messages=brain_metrics.get("signal_messages", 0),
            signal_decisions=brain_metrics.get("signal_decisions", 0),
            buildings=[b.model_dump() for b in req.buildings],
            ite_demand=demand,
            los=los,
            eco_metrics=eco,
            baseline_trajectories=base_metrics.trajectories,
            intelligent_trajectories=intelligent_metrics.trajectories,
            baseline_step_stats=base_metrics.step_stats,
            intelligent_step_stats=intelligent_metrics.step_stats,
            baseline_signal_states=base_metrics.signal_states,
            intelligent_signal_states=intelligent_metrics.signal_states,
            baseline_route=baseline_route,
            optimized_route=optimized_route,
            target_route_metrics=target_route_metrics,
            road_modifications_applied=applied_modifications,
            ab_width_compare=bool(req.road_modifications and req.ab_width_compare and not comparison_is_baseline),
            grid_geometry=grid_geometry,
            baseline_outline_geometry=baseline_outline_geometry,
            outline_geometry=outline_geometry,
            disrupted_roads=disrupted_roads,
            intersection_nodes=intersection_nodes,
            map_center=map_center,
            selected_controller=selected_controller,
            benchmark_status=benchmark_status,
            matched_trips=len(cohort),
            baseline_completed_trips=base_completed,
            comparison_completed_trips=opt_veh,
            baseline_unfinished_trips=base_metrics.enroute_count,
            comparison_unfinished_trips=intelligent_metrics.enroute_count,
            seed=req.seed,
            scenario_comparisons=scenario_comparisons,
            model_leaderboard=model_leaderboard,
            intersection_analytics=intersection_analytics,
            construction_impact=construction_impact,
            engineering_recommendations=engineering_recommendations,
            ai_report=ai_report
        )

    except Exception as e:
        logger.exception("Simulation failed")
        return SimulationResult(
            success=False,
            error=str(e)
        )

    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


@router.get("/health")
def health():
    """Health check endpoint."""
    return {
        "status": "ok",
        "system": "traffic-labs",
        "sumo": os.environ.get("SUMO_BIN", "/usr/local/bin/sumo"),
        "controller": "network-wide",
        "target_car": "visualization-only"
    }
