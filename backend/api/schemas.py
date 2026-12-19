"""Data schemas for simulation requests, results, and building configurations."""

from typing import List, Dict, Any, Literal, Optional
from pydantic import BaseModel, Field


class Building(BaseModel):
    """Represents a development zone / building contributing to traffic demand."""
    id: str
    land_use: str
    size: float = Field(ge=0, allow_inf_nan=False)
    cell: str = ""  # Grid cell, e.g. "B2", or map label
    lat: Optional[float] = None
    lng: Optional[float] = None
    edge_id: Optional[str] = None
    enabled: bool = True
    proposed: bool = False


class CustomRoute(BaseModel):
    """User-defined route corridor drawn on a real map."""
    id: str
    name: str = ""
    from_edge: str
    to_edge: str
    edge_ids: List[str] = Field(default_factory=list)
    coords: List[List[float]] = Field(default_factory=list)
    vehicle_count: int = 40
    vtype: str = "car"


class RoadModification(BaseModel):
    """User-edited road geometry (lane count, lane width, speed limit)."""
    edge_id: str
    lanes: int = 2
    lane_width_m: float = 3.2
    speed_mps: Optional[float] = None


class SimulationRequest(BaseModel):
    """Parameters for running a traffic simulation."""
    grid_x: int = 5
    grid_y: int = 5
    grid_length: int = 200
    traffic_level: str = "medium"
    peak: str = "AM"
    disruption: str = "none"
    disruption_roads: int = 2
    blocked_roads: List[str] = Field(default_factory=list)
    buildings: List[Building] = Field(default_factory=list)
    custom_routes: List[CustomRoute] = Field(default_factory=list)
    road_modifications: List[RoadModification] = Field(default_factory=list)
    ab_width_compare: bool = True
    bbox: Optional[List[float]] = None
    controller_type: Literal["fixed", "max_pressure", "dqn", "marl", "hybrid", "auto"] = "max_pressure"
    city_scenario: str = "grid"
    create_target_car: bool = True
    simulation_steps: int = Field(default=600, ge=1, le=7200)
    seed: int = Field(default=42, ge=0, le=2_147_483_647)


class SimulationResult(BaseModel):
    """Complete simulation result metrics, trajectories, and civil assessment."""
    success: bool
    baseline_duration: float = 0
    baseline_delay: float = 0
    intelligent_duration: float = 0
    intelligent_delay: float = 0
    vehicles: int = 0
    baseline_completed_building_trips: Dict[str, int] = Field(default_factory=dict)
    intelligent_completed_building_trips: Dict[str, int] = Field(default_factory=dict)
    baseline_network_delay: float = 0
    intelligent_network_delay: float = 0
    baseline_average_speed: float = 0
    intelligent_average_speed: float = 0
    queue_reduction_pct: float = 0
    delay_reduction_pct: float = 0
    waiting_reduction_pct: float = 0
    stops_reduction_pct: float = 0
    throughput_change_pct: float = 0
    signal_count: int = 0
    signal_messages: int = 0
    signal_decisions: int = 0
    buildings: List[Dict[str, Any]] = Field(default_factory=list)
    ite_demand: List[Dict[str, Any]] = Field(default_factory=list)
    los: Dict[str, Any] = Field(default_factory=dict)
    eco_metrics: Dict[str, Any] = Field(default_factory=dict)
    baseline_trajectories: Dict[str, List] = Field(default_factory=dict)
    intelligent_trajectories: Dict[str, List] = Field(default_factory=dict)
    baseline_step_stats: List[List[float]] = Field(default_factory=list)
    intelligent_step_stats: List[List[float]] = Field(default_factory=list)
    baseline_signal_states: Dict[str, List[int]] = Field(default_factory=dict)
    intelligent_signal_states: Dict[str, List[int]] = Field(default_factory=dict)
    baseline_route: List[List[float]] = Field(default_factory=list)
    optimized_route: List[List[float]] = Field(default_factory=list)
    target_route_metrics: Dict[str, Any] = Field(default_factory=dict)
    road_modifications_applied: List[Dict[str, Any]] = Field(default_factory=list)
    ab_width_compare: bool = False
    grid_geometry: List[List[List[float]]] = Field(default_factory=list)
    baseline_outline_geometry: List[Dict[str, Any]] = Field(default_factory=list)
    outline_geometry: List[Dict[str, Any]] = Field(default_factory=list)
    disrupted_roads: List[List[List[float]]] = Field(default_factory=list)
    intersection_nodes: Dict[str, List[float]] = Field(default_factory=dict)
    map_center: Optional[List[float]] = None
    selected_controller: str = "max_pressure"
    benchmark_status: str = "manual"
    matched_trips: int = 0
    baseline_completed_trips: int = 0
    comparison_completed_trips: int = 0
    baseline_unfinished_trips: int = 0
    comparison_unfinished_trips: int = 0
    demo: Optional[Dict[str, Any]] = None
    scenario_comparisons: List[Dict[str, Any]] = Field(default_factory=list)
    seed: int = 42
    model_leaderboard: List[Dict[str, Any]] = Field(default_factory=list)
    intersection_analytics: List[Dict[str, Any]] = Field(default_factory=list)
    construction_impact: Dict[str, Any] = Field(default_factory=dict)
    engineering_recommendations: List[Dict[str, Any]] = Field(default_factory=list)
    ai_report: str = ""
    error: Optional[str] = None
