import logging
from typing import List, Dict, Any, Type
import time
import json
import os

from live_sim_api import simulate, SimulationRequest
from evaluation.scenarios import get_scenario

logger = logging.getLogger(__name__)

class BenchmarkRunner:
    """Runs ablation studies across multiple controllers and scenarios."""
    
    def __init__(self):
        self.results = {}

    def run(self, controller_types: List[str], scenarios: List[str], seeds: int = 1) -> Dict[str, Any]:
        """
        Run the benchmark matrix.
        
        Args:
            controller_types: List of controller names (e.g. ['fixed', 'max_pressure'])
            scenarios: List of scenario names from SCENARIOS
            seeds: Number of random seeds to test per configuration
        """
        self.results = {
            "metadata": {
                "timestamp": time.time(),
                "controllers": controller_types,
                "scenarios": scenarios,
                "seeds": seeds
            },
            "data": {}
        }

        for scenario_name in scenarios:
            scenario_config = get_scenario(scenario_name)
            self.results["data"][scenario_name] = {}
            
            for ctrl_type in controller_types:
                self.results["data"][scenario_name][ctrl_type] = []
                
                for i in range(seeds):
                    logger.info(f"Running {ctrl_type} on {scenario_name} (run {i+1}/{seeds})...")
                    
                    try:
                        # Convert traffic level strings expected by run_simulation
                        traffic_level = scenario_config.get("traffic_level", "medium")
                        
                        start_time = time.time()
                        
                        req = SimulationRequest(
                            seed=42 + i,
                            grid_x=scenario_config["grid_x"],
                            grid_y=scenario_config["grid_y"],
                            grid_length=scenario_config["grid_length"],
                            simulation_steps=scenario_config["simulation_steps"],
                            controller_type=ctrl_type,
                            traffic_level=traffic_level,
                            disruption="none",
                            disruption_roads=0,
                            blocked_roads=scenario_config.get("blocked_roads", []),
                            buildings=scenario_config.get("buildings", []),
                            create_target_car=False
                        )
                        
                        sim_result = simulate(req)
                        
                        if not sim_result.success:
                            raise RuntimeError(sim_result.error or "Simulation failed")
                        duration = time.time() - start_time
                        
                        metrics = {
                            "seed": req.seed,
                            "vehicles": sim_result.vehicles,
                            "matched_trips": sim_result.matched_trips,
                            "delay": sim_result.baseline_delay if ctrl_type == "fixed" else sim_result.intelligent_delay,
                            "speed": sim_result.baseline_average_speed if ctrl_type == "fixed" else sim_result.intelligent_average_speed,
                            "compute_time": duration
                        }
                        
                        self.results["data"][scenario_name][ctrl_type].append(metrics)
                        logger.info(f"  -> Delay: {metrics['delay']:.2f}s, Speed: {metrics['speed']:.2f}m/s")
                        
                    except Exception as e:
                        logger.error(f"Error running {ctrl_type} on {scenario_name}: {e}")
                        self.results["data"][scenario_name][ctrl_type].append({"error": str(e)})

        return self.results

    def save(self, filepath: str):
        """Save results to JSON."""
        os.makedirs(os.path.dirname(filepath), exist_ok=True)
        with open(filepath, 'w') as f:
            json.dump(self.results, f, indent=2)
        logger.info(f"Benchmark results saved to {filepath}")
