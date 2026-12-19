"""Civil-Engineering Traffic Impact Assessment (TIA) & Bottleneck Recommendation Engine."""

import requests
from typing import Dict, Any, List, Optional


def compute_construction_impact(
    baseline: Dict[str, Any],
    ite_demand: List[Dict[str, Any]],
    completed_building_trips: Dict[str, int],
) -> Dict[str, Any]:
    """Quantify how much extra peak traffic proposed construction/development adds to the area."""
    proposed_items = [d for d in ite_demand if d.get("proposed")]
    existing_items = [d for d in ite_demand if not d.get("proposed")]
    added_trips = sum(int(d.get("total_trips", 0)) for d in proposed_items)
    total_ite_trips = sum(int(d.get("total_trips", 0)) for d in ite_demand)
    completed_bldg = sum(int(v) for v in (completed_building_trips or {}).values())

    return {
        "proposed_sites": len(proposed_items),
        "existing_sites": len(existing_items),
        "added_peak_trips": added_trips,
        "total_ite_trips": total_ite_trips,
        "completed_building_trips": completed_bldg,
        "baseline_avg_delay_s": round(float(baseline.get("average_delay", 0.0)), 1),
    }


def build_engineering_recommendations(
    intersection_analytics: List[Dict[str, Any]],
    construction_impact: Dict[str, Any],
    selected_controller: str,
    road_modifications_applied: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Generate concrete civil-engineering interventions (install signal, build underpass/flyover,
    widen/extend road, adaptive signal split) from observed junction queues, waits, and speeds.
    """
    recs: List[Dict[str, Any]] = []
    seen_keys = set()

    for j in intersection_analytics:
        jid = j["id"]
        name = j["name"]
        kind = j["kind"]
        wait_s = float(j.get("opt_wait_s", 0.0))
        base_wait_s = float(j.get("base_wait_s", 0.0))
        speed_kmh = float(j.get("opt_speed_kmh", 0.0))
        peak_q = int(j.get("opt_peak_queue", 0))
        min_lanes = int(j.get("min_lanes", 2))
        approaches = int(j.get("approaches", 2))
        vehicles = int(j.get("vehicles", 0))

        if vehicles < 4 and peak_q < 3:
            continue

        # 1. Grade-Separated Underpass / Flyover for severe multi-way arterial bottlenecks
        if vehicles >= 6 and peak_q >= 5 and wait_s >= 35.0 and approaches >= 3 and ("underpass", jid) not in seen_keys:
            seen_keys.add(("underpass", jid))
            recs.append({
                "action": "Evaluate Grade Separation",
                "category": "grade_separation",
                "priority": "HIGH",
                "location": name,
                "junction_id": jid,
                "lat": j.get("lat"),
                "lng": j.get("lng"),
                "evidence": f"{wait_s:.1f}s avg stop · {peak_q} veh peak queue · {speed_kmh:.1f} km/h · {approaches} approaches",
                "reason": "Test surface signal timing and other alternatives before evaluating grade separation.",
            })
            if len(recs) >= 8:
                break
            continue

        # 2. Install New Traffic Signal at congested unsignalized junctions (police stops / yield / merge)
        if kind == "unsignalized" and (peak_q >= 3 or wait_s >= 15.0) and ("signal", jid) not in seen_keys:
            seen_keys.add(("signal", jid))
            recs.append({
                "action": "Evaluate Signal Control",
                "category": "new_signal",
                "priority": "HIGH" if wait_s >= 25.0 or peak_q >= 5 else "MEDIUM",
                "location": name,
                "junction_id": jid,
                "lat": j.get("lat"),
                "lng": j.get("lng"),
                "evidence": f"Unsignalized junction · {wait_s:.1f}s stop · {peak_q} veh queue · {speed_kmh:.1f} km/h",
                "reason": "Uncontrolled cross-conflict is causing manual/yield queuing; adding an actuated 2/3-phase signal meters conflicting streams.",
            })
            if len(recs) >= 8:
                break
            continue

        # 3. Extend / Widen Road (+1 Lane) at narrow 1-lane bottlenecks
        if min_lanes <= 1 and (peak_q >= 3 or wait_s >= 15.0) and ("widen", jid) not in seen_keys:
            seen_keys.add(("widen", jid))
            recs.append({
                "action": "Extend / Widen Road (+1 Lane)",
                "category": "road_widening",
                "priority": "MEDIUM",
                "location": name,
                "junction_id": jid,
                "lat": j.get("lat"),
                "lng": j.get("lng"),
                "evidence": f"1-lane approach · {wait_s:.1f}s stop · {peak_q} veh queue · {speed_kmh:.1f} km/h",
                "reason": "Single-lane approach capacity is saturated; adding a turning/through pocket doubles discharge rate.",
            })
            if len(recs) >= 8:
                break
            continue

        # 4. Signalized junction re-timing / adaptive split
        if kind == "traffic_light" and (wait_s >= 20.0 or base_wait_s >= 25.0) and ("timing", jid) not in seen_keys:
            seen_keys.add(("timing", jid))
            delta_txt = f" (improved from {base_wait_s:.1f}s)" if base_wait_s > wait_s + 1.0 else ""
            recs.append({
                "action": f"Adaptive Signal Split ({selected_controller.upper()})",
                "category": "signal_timing",
                "priority": "MEDIUM",
                "location": name,
                "junction_id": jid,
                "lat": j.get("lat"),
                "lng": j.get("lng"),
                "evidence": f"Signalized · {wait_s:.1f}s stop{delta_txt} · {peak_q} veh queue · {speed_kmh:.1f} km/h",
                "reason": "Extend green phase for heavy arterial platoons and cap cross-street max-green to prevent spillback.",
            })
            if len(recs) >= 8:
                break

    if not recs:
        recs.append({
            "action": "Maintain Adaptive Signal Control",
            "category": "monitoring",
            "priority": "LOW",
            "location": "Study Corridor",
            "evidence": f"Network operating smoothly under {selected_controller.upper()} control",
            "reason": "No severe junction queues or unsignalized bottlenecks exceeded thresholds in this window.",
        })

    if construction_impact.get("added_peak_trips", 0) > 0 and len(recs) < 8:
        recs.append({
            "action": "Construction Access & Staggered Peak Management",
            "category": "construction_mitigation",
            "priority": "MEDIUM",
            "location": f"{construction_impact['proposed_sites']} Proposed Site(s)",
            "evidence": f"+{construction_impact['added_peak_trips']} estimated peak-hour trips",
            "reason": "Provide dedicated deceleration bay at site entry/exit and schedule heavy material deliveries outside peak hours.",
        })

    return recs


def _deterministic_report(
    baseline: Dict[str, Any],
    intelligent: Dict[str, Any],
    los: Dict[str, Any],
    ite_demand: List[Dict[str, Any]],
    eco: Dict[str, Any],
    construction_impact: Dict[str, Any],
    engineering_recommendations: List[Dict[str, Any]],
    model_leaderboard: List[Dict[str, Any]],
    selected_controller: str,
) -> str:
    """Build a structured engineering TIA report immediately without requiring external LLM services."""
    b_dur = baseline.get("average_duration", 0)
    o_dur = intelligent.get("average_duration", 0)
    b_del = baseline.get("average_delay", 0)
    o_del = intelligent.get("average_delay", 0)
    b_spd = baseline.get("average_speed", 0)
    o_spd = intelligent.get("average_speed", 0)

    b_los = (los.get("baseline") or {}).get("grade", "N/A")
    o_los = (los.get("intelligent") or {}).get("grade", "N/A")

    lines = [
        f"1. EXECUTIVE SUMMARY ({selected_controller.upper()})",
        f"   - Travel Time: {b_dur}s -> {o_dur}s | Matched Trip Time Loss: {b_del}s -> {o_del}s ({eco.get('delay_reduction_pct', 0)}% change)",
        f"   - Network Speed: {b_spd} -> {o_spd} m/s | Screening Grade: {b_los} -> {o_los}",
        "",
        "2. CONSTRUCTION & ITE TRAFFIC DEMAND IMPACT",
    ]
    if ite_demand:
        lines.append(
            f"   - Proposed Sites: {construction_impact.get('proposed_sites', 0)} | "
            f"Added Peak Demand: +{construction_impact.get('added_peak_trips', 0)} trips "
            f"(modelled window demand: {construction_impact.get('simulated_proposed_trips', 0)} trips)"
        )
    else:
        lines.append("   - No proposed construction/building sites added (corridor & background traffic only).")

    if len(model_leaderboard) > 1:
        lines.extend(["", "3. AI MODEL SELECTION LEADERBOARD"])
        for rank, row in enumerate(model_leaderboard, 1):
            tag = " [SELECTED]" if row["controller"] == selected_controller else ""
            lines.append(
                f"   #{rank} {row['label']}{tag}: Delay {row['average_delay']}s | "
                f"Travel {row['average_duration']}s | Speed {row['average_speed']} m/s"
            )

    lines.extend(["", "4. CIVIL-ENGINEERING & SIGNAL RECOMMENDATIONS"])
    for idx, rec in enumerate(engineering_recommendations, 1):
        lines.append(f"   {idx}. [{rec['priority']}] {rec['action']} @ {rec['location']}")
        lines.append(f"      Evidence: {rec['evidence']}")
        lines.append(f"      Action:   {rec['reason']}")

    return "\n".join(lines)


def generate_ai_report(
    baseline: Dict[str, Any],
    intelligent: Dict[str, Any],
    los: Dict[str, Any],
    buildings: List[Dict[str, Any]],
    eco: Dict[str, Any],
    intersection_analytics: Optional[List[Dict[str, Any]]] = None,
    construction_impact: Optional[Dict[str, Any]] = None,
    engineering_recommendations: Optional[List[Dict[str, Any]]] = None,
    model_leaderboard: Optional[List[Dict[str, Any]]] = None,
    selected_controller: str = "max_pressure",
) -> str:
    """Generate TIA engineering report using local Ollama if available, else deterministic TIA summary."""
    ci = construction_impact or {}
    recs = engineering_recommendations or []
    lb = model_leaderboard or []
    top_juncs = (intersection_analytics or [])[:6]

    fallback = _deterministic_report(
        baseline, intelligent, los, buildings, eco, ci, recs, lb, selected_controller
    )

    prompt = f"""You are a senior traffic civil engineering consultant.
Summarize this SUMO simulation in 4 concise sections (Executive Summary, Construction Traffic Impact, Best AI Model Selection, Civil Engineering Actions like Underpass/New Signal/Road Widening).
Treat grades and proposed mitigations as simulation screening indicators. Use only these model outputs:
Baseline: {baseline}
Optimised ({selected_controller}): {intelligent}
LOS: {los}
Construction Impact: {ci}
Top Junction Bottlenecks: {top_juncs}
Model Leaderboard: {lb}
Recommended Engineering Actions: {recs}
"""
    try:
        response = requests.post(
            "http://localhost:11434/api/generate",
            json={"model": "llama3.2:3b", "prompt": prompt, "stream": False},
            timeout=6,
        )
        if response.ok:
            text = (response.json().get("response") or "").strip()
            if text:
                return text
    except Exception:
        pass

    return fallback
