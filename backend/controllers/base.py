"""Abstract Base Controller and shared safe TLS helpers for traffic signal controllers."""

from abc import ABC
from typing import Dict, Any, List, Optional, Tuple


class TrafficController(ABC):
    """Abstract base class for all traffic signal controllers."""

    def reset(self, conn: Any) -> None:
        """Initialize or reset controller state at simulation start."""
        pass

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """
        Produce actions for all controlled signals.
        Returns a dictionary mapping signal IDs to actions or execution metadata.
        """
        return {}

    def get_metrics(self) -> Dict[str, Any]:
        """Return controller-specific metrics (e.g. decisions, message overhead)."""
        return {
            "signal_count": 0,
            "signal_messages": 0,
            "signal_decisions": 0
        }

    @staticmethod
    def discover_valid_tls(conn: Any) -> Tuple[List[str], Dict[str, Dict[str, Any]], Dict[str, List[Any]]]:
        """Collect traffic light IDs that have valid active program logics and controlled links."""
        valid_ids: List[str] = []
        program_logics: Dict[str, Dict[str, Any]] = {}
        controlled_links: Dict[str, List[Any]] = {}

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
            valid_ids.append(tls_id)
            program_logics[tls_id] = logics
            controlled_links[tls_id] = links

        return valid_ids, program_logics, controlled_links

    @staticmethod
    def safe_apply_action(
        conn: Any,
        tls_id: str,
        action: int,
        logic_map: Dict[str, Any],
        min_green: float = 10.0,
        max_green: float = 48.0,
        step_interval: float = 5.0,
    ) -> Optional[str]:
        """
        Apply discrete RL action (0=HOLD, 1=NEXT, 2=EXTEND) safely without skipping yellow clearances.
        Returns action label if a TraCI timing change was made, else None.
        """
        try:
            active_program = conn.trafficlight.getProgram(tls_id)
            logic = logic_map.get(active_program)
            if logic is None or logic.type != 0 or not logic.phases:
                return None

            current = conn.trafficlight.getPhase(tls_id)
            state = logic.phases[current].state.lower()
            if "g" not in state or "y" in state:
                return None

            spent = conn.trafficlight.getSpentDuration(tls_id)
            now = conn.simulation.getTime()
            remaining = conn.trafficlight.getNextSwitch(tls_id) - now

            if action == 1:
                if spent >= min_green and remaining > 1.0:
                    conn.trafficlight.setPhaseDuration(tls_id, 1.0)
                    return "END_GREEN"
            elif action == 2:
                extension = min(remaining + step_interval, max_green - spent)
                if extension > remaining:
                    conn.trafficlight.setPhaseDuration(tls_id, extension)
                    return "EXTEND_GREEN"
        except Exception:
            return None
        return None
