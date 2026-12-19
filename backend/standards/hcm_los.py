"""Highway Capacity Manual (HCM 6th Edition) Level of Service (LOS A-F) Audit."""

from typing import Dict, Any, Tuple


def get_los(delay: float) -> Tuple[str, str]:
    """
    Classify average intersection delay (seconds) into standard HCM Level of Service grades:
    - LOS A: <= 10s (Free Flow)
    - LOS B: 10 - 20s (Reasonably Free Flow)
    - LOS C: 20 - 35s (Stable Flow)
    - LOS D: 35 - 55s (Approaching Capacity)
    - LOS E: 55 - 80s (Unstable / At Capacity)
    - LOS F: > 80s (Gridlock / Breakdown)
    """
    if delay <= 10:
        return "LOS A", "Free Flow"
    if delay <= 20:
        return "LOS B", "Reasonably Free Flow"
    if delay <= 35:
        return "LOS C", "Stable Flow"
    if delay <= 55:
        return "LOS D", "Approaching Capacity"
    if delay <= 80:
        return "LOS E", "Unstable / At Capacity"
    return "LOS F", "Gridlock / Breakdown"


def compare_los(baseline: float, intelligent: float) -> Dict[str, Any]:
    """Compare baseline and intelligent controller delays under HCM standards."""
    b_grade, b_desc = get_los(baseline)
    i_grade, i_desc = get_los(intelligent)

    return {
        "baseline": {
            "delay_sec": round(baseline, 2),
            "grade": b_grade,
            "description": b_desc
        },
        "intelligent": {
            "delay_sec": round(intelligent, 2),
            "grade": i_grade,
            "description": i_desc
        }
    }
