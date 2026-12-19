import argparse
import sys
import os
import logging
from pathlib import Path
from pprint import pprint

sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from evaluation.benchmark import BenchmarkRunner

logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')

def main():
    parser = argparse.ArgumentParser(description="Test MARL/Hybrid model generalization")
    parser.add_argument("--model", type=str, default="models/marl_best.pt", help="Path to trained model")
    parser.add_argument("--output", type=str, default="results/generalization.json")
    args = parser.parse_args()

    # The benchmark runner will spin up the environment with the requested controller.
    # In a full implementation, we would pass the model path to the controller.
    # For now, this script just runs the benchmark across multiple diverse scenarios.
    
    controllers = ["fixed", "max_pressure", "hybrid"]
    scenarios = ["low_3x3", "medium_5x5", "rush_7x7", "incident"]
    
    runner = BenchmarkRunner()
    results = runner.run(controller_types=controllers, scenarios=scenarios, seeds=1)
    runner.save(args.output)
    
    print("\n=== GENERALIZATION RESULTS ===")
    headers = ["Scenario"] + controllers
    print("| " + " | ".join(headers) + " |")
    print("|" + "|".join(["---" for _ in range(len(headers) + 1)]) + "|")
    
    for scenario in scenarios:
        row = [scenario]
        for ctrl in controllers:
            runs = results["data"][scenario].get(ctrl, [])
            if not runs or "error" in runs[0]:
                row.append("ERR")
            else:
                avg_delay = sum(r["delay"] for r in runs) / len(runs)
                row.append(f"{avg_delay:.1f}s")
        print("| " + " | ".join(row) + " |")

if __name__ == "__main__":
    main()
