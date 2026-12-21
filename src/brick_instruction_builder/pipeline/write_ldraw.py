"""Stage 7 — Write: emit model.mpd (step mini-models) + report.md."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.ldraw.writer import write_model_mpd, write_report
from brick_instruction_builder.models import Job, load_job, save_job


def run_write(job_dir: Path) -> Job:
    """Write the composed LDraw file and a plain-language report.

    Even mid-pipeline, writing the shells is useful: you can open the file in
    LeoCAD and see the step structure before placements exist.
    """
    job = load_job(job_dir)
    write_model_mpd(job)
    write_report(job)
    save_job(job)
    return job
