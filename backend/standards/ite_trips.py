"""Institute of Transportation Engineers (ITE) Trip Generation Manual Implementation."""

import math
import random
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, Any, List, Optional
from api.schemas import Building, CustomRoute
from engine.osm_network import latlon_to_nearest_edge

# ITE 10th/11th Edition Trip Generation Reference Rates
ITE: Dict[str, Dict[str, Any]] = {
    "hospital": {
        "code": "610",
        "name": "Hospital",
        "unit": "bed",
        "am_rate": 0.90,
        "am_in": 0.68,
        "pm_rate": 0.95,
        "pm_in": 0.42,
    },
    "shopping_center": {
        "code": "820",
        "name": "Shopping Center",
        "unit": "1,000 sqft",
        "am_rate": 0.94,
        "am_in": 0.62,
        "pm_rate": 3.71,
        "pm_in": 0.49,
    },
    "multifamily": {
        "code": "220",
        "name": "Multifamily Housing",
        "unit": "dwelling unit",
        "am_rate": 0.36,
        "am_in": 0.24,
        "pm_rate": 0.44,
        "pm_in": 0.63,
    },
    "office": {
        "code": "710",
        "name": "General Office Building",
        "unit": "1,000 sqft",
        "am_rate": 1.16,
        "am_in": 0.88,
        "pm_rate": 1.15,
        "pm_in": 0.17,
    },
    "elementary_school": {
        "code": "520",
        "name": "Elementary School",
        "unit": "student",
        "am_rate": 0.45,
        "am_in": 0.55,
        "pm_rate": 0.16,
        "pm_in": 0.49,
    }
}


def calculate_ite_trips(land_use: str, size: float, peak: str = "AM") -> Dict[str, Any]:
    """Calculate directional AM/PM peak trips generated for a land use."""
    if land_use not in ITE:
        return {}

    info = ITE[land_use]

    if peak.upper() == "PM":
        rate = info["pm_rate"]
        in_ratio = info["pm_in"]
    else:
        rate = info["am_rate"]
        in_ratio = info["am_in"]

    total = round(size * rate)
    incoming = round(total * in_ratio)
    outgoing = total - incoming

    return {
        "ite_code": info["code"],
        "land_use": info["name"],
        "size": size,
        "unit": info["unit"],
        "peak": peak.upper(),
        "trip_rate": rate,
        "total_trips": total,
        "incoming": incoming,
        "outgoing": outgoing
    }


def calculate_building_demand(buildings: List[Building], peak: str) -> List[Dict[str, Any]]:
    """Compute demand matrix for all enabled site development buildings."""
    results = []
    for building in buildings:
        if not building.enabled:
            continue

        trips = calculate_ite_trips(building.land_use, building.size, peak)
        if trips:
            trips["building_id"] = building.id
            trips["cell"] = building.cell
            trips["proposed"] = building.proposed
            results.append(trips)
    return results


def find_edge_for_cell(
    net: Any,
    cell: str,
    grid_x: int,
    grid_y: int,
    grid_length: float,
    get_edges_fn: Any
) -> Optional[str]:
    """Convert grid cell (e.g. 'B2') to Cartesian coordinates and find the closest road edge."""
    if not cell or len(cell) < 2:
        return None

    try:
        col = ord(cell[0].upper()) - ord("A")
        row = int(cell[1:])
    except Exception:
        return None

    target_x = (col + 0.5) * grid_length
    target_y = (row + 0.5) * grid_length

    best_edge = None
    best_distance = float("inf")

    for edge in get_edges_fn(net):
        shape = edge.getShape()
        if not shape:
            continue

        ex, ey = shape[len(shape) // 2]
        distance = math.sqrt((ex - target_x) ** 2 + (ey - target_y) ** 2)
        if distance < best_distance:
            best_distance = distance
            best_edge = edge

    return best_edge.getID() if best_edge else None


def create_building_trips(
    net: Any,
    buildings: List[Building],
    demand: List[Dict[str, Any]],
    trip_file: Path,
    grid_x: int,
    grid_y: int,
    grid_length: float,
    get_edges_fn: Any,
    duration: int = 3600,
    seed: int = 42,
) -> int:
    """Generate SUMO XML trips from ITE demand profiles."""
    passenger_edges = [e.getID() for e in get_edges_fn(net)]
    if len(passenger_edges) < 2:
        return 0

    building_edges: Dict[str, str] = {}
    for building in buildings:
        edge: Optional[str] = None
        if building.edge_id and net.hasEdge(building.edge_id):
            edge = building.edge_id
        elif building.lat is not None and building.lng is not None:
            edge = latlon_to_nearest_edge(net, building.lat, building.lng)
        else:
            edge = find_edge_for_cell(net, building.cell, grid_x, grid_y, grid_length, get_edges_fn)
        if edge:
            building_edges[building.id] = edge

    root = ET.Element("routes")
    vehicle_counter = 0
    rng = random.Random(seed)

    for item in demand:
        building_id = item["building_id"]
        building_edge = building_edges.get(building_id)
        if not building_edge:
            continue

        for _ in range(item["simulated_incoming"]):
            origin = rng.choice(passenger_edges)
            destination = building_edge
            if origin == destination:
                continue

            vehicle_id = f"BLDG_{building_id}_IN_{vehicle_counter}"
            depart = rng.uniform(0, duration)
            ET.SubElement(root, "trip", {
                "id": vehicle_id,
                "depart": f"{depart:.2f}",
                "from": origin,
                "to": destination
            })
            vehicle_counter += 1

        for _ in range(item["simulated_outgoing"]):
            origin = building_edge
            destination = rng.choice(passenger_edges)
            if origin == destination:
                continue

            vehicle_id = f"BLDG_{building_id}_OUT_{vehicle_counter}"
            depart = rng.uniform(0, duration)
            ET.SubElement(root, "trip", {
                "id": vehicle_id,
                "depart": f"{depart:.2f}",
                "from": origin,
                "to": destination
            })
            vehicle_counter += 1

    root[:] = sorted(root, key=lambda trip: float(trip.attrib["depart"]))
    tree = ET.ElementTree(root)
    tree.write(str(trip_file), encoding="utf-8", xml_declaration=True)
    return vehicle_counter


def create_custom_route_trips(
    net: Any,
    custom_routes: List[CustomRoute],
    trip_file: Path,
    duration: int = 600,
    seed: int = 101,
) -> int:
    """Generate SUMO XML trips for user-drawn map routes."""
    root = ET.Element("routes")
    ET.SubElement(root, "vType", {
        "id": "custom_car",
        "vClass": "passenger",
        "color": "0.2,0.5,1.0",
        "maxSpeed": "13.89",
        "accel": "2.6",
        "decel": "4.5",
        "length": "4.5",
    })
    ET.SubElement(root, "vType", {
        "id": "custom_bus",
        "vClass": "bus",
        "color": "0.6,0,1",
        "maxSpeed": "11.11",
        "accel": "1.2",
        "decel": "3.0",
        "length": "12.0",
        "width": "2.5",
    })
    ET.SubElement(root, "vType", {
        "id": "custom_emergency",
        "vClass": "emergency",
        "color": "1,0,0.5",
        "maxSpeed": "22.22",
        "accel": "4.0",
        "decel": "6.0",
        "length": "5.5",
        "speedFactor": "1.5",
    })

    trips: List[ET.Element] = []
    rng = random.Random(seed)
    vtype_map = {"car": "custom_car", "bus": "custom_bus", "emergency": "custom_emergency"}

    for idx, cr in enumerate(custom_routes):
        from_eid = cr.edge_ids[0] if cr.edge_ids and net.hasEdge(cr.edge_ids[0]) else cr.from_edge
        to_eid = cr.edge_ids[-1] if cr.edge_ids and net.hasEdge(cr.edge_ids[-1]) else cr.to_edge
        if not (net.hasEdge(from_eid) and net.hasEdge(to_eid)):
            continue
        vtype_id = vtype_map.get(cr.vtype, "custom_car")
        count = max(1, min(int(cr.vehicle_count), 300))

        # Highlight primary user route with a dedicated TARGET_CAR at t=2s
        if idx == 0:
            trips.append(ET.Element("trip", {
                "id": "TARGET_CAR",
                "depart": "2.00",
                "from": from_eid,
                "to": to_eid,
                "type": vtype_id,
            }))

        # Spawn custom route vehicles in a realistic early peak wave so they complete within simulation horizon
        spawn_window = max(20, min(60, int(duration * 0.3)))
        for j in range(count):
            depart = rng.uniform(0, spawn_window)
            trips.append(ET.Element("trip", {
                "id": f"CUSTOM_{idx}_{j}",
                "depart": f"{depart:.2f}",
                "from": from_eid,
                "to": to_eid,
                "type": vtype_id,
            }))

    trips.sort(key=lambda el: float(el.attrib["depart"]))
    for t in trips:
        root.append(t)

    ET.ElementTree(root).write(str(trip_file), encoding="utf-8", xml_declaration=True)
    return len(trips)
