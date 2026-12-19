"""Persistent FIFO queue for an isolated local traffic-labs simulation worker process."""

import json
import logging
import multiprocessing
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from api.schemas import SimulationRequest

logger = logging.getLogger(__name__)
_MP_CTX = multiprocessing.get_context("spawn")
REPLAY_FIELDS = {
    "baseline_trajectories", "intelligent_trajectories",
    "baseline_signal_states", "intelligent_signal_states",
    "baseline_step_stats", "intelligent_step_stats",
}


def _write_result(path: Path, data: dict) -> None:
    temporary_path = path.with_suffix(".tmp")
    temporary_path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    temporary_path.replace(path)



def _configure_worker_env() -> None:
    """Ensure spawned worker subprocess sees SUMO_HOME, SUMO tools, and backend root."""
    backend_dir = str(Path(__file__).resolve().parent.parent)
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)

    sumo_home = os.environ.get("SUMO_HOME", "/usr/local/share/sumo")
    os.environ["SUMO_HOME"] = sumo_home
    bin_dir = os.path.join(sumo_home, "bin")
    if bin_dir not in os.environ.get("PATH", ""):
        os.environ["PATH"] = f"{bin_dir}:{os.environ.get('PATH', '')}"
    tools_dir = os.path.join(sumo_home, "tools")
    if tools_dir not in sys.path:
        sys.path.append(tools_dir)


def _connect_db(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path, timeout=30.0)
    conn.execute("PRAGMA busy_timeout = 30000")
    return conn


def _worker_main(directory_str: str, wakeup, stopping) -> None:
    """Execute queued simulation jobs in a separate OS process so HTTP polling never stalls."""
    _configure_worker_env()
    from api.routes import simulate

    directory = Path(directory_str)
    db_path = directory / "jobs.sqlite3"

    while not stopping.is_set():
        wakeup.clear()
        with closing(_connect_db(db_path)) as db, db:
            job = db.execute(
                "SELECT id, request FROM jobs WHERE status = 'queued' ORDER BY rowid LIMIT 1"
            ).fetchone()
            if job is not None:
                db.execute("UPDATE jobs SET status = 'running' WHERE id = ?", (job[0],))

        if job is None:
            wakeup.wait(timeout=1.0)
            continue

        job_id, request_json = job
        try:
            result = simulate(SimulationRequest.model_validate_json(request_json))
            if result.success:
                summary = result.model_dump()
                replay = {field: summary.pop(field) for field in REPLAY_FIELDS}
                _write_result(directory / f"{job_id}.replay.json", replay)
                _write_result(directory / f"{job_id}.json", summary)
                with closing(_connect_db(db_path)) as db, db:
                    db.execute("UPDATE jobs SET status = 'completed', error = NULL WHERE id = ?", (job_id,))
            else:
                err = result.error or "Simulation failed."
                with closing(_connect_db(db_path)) as db, db:
                    db.execute("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?", (err, job_id))
        except Exception:
            logger.exception("Simulation job %s failed", job_id)
            with closing(_connect_db(db_path)) as db, db:
                db.execute(
                    "UPDATE jobs SET status = 'failed', error = ? WHERE id = ?",
                    ("Simulation job failed. Check the server logs.", job_id),
                )


class SimulationJobs:
    def __init__(self, directory: Path):
        self.directory = directory
        directory.mkdir(parents=True, exist_ok=True)
        self.db_path = self.directory / "jobs.sqlite3"
        self.wakeup = _MP_CTX.Event()
        self.stopping = _MP_CTX.Event()
        with closing(self.connect()) as db, db:
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("""
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    request TEXT NOT NULL,
                    status TEXT NOT NULL,
                    error TEXT
                )
            """)
            db.execute("""
                UPDATE jobs SET status = 'failed', error = 'Server restarted during simulation.'
                WHERE status = 'running'
            """)
        self.process = _MP_CTX.Process(
            target=_worker_main,
            args=(str(self.directory), self.wakeup, self.stopping),
            name="simulation-worker",
            daemon=True,
        )
        self.process.start()

    def connect(self):
        return _connect_db(self.db_path)

    def submit(self, request: SimulationRequest):
        job_id = uuid4().hex
        with closing(self.connect()) as db, db:
            db.execute(
                "INSERT INTO jobs (id, request, status) VALUES (?, ?, 'queued')",
                (job_id, request.model_dump_json()),
            )
        self.wakeup.set()
        return {"id": job_id, "status": "queued"}

    def status(self, job_id: str):
        with closing(self.connect()) as db:
            row = db.execute("SELECT status, error FROM jobs WHERE id = ?", (job_id,)).fetchone()
        if row is None:
            return None
        return {"id": job_id, "status": row[0], "error": row[1]}

    def result_path(self, job_id: str):
        return self.directory / f"{job_id}.json"

    def result_data(self, job_id: str, replay: bool) -> dict:
        # Jobs written by earlier versions stored both payloads in the result file.
        data = json.loads(self.result_path(job_id).read_text(encoding="utf-8"))
        return {key: value for key, value in data.items() if (key in REPLAY_FIELDS) == replay}

    def finish(self, job_id: str, status: str, error: str | None = None):
        with closing(self.connect()) as db, db:
            db.execute("UPDATE jobs SET status = ?, error = ? WHERE id = ?", (status, error, job_id))

    def close(self):
        self.stopping.set()
        self.wakeup.set()
        self.process.join(timeout=5.0)
        if self.process.is_alive():
            self.process.terminate()
            self.process.join(timeout=2.0)
