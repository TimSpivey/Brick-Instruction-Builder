"""Stage 3 — Layout: find steps, callouts, and sub-builds on page images."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import (
    Job,
    StepMiniModel,
    StepStatus,
    load_job,
    save_job,
)


def run_layout(job_dir: Path) -> Job:
    """Detect booklet structure and create one StepMiniModel per step.

    Output intent: for each step, the main picture crop, callout crops,
    quantities, and links to any side-build. Each step is stored as its own
    mini-model shell (empty placements for now).

    TODO: Detect step numbers, main model picture, part callouts, sub-build
          boxes, bag markers, and rotation/flip arrows.
    TODO: Start with simple rules tuned to current official PDF style; fall
          back to a person marking boxes when detection is unsure.
    TODO: Handle several steps on one page and callouts that continue on the
          next page — without double-counting sub-build pieces.
    """
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )

    if not job.steps:
        # Honest stub: one placeholder step per page so the rest of the
        # pipeline has something to hang on. Real layout detection replaces this.
        job.steps = []
        for page in range(1, job.page_count + 1):
            step = StepMiniModel(
                step_number=page,
                page=page,
                status=StepStatus.PENDING,
                needs_review=True,
                review_notes=(
                    "Layout detection is not implemented yet. "
                    "Treat this as a page-sized placeholder step."
                ),
            )
            step.ensure_submodel_name()
            if page > 1:
                step.builds_on_step = page - 1
            job.steps.append(step)

    save_job(job)
    _write_step_stubs(job)
    return job


def _write_step_stubs(job: Job) -> None:
    """Write a tiny sidecar per step so a person can open the folder and see structure."""
    job.steps_dir.mkdir(parents=True, exist_ok=True)
    for step in job.steps:
        name = step.ensure_submodel_name()
        sidecar = job.steps_dir / f"{Path(name).stem}.json"
        sidecar.write_text(
            (
                "{\n"
                f'  "step_number": {step.step_number},\n'
                f'  "page": {step.page},\n'
                f'  "submodel_name": "{name}",\n'
                f'  "builds_on_step": {step.builds_on_step if step.builds_on_step is not None else "null"},\n'
                f'  "status": "{step.status.value}",\n'
                f'  "needs_review": {"true" if step.needs_review else "false"}\n'
                "}\n"
            ),
            encoding="utf-8",
        )
