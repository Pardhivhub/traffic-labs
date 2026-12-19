"""Fixed-time baseline controller."""

from typing import Dict, Any
from .base import TrafficController


class FixedTimeController(TrafficController):
    """
    Baseline controller allowing SUMO to execute its default
    pre-timed static signal plans without dynamic intervention.
    """

    def step(self, conn: Any, step_num: int) -> Dict[str, Any]:
        """Passive step letting SUMO internal signal timer progress."""
        return {}
