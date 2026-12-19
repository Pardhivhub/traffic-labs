"""Multi-Agent Reinforcement Learning (MARL) Traffic Signal Controller."""

import os
import logging
from typing import Dict, Any, List, Optional
import numpy as np
import sumolib
import torch

from .base import TrafficController
from agents.dqn import DQNAgent
from environment.state import get_full_state

logger = logging.getLogger(__name__)
DECISION_INTERVAL = 5


class MARLController(TrafficController):
    """
    Multi-Agent RL controller incorporating neighbor topological observation messages.
    Runs on a 5-second interval matching SumoTrafficEnv training with yellow-clearance protection.
    """

    def __init__(self, model_path: Optional[str] = None, min_green: float = 10.0) -> None:
        self.model_path = model_path
        self.min_green = min_green
        self.neighbors_map: Dict[str, List[str]] = {}
        self.state_dim: int = 44
        self.action_dim: int = 3
        self.decisions: int = 0
        self.messages: int = 0
        self.shared_agent: Optional[DQNAgent] = None
        self.tls_ids: List[str] = []
        self.valid_tls_set: set = set()
        self.program_logics: Dict[str, Dict[str, Any]] = {}

    def reset(self, conn: Any) -> None:
        """Initialize controller, filter valid TLS IDs, and load trained MARL weights."""
        self.tls_ids, self.program_logics, _ = self.discover_valid_tls(conn)
        self.valid_tls_set = set(self.tls_ids)
        self.decisions = 0
        self.messages = 0

        self.shared_agent = DQNAgent(state_dim=self.state_dim, action_dim=self.action_dim)
        if self.model_path and os.path.exists(self.model_path):
            self.shared_agent.load(self.model_path)
            logger.info(f"Loaded MARL weights from {self.model_path}")
        else:
            logger.warning("No MARL model found at path; initialized with default weights.")

    def set_topology(self, net_file: str, net: Optional[Any] = None) -> None:
        """Construct spatial neighbor graph using existing SUMO net when available."""
        try:
            parsed_net = net if net is not None else sumolib.net.readNet(net_file)
            self.neighbors_map.clear()
            tls_nodes = [n for n in parsed_net.getNodes() if n.getType() == "traffic_light"]
            for node in tls_nodes:
                tls_id = node.getID()
                neighbors = [n.getID() for n in node.getNeighboringNodes() if n.getType() == "traffic_light"]
                self.neighbors_map[tls_id] = neighbors
        except Exception as e:
            logger.error(f"Failed to parse topology for MARL: {e}")
            self.neighbors_map = {}

    def predict_actions(self, conn: Any) -> Dict[str, int]:
        """Compute batched MARL Q-network actions without mutating TraCI signals."""
        if self.shared_agent is None or not self.tls_ids:
            return {}

        cache: Dict[Any, Any] = {}
        obs_batch: List[np.ndarray] = []
        for tls_id in self.tls_ids:
            neighbors = [n for n in self.neighbors_map.get(tls_id, []) if n in self.valid_tls_set]
            self.messages += len(neighbors)
            obs_batch.append(get_full_state(conn, tls_id, neighbors, cache=cache))

        with torch.no_grad():
            tensor = torch.FloatTensor(np.stack(obs_batch)).to(self.shared_agent.device)
            pred_actions = self.shared_agent.policy_net(tensor).argmax(dim=1).tolist()

        return {tls_id: int(action) for tls_id, action in zip(self.tls_ids, pred_actions)}

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """Query MARL policy every 5s and apply safe phase transitions."""
        if step_num % DECISION_INTERVAL != 0:
            return {}

        actions = self.predict_actions(conn)
        for tls_id, action in actions.items():
            applied = self.safe_apply_action(
                conn,
                tls_id,
                action,
                self.program_logics.get(tls_id, {}),
                min_green=self.min_green,
                step_interval=float(DECISION_INTERVAL),
            )
            if applied is not None:
                self.decisions += 1

        return actions

    def get_metrics(self) -> Dict[str, Any]:
        return {
            "signal_count": len(self.tls_ids),
            "signal_messages": self.messages,
            "signal_decisions": self.decisions,
        }
