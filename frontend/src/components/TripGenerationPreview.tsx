"use client";

import { useMemo } from "react";
import { calculateTrips } from "@/lib/ite-rates";
import { Car, Sunrise, Sunset, Activity } from "lucide-react";

interface Props {
  devType: string;
  quantity: number;
}

export default function TripGenerationPreview({ devType, quantity }: Props) {
  const trips = useMemo(() => calculateTrips(devType, quantity), [devType, quantity]);

  if (!trips) return null;

  return (
    <div className="bg-slate-900/80 border border-slate-700 rounded-xl p-5 mb-6">
      <div className="flex items-center gap-2 mb-4">
        <Activity className="w-5 h-5 text-traffix-primary" />
        <h3 className="font-bold text-white">Estimated Trip Generation</h3>
      </div>
      
      <p className="text-sm text-slate-400 mb-6">
        Based on ITE Code {trips.rate.code} ({trips.rate.name}), this development is projected to generate:
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        
        {/* Daily Trips */}
        <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
          <div className="text-xs text-slate-400 font-medium mb-1 uppercase tracking-wider">Total Daily Trips</div>
          <div className="flex items-center gap-2">
            <Car className="w-4 h-4 text-slate-500" />
            <span className="text-2xl font-bold text-white">{trips.daily.toLocaleString()}</span>
          </div>
        </div>

        {/* AM Peak */}
        <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
          <div className="text-xs text-slate-400 font-medium mb-1 uppercase tracking-wider">AM Peak Hour</div>
          <div className="flex items-center gap-2 mb-2">
            <Sunrise className="w-4 h-4 text-emerald-400" />
            <span className="text-xl font-bold text-white">{trips.amPeak.toLocaleString()}</span>
          </div>
          <div className="flex text-xs text-slate-500 gap-3 font-mono">
            <span>IN: {trips.amIn}</span>
            <span>OUT: {trips.amOut}</span>
          </div>
        </div>

        {/* PM Peak */}
        <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
          <div className="text-xs text-slate-400 font-medium mb-1 uppercase tracking-wider">PM Peak Hour</div>
          <div className="flex items-center gap-2 mb-2">
            <Sunset className="w-4 h-4 text-orange-400" />
            <span className="text-xl font-bold text-white">{trips.pmPeak.toLocaleString()}</span>
          </div>
          <div className="flex text-xs text-slate-500 gap-3 font-mono">
            <span>IN: {trips.pmIn}</span>
            <span>OUT: {trips.pmOut}</span>
          </div>
        </div>

      </div>
    </div>
  );
}
