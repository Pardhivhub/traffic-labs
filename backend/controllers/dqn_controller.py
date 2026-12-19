"""Single-Agent / Independent Deep Q-Network Traffic Signal Controller."""

import os
import logging
from typing import Dict, Any, Optional, List
import numpy as np
import torch

from .base import TrafficController
from agents.dqn import DQNAgent
from environment.state import get_full_state

logger = logging.getLogger(__name__)
DECISION_INTERVAL = 5


class DQNController(TrafficController):
    """
    Traffic controller deploying an independent Deep Q-Network policy per intersection.
    Runs on a 5-second interval matching SumoTrafficEnv training with yellow-clearance protection.
    """

    def __init__(self, model_path: Optional[str] = None, min_green: float = 10.0) -> None:
        self.model_path = model_path
        self.min_green = min_green
        self.state_dim: int = 44
        self.action_dim: int = 3
        self.decisions: int = 0
        self.messages: int = 0
        self.shared_agent: Optional[DQNAgent] = None
        self.tls_ids: List[str] = []
        self.program_logics: Dict[str, Dict[str, Any]] = {}

    def reset(self, conn: Any) -> None:
        """Initialize valid traffic lights and load trained DQN weights."""
        self.tls_ids, self.program_logics, _ = self.discover_valid_tls(conn)
        self.decisions = 0
        self.messages = 0

        self.shared_agent = DQNAgent(state_dim=self.state_dim, action_dim=self.action_dim)
        if self.model_path and os.path.exists(self.model_path):
            self.shared_agent.load(self.model_path)
            logger.info(f"Loaded DQN weights from {self.model_path}")
        else:
            logger.warning("No DQN model found at path; initialized with default weights.")

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """Extract states, run batched DQN inference every 5s, and apply safe phase timings."""
        if step_num % DECISION_INTERVAL != 0 or self.shared_agent is None or not self.tls_ids:
            return {}

        cache: Dict[Any, Any] = {}
        obs_batch = [get_full_state(conn, tls_id, [], cache=cache) for tls_id in self.tls_ids]
        with torch.no_grad():
            tensor = torch.FloatTensor(np.stack(obs_batch)).to(self.shared_agent.device)
            pred_actions = self.shared_agent.policy_net(tensor).argmax(dim=1).tolist()

        actions: Dict[str, int] = {}
        for tls_id, action in zip(self.tls_ids, pred_actions):
            actions[tls_id] = int(action)
            applied = self.safe_apply_action(
                conn,
                tls_id,
                int(action),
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
