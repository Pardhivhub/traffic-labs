"""Max-Pressure adaptive traffic signal controller."""

from typing import Dict, Any, List, Optional
import logging
from .base import TrafficController

logger = logging.getLogger(__name__)

MIN_GREEN: float = 7.0        # Minimum green duration in seconds
MAX_GREEN: float = 48.0       # Maximum green duration in seconds
DECIDE_INTERVAL: float = 3.0  # Decision re-evaluation interval in seconds
SWITCH_PRESSURE: float = 3.0  # Hysteresis gap to avoid 6s yellow thrashing


class SignalAgent:
    """Represents state and statistics for a single signalized intersection."""

    def __init__(self, tls_id: str) -> None:
        self.id = tls_id
        self.queue: int = 0
        self.last_decision: str = "HOLD"
        self.messages_sent: int = 0
        self.messages_received: int = 0
        self.phase_extensions: int = 0
        self.phase_switches: int = 0


class MaxPressureController(TrafficController):
    """
    Decentralized Max-Pressure traffic controller.
    Prioritizes phases with the highest upstream queue pressure relative to downstream capacity.
    """

    def __init__(self) -> None:
        self.agents: Dict[str, SignalAgent] = {}
        self.controlled_links: Dict[str, List[Any]] = {}
        self.program_logics: Dict[str, Dict[str, Any]] = {}
        self._lane_halting: Dict[str, int] = {}
        self._lane_total: Dict[str, int] = {}
        self.network_messages: int = 0
        self.decisions: int = 0

    def reset(self, conn: Any) -> None:
        """Reset internal agents and cache controlled links & logics for all traffic lights."""
        self.agents.clear()
        self.controlled_links.clear()
        self.program_logics.clear()
        self._lane_halting.clear()
        self._lane_total.clear()
        self.network_messages = 0
        self.decisions = 0
        for tls_id in conn.trafficlight.getIDList():
            try:
                logics = {
                    lg.programID: lg for lg in conn.trafficlight.getAllProgramLogics(tls_id)
                }
                if not logics:
                    continue
                links = conn.trafficlight.getControlledLinks(tls_id)
                if not links:
                    continue
            except Exception:
                continue
            self.agents[tls_id] = SignalAgent(tls_id)
            self.controlled_links[tls_id] = links
            self.program_logics[tls_id] = logics

    def _get_lane_halting(self, conn: Any, lane_id: str) -> int:
        val = self._lane_halting.get(lane_id)
        if val is None:
            val = conn.lane.getLastStepHaltingNumber(lane_id)
            self._lane_halting[lane_id] = val
        return val

    def _get_lane_total(self, conn: Any, lane_id: str) -> int:
        val = self._lane_total.get(lane_id)
        if val is None:
            val = conn.lane.getLastStepVehicleNumber(lane_id)
            self._lane_total[lane_id] = val
        return val

    def _phase_pressure(self, conn: Any, tls_id: str, phases: List[Any], phase_idx: int) -> float:
        """
        Calculate pressure for a candidate phase using halting + approaching demand:
        Pressure = sum over active green links: (in_halting + 0.45 * in_moving - 0.3 * out_halting)
        """
        pressure = 0.0
        state = phases[phase_idx].state
        all_links = self.controlled_links.get(tls_id, [])

        for idx, char in enumerate(state):
            if char not in ("G", "g"):
                continue
            if idx >= len(all_links):
                continue
            for link in (all_links[idx] or []):
                if not link:
                    continue
                try:
                    in_halting = self._get_lane_halting(conn, link[0])
                    in_total = self._get_lane_total(conn, link[0])
                    in_moving = max(0, in_total - in_halting)
                    out_halting = self._get_lane_halting(conn, link[1]) if link[1] else 0
                    pressure += in_halting + 0.45 * in_moving - 0.3 * out_halting
                except Exception:
                    pass
        return pressure

    @staticmethod
    def _next_green(phases: List[Any], current: int) -> Optional[int]:
        """Find the configured successor green through an unambiguous clearance path."""
        current_state = phases[current].state.lower()
        clearing = set()
        phase_index = current

        for _ in range(len(phases) - 1):
            successors = phases[phase_index].next
            if len(successors) > 1:
                return None
            phase_index = successors[0] if successors else (phase_index + 1) % len(phases)
            if phase_index == current:
                return None
            phase = phases[phase_index]
            state = phase.state.lower()
            if phase.duration <= 0 or len(state) != len(current_state):
                return None

            gaining = any(signal == "g" and current_state[i] != "g" for i, signal in enumerate(state))
            if gaining:
                dropping = {i for i, signal in enumerate(current_state) if signal == "g" and state[i] != "g"}
                return phase_index if "y" not in state and dropping and dropping <= clearing else None

            for i, signal in enumerate(state):
                if signal == "g" and (current_state[i] != "g" or i in clearing):
                    return None
                if signal == "y" and current_state[i] == "g":
                    clearing.add(i)

        return None

    def _choose(self, conn: Any, agent: SignalAgent, step_num: int) -> None:
        """Adjust green timing and let SUMO run every configured clearance phase."""
        try:
            now = conn.simulation.getTime()

            agent.last_decision = "HOLD"
            tls = agent.id
            active_program = conn.trafficlight.getProgram(tls)
            logic_map = self.program_logics.get(tls)
            if not logic_map:
                logic_map = {lg.programID: lg for lg in conn.trafficlight.getAllProgramLogics(tls)}
                self.program_logics[tls] = logic_map
            logic = logic_map.get(active_program)
            if logic is None or logic.type != 0 or not logic.phases:
                return

            phases = logic.phases
            current = conn.trafficlight.getPhase(tls)
            state = phases[current].state.lower()
            if "g" not in state or "y" in state:
                agent.last_decision = "HOLD_CLEARANCE"
                return

            spent = conn.trafficlight.getSpentDuration(tls)
            if spent < MIN_GREEN:
                return

            successor = self._next_green(phases, current)
            if successor is None:
                return

            remaining = conn.trafficlight.getNextSwitch(tls) - now
            current_pressure = self._phase_pressure(conn, tls, phases, current)
            next_pressure = self._phase_pressure(conn, tls, phases, successor)

            # Drain-first adaptive rule:
            # 1) If current green approach is empty/drained and cross-street is waiting -> switch immediately
            # 2) If cross-street queue is dramatically heavier (> 2x + SWITCH_PRESSURE) -> switch
            # 3) Otherwise if current green still has vehicles -> extend green to flush platoon without 6s yellow loss
            drained_with_waiting = current_pressure < 0.35 and next_pressure >= 0.8
            heavy_cross_demand = next_pressure > (current_pressure * 1.8 + SWITCH_PRESSURE)
            if (drained_with_waiting or heavy_cross_demand) and remaining > 1.0:
                conn.trafficlight.setPhaseDuration(tls, 1.0)
                agent.last_decision = "END_GREEN"
                agent.phase_switches += 1
            elif current_pressure >= 0.8:
                extension = min(remaining + DECIDE_INTERVAL, MAX_GREEN - spent)
                if extension <= remaining:
                    return
                conn.trafficlight.setPhaseDuration(tls, extension)
                agent.last_decision = "EXTEND_GREEN"
                agent.phase_extensions += 1
            else:
                return
            self.decisions += 1

        except Exception as e:
            logger.debug(f"Error evaluating MaxPressure for {agent.id}: {e}")
            agent.last_decision = "ERROR"

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """Process simulation step for all intersection agents on decision intervals."""
        if step_num % int(DECIDE_INTERVAL) != 0:
            return {}

        self._lane_halting.clear()
        self._lane_total.clear()
        self.network_messages += len(self.agents)

        for agent in self.agents.values():
            try:
                links = self.controlled_links.get(agent.id, [])
                agent.queue = sum(
                    self._get_lane_halting(conn, link[0])
                    for group in links
                    for link in group if link
                )
            except Exception:
                agent.queue = 0

            self._choose(conn, agent, step_num)

        return {}

    def get_metrics(self) -> Dict[str, Any]:
        return {
            "signal_count": len(self.agents),
            "signal_messages": self.network_messages,
            "signal_decisions": self.decisions
        }
