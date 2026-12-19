"""SUMO Simulation Runner, TraCI Step Loop, and Microscopic Trajectory Collector."""

import os
import uuid
import logging
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, Any, List, Tuple, Optional
import traci
import traci.constants as tc

from controllers.base import TrafficController
from controllers.fixed_time import FixedTimeController
from engine.osm_network import xy_to_latlon

logger = logging.getLogger(__name__)
SUMO_BIN = os.environ.get("SUMO_BIN", "/usr/local/bin/sumo")


class NetworkMetrics:
    """Collects microscopic vehicle trajectories, travel time loss, and queue metrics."""

    def __init__(self, net: Optional[Any] = None, collect_replay: bool = True) -> None:
        self.net = net
        self.collect_replay = collect_replay
        self.completed: int = 0
        self.completed_building_trips: Dict[str, int] = {}
        self.total_delay: float = 0.0
        self.total_duration: float = 0.0
        self.total_distance: float = 0.0
        self.total_speed: float = 0.0
        self.samples: int = 0
        self.queue_sum: int = 0
        self.queue_samples: int = 0
        self.peak_queue: int = 0
        self.total_stops: int = 0
        self.total_waiting_time: float = 0.0
        self.enroute_count: int = 0
        self.completed_vehicles: Dict[str, Dict[str, float]] = {}
        self.all_vehicles_info: Dict[str, Dict[str, float]] = {}
        self.step_stats: List[List[float]] = []
        self.signal_states: Dict[str, List[int]] = {}
        self.trajectories: Dict[str, List[List[float]]] = {}
        self.vehicle_types: Dict[str, str] = {}
        self._subscribed_vehicles: set = set()
        self._ignored_tls: set = set()

        # Per-junction (signalized + unsignalized) bottleneck telemetry
        self._edge_to_node: Dict[str, str] = {}
        self._node_meta: Dict[str, Dict[str, Any]] = {}
        self._junc_veh_wait: Dict[str, Dict[str, float]] = {}
        self._junc_speed_sum: Dict[str, float] = {}
        self._junc_speed_cnt: Dict[str, int] = {}
        self._junc_peak_queue: Dict[str, int] = {}

        if net is not None:
            for edge in net.getEdges():
                eid = edge.getID()
                if eid.startswith(":"):
                    continue
                to_node = edge.getToNode()
                if to_node is None:
                    continue
                nid = to_node.getID()
                self._edge_to_node[eid] = nid
                meta = self._node_meta.get(nid)
                ename = (edge.getName() or "").strip()
                lanes = edge.getLaneNumber()
                if meta is None:
                    nx, ny = to_node.getCoord()
                    nlat, nlng = xy_to_latlon(net, nx, ny)
                    ntype = to_node.getType()
                    self._node_meta[nid] = {
                        "id": nid,
                        "kind": "traffic_light" if ntype == "traffic_light" else "unsignalized",
                        "raw_type": ntype,
                        "lat": round(nlat, 6),
                        "lng": round(nlng, 6),
                        "names": [ename] if ename and not ename.startswith("-") else [],
                        "min_lanes": lanes,
                        "max_lanes": lanes,
                        "approaches": 1,
                    }
                else:
                    if ename and not ename.startswith("-") and ename not in meta["names"] and len(meta["names"]) < 2:
                        meta["names"].append(ename)
                    meta["min_lanes"] = min(meta["min_lanes"], lanes)
                    meta["max_lanes"] = max(meta["max_lanes"], lanes)
                    meta["approaches"] += 1

    def collect(self, conn: Any, step: int) -> None:
        """Sample vehicle positions, speeds, step stats, and signal phases via TraCI subscriptions."""
        for vid in conn.simulation.getArrivedIDList():
            if vid in self._subscribed_vehicles:
                self._subscribed_vehicles.discard(vid)

        for vid in conn.simulation.getDepartedIDList():
            if vid not in self._subscribed_vehicles:
                try:
                    conn.vehicle.subscribe(
                        vid,
                        [tc.VAR_SPEED, tc.VAR_WAITING_TIME, tc.VAR_POSITION, tc.VAR_TYPE, tc.VAR_ROAD_ID],
                    )
                    self._subscribed_vehicles.add(vid)
                except Exception:
                    pass

        sub_results = conn.vehicle.getAllSubscriptionResults()
        halting = 0
        step_speed_sum = 0.0
        active_count = 0
        step_junc_halting: Dict[str, int] = {}

        for vehicle, vals in sub_results.items():
            if not vals:
                continue
            try:
                speed = float(vals.get(tc.VAR_SPEED, -1.0))
                waiting = float(vals.get(tc.VAR_WAITING_TIME, 0.0))
                pos = vals.get(tc.VAR_POSITION)
                if pos is None or speed < 0.0 or speed > 100.0:
                    continue
                x, y = pos
                if x < -1e8 or y < -1e8:
                    continue

                active_count += 1
                if speed < 0.5:
                    halting += 1

                self.total_speed += speed
                step_speed_sum += speed
                self.samples += 1

                road_id = str(vals.get(tc.VAR_ROAD_ID, ""))
                nid = self._edge_to_node.get(road_id)
                if nid is not None:
                    self._junc_speed_sum[nid] = self._junc_speed_sum.get(nid, 0.0) + speed
                    self._junc_speed_cnt[nid] = self._junc_speed_cnt.get(nid, 0) + 1
                    vw = self._junc_veh_wait.setdefault(nid, {})
                    if waiting >= 0.0 and waiting < 1e6:
                        prev_w = vw.get(vehicle, 0.0)
                        if waiting > prev_w:
                            vw[vehicle] = waiting
                    elif vehicle not in vw:
                        vw[vehicle] = 0.0
                    if speed < 0.5:
                        step_junc_halting[nid] = step_junc_halting.get(nid, 0) + 1

                if not self.collect_replay:
                    continue

                vtype = self.vehicle_types.get(vehicle)
                if vtype is None:
                    vtype = str(vals.get(tc.VAR_TYPE, "car"))
                    self.vehicle_types[vehicle] = vtype

                # Map to visual category: 0=car, 1=bus/tram, 2=emergency
                vtype_lower = vtype.lower()
                if "emergency" in vtype_lower or "ambulance" in vtype_lower or "fire" in vtype_lower or "police" in vtype_lower:
                    vtype_code = 2
                elif "bus" in vtype_lower or "tram" in vtype_lower or "rail" in vtype_lower or "subway" in vtype_lower:
                    vtype_code = 1
                else:
                    vtype_code = 0

                # Coordinate formatting: [lat, lon, step, speed_mps, vtype_code]
                lat, lon = xy_to_latlon(self.net, x, y)
                self.trajectories.setdefault(vehicle, []).append([
                    lat,
                    lon,
                    step,
                    round(speed, 2),
                    vtype_code
                ])

            except Exception:
                pass

        avg_kmh = round((step_speed_sum / active_count) * 3.6, 1) if active_count else 0.0
        if self.collect_replay:
            self.step_stats.append([step, active_count, halting, avg_kmh])

        # Record traffic light phase state every 2 seconds (0=red/all-stop, 1=green, 2=yellow)
        if self.collect_replay and step % 2 == 0:
            for tls_id in conn.trafficlight.getIDList():
                if tls_id in self._ignored_tls:
                    continue
                try:
                    ryg = conn.trafficlight.getRedYellowGreenState(tls_id)
                    if "y" in ryg or "Y" in ryg:
                        code = 2
                    elif "G" in ryg or "g" in ryg:
                        code = 1
                    else:
                        code = 0
                    self.signal_states.setdefault(tls_id, []).append(code)
                except Exception:
                    self._ignored_tls.add(tls_id)

        for nid, q in step_junc_halting.items():
            if q > self._junc_peak_queue.get(nid, 0):
                self._junc_peak_queue[nid] = q

        self.peak_queue = max(self.peak_queue, halting)
        self.queue_sum += halting
        self.queue_samples += 1

    def get_junction_summary(self) -> Dict[str, Dict[str, Any]]:
        """Summarize per-junction average stopped wait (s/veh), speed (km/h), and peak queue."""
        out: Dict[str, Dict[str, Any]] = {}
        for nid, vw in self._junc_veh_wait.items():
            meta = self._node_meta.get(nid)
            if not meta or not vw:
                continue
            cnt = self._junc_speed_cnt.get(nid, 0)
            avg_kmh = round((self._junc_speed_sum.get(nid, 0.0) / cnt) * 3.6, 1) if cnt > 0 else 0.0
            avg_wait = round(sum(vw.values()) / len(vw), 1)
            label = " × ".join(meta["names"]) if meta["names"] else nid
            out[nid] = {
                "id": nid,
                "name": label[:56],
                "kind": meta["kind"],
                "raw_type": meta["raw_type"],
                "lat": meta["lat"],
                "lng": meta["lng"],
                "avg_wait_s": avg_wait,
                "avg_speed_kmh": avg_kmh,
                "peak_queue": self._junc_peak_queue.get(nid, 0),
                "vehicles": len(vw),
                "min_lanes": meta["min_lanes"],
                "approaches": meta["approaches"],
            }
        return out

    def finalize(self, tripinfo_file: Path) -> None:
        """Parse finished vehicle trip duration and delay from SUMO tripinfo output."""
        if not tripinfo_file.exists():
            return

        try:
            root = ET.parse(str(tripinfo_file)).getroot()
            for trip in root.findall("tripinfo"):
                if trip.get("vaporized", "") not in ("", "false", "0"):
                    continue

                time_loss = float(trip.get("timeLoss", 0))
                dur = float(trip.get("duration", 0))
                wait_t = float(trip.get("waitingTime", 0))
                wait_c = int(trip.get("waitingCount", 0))
                trip_id = trip.attrib["id"]
                self.all_vehicles_info[trip_id] = {
                    "duration": dur,
                    "delay": time_loss,
                    "waiting": wait_t,
                    "route_length": float(trip.get("routeLength", 0)),
                    "arrived": 1.0 if float(trip.get("arrival", "-1")) >= 0 else 0.0,
                }

                if float(trip.get("arrival", "-1")) < 0:
                    self.enroute_count += 1
                    continue

                self.completed += 1
                self.completed_vehicles[trip_id] = {
                    "duration": dur,
                    "delay": time_loss,
                    "waiting": wait_t,
                    "stops": float(wait_c),
                    "departure_delay": float(trip.get("departDelay", 0)),
                }
                if trip_id.startswith("BLDG_"):
                    parts = trip_id.removeprefix("BLDG_").rsplit("_", 2)
                    if len(parts) == 3 and parts[1] in ("IN", "OUT"):
                        building_id = parts[0]
                        self.completed_building_trips[building_id] = self.completed_building_trips.get(building_id, 0) + 1
                self.total_delay += time_loss
                self.total_duration += dur
                self.total_distance += float(trip.get("routeLength", 0))
                self.total_stops += wait_c
                self.total_waiting_time += wait_t
        except Exception as e:
            logger.warning("Metric parsing error: %s", e)

    def summary(self) -> Dict[str, Any]:
        """Summarize completed trips and separately sampled network metrics."""
        denom = self.completed
        average_delay = self.total_delay / denom if denom else 0.0
        average_duration = self.total_duration / denom if denom else 0.0
        average_speed = (self.total_speed / self.samples) if self.samples else 0.0
        average_queue = (self.queue_sum / self.queue_samples) if self.queue_samples else 0.0
        average_waiting = (self.total_waiting_time / denom) if denom else 0.0
        average_stops = (self.total_stops / denom) if denom else 0.0

        return {
            "vehicles_completed": self.completed,
            "completed_building_trips": self.completed_building_trips,
            "total_network_delay": round(self.total_delay, 2),
            "average_delay": round(average_delay, 2),
            "average_duration": round(average_duration, 2),
            "average_speed": round(average_speed, 2),
            "average_queue": round(average_queue, 2),
            "average_waiting": round(average_waiting, 2),
            "average_stops": round(average_stops, 2)
        }


def run_simulation(
    net_file: Path,
    route_files: str,
    tripinfo_file: Path,
    duration: int,
    controller: Optional[TrafficController] = None,
    net: Optional[Any] = None,
    blocked_roads: Optional[List[str]] = None,
    seed: int = 42,
    collect_replay: bool = True,
    time_to_teleport: int = 120,
    auto_reroute: bool = True,
    target_vehicle_id: Optional[str] = None,
    max_duration: Optional[int] = None,
) -> Tuple[Dict[str, Any], TrafficController, NetworkMetrics]:
    """Execute SUMO simulation process with custom signal controller via TraCI."""
    if controller is None:
        controller = FixedTimeController()

    cmd = [
        SUMO_BIN,
        "-n", str(net_file),
        "-r", str(route_files),
        "--tripinfo-output", str(tripinfo_file),
        "--tripinfo-output.write-unfinished", "true",
        "--seed", str(seed),
        "--no-step-log", "true",
        "--no-warnings", "true",
        "--ignore-route-errors", str(auto_reroute).lower(),
        "--device.rerouting.probability", "1.0" if auto_reroute else "0",
        "--time-to-teleport", str(time_to_teleport)
    ]

    label = str(uuid.uuid4())
    traci.start(cmd, label=label)
    conn = traci.getConnection(label)

    if blocked_roads:
        for edge_id in blocked_roads:
            try:
                conn.edge.setDisallowed(edge_id, ["passenger", "bus"])
            except Exception:
                pass

    controller.reset(conn)
    metrics = NetworkMetrics(net=net, collect_replay=collect_replay)
    step = 0
    hard_cap = max(duration, max_duration) if (target_vehicle_id and max_duration) else duration
    target_seen = False
    target_arrived = False

    try:
        while conn.simulation.getMinExpectedNumber() > 0:
            if step >= duration:
                if not target_vehicle_id or not target_seen or target_arrived or step >= hard_cap:
                    break
            conn.simulationStep()
            if target_vehicle_id and not target_arrived:
                if not target_seen and target_vehicle_id in conn.vehicle.getIDList():
                    target_seen = True
                if target_vehicle_id in conn.simulation.getArrivedIDList():
                    target_arrived = True
            metrics.collect(conn, step)
            controller.step(conn, step)
            step += 1
    finally:
        conn.close()

    metrics.finalize(tripinfo_file)
    summary = metrics.summary()

    return summary, controller, metrics
