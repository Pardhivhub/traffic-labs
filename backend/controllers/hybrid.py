"""Hybrid Traffic Signal Controller blending MARL policy with Max-Pressure safety guards."""

import logging
from typing import Dict, Any, Optional, List
from .base import TrafficController
from .max_pressure import MaxPressureController, MAX_GREEN, SWITCH_PRESSURE
from .marl_controller import MARLController

logger = logging.getLogger(__name__)
DECISION_INTERVAL = 3


class HybridController(TrafficController):
    """
    Primary: MARLController batched policy with topological neighbor messages.
    Safety & Efficiency Guard: MaxPressure physical queue verification + min_green clearance protection.
    """

    def __init__(self, model_path: Optional[str] = None, min_green: float = 7.0) -> None:
        self.marl = MARLController(model_path, min_green=min_green)
        self.max_pressure = MaxPressureController()
        self.min_green = min_green
        self.overrides = 0
        self.decisions = 0
        self.tls_ids: List[str] = []

    def reset(self, conn: Any) -> None:
        """Reset internal states for both MARL and MaxPressure sub-controllers."""
        self.marl.reset(conn)
        self.max_pressure.reset(conn)
        self.tls_ids = list(self.marl.tls_ids)
        self.overrides = 0
        self.decisions = 0

    def set_topology(self, net_file: str, net: Optional[Any] = None) -> None:
        """Propagate network topology to MARL sub-controller."""
        self.marl.set_topology(net_file, net=net)

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """Evaluate MARL actions on 5s intervals and validate every switch against Max-Pressure physics."""
        if step_num % DECISION_INTERVAL != 0 or not self.tls_ids:
            return {}

        marl_actions = self.marl.predict_actions(conn)
        self.max_pressure._lane_halting.clear()
        self.max_pressure._lane_total.clear()

        final_actions: Dict[str, int] = {}
        now = conn.simulation.getTime()

        for tls_id in self.tls_ids:
            action = marl_actions.get(tls_id, 0)
            logic_map = self.marl.program_logics.get(tls_id, {})
            try:
                active_program = conn.trafficlight.getProgram(tls_id)
                logic = logic_map.get(active_program)
                if logic is None or logic.type != 0 or not logic.phases:
                    continue

                phases = logic.phases
                current = conn.trafficlight.getPhase(tls_id)
                state = phases[current].state.lower()
                if "g" not in state or "y" in state:
                    continue

                spent = conn.trafficlight.getSpentDuration(tls_id)
                remaining = conn.trafficlight.getNextSwitch(tls_id) - now
                successor = self.max_pressure._next_green(phases, current)
                if successor is None:
                    continue

                cur_p = self.max_pressure._phase_pressure(conn, tls_id, phases, current)
                nxt_p = self.max_pressure._phase_pressure(conn, tls_id, phases, successor)

                # Guard 1: Drain-first / heavy cross-street queue -> switch immediately after min_green
                drained_with_waiting = cur_p < 0.35 and nxt_p >= 0.8
                heavy_cross_demand = nxt_p > (cur_p * 1.8 + SWITCH_PRESSURE)

                chosen = action
                if spent < self.min_green:
                    if action == 1:
                        self.overrides += 1
                    chosen = 0
                elif drained_with_waiting or heavy_cross_demand:
                    if action != 1:
                        self.overrides += 1
                    chosen = 1
                elif action == 1 and (nxt_p < 0.5 or (cur_p >= 0.8 and nxt_p < cur_p + 2.5)):
                    # Guard 2: Never switch into an empty cross-street or cut off an active platoon without clear gain
                    self.overrides += 1
                    chosen = 2 if cur_p >= 0.8 else 0

                final_actions[tls_id] = chosen
                if chosen == 1 and remaining > 1.0:
                    conn.trafficlight.setPhaseDuration(tls_id, 1.0)
                    self.decisions += 1
                elif chosen == 2 and cur_p >= 0.5:
                    extension = min(remaining + float(DECISION_INTERVAL), MAX_GREEN - spent)
                    if extension > remaining:
                        conn.trafficlight.setPhaseDuration(tls_id, extension)
                        self.decisions += 1
            except Exception:
                continue

        return final_actions

    def get_metrics(self) -> Dict[str, Any]:
        marl_metrics = self.marl.get_metrics()
        return {
            "signal_count": len(self.tls_ids),
            "signal_messages": marl_metrics.get("signal_messages", 0),
            "signal_decisions": self.decisions,
            "signal_overrides": self.overrides,
        }
