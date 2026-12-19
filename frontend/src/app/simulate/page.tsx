"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Play, Settings2, Info, Map as MapIcon, FileText, ChevronRight, Check } from "lucide-react";
import Link from "next/link";
import TripGenerationPreview from "@/components/TripGenerationPreview";
import { ITE_RATES } from "@/lib/ite-rates";

// Dynamically import the map component
const SimulationMap = dynamic(
  () => import("@/components/SimulationMap"),
  { ssr: false, loading: () => <div className="w-full h-full bg-slate-800 animate-pulse rounded-2xl flex items-center justify-center">Loading Map...</div> }
);

export default function SimulatePage() {
  const [step, setStep] = useState(1);
  
  // Project Details
  const [projectName, setProjectName] = useState("");
  const [devType, setDevType] = useState("multifamily");
  const [quantity, setQuantity] = useState(200);
  
  // Location
  const [bbox, setBbox] = useState<[number, number, number, number] | null>(null);
  
  // Scenarios
  const [adaptive, setAdaptive] = useState(true);
  
  const [loading, setLoading] = useState(false);

  const handleRunSimulation = async () => {
    if (!bbox) return alert("Please select an area on the map first.");
    
    const apiBase = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001";
    setLoading(true);
    try {
      const response = await fetch(`${apiBase}/api/simulation-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bbox,
          city_scenario: "osm_map",
          simulation_steps: 240,
          controller_type: adaptive ? "auto" : "fixed",
          buildings: [{
            id: projectName.trim() || "proposed-site",
            land_use: devType,
            size: quantity,
            lat: (bbox[1] + bbox[3]) / 2,
            lng: (bbox[0] + bbox[2]) / 2,
            proposed: true,
          }],
        }),
      });
      if (!response.ok) throw new Error("Failed to start simulation");
      const { id } = await response.json();
      window.location.href = `/simulate/${id}/results`;
    } catch (error) {
      alert(error instanceof Error ? error.message : "Simulation failed");
      setLoading(false);
    }

  };

  const selectedRate = ITE_RATES[devType];

  return (
    <div className="min-h-screen flex flex-col bg-traffix-darker">
      {/* Header */}
      <header className="h-16 border-b border-slate-800 flex items-center px-6 justify-between z-10 sticky top-0 bg-[#0f172a]">
        <div className="flex items-center gap-4">
          <Link href="/dashboard" className="text-slate-400 hover:text-white transition">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div className="h-6 w-px bg-slate-700" />
          <h1 className="text-lg font-bold">New Traffic Impact Analysis</h1>
        </div>
        
        {/* Progress Bar */}
        <div className="flex items-center gap-2">
          <StepIndicator current={step} step={1} label="Project" icon={<FileText className="w-4 h-4" />} />
          <div className="w-8 h-px bg-slate-700" />
          <StepIndicator current={step} step={2} label="Location" icon={<MapIcon className="w-4 h-4" />} />
          <div className="w-8 h-px bg-slate-700" />
          <StepIndicator current={step} step={3} label="Scenarios" icon={<Settings2 className="w-4 h-4" />} />
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 overflow-auto p-8">
        <div className="max-w-4xl mx-auto">
          
          {/* STEP 1: PROJECT DETAILS */}
          {step === 1 && (
            <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
              <div className="mb-8 text-center">
                <h2 className="text-3xl font-bold mb-2">Project Details</h2>
                <p className="text-slate-400">Tell us what you are building to accurately generate traffic demand.</p>
              </div>

              <div className="glass p-8 rounded-2xl border border-slate-700 space-y-6">
                <div>
                  <label className="block text-sm font-medium text-slate-400 mb-2">Project Name</label>
                  <input 
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g. Riverside Apartments Phase 2"
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-traffix-primary outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-medium text-slate-400 mb-2">Development Type (ITE Code)</label>
                    <select 
                      value={devType} 
                      onChange={(e) => setDevType(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-traffix-primary outline-none"
                    >
                      <optgroup label="Residential">
                        <option value="multifamily">Multifamily Housing Low-Rise (220)</option>
                      </optgroup>
                      <optgroup label="Commercial">
                        <option value="shopping_center">Shopping Center (820)</option>
                        <option value="office">General Office Building (710)</option>
                      </optgroup>
                      <optgroup label="Institutional">
                        <option value="hospital">Hospital (610)</option>
                        <option value="elementary_school">Elementary School (520)</option>
                      </optgroup>
                    </select>
                  </div>
                  
                  <div>
                    <label className="block text-sm font-medium text-slate-400 mb-2">Size / Quantity ({selectedRate?.unit || 'Units'})</label>
                    <input 
                      type="number"
                      value={quantity}
                      onChange={(e) => setQuantity(parseInt(e.target.value) || 0)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-white focus:ring-2 focus:ring-traffix-primary outline-none"
                    />
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-800">
                  <TripGenerationPreview devType={devType} quantity={quantity} />
                </div>

                <div className="flex justify-end pt-4">
                  <button 
                    onClick={() => setStep(2)}
                    disabled={!projectName || quantity <= 0}
                    className="px-6 py-3 bg-traffix-primary text-white font-bold rounded-xl hover:bg-blue-600 transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed glow"
                  >
                    Next Step <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: LOCATION */}
          {step === 2 && (
            <div className="animate-in fade-in slide-in-from-right-4 duration-500 h-[700px] flex flex-col">
              <div className="mb-6 flex justify-between items-end">
                <div>
                  <h2 className="text-2xl font-bold mb-1">Select Study Area</h2>
                  <p className="text-slate-400">Draw a bounding box to select the road network. We will automatically download the topology.</p>
                </div>
                <button 
                  onClick={() => setStep(3)}
                  disabled={!bbox}
                  className="px-6 py-3 bg-traffix-primary text-white font-bold rounded-xl hover:bg-blue-600 transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed glow"
                >
                  Confirm Area <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 relative rounded-2xl overflow-hidden border border-slate-700">
                <SimulationMap onBboxChange={setBbox} />
                {bbox && (
                  <div className="absolute top-6 left-1/2 -translate-x-1/2 glass px-4 py-2 rounded-full text-sm font-mono text-emerald-400 flex items-center gap-2 z-[400] shadow-lg border border-emerald-500/30">
                    <Check className="w-4 h-4" /> Area Captured successfully
                  </div>
                )}
              </div>
              <div className="mt-4 flex justify-between">
                <button onClick={() => setStep(1)} className="text-slate-400 hover:text-white transition text-sm flex items-center gap-1"><ArrowLeft className="w-4 h-4"/> Back</button>
              </div>
            </div>
          )}

          {/* STEP 3: SCENARIOS & RUN */}
          {step === 3 && (
            <div className="animate-in fade-in slide-in-from-right-4 duration-500">
              <div className="mb-8 text-center">
                <h2 className="text-3xl font-bold mb-2">Analysis Scenarios</h2>
                <p className="text-slate-400">Configure mitigations and start the simulation engine.</p>
              </div>

              <div className="glass p-8 rounded-2xl border border-slate-700 mb-6">
                <h3 className="font-bold text-lg mb-6">Test Mitigations (A/B Testing)</h3>
                
                <div className="space-y-6">

                  <label className="flex items-start justify-between cursor-pointer group p-4 border border-slate-800 rounded-xl bg-slate-900/50 hover:border-slate-600 transition">
                    <div>
                      <div className="font-bold text-slate-200 group-hover:text-white transition mb-1 text-lg">Adaptive Signal Control</div>
                      <div className="text-sm text-slate-400 max-w-xl">Replaces fixed-time signals with smart actuated controllers that optimize green time based on real-time queues.</div>
                    </div>
                    <input type="checkbox" checked={adaptive} onChange={(e) => setAdaptive(e.target.checked)} className="toggle mt-2" />
                  </label>

                </div>
              </div>

              <div className="flex justify-between items-center">
                <button onClick={() => setStep(2)} className="text-slate-400 hover:text-white transition text-sm flex items-center gap-1"><ArrowLeft className="w-4 h-4"/> Back</button>
                <button 
                  onClick={handleRunSimulation}
                  disabled={loading}
                  className="px-10 py-4 bg-emerald-500 text-white font-bold rounded-xl hover:bg-emerald-600 transition flex items-center gap-3 disabled:opacity-50 text-lg shadow-[0_0_20px_rgba(16,185,129,0.4)]"
                >
                  {loading ? (
                    <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <Play className="w-6 h-6 fill-current" />
                      Run Cloud Simulation
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

        </div>
      </div>

      <style jsx global>{`
        .toggle {
          appearance: none;
          width: 48px;
          height: 24px;
          background: #1e293b;
          border-radius: 12px;
          position: relative;
          cursor: pointer;
          outline: none;
          border: 1px solid #334155;
          transition: 0.3s;
        }
        .toggle:checked {
          background: #3b82f6;
          border-color: #3b82f6;
        }
        .toggle::after {
          content: '';
          position: absolute;
          top: 2px;
          left: 2px;
          width: 18px;
          height: 18px;
          background: white;
          border-radius: 50%;
          transition: 0.3s;
        }
        .toggle:checked::after {
          left: calc(100% - 20px);
        }
      `}</style>
    </div>
  );
}

function StepIndicator({ current, step, label, icon }: any) {
  const isActive = current === step;
  const isPast = current > step;
  
  return (
    <div className={`flex items-center gap-2 ${isActive ? 'text-white' : isPast ? 'text-emerald-400' : 'text-slate-600'}`}>
      <div className={`w-8 h-8 rounded-full flex items-center justify-center border-2 ${
        isActive ? 'border-traffix-primary bg-traffix-primary/20' : 
        isPast ? 'border-emerald-500 bg-emerald-500/20' : 
        'border-slate-700 bg-slate-800'
      }`}>
        {isPast ? <Check className="w-4 h-4" /> : icon}
      </div>
      <span className="font-medium text-sm hidden md:block">{label}</span>
    </div>
  );
}
