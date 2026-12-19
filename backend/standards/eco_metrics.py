"""Eco-metrics, fuel consumption, and emission reduction calculations."""

from typing import Dict, Any


def calculate_eco(baseline: Dict[str, Any], intelligent: Dict[str, Any]) -> Dict[str, Any]:
    """Calculate network-wide delay reduction and eco-metrics comparison."""
    base_delay = baseline.get("total_network_delay", 0.0)
    intelligent_delay = intelligent.get("total_network_delay", 0.0)

    if base_delay > 0:
        delay_reduction = ((base_delay - intelligent_delay) / base_delay) * 100.0
    else:
        delay_reduction = 0.0

    delay_saved_sec = max(0.0, base_delay - intelligent_delay)
    # Average idling vehicle in traffic consumes ~0.00035 L/s of fuel
    fuel_saved = round(delay_saved_sec * 0.00035, 2)
    # 2.31 kg CO2 emitted per litre of fuel
    co2_saved = round(fuel_saved * 2.31, 2)

    return {
        "baseline_delay": base_delay,
        "intelligent_delay": intelligent_delay,
        "delay_reduction_pct": round(delay_reduction, 2),
        "fuel_saved_litres": fuel_saved,
        "co2_saved_kg": co2_saved
    }
