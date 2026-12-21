"""Smoke tests for step mini-model composition (no vision ML)."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.ldraw.writer import write_model_mpd, write_report
from brick_instruction_builder.models import (
    Job,
    PlacedPart,
    StepMiniModel,
    StepStatus,
    save_job,
    load_job,
)


def test_step_mini_model_names_and_roundtrip(tmp_path: Path) -> None:
    job_dir = tmp_path / "job1"
    job = Job(
        job_id="job1",
        job_dir=job_dir,
        pdf_path=tmp_path / "fake.pdf",
        set_number="31058",
        page_count=2,
        steps=[
            StepMiniModel(step_number=1, page=1, status=StepStatus.ACCEPTED),
            StepMiniModel(
                step_number=2,
                page=2,
                builds_on_step=1,
                status=StepStatus.NEEDS_REVIEW,
                needs_review=True,
                review_notes="Check the blue plate.",
            ),
        ],
    )
    job.steps[0].added_parts.append(
        PlacedPart(ldraw_part="3001.dat", ldraw_color=4, y=-24)
    )
    job.steps[0].ensure_submodel_name()
    job.steps[1].ensure_submodel_name()

    save_job(job)
    reloaded = load_job(job_dir)
    assert len(reloaded.steps) == 2
    assert reloaded.steps[0].submodel_name == "step_001.ldr"
    assert reloaded.steps[1].builds_on_step == 1

    model_path = write_model_mpd(reloaded)
    text = model_path.read_text(encoding="utf-8")
    assert "0 FILE model.ldr" in text
    assert "0 FILE step_001.ldr" in text
    assert "0 FILE step_002.ldr" in text
    assert "3001.dat" in text
    # Main model references mini-models rather than dumping only loose parts
    assert "1 16 0 0 0 1 0 0 0 1 0 0 0 1 step_001.ldr" in text

    report = write_report(reloaded)
    report_text = report.read_text(encoding="utf-8")
    assert "mini-model" in report_text.lower()
    assert "Technic" in report_text
    assert "Step 2" in report_text
