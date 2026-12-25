"""Stage 1 — Intake: start a job from a PDF and optional set number."""

from __future__ import annotations

import hashlib
import re
import shutil
import uuid
from pathlib import Path

from brick_instruction_builder.catalog.inventory import load_bundled_inventory
from brick_instruction_builder.models import Job, save_job

# Filenames like 6590093.pdf or 6590093_BI_1.pdf often encode the set number.
_SET_FROM_NAME = re.compile(r"^(\d{4,7})(?:[_-]|$|\.)")


def _hash_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()[:16]


def infer_set_number(pdf_path: Path, explicit: str | None) -> str | None:
    """Prefer an explicit ``--set``, else try the PDF filename stem."""
    if explicit:
        return explicit.strip()
    match = _SET_FROM_NAME.match(pdf_path.stem)
    return match.group(1) if match else None


def run_intake(
    pdf_path: Path,
    *,
    set_number: str | None = None,
    jobs_root: Path | None = None,
) -> Job:
    """Create a job folder and record basic facts about the PDF.

    Job layout after intake::

        jobs/<id>/
          job.json
          source/instructions.pdf   # local copy used by later stages
          pages/                    # filled by the pages stage
          steps/                    # filled by layout (StepMiniModel shells)

    If the set number is known and a bundled inventory exists, load it as a
    parts budget. OMR lookup is still later work.
    """
    pdf_path = pdf_path.resolve()
    if not pdf_path.is_file():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")

    jobs_root = (jobs_root or Path("jobs")).resolve()
    jobs_root.mkdir(parents=True, exist_ok=True)

    resolved_set = infer_set_number(pdf_path, set_number)
    job_id = uuid.uuid4().hex[:10]
    job_dir = jobs_root / job_id
    job = Job(
        job_id=job_id,
        job_dir=job_dir,
        pdf_path=pdf_path,
        set_number=resolved_set,
        pdf_hash=_hash_file(pdf_path),
    )

    save_job(job)

    # Keep a stable copy inside the job so later stages do not depend on the
    # original path staying put (and so Tim can archive one folder per run).
    dest = job.source_dir / "instructions.pdf"
    shutil.copy2(pdf_path, dest)
    job.pdf_path = dest

    if resolved_set:
        job.inventory = load_bundled_inventory(resolved_set)
        if job.inventory:
            job.omr_note = (
                f"Set {resolved_set}: loaded {len(job.inventory)} inventory line(s) "
                "as a parts budget. Official Model Repository lookup is not wired yet."
            )
        else:
            job.omr_note = (
                f"Set {resolved_set}: no bundled inventory for this set yet. "
                "Part identification will be weaker until an inventory is added."
            )
        if set_number is None:
            job.omr_note += f" Set number was inferred from the filename `{pdf_path.name}`."

    save_job(job)
    return job
