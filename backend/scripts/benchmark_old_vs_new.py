"""Benchmark old grid-trained vs new real-OSM-trained DQN/MARL checkpoints across dense and sparse real areas."""

import os
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Tuple

import sumolib

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from controllers.dqn_controller import DQNController
from controllers.fixed_time import FixedTimeController
from controllers.hybrid import HybridController
from controllers.marl_controller import MARLController
from controllers.max_pressure import MaxPressureController
from engine.network_builder import generate_random_routes
from engine.simulation_runner import run_simulation


def build_test_areas(work_dir: Path) -> List[Tuple[str, str, Path, Path, int]]:
    repo_root = BACKEND_DIR.parent
    osm_cache = repo_root / "results" / "osm_cache"
    real_osm = BACKEND_DIR / "training_data" / "real_osm"

    areas = [
        ("Dense", "Yelahanka Held-Out", real_osm / "yelahanka_test_heldout.net.xml", 1.2, 101),
        ("Dense", "BLR Dense (35 TLS)", osm_cache / "d919ea3505760159.net.xml", 1.2, 102),
        ("Sparse", "BLR Few-TLS (6 TLS)", osm_cache / "eb861259c7cd46be.net.xml", 1.2, 103),
        ("Sparse", "BLR Very-Few (2 TLS)", osm_cache / "000e73c5b72a2e5b.net.xml", 1.2, 104),
    ]

    prepared: List[Tuple[str, str, Path, Path, int]] = []
    work_dir.mkdir(parents=True, exist_ok=True)
    for kind, label, net_path, density, seed in areas:
        if not net_path.exists():
            print(f"[SKIP] Missing {net_path}")
            continue
        net = sumolib.net.readNet(str(net_path))
        tls_count = sum(1 for n in net.getNodes() if n.getType() == "traffic_light")
        rou_path = work_dir / f"{net_path.stem}_eval.rou.xml"
        if not rou_path.exists():
            generate_random_routes(
                net_path, rou_path, duration=600, density=density, min_distance=200, seed=seed
            )
        prepared.append((kind, label, net_path, rou_path, tls_count))
    return prepared


def main() -> None:
    models_dir = BACKEND_DIR / "models"
    dqn_old = models_dir / "dqn_grid_backup.pt"
    dqn_new = models_dir / "dqn_best.pt"
    marl_old = models_dir / "marl_grid_backup.pt"
    marl_new = models_dir / "marl_best.pt"

    work_dir = BACKEND_DIR / "training_data" / "real_osm" / "eval"
    areas = build_test_areas(work_dir)

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        for kind, label, net_path, rou_path, tls_count in areas:
            print(f"\n=== [{kind}] {label} ({tls_count} TLS in net) ===")
            print(
                f"{'Controller':<22} | {'Delay(s)':>8} | {'Travel(s)':>9} | {'Speed':>6} | {'Done':>5} | {'vs Fixed':>9}"
            )
            print("-" * 74)

            net = sumolib.net.readNet(str(net_path))
            controllers = [
                ("Fixed-Time", FixedTimeController()),
                ("DQN (Old Grid)", DQNController(model_path=str(dqn_old))),
                ("DQN (New Real-OSM)", DQNController(model_path=str(dqn_new))),
                ("MARL (Old Grid)", MARLController(model_path=str(marl_old))),
                ("MARL (New Real-OSM)", MARLController(model_path=str(marl_new))),
                ("Max-Pressure", MaxPressureController()),
                ("Hybrid (New MARL)", HybridController(model_path=str(marl_new))),
            ]

            base_delay = None
            for cname, ctrl in controllers:
                if hasattr(ctrl, "set_topology"):
                    ctrl.set_topology(str(net_path), net=net)
                trip_file = tmp / f"{net_path.stem}_{cname.replace(' ', '_')}.xml"
                summary, _, _ = run_simulation(
                    net_file=net_path,
                    route_files=str(rou_path),
                    tripinfo_file=trip_file,
                    duration=600,
                    controller=ctrl,
                    net=net,
                    seed=42,
                    collect_replay=False,
                )
                d = summary["average_delay"]
                t = summary["average_duration"]
                s = summary["average_speed"]
                c = summary["vehicles_completed"]
                if base_delay is None:
                    base_delay = d
                    delta_str = "baseline"
                else:
                    pct = ((base_delay - d) / base_delay * 100.0) if base_delay > 0 else 0.0
                    delta_str = f"{pct:+.1f}%"
                print(
                    f"{cname:<22} | {d:8.2f} | {t:9.2f} | {s:6.2f} | {c:5d} | {delta_str:>9}"
                )


if __name__ == "__main__":
    main()
