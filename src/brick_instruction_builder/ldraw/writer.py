"""Write LDraw ``.mpd`` files where each booklet step is a mini-model.

Format reminder (see https://ldraw.org/article/218):
  - Type-1 line: ``1 <color> x y z a b c d e f g h i <part.dat>``
  - ``0 STEP`` marks a build step
  - Multi-part documents (``.mpd``) hold several submodels with ``0 FILE``

Composition rule for this project:
  Each booklet step → its own file. Placement writes the whole model at that
  step into ``step_NNN.ldr``. The composed ``model.mpd`` still lists the pieces
  added in each step, so playback can follow the booklet. The next step must
  not start until the current step file has been checked.
"""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import Job, PlacedPart, StepMiniModel, StepStatus


def _type1_line(part: PlacedPart) -> str:
    return (
        f"1 {part.ldraw_color} "
        f"{part.x:g} {part.y:g} {part.z:g} "
        f"{part.a:g} {part.b:g} {part.c:g} "
        f"{part.d:g} {part.e:g} {part.f:g} "
        f"{part.g:g} {part.h:g} {part.i:g} "
        f"{part.ldraw_part}"
    )


def _step_file_body(step: StepMiniModel) -> str:
    name = step.ensure_submodel_name()
    lines = [
        f"0 FILE {name}",
        f"0 Booklet step {step.step_number} (page {step.page})",
        "0 Name: " + name,
        "0 Author: Brick Instruction Builder",
    ]
    if step.builds_on_step is not None and not step.is_sub_build:
        # Reference prior cumulative state is a later design choice; for MVP
        # each mini-model holds only parts added in this step.
        lines.append(f"0 Builds on booklet step {step.builds_on_step}")
    if not step.added_parts:
        lines.append("0 TODO: no parts placed in this step yet")
    for part in step.added_parts:
        lines.append(_type1_line(part))
    lines.append("0 STEP")
    lines.append("")
    return "\n".join(lines)


def write_model_mpd(job: Job) -> Path:
    """Compose step mini-models into ``model.mpd``.

    Even when placements are empty (scaffold / early run), we still write the
    submodel shells so the structure is visible in LeoCAD.
    """
    lines: list[str] = [
        "0 FILE model.ldr",
        "0 Brick Instruction Builder — composed from step mini-models",
        "0 Name: model.ldr",
        "0 Author: Brick Instruction Builder",
    ]

    if job.set_number:
        lines.append(f"0 Set number: {job.set_number}")

    # Main model references each step submodel as a type-1 "part" at origin.
    # When real placements exist, step submodels hold the new bricks; the main
    # file sequences them with STEP markers for optional playback.
    for step in job.steps:
        name = step.ensure_submodel_name()
        lines.append(f"0 Booklet step {step.step_number}")
        lines.append(f"1 16 0 0 0 1 0 0 0 1 0 0 0 1 {name}")
        lines.append("0 STEP")

    if not job.steps:
        lines.append("0 TODO: no steps detected yet")

    lines.append("")

    for step in job.steps:
        lines.append(_step_file_body(step))

    job.model_path.write_text("\n".join(lines), encoding="utf-8")
    return job.model_path


def write_report(job: Job) -> Path:
    """Write a plain-language report of what was done, omitted, or still open."""
    uncertain = [
        s
        for s in job.steps
        if s.needs_review or s.status == StepStatus.NEEDS_REVIEW
    ]
    accepted = [s for s in job.steps if s.status == StepStatus.ACCEPTED]
    omitted_lines: list[str] = []
    for s in job.steps:
        for item in s.omitted:
            omitted_lines.append(f"- Step {s.step_number}: {item}")

    parts: list[str] = [
        f"# Build report — job {job.job_id}",
        "",
        f"- PDF: `{job.pdf_path}`",
        f"- Set number: {job.set_number or '(not given)'}",
        f"- Pages rendered: {job.page_count}",
        f"- Steps (mini-models): {len(job.steps)}",
        f"- Accepted steps: {len(accepted)}",
        f"- Still need a person: {len(uncertain)}",
        "",
        "## How to read this",
        "",
        "Each booklet step is its own mini-model inside `model.mpd`.",
        "That matches how a person builds: add a few pieces, then the next step.",
        "",
        "## Limits of this MVP",
        "",
        "- Local tool only; not unattended conversion.",
        "- Aimed at small official-style sets with ordinary stud parts.",
        "- Does **not** promise Technic, minifigures, stickers, or large sets.",
        "- Placement is a first-cut stud, clip, bar, and hinge pass. Uncertain steps stay open.",
        "",
    ]

    if job.omr_note:
        parts.extend(["## Official Model Repository", "", job.omr_note, ""])

    if uncertain:
        parts.append("## Steps that need you")
        parts.append("")
        for s in uncertain:
            note = s.review_notes or "Uncertain — please check."
            parts.append(f"- Step {s.step_number} (page {s.page}): {note}")
        parts.append("")

    if omitted_lines:
        parts.append("## Omitted on purpose")
        parts.append("")
        parts.extend(omitted_lines)
        parts.append("")
    else:
        parts.extend(
            [
                "## Omitted on purpose",
                "",
                "(Nothing listed yet. Stickers, spares, and minifigs will show here.)",
                "",
            ]
        )

    parts.extend(
        [
            "## Next checks",
            "",
            "1. Open `model.mpd` in LeoCAD.",
            "2. Compare part counts to the set inventory when inventory loading exists.",
            "3. Do not treat an empty or mostly-empty model as a finished conversion.",
            "",
        ]
    )

    job.report_path.write_text("\n".join(parts), encoding="utf-8")
    return job.report_path
