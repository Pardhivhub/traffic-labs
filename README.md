# 🚦 traffic-labs — Automated Traffic Impact Assessment (TIA) Engine

[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Next.js 14](https://img.shields.io/badge/Frontend-Next.js%2014-blue.svg)](https://nextjs.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688.svg)](https://fastapi.tiangolo.com/)
[![Eclipse SUMO](https://img.shields.io/badge/Engine-Eclipse%20SUMO-orange.svg)](https://eclipse.dev/sumo/)
[![Local AI](https://img.shields.io/badge/AI-Llama%203.2%20(Ollama)-purple.svg)](https://ollama.ai/)

> An interactive 3D digital twin platform for city planners and civil traffic engineers to perform **traffic impact screening studies** using microscopic traffic physics, simulation screening grades, ITE Trip Generation rates, and local LLM risk advisory reports.

---

## 🌟 Key Features & Civil Engineering Standards

### 🏅 1. Simulation screening grades
* Applies A–F screening bands to matched SUMO trip time loss and junction stopped wait. A formal LOS study requires validated control-delay measurements:
  * 🟢 **LOS A** ($\le 10\text{s}$) — Free Flow
  * 🟢 **LOS B** ($10.0\text{s}-20.0\text{s}$) — Reasonably Free Flow
  * 🟡 **LOS C** ($20.0\text{s}-35.0\text{s}$) — Stable Flow
  * 🟠 **LOS D** ($35.0\text{s}-55.0\text{s}$) — Approaching Capacity
  * 🔴 **LOS E** ($55.0\text{s}-80.0\text{s}$) — Unstable / At Capacity
  * 🟣 **LOS F** ($> 80.0\text{s}$) — Forced Flow / Gridlock Breakdown

### 🏥 2. Institute of Transportation Engineers (ITE) Trip Generation Manual
* Pre-loaded with published ITE Trip Rates for land-use impact modeling:
  * 🏥 **Hospital (ITE 610)** — Rates per Bed
  * 🛍️ **Shopping Center (ITE 820)** — Rates per 1,000 sq ft GLA
  * 🏢 **Multifamily Housing (ITE 220)** — Rates per Dwelling Unit
  * 💼 **General Office Building (ITE 710)** — Rates per 1,000 sq ft GFA
  * 🏫 **Elementary School (ITE 520)** — Rates per Student
* Computes exact AM/PM Peak Hour Trip Inflows ($T_{\text{IN}}$) and Outflows ($T_{\text{OUT}}$).

### ⛽ 3. Vehicle Dynamics & Eco-Metrics Engine
* Calculates real-world **Average Speeds** ($\text{km/h}$), **Fuel / Petrol Consumption** (idling $0.85\text{ L/hr}$ vs cruising $0.065\text{ L/km}$), and **$\text{CO}_2$ Emissions Reduction** ($\text{kg CO}_2$).

### 🗺️ 4. 3D WebGL Vehicle Trajectory Visualizer & Road Blockage Modeling
* Interactive 2D SVG Point-and-Click Road Blockage Picker with Y-axis Cartesian mapping (`sumoY = size - 1 - r`).
* Renders real-time vehicle trajectories and detour route comparisons in Deck.gl 3D WebGL.

### 🤖 5. Local LLM Screening Report Generator (Llama 3.2 via Ollama)
* Uses local Ollama when available and a deterministic summary otherwise. The report covers:
  1. Executive Summary & Site Description
  2. ITE Trip Generation & Entry Corridor Demand
  3. Simulation time-loss and completion comparison
  4. Tactical Engineering Mitigations & Adaptive Signal Recommendations

---

## 🏗️ Codebase Structure & Architecture

```
traffic-labs/
├── backend/
│   ├── main.py                      # FastAPI server application entry point
│   ├── live_sim_api.py              # API facade
│   ├── requirements.txt             # Python backend dependencies
│   │
│   ├── api/                         # API Layer (FastAPI Routers & Data Schemas)
│   │   ├── schemas.py               # Pydantic models (Building, SimulationRequest, SimulationResult)
│   │   └── routes.py                # Endpoints (/api/simulate, /health)
│   │
│   ├── standards/                   # Civil Traffic Engineering Standards
│   │   ├── ite_trips.py             # ITE Trip Generation manual rates & trip creation
│   │   ├── hcm_los.py               # simulation screening grades
│   │   └── eco_metrics.py           # Delay reduction & emissions calculation
│   │
│   ├── engine/                      # SUMO Simulation & Physics Engine
│   │   ├── network_builder.py       # SUMO grid / route XML generation & vehicle injection
│   │   ├── simulation_runner.py     # TraCI execution loop & microscopic trajectory tracker
│   │   └── city_scenarios.py        # Urban topologies (Downtown CBD, Railway Hub, Random City)
│   │
│   ├── agents/                      # AI & LLM Advisory Agents
│   │   ├── dqn.py                   # PyTorch Deep Q-Network & Experience Replay Buffer
│   │   └── llm_advisor.py           # Local LLM (Llama 3.2 via Ollama) 4-section TIA report generator
│   │
│   ├── controllers/                 # Adaptive Traffic Signal Control Algorithms
│   │   ├── base.py                  # Abstract TrafficController interface
│   │   ├── fixed_time.py            # Baseline fixed-time signal plan
│   │   ├── max_pressure.py          # Classical Max-Pressure control algorithm
│   │   ├── dqn_controller.py        # Independent DQN controller
│   │   ├── marl_controller.py       # Multi-Agent RL controller with topological messages
│   │   └── hybrid.py                # Hybrid MARL with Max-Pressure safety fallback
│   │
│   ├── environment/                 # Gym-Compatible RL Environment
│   │   ├── sumo_env.py              # Custom Gymnasium wrapper around SUMO TraCI
│   │   ├── state.py                 # Observation feature encoder (44 features)
│   │   └── reward.py                # Multi-objective reward engine
│   │
│   ├── evaluation/                  # Evaluation & Benchmarking
│   │   ├── benchmark.py             # Multi-controller matrix benchmark runner
│   │   └── scenarios.py             # Predefined evaluation traffic scenarios
│   │
│   └── scripts/                     # Automation & Training Scripts
│       ├── train_dqn.py             # DQN training pipeline
│       ├── train_marl.py            # MARL training pipeline
│       ├── run_benchmark.py         # Benchmark CLI runner
│       ├── run_ablation.py          # Controller ablation study runner
│       └── test_generalization.py   # Generalization test runner
│
├── frontend/                        # Next.js 14 Web Application
│   └── src/
│       ├── app/                     # App router pages (/map, /simulate, results)
│       ├── components/              # 3D WebGL (Deck.gl) & 2D SVG map visualizers
│       └── lib/                     # ITE rates lookup table & helpers
└── README.md
```


---

## ⚡ Quickstart Guide

### 1. Prerequisites
* Python 3.12+
* Node.js 18+ & npm
* Eclipse SUMO (`brew install sumo` on macOS)
* Optional Ollama (`ollama serve` with `llama3.2:3b`)

### 2. Backend Setup
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn live_sim_api:app --port 8001 --reload
```

### 3. Frontend Setup
```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:3000/map` in your browser!

---

## One-click Bengaluru MG Road demo

Start the backend and frontend using the quickstart, then click **Run Bengaluru
demo** on `/map`. The API equivalent is
`POST /api/demos/bengaluru/jobs` with no request body. The button queues all
four cases using the saved OpenStreetMap network. No OpenStreetMap download is
needed to run the simulation.

The demo uses [BBMP's Comprehensive Traffic Management Plan, Table 21](https://data.opencity.in/dataset/2c324650-7caa-40b6-82ef-f99509d5b376/resource/be5f1ca6-4252-432b-b32a-caa54db69dd6/download/305c1726-cae5-43dc-81c1-c0ae0db22c92.pdf#page=94),
for MG Road between Anil Kumble Circle and Kamaraj Road Junction. The
11:00–12:00 survey lists 3,351 and 6,307 vehicles in the two directions,
which are converted proportionally to 279 and 526 scheduled departures in a
five-minute demand window. Each run allows three additional minutes to clear.
Vehicle classes, arrival times and baseline signal plans are simulated.
The model represents corridor through traffic, with no surveyed cross-street
demand, turn splits or validation travel-time series.

With SUMO 1.24, each of seeds 42, 43 and 44 runs the original geometry and
fixed-time plans, widening alone, Max-Pressure alone, and both changes.
The delay metric adds SUMO insertion delay to time loss for trips completed
in all four variants of each seed. The table also includes completed,
unfinished and uninserted trips and peak on-network queue. Browser replay
uses seed 42. See [network snapshot attribution](backend/demo/data/README.md).

## Reproducing comparisons

Submit a job to `POST /api/simulation-jobs`, poll its returned ID, and request
`/api/simulation-jobs/{id}/result` for summary metrics. The optional
`/api/simulation-jobs/{id}/replay` endpoint serves trajectory and signal samples.

The example below runs the controller comparison on a Bengaluru street network
with synthetic demand. Repeat the request with another seed to test sensitivity.

```sh
curl -sS http://127.0.0.1:8001/api/simulation-jobs \
  -H 'Content-Type: application/json' \
  -d '{"city_scenario":"osm_map","bbox":[77.5907,12.9722,77.5980,12.9780],"controller_type":"auto","simulation_steps":240,"seed":42}'
```

Auto compares matched completed trips and requires candidate trip completions
to meet or exceed the fixed-time baseline. A minimum of five common trips is
required for a delay comparison. When no eligible candidate reduces matched
time loss, the fixed-time baseline is retained. Road and development comparisons
report the completion counts for both scenarios and the size of their shared cohort.

Field calibration requires observed counts, turning movements and signal timing
plans. Example runs use synthetic demand and are suitable for screening.

## 📄 License
Copyright (c) 2026 Pardhiv Krishna. Distributed under the MIT License. See `LICENSE` for more information.


## Explain simulation results locally with AWS Strands Agents

Install the optional Python dependency from the backend directory:

```sh
pip install -r requirements-explanations.txt
ollama pull llama3.2:3b
```

Start Ollama and the usual Traffic Labs backend. Run a simulation and select
**Explain results** on the results page. The backend reads the completed job's
stored SUMO metrics and passes them to AWS Strands Agents, which runs inference
through Ollama on the loopback interface. The agent selects which finding to
lead with. Traffic Labs computes each comparison from the saved results and
displays those findings alongside the exact simulation values. This uses local
compute and requires no AWS account, Bedrock calls, paid API key, or EC2 instance.
