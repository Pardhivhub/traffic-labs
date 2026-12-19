"""traffic-labs Intelligent Network Simulation Backend Application."""

import json
import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware

SUMO_HOME = os.environ.get("SUMO_HOME", "/usr/local/share/sumo")
os.environ["SUMO_HOME"] = SUMO_HOME
os.environ["PATH"] = f"{os.path.join(SUMO_HOME, 'bin')}:{os.environ.get('PATH', '')}"

if os.path.join(SUMO_HOME, "tools") not in sys.path:
    sys.path.append(os.path.join(SUMO_HOME, "tools"))

from agents.result_explainer import explain_result
from api.routes import router
from api.schemas import SimulationRequest
from api.simulation_jobs import SimulationJobs


@asynccontextmanager
async def lifespan(app: FastAPI):
    directory = Path(__file__).resolve().parent.parent / "results" / "simulation_jobs"
    app.state.simulation_jobs = SimulationJobs(directory)
    try:
        yield
    finally:
        await run_in_threadpool(app.state.simulation_jobs.close)


app = FastAPI(
    lifespan=lifespan,
    title="traffic-labs Intelligent Network Simulation API",
    version="1.0.0",
    description="Automated Traffic Impact Assessment (TIA) Engine with Microscopic SUMO Physics & MARL Control."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"]
)

app.include_router(router)

@app.post("/api/simulation-jobs", status_code=202)
def submit_simulation_job(simulation: SimulationRequest, request: Request):
    return request.app.state.simulation_jobs.submit(simulation)


@app.get("/api/simulation-jobs/{job_id}")
def get_simulation_job(job_id: str, request: Request):
    job = request.app.state.simulation_jobs.status(job_id)
    if job is None:
        raise HTTPException(404, "Simulation job not found.")
    return job


@app.get("/api/simulation-jobs/{job_id}/result")
def get_simulation_result(job_id: str, request: Request):
    jobs = request.app.state.simulation_jobs
    job = jobs.status(job_id)
    if job is None:
        raise HTTPException(404, "Simulation job not found.")
    if job["status"] != "completed":
        raise HTTPException(409, "Simulation result is unavailable.")
    return FileResponse(jobs.result_path(job_id), media_type="application/json")


@app.post("/api/simulation-jobs/{job_id}/explanation")
def explain_simulation_job(job_id: str, request: Request):
    jobs = request.app.state.simulation_jobs
    job = jobs.status(job_id)
    if job is None:
        raise HTTPException(404, "Simulation job not found.")
    if job["status"] != "completed":
        raise HTTPException(409, "Run a simulation before requesting an explanation.")
    try:
        saved_result = json.loads(jobs.result_path(job_id).read_text(encoding="utf-8"))
        return explain_result(saved_result)
    except ImportError as exc:
        raise HTTPException(503, "Install requirements-explanations.txt to enable Strands.") from exc
    except Exception as exc:
        logging.getLogger(__name__).warning("Local explanation failed: %s", type(exc).__name__)
        raise HTTPException(503, "Local explanation failed. Check Ollama and its llama3.2:3b model, then retry.") from exc


@app.get("/api/simulation-jobs/{job_id}/replay")
def get_simulation_replay(job_id: str, request: Request):
    jobs = request.app.state.simulation_jobs
    job = jobs.status(job_id)
    if job is None:
        raise HTTPException(404, "Simulation job not found.")
    if job["status"] != "completed":
        raise HTTPException(409, "Simulation replay is unavailable.")
    replay_file = jobs.directory / f"{job_id}.replay.json"
    if replay_file.exists():
        return FileResponse(replay_file, media_type="application/json")
    return jobs.result_data(job_id, replay=True)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8001, reload=True)
