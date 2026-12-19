"""Reproducible, count-based MG Road screening experiment."""

import gzip
import random
import shutil
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from api.schemas import RoadModification, SimulationResult
from controllers.fixed_time import FixedTimeController
from controllers.max_pressure import MaxPressureController
from engine.network_builder import read_network
from engine.osm_network import apply_road_modifications, extract_outline_geometry
from engine.simulation_runner import run_simulation

SOURCE_URL = (
    "https://data.opencity.in/dataset/2c324650-7caa-40b6-82ef-f99509d5b376/"
    "resource/be5f1ca6-4252-432b-b32a-caa54db69dd6/download/"
    "305c1726-cae5-43dc-81c1-c0ae0db22c92.pdf#page=94"
)
NETWORK = Path(__file__).parent / "data" / "bengaluru-mg-road.net.xml.gz"
SEEDS = (42, 43, 44)
DEMAND_SECONDS = 300
CLEARANCE_SECONDS = 180
DIRECTIONS = (
    ("Towards K.R. Puram", 3351, ("915684608#0", "1196514128#0", "1227562843#0")),
    ("Towards M.G. Road", 6307, ("544759838#0", "1227562844#0", "1308654713",
                                  "1308654687#0", "161416663#0")),
)
WIDENED_EDGES = ("1196514128#0", "1227562844#0")
VARIANTS = (
    ("baseline", "Baseline", False, FixedTimeController),
    ("widening", "Widening only", True, FixedTimeController),
    ("signals", "Signal changes only", False, MaxPressureController),
    ("both", "Widening and signal changes", True, MaxPressureController),
)


def _departure_counts():
    return [round(hourly_count * DEMAND_SECONDS / 3600) for _, hourly_count, _ in DIRECTIONS]


def _write_demand(file, seed):
    rng = random.Random(seed)
    root = ET.Element("routes")
    departures = []
    for direction, ((_, _, edges), count) in enumerate(zip(DIRECTIONS, _departure_counts())):
        route = f"corridor-{direction}"
        ET.SubElement(root, "route", id=route, edges=" ".join(edges))
        for index in range(count):
            departure = (index + rng.random()) * DEMAND_SECONDS / count
            departures.append((departure, direction, index, route))
    for departure, direction, index, route in sorted(departures):
        ET.SubElement(
            root, "vehicle", id=f"{direction}-{index}", route=route,
            depart=f"{departure:.3f}", departLane="best",
        )
    ET.ElementTree(root).write(file, encoding="utf-8", xml_declaration=True)


def _signal_programs(file):
    root = ET.parse(file).getroot()
    return {element.get("id"): ET.tostring(element).strip() for element in root.findall("tlLogic")}


def _seed_report(metrics_by_variant, seed, scheduled):
    common = sorted(set.intersection(*(set(metrics.completed_vehicles) for metrics in metrics_by_variant.values())))
    rows = {}
    for key, metrics in metrics_by_variant.items():
        completed = metrics.completed_vehicles
        delay = mean(completed[trip]["delay"] + completed[trip]["departure_delay"] for trip in common) if common else None
        rows[key] = {
            "matched_delay": round(delay, 2) if delay is not None else None,
            "completed": metrics.completed,
            "unfinished": metrics.enroute_count,
            "not_inserted": scheduled - metrics.completed - metrics.enroute_count,
            "peak_queue": metrics.peak_queue,
        }
    return {"seed": seed, "matched_trips": len(common), "variants": rows}


def _aggregate(reports):
    rows = []
    for key, label, _, _ in VARIANTS:
        values = [report["variants"][key] for report in reports]
        delays = [row["matched_delay"] for row in values if row["matched_delay"] is not None]
        rows.append({
            "id": key,
            "label": label,
            "matched_delay": round(mean(delays), 2) if delays else None,
            "delay_range": [min(delays), max(delays)] if delays else None,
            "completed": round(mean(row["completed"] for row in values), 1),
            "unfinished": round(mean(row["unfinished"] for row in values), 1),
            "not_inserted": round(mean(row["not_inserted"] for row in values), 1),
            "peak_queue": round(mean(row["peak_queue"] for row in values), 1),
        })
    return rows


def run_demo() -> SimulationResult:
    with TemporaryDirectory(prefix="traffic_lab_mg_road_") as directory:
        root = Path(directory)
        base_file = root / "original.net.xml"
        widened_file = root / "widened.net.xml"
        with gzip.open(NETWORK, "rb") as source, base_file.open("wb") as target:
            shutil.copyfileobj(source, target)
        base_net = read_network(base_file)
        modifications = [
            RoadModification(edge_id=edge_id, lanes=base_net.getEdge(edge_id).getLaneNumber() + 1,
                             lane_width_m=base_net.getEdge(edge_id).getLane(0).getWidth())
            for edge_id in WIDENED_EDGES
        ]
        apply_road_modifications(base_file, modifications, widened_file)
        if _signal_programs(base_file) != _signal_programs(widened_file):
            raise RuntimeError("SUMO changed the fixed signal programs during widening. Use SUMO 1.24 for this demo.")

        widened_net = read_network(widened_file)
        networks = {False: (base_file, base_net), True: (widened_file, widened_net)}
        scheduled = sum(_departure_counts())
        reports = []
        replay = {}
        for seed in SEEDS:
            route_file = root / f"seed-{seed}.rou.xml"
            _write_demand(route_file, seed)
            metrics_by_variant = {}
            for key, _, widened, controller in VARIANTS:
                net_file, net = networks[widened]
                keep_replay = seed == SEEDS[0] and key in {"baseline", "both"}
                _, _, metrics = run_simulation(
                    net_file, str(route_file), root / f"{key}-{seed}.tripinfo.xml",
                    DEMAND_SECONDS + CLEARANCE_SECONDS, controller=controller(), net=net,
                    seed=seed, collect_replay=keep_replay, time_to_teleport=-1, auto_reroute=False,
                )
                metrics_by_variant[key] = metrics
                if keep_replay:
                    replay[key] = metrics
            reports.append(_seed_report(metrics_by_variant, seed, scheduled))

        grid, widened_outline, junctions, center = extract_outline_geometry(widened_net)
        _, base_outline, _, _ = extract_outline_geometry(base_net)
        baseline, combined = replay["baseline"], replay["both"]
        return SimulationResult(
            success=True, demo={
                "title": "Bengaluru MG Road",
                "corridor": "Anil Kumble Circle to Kamaraj Road Junction",
                "survey_period": "11:00–12:00",
                "source_url": SOURCE_URL, "seeds": list(SEEDS),
                "demand_seconds": DEMAND_SECONDS, "clearance_seconds": CLEARANCE_SECONDS,
                "demand": [
                    {"direction": direction, "observed_vehicles_per_hour": count, "scheduled": scheduled_count}
                    for (direction, count, _), scheduled_count in zip(DIRECTIONS, _departure_counts())
                ],
                "scenarios": _aggregate(reports), "runs": reports,
            },
            seed=SEEDS[0], selected_controller="max_pressure",
            baseline_completed_trips=baseline.completed, comparison_completed_trips=combined.completed,
            baseline_unfinished_trips=baseline.enroute_count, comparison_unfinished_trips=combined.enroute_count,
            baseline_trajectories=baseline.trajectories, intelligent_trajectories=combined.trajectories,
            baseline_step_stats=baseline.step_stats, intelligent_step_stats=combined.step_stats,
            baseline_signal_states=baseline.signal_states, intelligent_signal_states=combined.signal_states,
            grid_geometry=grid, baseline_outline_geometry=base_outline, outline_geometry=widened_outline,
            intersection_nodes=junctions, map_center=center,
            road_modifications_applied=[{"edge_id": item.edge_id} for item in modifications],
        )
