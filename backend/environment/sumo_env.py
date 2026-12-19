"""SUMO TraCI Environment wrapper providing standard step/reset API for RL pipelines."""

import os
import uuid
import logging
from typing import Dict, Any, Tuple, Optional, List
import traci

from .state import get_full_state
from .reward import compute_reward

logger = logging.getLogger(__name__)


class SumoTrafficEnv:
    """
    Traffic simulation environment wrapping SUMO via the TraCI protocol.
    Supports single-agent and multi-agent coordination.
    """

    def __init__(
        self,
        net_file: str,
        route_file: str,
        step_length: int = 5,
        use_neighbors: bool = False
    ) -> None:
        self.net_file = str(net_file)
        self.route_file = str(route_file)
        self.step_length = step_length
        self.use_neighbors = use_neighbors
        self.conn: Any = None
        self.label: str = str(uuid.uuid4())
        self.neighbors_map: Dict[str, List[str]] = {}
        self.agents: List[str] = []

        if self.use_neighbors:
            try:
                import sumolib
                net = sumolib.net.readNet(self.net_file)
                tls_nodes = [n.getID() for n in net.getNodes() if n.getType() == 'traffic_light']
                for tls_id in tls_nodes:
                    node = net.getNode(tls_id)
                    neighbors = [n.getID() for n in node.getNeighboringNodes() if n.getType() == 'traffic_light']
                    self.neighbors_map[tls_id] = neighbors
            except Exception as e:
                logger.warning(f"Could not initialize topological neighbor map: {e}")

    def reset(self) -> Dict[str, Any]:
        """Start or restart the SUMO simulation process and return initial observations."""
        self.close()

        cmd = [
            "sumo",
            "-n", self.net_file,
            "-r", self.route_file,
            "--no-step-log", "true",
            "--no-warnings", "true",
            "--time-to-teleport", "120"
        ]

        traci.start(cmd, label=self.label)
        self.conn = traci.getConnection(self.label)

        self.agents = list(self.conn.trafficlight.getIDList())
        obs: Dict[str, Any] = {}
        cache: Dict[Any, Any] = {}
        for agent in self.agents:
            neighbors = self.neighbors_map.get(agent, []) if self.use_neighbors else []
            obs[agent] = get_full_state(self.conn, agent, neighbors, cache=cache)
        return obs

    def step(self, actions: Dict[str, int]) -> Tuple[Dict[str, Any], Dict[str, float], Dict[str, bool], bool, Dict[str, Any]]:
        """
        Execute actions for all agents, step the simulation, and return (obs, rewards, dones, truncated, info).
        Actions mapping: 0=HOLD, 1=NEXT, 2=EXTEND
        """
        if not self.conn:
            raise RuntimeError("Simulation connection is not active. Call reset() first.")

        # 1. Apply actions to traffic lights
        for agent_id, action in actions.items():
            if action == 1:  # NEXT PHASE
                current = self.conn.trafficlight.getPhase(agent_id)
                logics = self.conn.trafficlight.getAllProgramLogics(agent_id)
                if logics and logics[0].phases:
                    next_phase = (current + 1) % len(logics[0].phases)
                    self.conn.trafficlight.setPhase(agent_id, next_phase)
            elif action == 2:  # EXTEND
                pass

        # 2. Advance simulation steps
        for _ in range(self.step_length):
            self.conn.simulationStep()

        # 3. Harvest next observations, rewards, and completion status
        obs: Dict[str, Any] = {}
        rewards: Dict[str, float] = {}
        dones: Dict[str, bool] = {}
        cache: Dict[Any, Any] = {}

        is_done = self.conn.simulation.getMinExpectedNumber() <= 0

        for agent in self.agents:
            neighbors = self.neighbors_map.get(agent, []) if self.use_neighbors else []
            obs[agent] = get_full_state(self.conn, agent, neighbors, cache=cache)
            rewards[agent] = compute_reward(self.conn, agent, action=actions.get(agent, 0))
            dones[agent] = is_done

        dones["__all__"] = is_done
        return obs, rewards, dones, False, {}

    def close(self) -> None:
        """Gracefully terminate active TraCI connection."""
        if self.conn:
            try:
                self.conn.close()
            except Exception:
                pass
            finally:
                self.conn = None

    def __enter__(self) -> "SumoTrafficEnv":
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.close()
