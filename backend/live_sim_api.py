"""
traffic-labs — Live Simulation API Facade
----------------------------------------
This module re-exports the modularized traffic-labs architecture:
- FastAPI Application (`app`)
- Schemas (`SimulationRequest`, `SimulationResult`, `Building`)
- Engine functions (`simulate`, `generate_network`, `generate_random_routes`, etc.)
"""

import sys
import os

# Ensure backend root is on PYTHONPATH
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from main import app
from api.schemas import Building, SimulationRequest, SimulationResult
from api.routes import simulate, health
from engine.network_builder import (
    generate_network,
    read_network,
    get_edges,
    build_signal_graph,
    generate_random_routes
)
from engine.simulation_runner import NetworkMetrics, run_simulation
from standards.hcm_los import get_los, compare_los
from standards.eco_metrics import calculate_eco
from standards.ite_trips import (
    ITE,
    calculate_ite_trips,
    calculate_building_demand,
    find_edge_for_cell,
    create_building_trips
)
from agents.llm_advisor import generate_ai_report

__all__ = [
    "app",
    "simulate",
    "health",
    "Building",
    "SimulationRequest",
    "SimulationResult",
    "generate_network",
    "read_network",
    "get_edges",
    "build_signal_graph",
    "generate_random_routes",
    "NetworkMetrics",
    "run_simulation",
    "get_los",
    "compare_los",
    "calculate_eco",
    "ITE",
    "calculate_ite_trips",
    "calculate_building_demand",
    "find_edge_for_cell",
    "create_building_trips",
    "generate_ai_report"
]

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001)