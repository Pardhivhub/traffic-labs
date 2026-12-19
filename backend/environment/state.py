"""State extraction and normalization module for SUMO intersections and network."""

from typing import Dict, List, Optional, Tuple, Any
import numpy as np


def encode_local_state(
    conn: Any,
    tls_id: str,
    cache: Optional[Dict[Tuple[str, str], np.ndarray]] = None
) -> np.ndarray:
    """
    Encode local intersection observation into 8 normalized features:
    - Queue lengths across up to 4 approaches (4 values)
    - Current phase index (1 value)
    - Duration in current phase (1 value)
    - Total waiting time on incoming approaches (1 value)
    - Average vehicle approach speed (1 value)
    """
    if cache is not None and ('local', tls_id) in cache:
        return cache[('local', tls_id)]

    queues: List[float] = [0.0, 0.0, 0.0, 0.0]
    total_waiting: float = 0.0
    total_speed: float = 0.0
    vehicle_count: int = 0

    try:
        links = conn.trafficlight.getControlledLinks(tls_id)
        incoming_lanes: List[str] = []
        for link_group in links:
            for link in link_group:
                if link and link[0] not in incoming_lanes:
                    incoming_lanes.append(link[0])

        for i, lane in enumerate(incoming_lanes[:4]):
            q = float(conn.lane.getLastStepHaltingNumber(lane))
            queues[i] = q

            total_waiting += float(conn.lane.getWaitingTime(lane))

            mean_speed = float(conn.lane.getLastStepMeanSpeed(lane))
            count = int(conn.lane.getLastStepVehicleNumber(lane))
            if count > 0:
                total_speed += (mean_speed * count)
                vehicle_count += count

    except Exception:
        pass

    avg_speed = (total_speed / vehicle_count) if vehicle_count > 0 else 0.0

    current_phase = 0
    time_in_phase = 0.0
    try:
        current_phase = int(conn.trafficlight.getPhase(tls_id))
        time_in_phase = float(conn.trafficlight.getSpentDuration(tls_id))
    except Exception:
        pass

    features = queues + [float(current_phase), time_in_phase, total_waiting, avg_speed]
    result = np.array(features, dtype=np.float32)

    if cache is not None:
        cache[('local', tls_id)] = result

    return result


def encode_network_state(
    conn: Any,
    cache: Optional[Dict[str, np.ndarray]] = None
) -> np.ndarray:
    """
    Encode global network-wide state into 4 features:
    - Average queue length across traffic lights (1 value)
    - Global average speed (1 value)
    - Total active vehicles in network (1 value)
    - Progress / placeholder feature (1 value)
    """
    if cache is not None and 'network' in cache:
        return cache['network']

    total_queue: int = 0
    total_speed: float = 0.0
    total_vehicles: int = 0

    try:
        vehicles = conn.vehicle.getIDList()
        for veh in vehicles:
            spd = float(conn.vehicle.getSpeed(veh))
            if spd < 0.0:
                continue
            total_vehicles += 1
            if spd < 0.1:
                total_queue += 1
            total_speed += spd
    except Exception:
        pass

    avg_speed = (total_speed / total_vehicles) if total_vehicles > 0 else 0.0
    tls_count = max(1, len(conn.trafficlight.getIDList()))
    avg_queue = float(total_queue) / tls_count

    result = np.array([avg_queue, avg_speed, float(total_vehicles), 0.0], dtype=np.float32)

    if cache is not None:
        cache['network'] = result

    return result


def get_full_state(
    conn: Any,
    agent_id: str,
    neighbors: List[str],
    cache: Optional[Dict[Any, Any]] = None
) -> np.ndarray:
    """
    Combines local state (8 features) + up to 4 neighbor states (32 features)
    + network state (4 features) into a 44-dimensional observation vector.
    """
    local = encode_local_state(conn, agent_id, cache)

    neighbor_states: List[np.ndarray] = []
    for n_id in neighbors[:4]:
        neighbor_states.append(encode_local_state(conn, n_id, cache))

    # Zero-pad if fewer than 4 neighbors exist
    while len(neighbor_states) < 4:
        neighbor_states.append(np.zeros(8, dtype=np.float32))

    network = encode_network_state(conn, cache)

    return np.concatenate([local] + neighbor_states + [network])
