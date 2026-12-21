"""Stage 5 — Place: propose poses for pieces added in each step mini-model."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import Job, StepStatus, load_job, save_job


def run_place(job_dir: Path, *, stop_on_uncertain: bool = True) -> Job:
    """Walk steps in order. Each step's placements live in that step's mini-model.

    Human-builder approach: the model so far is the base. New pieces try legal
    stud connections; weak matches stay unresolved. Do **not** ask a language
    model for raw LDraw coordinates and write them straight to the file.

    MVP rules:
      - Stud parts and right-angle rotations only
      - Stop when a step is uncertain (default) instead of drifting onward
      - No Technic pins/clips, no minifig assembly, no stickers

    TODO: Connection-aware placement search + render-vs-step-picture compare.
    TODO: Handle model flips/turns between steps.
    TODO: Attach finished sub-builds as groups, not loose parts.
    """
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )

    for step in job.steps:
        if step.status == StepStatus.ACCEPTED and step.added_parts:
            continue

        # Stub: we do not invent placements. Mark for review and optionally stop.
        step.needs_review = True
        step.status = StepStatus.NEEDS_REVIEW
        if "placement" not in step.review_notes.lower():
            note = (
                "Placement is not implemented yet. No pose was invented. "
                "Fix or accept this step before continuing."
            )
            step.review_notes = (
                f"{step.review_notes} {note}".strip()
                if step.review_notes
                else note
            )

        if stop_on_uncertain:
            save_job(job)
            return job

    save_job(job)
    return job
