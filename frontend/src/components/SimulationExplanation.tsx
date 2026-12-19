"use client";

import { useState } from "react";
import axios from "axios";

type Explanation = {
  provider: string;
  model: string;
  explanation: string;
  metrics: { variants: Record<string, string | number | null>[] };
};

const metricLabels: Record<string, string> = {
  matched_delay_seconds: "Matched delay (s)",
  completed_trips: "Completed trips",
  mean_completed_trips: "Mean completed trips",
  mean_peak_queue_vehicles: "Mean peak queue",
  mean_not_inserted: "Mean trips that never entered",
};

export default function SimulationExplanation({ jobUrl }: { jobUrl: string }) {
  const [data, setData] = useState<Explanation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function explain() {
    setLoading(true);
    setError("");
    try {
      const { data: result } = await axios.post<Explanation>(`${jobUrl}/explanation`, undefined, { timeout: 90000 });
      setData(result);
    } catch (error: unknown) {
      const detail = axios.isAxiosError(error) ? error.response?.data?.detail : null;
      setError(typeof detail === "string" ? detail : "Could not get an explanation. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-700 bg-slate-900 p-5">
      <h2 className="font-semibold text-slate-100">Explain this simulation</h2>
      <p className="mt-1 text-sm text-slate-400">AWS Strands Agents explains saved SUMO results using Ollama on this machine.</p>
      <button type="button" disabled={loading} onClick={explain}
        className="mt-3 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
        {loading ? "Generating explanation…" : data ? "Regenerate explanation" : "Explain results"}
      </button>
      {error && <p className="mt-3 text-sm text-red-300" role="alert">{error}</p>}
      {data && (
        <div className="mt-4 space-y-3 text-sm text-slate-200" aria-live="polite">
          <p className="text-xs font-semibold text-cyan-300">{data.provider} · {data.model}</p>
          <p className="whitespace-pre-line">{data.explanation}</p>
          <ul className="space-y-1 text-slate-300">
            {data.metrics.variants.map(({ scenario, ...metrics }) => (
              <li key={scenario}>
                <strong>{scenario}</strong>
                {" · "}
                {Object.entries(metrics).map(([name, value]) => `${metricLabels[name]} ${value ?? "unavailable"}`).join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
