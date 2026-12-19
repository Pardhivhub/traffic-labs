import argparse
import sys
import os
import logging
from pprint import pprint

# Ensure backend directory is in path
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from evaluation.benchmark import BenchmarkRunner
from evaluation.scenarios import SCENARIOS

logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')

def main():
    parser = argparse.ArgumentParser(description="Run traffic-labs ablation study / benchmark")
    parser.add_argument("--controllers", type=str, default="fixed,max_pressure",
                        help="Comma-separated list of controllers to test (fixed, max_pressure, dqn, marl, hybrid)")
    parser.add_argument("--scenarios", type=str, default="low_3x3,medium_5x5",
                        help="Comma-separated list of scenarios to test, or 'all'")
    parser.add_argument("--seeds", type=int, default=1,
                        help="Number of runs per configuration")
    parser.add_argument("--output", type=str, default="results/ablation.json",
                        help="Path to save JSON results")
    
    args = parser.parse_args()
    
    controllers = [c.strip() for c in args.controllers.split(",")]
    
    if args.scenarios == "all":
        scenarios = list(SCENARIOS.keys())
    else:
        scenarios = [s.strip() for s in args.scenarios.split(",")]
        
    runner = BenchmarkRunner()
    results = runner.run(controller_types=controllers, scenarios=scenarios, seeds=args.seeds)
    
    runner.save(args.output)
    
    print("\n=== ABLATION RESULTS SUMMARY ===")
    
    # Print a simple markdown table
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
                # Average delay across seeds
                avg_delay = sum(r["delay"] for r in runs) / len(runs)
                row.append(f"{avg_delay:.1f}s")
        print("| " + " | ".join(row) + " |")

if __name__ == "__main__":
    main()
