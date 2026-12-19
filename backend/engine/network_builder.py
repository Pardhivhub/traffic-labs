"""SUMO Network generation, road inspection, signal graph building, and route generation."""

import os
import sys
import subprocess
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import List, Dict, Any, Optional
import sumolib

SUMO_BIN = os.environ.get("SUMO_BIN", "/usr/local/bin/sumo")
NETGENERATE_BIN = os.environ.get("NETGENERATE_BIN", "/usr/local/bin/netgenerate")
SUMO_HOME = os.environ.get("SUMO_HOME", "/usr/local/share/sumo")

RANDOM_TRIPS = os.path.join(SUMO_HOME, "tools", "randomTrips.py")

if os.path.join(SUMO_HOME, "tools") not in sys.path:
    sys.path.append(os.path.join(SUMO_HOME, "tools"))


def generate_network(
    net_file: Path,
    grid_x: int,
    grid_y: int,
    length: int
) -> None:
    """Invoke netgenerate to create grid network XML."""
    cmd = [
        NETGENERATE_BIN,
        "--grid",
        "--grid.x-number", str(grid_x),
        "--grid.y-number", str(grid_y),
        "--grid.x-length", str(length),
        "--grid.y-length", str(length),
        "--tls.guess", "true",
        "--default.lanenumber", "2",
        "--no-warnings", "true",
        "-o", str(net_file)
    ]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"netgenerate failed:\n{result.stderr[:1000]}")


def read_network(net_file: Path) -> sumolib.net.Net:
    """Read SUMO network XML file."""
    return sumolib.net.readNet(str(net_file))


def get_edges(net: sumolib.net.Net) -> List[Any]:
    """Retrieve all non-internal passenger edges in the network."""
    return [
        edge for edge in net.getEdges()
        if edge.allows("passenger") and not edge.getID().startswith(":")
    ]


def build_signal_graph(conn: Any) -> List[str]:
    """Extract list of traffic light IDs active in simulation."""
    return list(conn.trafficlight.getIDList())


def _inject_vehicle_types(route_file: Path) -> None:
    """
    Post-processes the SUMO route file to:
    1. Add vType definitions for bus and emergency vehicles.
    2. Randomly reassign ~8% of vehicles as buses and ~2% as ambulances.
    """
    import random as _rnd
    rng = _rnd.Random(42)
    try:
        tree = ET.parse(str(route_file))
        root = tree.getroot()

        car_type = ET.Element('vType', {
            'id': 'car',
            'vClass': 'passenger',
            'color': '0.6,0.6,0.9',
            'maxSpeed': '13.89',
            'accel': '2.6',
            'decel': '4.5',
            'length': '4.5'
        })
        bus_type = ET.Element('vType', {
            'id': 'bus',
            'vClass': 'bus',
            'color': '0.6,0,1',     # Purple
            'maxSpeed': '11.11',
            'accel': '1.2',
            'decel': '3.0',
            'length': '12.0',
            'width': '2.5'
        })
        emergency_type = ET.Element('vType', {
            'id': 'emergency',
            'vClass': 'emergency',
            'color': '1,0,0.5',     # Hot pink/magenta
            'maxSpeed': '22.22',
            'accel': '4.0',
            'decel': '6.0',
            'length': '5.5',
            'speedFactor': '1.5'
        })

        root.insert(0, emergency_type)
        root.insert(0, bus_type)
        root.insert(0, car_type)

        vehicles = root.findall('vehicle') + root.findall('trip')
        for v in vehicles:
            r = rng.random()
            if r < 0.02:
                v.set('type', 'emergency')
            elif r < 0.10:
                v.set('type', 'bus')
            else:
                v.set('type', 'car')

        tree.write(str(route_file), xml_declaration=True, encoding='UTF-8')
    except Exception:
        pass


def generate_random_routes(
    net_file: Path,
    route_file: Path,
    duration: int = 3600,
    density: float = 1.5,
    min_distance: Optional[float] = None,
    max_distance: Optional[float] = None,
    seed: int = 42,
) -> None:
    """Generate random vehicle background traffic routes using SUMO randomTrips tool."""
    cmd = [
        sys.executable,
        RANDOM_TRIPS,
        "-n", str(net_file),
        "-o", str(route_file),
        "-r", str(route_file.with_suffix(".routed.xml")),
        "-e", str(duration),
        "-p", str(density),
        "--seed", str(seed)
    ]
    if min_distance is not None:
        cmd.extend(["--min-distance", str(int(min_distance))])
    if max_distance is not None:
        cmd.extend(["--max-distance", str(int(max_distance))])

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if result.returncode != 0:
        raise RuntimeError(f"randomTrips failed:\n{result.stderr[:1000]}")

    _inject_vehicle_types(route_file)


def generate_corridor_cross_traffic(
    net: sumolib.net.Net,
    focus_points_xy: List[tuple],
    trip_file: Path,
    duration: int = 240,
    count: int = 80,
    radius_m: float = 1400.0,
    seed: int = 77,
) -> int:
    """Generate local cross-street trips concentrated around user routes and buildings."""
    import random as _rnd

    if not focus_points_xy or count <= 0:
        return 0

    r2 = radius_m * radius_m
    focus_edges = []
    for edge in get_edges(net):
        shape = edge.getShape()
        if not shape:
            continue
        mx, my = shape[len(shape) // 2]
        if any((mx - fx) ** 2 + (my - fy) ** 2 <= r2 for fx, fy in focus_points_xy):
            focus_edges.append(edge)

    if len(focus_edges) < 4:
        return 0

    rng = _rnd.Random(seed)
    root = ET.Element("routes")
    ET.SubElement(root, "vType", {
        "id": "local_car", "vClass": "passenger", "color": "0.6,0.8,1.0",
        "maxSpeed": "13.89", "accel": "2.6", "decel": "4.5", "length": "4.5",
    })
    ET.SubElement(root, "vType", {
        "id": "local_bus", "vClass": "bus", "color": "0.6,0,1",
        "maxSpeed": "11.11", "accel": "1.2", "decel": "3.0", "length": "12.0", "width": "2.5",
    })

    trips = []
    spawn_window = max(30, int(duration * 0.55))
    attempts = 0
    created = 0
    while created < count and attempts < count * 8:
        attempts += 1
        e_from = rng.choice(focus_edges)
        e_to = rng.choice(focus_edges)
        if e_from.getID() == e_to.getID():
            continue
        path, _ = net.getShortestPath(e_from, e_to)
        if not path or len(path) < 2:
            continue
        depart = rng.uniform(0, spawn_window)
        vtype = "local_bus" if rng.random() < 0.08 else "local_car"
        trips.append((depart, ET.Element("trip", {
            "id": f"CORR_{created}",
            "depart": f"{depart:.2f}",
            "from": e_from.getID(),
            "to": e_to.getID(),
            "type": vtype,
        })))
        created += 1

    trips.sort(key=lambda item: item[0])
    for _, el in trips:
        root.append(el)

    ET.ElementTree(root).write(str(trip_file), xml_declaration=True, encoding="UTF-8")
    return created
