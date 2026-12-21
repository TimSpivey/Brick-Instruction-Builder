"""Stage 8 — Check: inventory and visual sanity (stubs for MVP)."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import Job, StepStatus, load_job


def run_check(job_dir: Path) -> dict:
    """Return a small status dict the CLI can print in plain language.

    TODO: Compare model part/color counts to the set inventory (allow spares
          and omitted minifigures).
    TODO: Optional visual compare of the last step picture vs a render.
    TODO: Optional bicheck run when installed — inventory only, not poses.
    """
    job = load_job(job_dir)
    uncertain = [
        s.step_number
        for s in job.steps
        if s.needs_review or s.status == StepStatus.NEEDS_REVIEW
    ]
    placed = sum(len(s.added_parts) for s in job.steps)
    return {
        "job_id": job.job_id,
        "model_exists": job.model_path.is_file(),
        "report_exists": job.report_path.is_file(),
        "steps": len(job.steps),
        "parts_placed": placed,
        "uncertain_steps": uncertain,
        "inventory_loaded": bool(job.inventory),
        "notes": [
            "Inventory compare is not implemented yet.",
            "Open model.mpd in LeoCAD for a visual check.",
            "A silent partial model is a failure — uncertain steps must be listed.",
        ],
    }
