"""Stage 1 — Intake: start a job from a PDF and optional set number."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

from brick_instruction_builder.models import Job, save_job


def _hash_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


def run_intake(
    pdf_path: Path,
    *,
    set_number: str | None = None,
    jobs_root: Path | None = None,
) -> Job:
    """Create a job folder and record basic facts about the PDF.

    TODO: If set_number is known, load Rebrickable inventory + element maps.
    TODO: Look up the LDraw Official Model Repository; if a community model
          already exists, set omr_available and tell the user before vision work.
    """
    pdf_path = pdf_path.resolve()
    if not pdf_path.is_file():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")

    jobs_root = (jobs_root or Path("jobs")).resolve()
    jobs_root.mkdir(parents=True, exist_ok=True)

    job_id = uuid.uuid4().hex[:10]
    job_dir = jobs_root / job_id
    job = Job(
        job_id=job_id,
        job_dir=job_dir,
        pdf_path=pdf_path,
        set_number=set_number,
        pdf_hash=_hash_file(pdf_path),
    )

    if set_number:
        # Placeholder — inventory loading is not implemented yet.
        job.omr_note = (
            f"Set {set_number}: inventory and OMR lookup are not wired yet. "
            "When they are, we will offer an existing community model if one exists."
        )

    save_job(job)
    return job
