"""Train DQN and MARL traffic signal agents on real Yelahanka/Bengaluru OSM networks."""

import argparse
import json
import logging
import os
import shutil
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import sumolib
import traci

# Ensure backend/ is on sys.path
BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from agents.dqn import DQNAgent
from controllers.base import TrafficController
from engine.network_builder import generate_random_routes
from environment.reward import compute_reward
from environment.state import get_full_state

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("TrainRealOSM")


class RealOSMSumoEnv:
    """
    SUMO TraCI environment for real-world OSM networks.
    Matches DQNController / MARLController inference behavior:
    - Uses TrafficController.discover_valid_tls() to filter valid signals
    - Uses TrafficController.safe_apply_action() with min_green=10.0, step_interval=5.0
    - Uses 44-dim get_full_state() with optional topological neighbors
    """

    def __init__(
        self,
        net_file: Path,
        route_file: Path,
        step_length: int = 5,
        min_green: float = 10.0,
        use_neighbors: bool = False,
    ) -> None:
        self.net_file = str(net_file)
        self.route_file = str(route_file)
        self.step_length = step_length
        self.min_green = min_green
        self.use_neighbors = use_neighbors
        self.conn: Any = None
        self.label: str = str(uuid.uuid4())
        self.neighbors_map: Dict[str, List[str]] = {}
        self.agents: List[str] = []
        self.valid_set: set = set()
        self.program_logics: Dict[str, Dict[str, Any]] = {}

        if self.use_neighbors:
            net = sumolib.net.readNet(self.net_file)
            tls_nodes = [n for n in net.getNodes() if n.getType() == "traffic_light"]
            for node in tls_nodes:
                tls_id = node.getID()
                neighbors = [
                    n.getID()
                    for n in node.getNeighboringNodes()
                    if n.getType() == "traffic_light"
                ]
                self.neighbors_map[tls_id] = neighbors

    def reset(self) -> Dict[str, np.ndarray]:
        self.close()
        cmd = [
            "sumo",
            "-n",
            self.net_file,
            "-r",
            self.route_file,
            "--no-step-log",
            "true",
            "--no-warnings",
            "true",
            "--time-to-teleport",
            "120",
        ]
        traci.start(cmd, label=self.label)
        self.conn = traci.getConnection(self.label)
        self.agents, self.program_logics, _ = TrafficController.discover_valid_tls(
            self.conn
        )
        self.valid_set = set(self.agents)

        obs: Dict[str, np.ndarray] = {}
        cache: Dict[Any, Any] = {}
        for tls_id in self.agents:
            neighbors = (
                [n for n in self.neighbors_map.get(tls_id, []) if n in self.valid_set]
                if self.use_neighbors
                else []
            )
            obs[tls_id] = get_full_state(self.conn, tls_id, neighbors, cache=cache)
        return obs

    def step(
        self, actions: Dict[str, int]
    ) -> Tuple[Dict[str, np.ndarray], Dict[str, float], Dict[str, bool]]:
        if not self.conn:
            raise RuntimeError("SUMO connection inactive.")

        for tls_id, action in actions.items():
            TrafficController.safe_apply_action(
                self.conn,
                tls_id,
                int(action),
                self.program_logics.get(tls_id, {}),
                min_green=self.min_green,
                step_interval=float(self.step_length),
            )

        for _ in range(self.step_length):
            self.conn.simulationStep()

        obs: Dict[str, np.ndarray] = {}
        rewards: Dict[str, float] = {}
        dones: Dict[str, bool] = {}
        cache: Dict[Any, Any] = {}
        is_done = self.conn.simulation.getMinExpectedNumber() <= 0

        for tls_id in self.agents:
            neighbors = (
                [n for n in self.neighbors_map.get(tls_id, []) if n in self.valid_set]
                if self.use_neighbors
                else []
            )
            obs[tls_id] = get_full_state(self.conn, tls_id, neighbors, cache=cache)
            rewards[tls_id] = compute_reward(
                self.conn, tls_id, action=actions.get(tls_id, 0)
            )
            dones[tls_id] = is_done

        dones["__all__"] = is_done
        return obs, rewards, dones

    def close(self) -> None:
        if self.conn:
            try:
                self.conn.close()
            except Exception:
                pass
            finally:
                self.conn = None


def prepare_scenarios(work_dir: Path) -> List[Tuple[str, Path, Path]]:
    """Build (name, net_file, route_file) training scenarios across real OSM maps."""
    repo_root = BACKEND_DIR.parent
    osm_cache = repo_root / "results" / "osm_cache"
    real_osm_dir = BACKEND_DIR / "training_data" / "real_osm"

    candidate_nets = [
        ("yelahanka_1", real_osm_dir / "yelahanka_train_1.net.xml", 1.0, 42),
        ("yelahanka_2", real_osm_dir / "yelahanka_train_2.net.xml", 1.2, 43),
        ("yelahanka_3", real_osm_dir / "yelahanka_train_3.net.xml", 1.5, 44),
        ("blr_cluster_a", osm_cache / "8ac2aa6ebb23d318.net.xml", 1.0, 45),
        ("blr_cluster_b", osm_cache / "77d2c6d999d5ce69.net.xml", 1.2, 46),
        ("blr_cluster_c", osm_cache / "be4fbdc39af73770.net.xml", 1.4, 47),
    ]

    scenarios: List[Tuple[str, Path, Path]] = []
    work_dir.mkdir(parents=True, exist_ok=True)
    for name, net_path, density, seed in candidate_nets:
        if not net_path.exists():
            logger.warning(f"Skipping missing network: {net_path}")
            continue
        route_path = work_dir / f"{name}_d{density}.rou.xml"
        if not route_path.exists():
            logger.info(f"Generating real-map routes for {name} (density={density}s/veh)...")
            generate_random_routes(
                net_path,
                route_path,
                duration=1200,
                density=density,
                min_distance=250,
                seed=seed,
            )
        scenarios.append((name, net_path, route_path))
    return scenarios


def train_model(
    mode: str,
    scenarios: List[Tuple[str, Path, Path]],
    episodes: int,
    max_steps: int,
    save_path: Path,
    lr: float = 3e-4,
    batch_size: int = 128,
) -> List[float]:
    use_neighbors = mode == "marl"
    # Faster epsilon decay so models converge cleanly within real-map episodes
    agent = DQNAgent(
        state_dim=44,
        action_dim=3,
        lr=lr,
        batch_size=batch_size,
        buffer_size=150000,
        epsilon_start=1.0,
        epsilon_end=0.05,
        epsilon_decay=8000,
        target_update_freq=250,
    )

    best_avg_reward = float("-inf")
    episode_scores: List[float] = []

    logger.info(
        f"=== Training {mode.upper()} (use_neighbors={use_neighbors}) for {episodes} episodes across {len(scenarios)} real OSM maps ==="
    )

    for ep in range(episodes):
        sc_name, net_path, route_path = scenarios[ep % len(scenarios)]
        env = RealOSMSumoEnv(
            net_file=net_path,
            route_file=route_path,
            step_length=5,
            min_green=10.0,
            use_neighbors=use_neighbors,
        )
        try:
            obs_dict = env.reset()
            if not obs_dict:
                logger.warning(f"No valid TLS in {sc_name}, skipping.")
                continue

            total_reward = 0.0
            steps = 0
            while steps < max_steps:
                actions = {
                    aid: agent.select_action(obs) for aid, obs in obs_dict.items()
                }
                next_obs_dict, rewards_dict, dones_dict = env.step(actions)
                step_r = 0.0
                for aid in obs_dict:
                    r = rewards_dict[aid]
                    step_r += r
                    agent.step(
                        obs_dict[aid],
                        actions[aid],
                        r,
                        next_obs_dict[aid],
                        dones_dict[aid],
                    )
                total_reward += step_r / max(1, len(obs_dict))
                steps += 1
                obs_dict = next_obs_dict
                if dones_dict["__all__"]:
                    break

            avg_ep_reward = total_reward / max(1, steps)
            episode_scores.append(avg_ep_reward)
            logger.info(
                f"[{mode.upper()}] Ep {ep+1}/{episodes} ({sc_name}, {len(env.agents)} TLS) | "
                f"Mean Step Reward: {avg_ep_reward:.4f} | Steps: {agent.steps} | Eps: {agent.epsilon:.3f}"
            )

            # Save best checkpoint after initial exploration warms up
            if ep >= len(scenarios) and avg_ep_reward > best_avg_reward:
                best_avg_reward = avg_ep_reward
                agent.save(str(save_path))
                logger.info(f"  -> Saved new best {mode.upper()} checkpoint to {save_path}")
        finally:
            env.close()

    # Always ensure final trained model is saved if no post-warmup beat best
    if not save_path.exists() or best_avg_reward == float("-inf"):
        agent.save(str(save_path))

    return episode_scores


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--episodes", type=int, default=30, help="Episodes per model")
    parser.add_argument("--max-steps", type=int, default=120, help="Steps per episode (5s each = 600s)")
    parser.add_argument("--only", choices=["dqn", "marl", "both"], default="both")
    args = parser.parse_args()

    models_dir = BACKEND_DIR / "models"
    models_dir.mkdir(parents=True, exist_ok=True)

    # Back up grid-trained checkpoints once
    for name in ("dqn", "marl"):
        orig = models_dir / f"{name}_best.pt"
        backup = models_dir / f"{name}_grid_backup.pt"
        if orig.exists() and not backup.exists():
            shutil.copy2(orig, backup)
            logger.info(f"Backed up {orig.name} -> {backup.name}")

    work_dir = BACKEND_DIR / "training_data" / "real_osm"
    scenarios = prepare_scenarios(work_dir)
    if not scenarios:
        raise RuntimeError("No real OSM scenarios available for training.")

    results: Dict[str, List[float]] = {}
    if args.only in ("dqn", "both"):
        results["dqn"] = train_model(
            "dqn", scenarios, args.episodes, args.max_steps, models_dir / "dqn_best.pt"
        )
    if args.only in ("marl", "both"):
        results["marl"] = train_model(
            "marl", scenarios, args.episodes, args.max_steps, models_dir / "marl_best.pt"
        )

    log_path = BACKEND_DIR / "logs" / "real_osm_training_curve.json"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "w") as f:
        json.dump(results, f, indent=2)
    logger.info(f"All training complete! Curves saved to {log_path}")


if __name__ == "__main__":
    main()
