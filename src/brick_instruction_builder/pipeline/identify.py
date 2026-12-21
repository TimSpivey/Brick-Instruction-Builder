"""Stage 4 — Identify: shortlist part + color for each callout."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import (
    Confidence,
    Job,
    StepStatus,
    load_job,
    save_job,
)


def run_identify(job_dir: Path) -> Job:
    """For each callout, produce a shortlist — never a forced single guess.

    Preferred evidence order (when implemented):
      1. Readable LEGO element number from the booklet
      2. Match against the set inventory (sharply cuts the search)
      3. Optional image matcher as extra votes only
      4. A person when top candidates are close

    TODO: Implement inventory-constrained matching against LDraw renders.
    TODO: Map Rebrickable / BrickLink / LEGO ids → LDraw part + color.
    TODO: Flag parts with no LDraw file; skip stickers / spares / minifigs
          for the MVP and list them as omitted.
    """
    job = load_job(job_dir)
    # Zero steps is a valid layout outcome (blank PDF, cover-only, failed heuristic).
    # Only insist on layout having been considered when pages exist but layout never ran:
    # callers should run layout first; empty steps after layout are fine.
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )

    for step in job.steps:
        if not step.callouts:
            step.needs_review = True
            step.status = StepStatus.NEEDS_REVIEW
            if "identify" not in step.review_notes:
                note = (
                    "Part identification is stubbed. No callout shortlist yet — "
                    "a person must confirm parts before placement."
                )
                step.review_notes = (
                    f"{step.review_notes} {note}".strip()
                    if step.review_notes
                    else note
                )
            continue

        for callout in step.callouts:
            if not callout.candidates:
                callout.confidence = Confidence.UNKNOWN
                step.needs_review = True
                step.status = StepStatus.NEEDS_REVIEW

    save_job(job)
    return job
