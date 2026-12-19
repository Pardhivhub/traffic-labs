"""Controllers package exposing signal control algorithms."""

from importlib import import_module

from .base import TrafficController
from .fixed_time import FixedTimeController
from .max_pressure import MaxPressureController

__all__ = [
    "TrafficController",
    "FixedTimeController",
    "MaxPressureController",
    "DQNController",
    "MARLController",
    "HybridController"
]


_LAZY_EXPORTS = {
    "DQNController": ".dqn_controller",
    "MARLController": ".marl_controller",
    "HybridController": ".hybrid",
}


def __getattr__(name):
    if name not in _LAZY_EXPORTS:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    return getattr(import_module(_LAZY_EXPORTS[name], __name__), name)
