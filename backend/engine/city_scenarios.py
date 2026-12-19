"""
City Scenario Generator for traffic-labs
Generates realistic urban network topologies beyond simple rectangular grids.

Supported scenarios:
  - downtown_cbd: Dense grid with one-way streets, mixed lane counts, narrow/wide arterials
  - railway_hub: Central bottleneck station with heavy radial inflow
  - random_city: Organic irregular layout with T-junctions, dead ends, varying road widths
"""

import subprocess
import os
import random
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Optional

# Try to locate netgenerate
NETGENERATE_BIN = os.environ.get("NETGENERATE_BIN", "netgenerate")
NETCONVERT_BIN = os.environ.get("NETCONVERT_BIN", "netconvert")


def generate_downtown_cbd(
    net_file: Path,
    grid_size: int = 6,
    block_length: int = 150,
    seed: int = 42
):
    """
    Downtown CBD: Dense grid with one-way streets, turn lanes,
    mixed lane counts (2-4), and perturbation for realism.
    
    Simulates a city center with:
    - Tight blocks (150m default vs 300m for suburban)
    - Random lane counts (1-3 lanes per road)
    - Spatial perturbation so roads aren't perfectly straight
    - Turn lanes at major intersections
    """
    cmd = [
        NETGENERATE_BIN,
        "--grid",
        "--grid.x-number", str(grid_size),
        "--grid.y-number", str(grid_size),
        "--grid.x-length", str(block_length),
        "--grid.y-length", str(block_length),
        "--grid.attach-length", str(block_length // 2),
        # Realism
        "--default.lanenumber", "3",
        "--random-lanenumber",          # Vary lanes 1-3 randomly
        "--turn-lanes", "1",            # Add dedicated left-turn lanes
        "--turn-lanes.length", "50",
        "--no-turnarounds",
        # Traffic lights
        "--tls.guess", "true",
        "--tls.default-type", "actuated",
        # Speed
        "--default.speed", "13.89",     # 50 km/h city speed
        "--seed", str(seed),
        "--no-warnings", "true",
        "-o", str(net_file)
    ]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"Downtown CBD generation failed:\n{result.stderr[:1000]}")

    # Post-process: Convert some streets to one-way & apply realistic curved road properties & speeds
    _add_one_way_streets(net_file, fraction=0.3, seed=seed)
    _apply_realistic_road_properties(net_file, seed=seed)

    return {
        "type": "downtown_cbd",
        "grid_size": grid_size,
        "block_length": block_length,
        "description": f"Dense {grid_size}x{grid_size} CBD with one-way streets, turn lanes, mixed lane counts"
    }


def generate_railway_hub(
    net_file: Path,
    arms: int = 8,
    circles: int = 4,
    arm_length: int = 200,
    seed: int = 42
):
    """
    Railway/Bus Station Hub: Spider-web topology with heavy radial inflow.
    
    Simulates a transit hub like a railway station area:
    - Central node = the station area (massive bottleneck)
    - Radiating arms = arterial roads feeding the station
    - Concentric circles = ring roads for distribution
    - High lane count on inner rings, fewer on outer
    """
    cmd = [
        NETGENERATE_BIN,
        "--spider",
        "--spider.arm-number", str(arms),
        "--spider.circle-number", str(circles),
        "--spider.space-radius", str(arm_length),
        "--spider.attach-length", str(arm_length),
        # Realism
        "--default.lanenumber", "2",
        "--turn-lanes", "1",
        "--turn-lanes.length", "40",
        "--no-turnarounds",
        # Traffic lights
        "--tls.guess", "true",
        "--tls.default-type", "actuated",
        # Speed
        "--default.speed", "11.11",     # 40 km/h near station
        "--seed", str(seed),
        "--no-warnings", "true",
        "-o", str(net_file)
    ]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"Railway hub generation failed:\n{result.stderr[:1000]}")

    _apply_realistic_road_properties(net_file, seed=seed)

    return {
        "type": "railway_hub",
        "arms": arms,
        "circles": circles,
        "arm_length": arm_length,
        "description": f"Spider-web transit hub with {arms} arterial roads and {circles} ring roads"
    }


def generate_random_city(
    net_file: Path,
    iterations: int = 80,
    min_distance: float = 100,
    max_distance: float = 300,
    connectivity: float = 0.6,
    seed: int = 42
):
    """
    Random Organic City: Irregular layout with T-junctions, dead ends,
    and varying road widths. Most realistic topology.
    
    Simulates an organic city that grew over time:
    - Irregular intersections (3-way, 4-way, 5-way)
    - Dead-end streets
    - Variable block sizes
    - Random lane counts
    """
    cmd = [
        NETGENERATE_BIN,
        "--rand",
        "--rand.iterations", str(iterations),
        "--rand.max-distance", str(max_distance),
        "--rand.min-distance", str(min_distance),
        "--rand.connectivity", str(connectivity),
        "--rand.min-angle", "45",
        # Neighbor distribution to create varied junctions
        "--rand.neighbor-dist1", "0.1",  # dead ends
        "--rand.neighbor-dist2", "0.2",  # L-bends
        "--rand.neighbor-dist3", "0.3",  # T-junctions
        "--rand.neighbor-dist4", "0.3",  # 4-way crossroads
        "--rand.neighbor-dist5", "0.1",  # 5-way
        # Realism
        "--default.lanenumber", "2",
        "--random-lanenumber",
        "--turn-lanes", "1",
        "--turn-lanes.length", "40",
        "--no-turnarounds",
        # Traffic lights
        "--tls.guess", "true",
        "--tls.default-type", "actuated",
        # Speed
        "--default.speed", "13.89",     # 50 km/h
        "--seed", str(seed),
        "--no-warnings", "true",
        "-o", str(net_file)
    ]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"Random city generation failed:\n{result.stderr[:1000]}")

    _apply_realistic_road_properties(net_file, seed=seed)

    return {
        "type": "random_city",
        "iterations": iterations,
        "connectivity": connectivity,
        "description": f"Organic city with ~{iterations} road segments, {connectivity:.0%} connectivity"
    }


def _add_one_way_streets(net_file: Path, fraction: float = 0.3, seed: int = 42):
    """
    Post-process a SUMO network to convert a fraction of streets to one-way.
    This is done by removing reverse edges from the .net.xml file.
    """
    rng = random.Random(seed)
    try:
        tree = ET.parse(str(net_file))
        root = tree.getroot()
        
        edges = [e for e in root.findall('edge') if not e.get('id', '').startswith(':')]
        
        # Find pairs (e.g. "A0B0" and "-A0B0" or bidirectional edges)
        edge_ids = {e.get('id') for e in edges}
        removed = set()
        
        for edge in edges:
            eid = edge.get('id')
            # Look for reverse edge pattern
            reverse_id = f"-{eid}" if not eid.startswith('-') else eid[1:]
            
            if reverse_id in edge_ids and eid not in removed and reverse_id not in removed:
                if rng.random() < fraction:
                    # Remove the reverse edge to make this one-way
                    for e in root.findall('edge'):
                        if e.get('id') == reverse_id:
                            root.remove(e)
                            removed.add(reverse_id)
                            break
        
        tree.write(str(net_file), xml_declaration=True, encoding='UTF-8')
    except Exception:
        pass  # If post-processing fails, keep the original network


def _apply_realistic_road_properties(net_file: Path, seed: int = 42):
    """
    Post-processes the SUMO network:
    1. Assigns dynamic speed limits based on road hierarchy (narrow alleys: 20 km/h, secondary: 35 km/h, avenues: 50 km/h)
    2. Curvifies straight road segments using quadratic Bezier curve interpolation.
    """
    rng = random.Random(seed)
    try:
        tree = ET.parse(str(net_file))
        root = tree.getroot()
        
        edges = [e for e in root.findall('edge') if not e.get('id', '').startswith(':')]
        
        for edge in edges:
            eid = edge.get('id', '')
            rand_val = rng.random()
            if rand_val < 0.35:
                speed_val = "5.55"  # 20 km/h (Narrow alley/local street)
            elif rand_val < 0.75:
                speed_val = "9.72"  # 35 km/h (Secondary city street)
            else:
                speed_val = "13.89" # 50 km/h (Main arterial avenue)
                
            for lane in edge.findall('lane'):
                lane.set('speed', speed_val)
                
                shape_str = lane.get('shape')
                if shape_str:
                    pts = [tuple(map(float, p.split(','))) for p in shape_str.split()]
                    if len(pts) == 2:
                        p1, p2 = pts[0], pts[1]
                        dx = p2[0] - p1[0]
                        dy = p2[1] - p1[1]
                        dist = (dx**2 + dy**2)**0.5
                        
                        if dist > 30: # Only curve roads longer than 30m
                            mx, my = (p1[0] + p2[0]) / 2.0, (p1[1] + p2[1]) / 2.0
                            nx, ny = -dy / dist, dx / dist
                            offset = (rng.random() - 0.5) * 16.0
                            cx, cy = mx + nx * offset, my + ny * offset
                            
                            curved_pts = []
                            for t in [0.0, 0.25, 0.5, 0.75, 1.0]:
                                bx = (1-t)**2 * p1[0] + 2*(1-t)*t * cx + t**2 * p2[0]
                                by = (1-t)**2 * p1[1] + 2*(1-t)*t * cy + t**2 * p2[1]
                                curved_pts.append(f"{bx:.2f},{by:.2f}")
                            
                            lane.set('shape', " ".join(curved_pts))

        tree.write(str(net_file), xml_declaration=True, encoding='UTF-8')
    except Exception as e:
        pass


# Registry of all available scenarios
CITY_SCENARIOS = {
    "downtown_cbd": {
        "generator": generate_downtown_cbd,
        "label": "Downtown CBD",
        "description": "Dense grid with one-way streets, turn lanes, mixed lane counts",
        "icon": "🏙️"
    },
    "railway_hub": {
        "generator": generate_railway_hub,
        "label": "Railway Station Hub",
        "description": "Spider-web transit hub with arterial roads and ring roads",
        "icon": "🚉"
    },
    "random_city": {
        "generator": generate_random_city,
        "label": "Random Organic City",
        "description": "Irregular layout with T-junctions, dead ends, varying road widths",
        "icon": "🏘️"
    }
}


def generate_city_network(scenario: str, net_file: Path, seed: int = 42, **kwargs) -> dict:
    """
    Generate a city network for the given scenario name.
    
    Args:
        scenario: One of 'downtown_cbd', 'railway_hub', 'random_city'
        net_file: Output path for the .net.xml file
        seed: Random seed for reproducibility
        **kwargs: Additional arguments passed to the specific generator
        
    Returns:
        dict with metadata about the generated network
    """
    if scenario not in CITY_SCENARIOS:
        raise ValueError(f"Unknown scenario '{scenario}'. Available: {list(CITY_SCENARIOS.keys())}")
    
    generator = CITY_SCENARIOS[scenario]["generator"]
    return generator(net_file=net_file, seed=seed, **kwargs)
