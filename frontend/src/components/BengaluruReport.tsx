import type { ReactNode } from "react";
import Link from "next/link";

type TrialMetrics = {
  matched_delay: number | null;
  completed: number;
  unfinished: number;
  not_inserted: number;
  peak_queue: number;
};

export type BengaluruDemo = {
  title: string;
  corridor: string;
  survey_period: string;
  source_url: string;
  seeds: number[];
  demand_seconds: number;
  clearance_seconds: number;
  demand: {
    direction: string;
    observed_vehicles_per_hour: number;
    scheduled: number;
  }[];
  scenarios: (TrialMetrics & { id: string; label: string; delay_range: [number, number] | null })[];
  runs: { seed: number; matched_trips: number; variants: Record<string, TrialMetrics> }[];
};

export default function BengaluruReport({ demo, children }: { demo: BengaluruDemo; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-slate-950 px-5 py-8 text-slate-100">
      <div className="mx-auto max-w-6xl space-y-6">
        <Link href="/map" className="text-sm text-cyan-300 hover:underline">Back to Traffic Lab</Link>
        <header>
          <h1 className="text-3xl font-bold">{demo.title}</h1>
          <p className="mt-2 text-slate-300">{demo.corridor}</p>
        </header>

        <section className="rounded-xl border border-slate-700 bg-slate-900 p-5">
          <h2 className="font-semibold">Demand from the BBMP survey</h2>
          <ul className="mt-2 space-y-1 text-sm text-slate-300">
            {demo.demand.map((item) => (
              <li key={item.direction}>
                {item.direction} · {item.observed_vehicles_per_hour.toLocaleString()} vehicles/hour · {item.scheduled} simulated departures
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-slate-300">
            Survey peak {demo.survey_period}. Each run schedules arrivals for {demo.demand_seconds} seconds, followed by
            {" "}{demo.clearance_seconds} seconds for traffic to clear. Directional totals are observed.
            The model uses passenger cars and assumed arrival times and fixed signal programs. The survey totals supply through demand only.
          </p>
          <p className="mt-2 text-sm text-cyan-300">
            <a href={demo.source_url} target="_blank" rel="noreferrer" className="underline">BBMP Table 21</a>
            {" · "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">
              Map data © OpenStreetMap contributors
            </a>
          </p>
        </section>

        <section className="rounded-xl border border-slate-700 bg-slate-900 p-5">
          <h2 className="font-semibold">Four scenarios · seeds {demo.seeds.join(", ")}</h2>
          <p className="mb-4 mt-2 text-sm text-slate-300">
            Widening adds one lane in each direction on the selected road sections. Signal changes use Max-Pressure.
            Delay includes time waiting to enter and covers trips completed in all four scenarios for each seed. Peak queue counts stopped vehicles on the network.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="text-slate-400">
                <tr>
                  <th className="pr-4">Scenario</th>
                  <th className="pr-4">Mean delay (s)</th>
                  <th className="pr-4">Seed delay range (s)</th>
                  <th className="pr-4">Mean completed</th>
                  <th className="pr-4">Mean unfinished</th>
                  <th className="pr-4">Mean not inserted</th>
                  <th>Mean peak queue</th>
                </tr>
              </thead>
              <tbody>
                {demo.scenarios.map((row) => (
                  <tr key={row.id} className="border-t border-slate-800">
                    <th scope="row" className="py-3 pr-4 font-medium">{row.label}</th>
                    <td>{row.matched_delay?.toFixed(2) ?? "—"}</td>
                    <td>{row.delay_range ? row.delay_range.map((n) => n.toFixed(2)).join("–") : "—"}</td>
                    <td>{row.completed.toFixed(1)}</td>
                    <td>{row.unfinished.toFixed(1)}</td>
                    <td>{row.not_inserted.toFixed(1)}</td>
                    <td>{row.peak_queue.toFixed(1)} vehicles</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details className="mt-4 text-sm text-slate-300">
            <summary className="cursor-pointer font-medium">Per-seed results</summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left tabular-nums">
                <thead><tr><th>Seed</th><th>Matched trips</th><th>Scenario</th><th>Delay (s)</th><th>Completed</th><th>Peak queue</th></tr></thead>
                <tbody>
                  {demo.runs.flatMap((run) => demo.scenarios.map(({ id, label }) => {
                    const row = run.variants[id];
                    return (
                      <tr className="border-t border-slate-800" key={`${run.seed}-${id}`}>
                        <td>{run.seed}</td><td>{run.matched_trips}</td><td>{label}</td>
                        <td>{row.matched_delay?.toFixed(2) ?? "—"}</td><td>{row.completed}</td><td>{row.peak_queue}</td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
        {children}
      </div>
    </main>
  );
}
