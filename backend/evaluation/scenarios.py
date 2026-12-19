import logging
from typing import Dict, Any, List

logger = logging.getLogger(__name__)

def get_scenario(name: str) -> Dict[str, Any]:
    """Get predefined scenario configuration by name."""
    if name not in SCENARIOS:
        raise ValueError(f"Scenario {name} not found. Available: {list(SCENARIOS.keys())}")
    return SCENARIOS[name]

# Default hospital block to create uneven demand
hospital_config = {
    "id": "hospital_1",
    "ite_code": "610",
    "land_use": "Hospital",
    "size": 500,
    "unit": "bed",
    "peak": "AM",
    "trip_rate": 0.9,
    "cell": "1_1"
}

office_config = {
    "id": "office_1",
    "ite_code": "710",
    "land_use": "Office",
    "size": 200,
    "unit": "ksf",
    "peak": "AM",
    "trip_rate": 1.2,
    "cell": "3_3"
}


# Predefined evaluation scenarios across different grid sizes
SCENARIOS = {
    "low_3x3": {
        "grid_x": 3,
        "grid_y": 3,
        "grid_length": 300,
        "traffic_level": "low",
        "simulation_steps": 1200,
        "buildings": [],
        "blocked_roads": []
    },
    "medium_5x5": {
        "grid_x": 5,
        "grid_y": 5,
        "grid_length": 300,
        "traffic_level": "medium",
        "simulation_steps": 1200,
        "buildings": [],
        "blocked_roads": []
    },
    "heavy_5x5": {
        "grid_x": 5,
        "grid_y": 5,
        "grid_length": 300,
        "traffic_level": "high",
        "simulation_steps": 1200,
        "buildings": [],
        "blocked_roads": []
    },
    "rush_7x7": {
        "grid_x": 7,
        "grid_y": 7,
        "grid_length": 300,
        "traffic_level": "high",
        "simulation_steps": 1800,
        "buildings": [],
        "blocked_roads": []
    },
    "incident": {
        "grid_x": 5,
        "grid_y": 5,
        "grid_length": 300,
        "traffic_level": "medium",
        "simulation_steps": 1200,
        "buildings": [],
        "blocked_roads": ["E0_0to1_0"]
    },
    "uneven": {
        "grid_x": 5,
        "grid_y": 5,
        "grid_length": 300,
        "traffic_level": "medium",
        "simulation_steps": 1200,
        "buildings": [hospital_config, office_config],
        "blocked_roads": []
    },
    "baseline_cbd": {
        "grid_x": 4,
        "grid_y": 4,
        "grid_length": 300,
        "traffic_level": "medium",
        "simulation_steps": 3600,
        "buildings": [hospital_config, office_config],
        "blocked_roads": []
    }
}
