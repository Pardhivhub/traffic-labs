"""Agents package providing RL policies and LLM advisory generators."""

from importlib import import_module

from .llm_advisor import generate_ai_report

__all__ = [
    "DQNAgent",
    "DQNNetwork",
    "ReplayBuffer",
    "generate_ai_report"
]


_LAZY_EXPORTS = {
    "DQNAgent": ".dqn",
    "DQNNetwork": ".dqn",
    "ReplayBuffer": ".dqn",
}


def __getattr__(name):
    if name not in _LAZY_EXPORTS:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    return getattr(import_module(_LAZY_EXPORTS[name], __name__), name)
