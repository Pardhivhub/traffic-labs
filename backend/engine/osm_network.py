"""Real-world OpenStreetMap road extraction, geo-projection, and shortest-path routing."""

import hashlib
import heapq
import json
import os
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import requests
import sumolib

NETCONVERT_BIN = os.environ.get("NETCONVERT_BIN", "/usr/local/bin/netconvert")
CACHE_DIR = Path(__file__).resolve().parent.parent.parent / "results" / "osm_cache"
_NET_CACHE: Dict[str, sumolib.net.Net] = {}

OVERPASS_ENDPOINTS = (
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)


def _normalize_bbox(bbox: Sequence[float]) -> Tuple[float, float, float, float]:
    """Validate and normalize [west, south, east, north] bounding box (up to ~70km x 70km)."""
    if len(bbox) != 4:
        raise ValueError("bbox must contain [west, south, east, north].")
    west, south, east, north = (float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3]))
    if west >= east or south >= north:
        raise ValueError("Invalid bounding box coordinates.")
    if (east - west) > 0.70 or (north - south) > 0.70:
        raise ValueError("Selected map area is too large (max ~35 km radius).")
    return (round(west, 5), round(south, 5), round(east, 5), round(north, 5))


def _cache_paths(bbox: Tuple[float, float, float, float]) -> Tuple[Path, Path]:
    """Return deterministic cache paths for OSM XML and SUMO net XML."""
    key = hashlib.sha256(f"{bbox[0]},{bbox[1]},{bbox[2]},{bbox[3]}".encode("utf-8")).hexdigest()[:16]
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    return CACHE_DIR / f"{key}.osm.xml", CACHE_DIR / f"{key}.net.xml"


def _is_valid_osm_xml(text: str) -> bool:
    """Verify payload is genuine OSM XML rather than an HTML error or rate-limit stub."""
    head = text[:500]
    return "<osm" in head and ("<node" in text[:4000] or "<way" in text[:8000])


def _download_osm_files(bbox: Tuple[float, float, float, float], osm_file: Path) -> List[Path]:
    """Fetch OSM road XML via OSM API (local) or Overpass arterials (regional up to 30km radius)."""
    west, south, east, north = bbox
    headers = {"User-Agent": "traffic-labs/1.0", "Accept": "*/*"}
    is_regional = (east - west) > 0.035 or (north - south) > 0.035

    # 1. For local neighborhood areas, try fast single OSM 0.6 API request first
    if not is_regional:
        osm_api_url = f"https://api.openstreetmap.org/api/0.6/map?bbox={west},{south},{east},{north}"
        try:
            resp = requests.get(osm_api_url, headers=headers, timeout=35)
            if resp.status_code == 200 and _is_valid_osm_xml(resp.text):
                osm_file.write_text(resp.text, encoding="utf-8")
                return [osm_file]
        except requests.RequestException:
            pass

    # 2. Road-only Overpass mirrors (arterial corridors for regional scale, all streets for local)
    highway_regex = (
        "^(motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"
        if is_regional
        else "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"
    )
    overpass_query = (
        "[out:xml][timeout:65];"
        "("
        f'way["highway"~"{highway_regex}"]({south},{west},{north},{east});'
        ">;"
        ");out body;"
    )
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            resp = requests.post(endpoint, data={"data": overpass_query}, headers=headers, timeout=75)
            if resp.status_code == 200 and _is_valid_osm_xml(resp.text):
                osm_file.write_text(resp.text, encoding="utf-8")
                return [osm_file]
        except requests.RequestException:
            continue

    # 3. 2x2 sub-tile fallback via OSM 0.6 API for local boxes
    if not is_regional:
        mid_lon = round((west + east) / 2.0, 5)
        mid_lat = round((south + north) / 2.0, 5)
        sub_boxes = [
            (west, south, mid_lon, mid_lat),
            (mid_lon, south, east, mid_lat),
            (west, mid_lat, mid_lon, north),
            (mid_lon, mid_lat, east, north),
        ]
        tile_files: List[Path] = []
        for idx, (sw, ss, se, sn) in enumerate(sub_boxes):
            tile_path = osm_file.with_name(f"{osm_file.stem}_t{idx}.osm.xml")
            try:
                resp = requests.get(
                    f"https://api.openstreetmap.org/api/0.6/map?bbox={sw},{ss},{se},{sn}",
                    headers=headers,
                    timeout=35,
                )
                if resp.status_code == 200 and _is_valid_osm_xml(resp.text):
                    tile_path.write_text(resp.text, encoding="utf-8")
                    tile_files.append(tile_path)
            except requests.RequestException:
                continue

        if len(tile_files) == 4:
            return tile_files

    raise RuntimeError("Unable to download OpenStreetMap data for the selected area. Try zooming in slightly or retrying.")


def ensure_osm_network(bbox: Sequence[float]) -> Path:
    """Download OSM roads (if not cached) and convert to a SUMO .net.xml file."""
    norm = _normalize_bbox(bbox)
    osm_file, net_file = _cache_paths(norm)

    if net_file.exists() and net_file.stat().st_size > 0:
        return net_file

    if osm_file.exists() and osm_file.stat().st_size > 0:
        osm_inputs = [osm_file]
    else:
        osm_inputs = _download_osm_files(norm, osm_file)

    tmp_net = net_file.with_suffix(".tmp.xml")
    cmd = [
        NETCONVERT_BIN,
        "--osm-files", ",".join(str(p) for p in osm_inputs),
        "-o", str(tmp_net),
        "--geometry.remove",
        "--ramps.guess",
        "--junctions.join",
        "--tls.guess-signals",
        "--tls.discard-simple",
        "--tls.join",
        "--keep-edges.by-vclass", "passenger",
        "--remove-edges.isolated",
        "--no-warnings", "true",
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=150)
    if res.returncode != 0 or not tmp_net.exists():
        raise RuntimeError(f"SUMO netconvert failed:\n{res.stderr[:600]}")

    tmp_net.replace(net_file)
    return net_file


def read_cached_net(net_file: Path) -> sumolib.net.Net:
    """Return parsed sumolib.net.Net from in-memory cache so route/preview calls are instant."""
    key = str(net_file.resolve())
    cached = _NET_CACHE.get(key)
    if cached is not None:
        return cached
    net = sumolib.net.readNet(key)
    if len(_NET_CACHE) >= 6:
        _NET_CACHE.pop(next(iter(_NET_CACHE)))
    _NET_CACHE[key] = net
    return net


def get_or_build_preview(net_file: Path) -> Dict[str, Any]:
    """Return cached preview JSON for a .net.xml or build & cache it."""
    preview_file = net_file.with_suffix(".preview.json")
    if preview_file.exists() and preview_file.stat().st_size > 0:
        try:
            cached = json.loads(preview_file.read_text(encoding="utf-8"))
            if cached.get("schema_v") == 2:
                return cached
        except (ValueError, OSError):
            pass
    net = read_cached_net(net_file)
    preview = extract_network_preview(net)
    tmp = preview_file.with_suffix(".preview.tmp")
    tmp.write_text(json.dumps(preview, separators=(",", ":")), encoding="utf-8")
    tmp.replace(preview_file)
    return preview


def xy_to_latlon(net: Optional[sumolib.net.Net], x: float, y: float) -> Tuple[float, float]:
    """Convert SUMO internal (x, y) meters to (lat, lon) degrees."""
    if net is not None and net.hasGeoProj():
        lon, lat = net.convertXY2LonLat(x, y)
        return float(lat), float(lon)
    return float(y / 111111.0), float(x / 111111.0)


def latlon_to_nearest_edge(net: sumolib.net.Net, lat: float, lng: float) -> Optional[str]:
    """Find the closest passenger-drivable SUMO edge to a (lat, lng) coordinate."""
    if net.hasGeoProj():
        target_x, target_y = net.convertLonLat2XY(lng, lat)
    else:
        target_x, target_y = lng * 111111.0, lat * 111111.0

    best_id: Optional[str] = None
    best_d2 = float("inf")
    for edge in net.getEdges():
        if edge.getID().startswith(":") or not edge.allows("passenger"):
            continue
        for px, py in edge.getShape():
            d2 = (px - target_x) ** 2 + (py - target_y) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_id = edge.getID()
    return best_id


def _simplify_road_class(edge_type: str) -> str:
    """Normalize SUMO highway edge type (e.g. 'highway.primary_link') to concise class."""
    raw = (edge_type or "").lower()
    if "." in raw:
        raw = raw.split(".", 1)[1]
    raw = raw.replace("_link", "")
    if raw in {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "service", "unclassified"}:
        return raw
    return "road"


def extract_network_preview(net: sumolib.net.Net) -> Dict[str, Any]:
    """Extract road polylines, clamped lane widths, road hierarchy, metric XY coords, and signals."""
    edges_out: List[Dict[str, Any]] = []
    lats: List[float] = []
    lngs: List[float] = []
    xs: List[float] = []
    ys: List[float] = []

    for edge in net.getEdges():
        eid = edge.getID()
        if eid.startswith(":") or not edge.allows("passenger"):
            continue
        shape = edge.getShape()
        if not shape:
            continue
        coords = []
        xy_coords = []
        for x, y in shape:
            lat, lon = xy_to_latlon(net, x, y)
            coords.append([round(lat, 6), round(lon, 6)])
            xy_coords.append([round(float(x), 2), round(float(y), 2)])
            lats.append(lat)
            lngs.append(lon)
            xs.append(float(x))
            ys.append(float(y))

        lanes = edge.getLaneNumber()
        raw_lane_w = float(edge.getLane(0).getWidth()) if lanes > 0 else 3.2
        lane_width = min(5.0, max(2.2, raw_lane_w))
        opp = eid[1:] if eid.startswith("-") else f"-{eid}"
        edges_out.append({
            "id": eid,
            "name": edge.getName() or eid,
            "lanes": lanes,
            "lane_width_m": round(lane_width, 2),
            "total_width_m": round(lane_width * lanes, 2),
            "speed_mps": round(edge.getSpeed(), 2),
            "length_m": round(edge.getLength(), 1),
            "road_class": _simplify_road_class(edge.getType()),
            "oneway": not net.hasEdge(opp),
            "coords": coords,
            "xy_coords": xy_coords,
        })

    signals_out: List[Dict[str, Any]] = []
    for node in net.getNodes():
        if node.getType() == "traffic_light":
            x, y = node.getCoord()
            lat, lon = xy_to_latlon(net, x, y)
            signals_out.append({
                "id": node.getID(),
                "lat": round(lat, 6),
                "lng": round(lon, 6),
                "x": round(float(x), 2),
                "y": round(float(y), 2),
            })

    center = [
        round(sum(lats) / len(lats), 6) if lats else 0.0,
        round(sum(lngs) / len(lngs), 6) if lngs else 0.0,
    ]
    bounds = [min(lats), min(lngs), max(lats), max(lngs)] if lats else [0.0, 0.0, 0.0, 0.0]
    xy_bounds = [min(xs), min(ys), max(xs), max(ys)] if xs else [0.0, 0.0, 100.0, 100.0]

    return {
        "schema_v": 2,
        "edge_count": len(edges_out),
        "signal_count": len(signals_out),
        "center": center,
        "bounds": bounds,
        "xy_bounds": xy_bounds,
        "edges": edges_out,
        "signals": signals_out,
    }


def apply_road_modifications(
    base_net_file: Path,
    modifications: Sequence[Any],
    out_net_file: Path,
) -> Path:
    """Apply lane count, lane width (m), and speed overrides to a SUMO network."""
    if not modifications:
        return base_net_file

    import xml.etree.ElementTree as ET

    root = ET.Element("edges")
    applied = 0
    for mod in modifications:
        edge_id = getattr(mod, "edge_id", None) or mod.get("edge_id")
        lanes = int(getattr(mod, "lanes", None) or mod.get("lanes", 1))
        lane_width = float(getattr(mod, "lane_width_m", None) or mod.get("lane_width_m", 3.2))
        speed_mps = getattr(mod, "speed_mps", None) if hasattr(mod, "speed_mps") else mod.get("speed_mps")
        if not edge_id:
            continue
        attrs = {
            "id": str(edge_id),
            "numLanes": str(max(1, min(6, lanes))),
            "width": f"{max(2.2, min(5.5, lane_width)):.2f}",
        }
        if speed_mps is not None and float(speed_mps) > 1.0:
            attrs["speed"] = f"{min(36.0, float(speed_mps)):.2f}"
        ET.SubElement(root, "edge", attrs)
        applied += 1

    if applied == 0:
        return base_net_file

    edg_file = out_net_file.with_suffix(".edg.xml")
    ET.ElementTree(root).write(str(edg_file), encoding="utf-8", xml_declaration=True)

    cmd = [
        NETCONVERT_BIN,
        "--sumo-net-file", str(base_net_file),
        "--edge-files", str(edg_file),
        "--no-warnings", "true",
        "-o", str(out_net_file),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=150)
    if res.returncode != 0 or not out_net_file.exists():
        raise RuntimeError(f"Failed to apply road width edits:\n{res.stderr[:500]}")
    return out_net_file


def _dijkstra_route(
    net: sumolib.net.Net,
    from_edge_id: str,
    to_edge_id: str,
    blocked: set,
) -> Optional[Tuple[List[str], float]]:
    """Run directed Dijkstra between two edge IDs, returning (edge_ids, cost) or None."""
    start_edge = net.getEdge(from_edge_id)
    if from_edge_id == to_edge_id:
        return [from_edge_id], start_edge.getLength() / max(start_edge.getSpeed(), 1.0)

    dist_map: Dict[str, float] = {from_edge_id: start_edge.getLength() / max(start_edge.getSpeed(), 1.0)}
    prev_map: Dict[str, Optional[str]] = {from_edge_id: None}
    heap: List[Tuple[float, str]] = [(dist_map[from_edge_id], from_edge_id)]

    while heap:
        cur_cost, cur_id = heapq.heappop(heap)
        if cur_id == to_edge_id:
            edge_ids: List[str] = []
            cur: Optional[str] = to_edge_id
            while cur is not None:
                edge_ids.append(cur)
                cur = prev_map[cur]
            edge_ids.reverse()
            return edge_ids, cur_cost
        if cur_cost > dist_map.get(cur_id, float("inf")):
            continue
        cur_edge = net.getEdge(cur_id)
        for nxt_edge, conns in cur_edge.getOutgoing().items():
            nxt_id = nxt_edge.getID()
            if nxt_id.startswith(":") or nxt_id in blocked or not nxt_edge.allows("passenger"):
                continue
            if not any(c.getFromLane().allows("passenger") and c.getToLane().allows("passenger") for c in conns):
                continue
            step_cost = nxt_edge.getLength() / max(nxt_edge.getSpeed(), 1.0)
            new_cost = cur_cost + step_cost
            if new_cost < dist_map.get(nxt_id, float("inf")):
                dist_map[nxt_id] = new_cost
                prev_map[nxt_id] = cur_id
                heapq.heappush(heap, (new_cost, nxt_id))
    return None


def compute_shortest_route(
    net: sumolib.net.Net,
    from_edge_id: str,
    to_edge_id: str,
    blocked_edges: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """Compute a drivable passenger route between two edges (trying opposite street direction if two-way)."""
    if not net.hasEdge(from_edge_id) or not net.hasEdge(to_edge_id):
        raise ValueError("Selected origin or destination road was not found in network.")

    blocked = set(blocked_edges or [])

    def _candidates(eid: str) -> List[str]:
        opp = eid[1:] if eid.startswith("-") else f"-{eid}"
        out = [eid]
        if net.hasEdge(opp):
            out.append(opp)
        return [c for c in out if c not in blocked]

    best: Optional[Tuple[List[str], float]] = None
    for src in _candidates(from_edge_id):
        for dst in _candidates(to_edge_id):
            found = _dijkstra_route(net, src, dst, blocked)
            if found is not None and (best is None or found[1] < best[1]):
                best = found

    if best is None:
        raise ValueError("No legal driving path connects these two road segments (try a connected inner road).")

    edge_ids, travel_time_s = best

    coords: List[List[float]] = []
    total_len = 0.0
    for eid in edge_ids:
        edge = net.getEdge(eid)
        total_len += edge.getLength()
        for x, y in edge.getShape():
            lat, lon = xy_to_latlon(net, x, y)
            pt = [round(lat, 6), round(lon, 6)]
            if not coords or coords[-1] != pt:
                coords.append(pt)

    return {
        "from_edge": edge_ids[0],
        "to_edge": edge_ids[-1],
        "edge_ids": edge_ids,
        "distance_m": round(total_len, 1),
        "travel_time_s": round(travel_time_s, 1),
        "coords": coords,
    }


def extract_outline_geometry(net) -> tuple:
    """Extract road polylines, meter widths, signal coordinates, and geographic center."""
    grid_geometry = []
    outline_geometry = []
    all_lats: List[float] = []
    all_lngs: List[float] = []

    for edge in net.getEdges():
        if edge.getID().startswith(":"):
            continue
        path = []
        for pt in edge.getShape():
            lat, lon = xy_to_latlon(net, pt[0], pt[1])
            path.append([lat, lon])
            all_lats.append(lat)
            all_lngs.append(lon)
        grid_geometry.append(path)
        lanes = edge.getLaneNumber()
        raw_lane_w = float(edge.getLane(0).getWidth()) if lanes > 0 else 3.2
        lane_w = min(5.0, max(2.2, raw_lane_w))
        outline_geometry.append({
            "id": edge.getID(),
            "path": path,
            "lanes": lanes,
            "total_width_m": round(lanes * lane_w, 2),
            "road_class": _simplify_road_class(edge.getType()),
        })

    intersection_nodes = {}
    for node in net.getNodes():
        if node.getType() == "traffic_light":
            pt = node.getCoord()
            lat, lon = xy_to_latlon(net, pt[0], pt[1])
            intersection_nodes[node.getID()] = [lat, lon]

    map_center = [sum(all_lats) / len(all_lats), sum(all_lngs) / len(all_lngs)] if all_lats else None
    return grid_geometry, outline_geometry, intersection_nodes, map_center
