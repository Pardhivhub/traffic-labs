import argparse
import sys
import os
import logging
from pathlib import Path
import json

# Ensure backend directory is in path
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from environment.sumo_env import SumoTrafficEnv
from agents.dqn import DQNAgent
from live_sim_api import SimulationRequest
from live_sim_api import generate_network, generate_random_routes

logging.basicConfig(level=logging.INFO, format='%(levelname)s: %(message)s')
logger = logging.getLogger(__name__)

def train(args):
    # 1. Generate the static network and routes for training
    work_dir = Path("training_data/dqn")
    work_dir.mkdir(parents=True, exist_ok=True)
    
    net_file = work_dir / f"network_{args.grid}.net.xml"
    route_file = work_dir / f"routes_{args.grid}.rou.xml"
    
    req = SimulationRequest(
        grid_x=args.grid,
        grid_y=args.grid,
        traffic_level=args.traffic,
        simulation_steps=3600
    )
    
    logger.info("Generating training network...")
    generate_network(net_file, args.grid, args.grid, 200)
    logger.info("Generating training demand...")
    generate_random_routes(net_file, route_file, duration=3600, density=1.2)
    
    # 2. Initialize environment
    env = SumoTrafficEnv(net_file=net_file, route_file=route_file)
    
    # 3. Initialize Agent
    state_dim = 44 # 8 local + 4*8 neighbors + 4 global
    action_dim = 3 # 0: HOLD, 1: NEXT, 2: EXTEND
    
    agent = DQNAgent(
        state_dim=state_dim,
        action_dim=action_dim,
        lr=args.lr,
        batch_size=args.batch_size,
        buffer_size=100000
    )
    
    # Resume if requested
    if args.resume and os.path.exists(args.save_path):
        agent.load(args.save_path)
    
    logger.info(f"Starting DQN Training for {args.episodes} episodes on {args.grid}x{args.grid} grid.")
    
    best_reward = float('-inf')
    episode_rewards = []
    
    for episode in range(args.episodes):
        obs_dict = env.reset()
        episode_reward = 0
        steps = 0
        
        while True:
            # Select actions for all agents
            actions = {}
            for agent_id, obs in obs_dict.items():
                actions[agent_id] = agent.select_action(obs)
                
            # Step environment
            next_obs_dict, rewards_dict, dones_dict, _, _ = env.step(actions)
            
            # Store transitions and learn
            step_reward_sum = 0
            for agent_id in obs_dict.keys():
                reward = rewards_dict[agent_id]
                step_reward_sum += reward
                done = dones_dict[agent_id]
                agent.step(
                    obs_dict[agent_id],
                    actions[agent_id],
                    reward,
                    next_obs_dict[agent_id],
                    done
                )
                
            episode_reward += step_reward_sum
            steps += 1
            obs_dict = next_obs_dict
            
            if dones_dict["__all__"] or steps >= args.max_steps:
                break
                
        episode_rewards.append(episode_reward)
        logger.info(f"Episode {episode+1}/{args.episodes} | Reward: {episode_reward:.2f} | Epsilon: {agent.epsilon:.3f}")
        
        # Save best model
        if episode_reward > best_reward:
            best_reward = episode_reward
            logger.info(f"New best reward! Saving model to {args.save_path}")
            agent.save(args.save_path)
            
    env.close()
    
    # Save learning curve
    log_path = Path("logs/dqn_learning_curve.json")
    log_path.parent.mkdir(exist_ok=True)
    with open(log_path, "w") as f:
        json.dump(episode_rewards, f)
        
    logger.info("Training complete!")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--grid", type=int, default=3, help="Grid size (e.g. 3 for 3x3)")
    parser.add_argument("--traffic", type=str, default="medium", help="Traffic density")
    parser.add_argument("--episodes", type=int, default=50, help="Number of training episodes")
    parser.add_argument("--max-steps", type=int, default=200, help="Max steps per episode")
    parser.add_argument("--lr", type=float, default=1e-3, help="Learning rate")
    parser.add_argument("--batch-size", type=int, default=64, help="Batch size")
    parser.add_argument("--save-path", type=str, default="models/dqn_best.pt", help="Path to save best model")
    parser.add_argument("--resume", action="store_true", help="Resume from existing model")
    
    args = parser.parse_args()
    train(args)
