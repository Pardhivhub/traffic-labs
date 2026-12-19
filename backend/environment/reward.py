"""Multi-objective reward function for reinforcement learning agents."""

from typing import Dict, Any, Optional

# Default multi-objective penalty and reward weights
DEFAULT_ALPHA: float = 0.4  # Waiting time weight
DEFAULT_BETA: float = 0.3   # Queue length weight
DEFAULT_GAMMA: float = 0.2  # Throughput reward weight
DEFAULT_DELTA: float = 0.1  # Phase change penalty


def compute_reward(
    conn: Any,
    tls_id: str,
    prev_state: Optional[Dict[str, Any]] = None,
    current_state: Optional[Dict[str, Any]] = None,
    action: int = 0,
    alpha: float = DEFAULT_ALPHA,
    beta: float = DEFAULT_BETA,
    gamma: float = DEFAULT_GAMMA,
    delta: float = DEFAULT_DELTA
) -> float:
    """
    Compute scalar reward for an intersection agent:
    Reward = -alpha * (waiting_time / 100) - beta * (queue / 10) + gamma * throughput - delta * phase_switch
    """
    queue_length: float = 0.0
    waiting_time: float = 0.0

    try:
        links = conn.trafficlight.getControlledLinks(tls_id)
        incoming_lanes = set()
        for link_group in links:
            for link in link_group:
                if link:
                    incoming_lanes.add(link[0])

        for lane in incoming_lanes:
            queue_length += float(conn.lane.getLastStepHaltingNumber(lane))
            vehicles = conn.lane.getLastStepVehicleIDs(lane)
            for veh in vehicles:
                waiting_time += float(conn.vehicle.getWaitingTime(veh))
    except Exception:
        pass

    throughput: float = 0.0
    phase_change_penalty: float = 1.0 if action == 1 else 0.0

    reward = (
        -alpha * (waiting_time / 100.0)
        - beta * (queue_length / 10.0)
        + gamma * throughput
        - delta * phase_change_penalty
    )

    return float(reward)
