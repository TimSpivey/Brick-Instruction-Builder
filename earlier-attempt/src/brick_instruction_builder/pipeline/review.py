"""Stage 6 — Review: stop for a person when a step is uncertain."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import Job, StepStatus, load_job, save_job


def list_uncertain_steps(job: Job) -> list[int]:
    return [
        s.step_number
        for s in job.steps
        if s.needs_review or s.status == StepStatus.NEEDS_REVIEW
    ]


def run_review(job_dir: Path, *, accept_step: int | None = None) -> Job:
    """Show what needs a human look, or mark one step accepted after a fix.

    The MVP has no graphical UI yet. This command prints a plain checklist and
    can mark a step as accepted once you have corrected it by hand (or once
    later stages fill it in).

    TODO: Side-by-side UI — booklet crop next to the proposed 3D step.
    TODO: Commands to override part, color, or pose on one callout.
    """
    job = load_job(job_dir)

    if accept_step is not None:
        found = False
        for step in job.steps:
            if step.step_number == accept_step:
                step.needs_review = False
                step.status = StepStatus.ACCEPTED
                step.review_notes = (
                    f"{step.review_notes} Accepted by user.".strip()
                )
                found = True
                break
        if not found:
            raise SystemExit(f"No step numbered {accept_step} in this job.")
        save_job(job)
        return job

    uncertain = list_uncertain_steps(job)
    # Caller (CLI) prints the list; we just refresh status on disk.
    save_job(job)
    job._uncertain_steps = uncertain  # type: ignore[attr-defined]
    return job
