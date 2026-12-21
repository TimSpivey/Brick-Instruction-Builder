"""Tests for intake set-id handling and early pages path."""

from __future__ import annotations

from pathlib import Path

import pytest

from brick_instruction_builder.cli import main
from brick_instruction_builder.pipeline.intake import infer_set_number, run_intake


def _write_minimal_pdf(path: Path) -> None:
    content = b"""%PDF-1.1
1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj
2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj
3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>endobj
4 0 obj<< /Length 0 >>stream
endstream
endobj
xref
0 5
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000214 00000 n 
trailer<< /Size 5 /Root 1 0 R >>
startxref
291
%%EOF
"""
    path.write_bytes(content)


def test_infer_set_number_from_filename() -> None:
    assert infer_set_number(Path("6590093.pdf"), None) == "6590093"
    assert infer_set_number(Path("6590093_BI.pdf"), None) == "6590093"
    assert infer_set_number(Path("manual.pdf"), None) is None
    assert infer_set_number(Path("manual.pdf"), "12345") == "12345"


def test_intake_copies_pdf_and_records_set(tmp_path: Path) -> None:
    pdf = tmp_path / "6590093.pdf"
    _write_minimal_pdf(pdf)
    jobs_root = tmp_path / "jobs"
    job = run_intake(pdf, jobs_root=jobs_root)

    assert job.set_number == "6590093"
    assert job.pdf_path == job.source_dir / "instructions.pdf"
    assert job.pdf_path.is_file()
    assert (job.job_dir / "job.json").is_file()
    assert job.source_dir.is_dir()
    assert job.pages_dir.is_dir()
    assert job.steps_dir.is_dir()


def test_run_through_pages(tmp_path: Path) -> None:
    pdf = tmp_path / "6590093.pdf"
    _write_minimal_pdf(pdf)
    jobs_root = tmp_path / "jobs"

    code = main(
        [
            "run",
            str(pdf),
            "--through",
            "pages",
            "--jobs-root",
            str(jobs_root),
        ]
    )
    assert code == 0

    job_dirs = [p for p in jobs_root.iterdir() if p.is_dir()]
    assert len(job_dirs) == 1
    job_dir = job_dirs[0]

    assert (job_dir / "source" / "instructions.pdf").is_file()
    assert (job_dir / "pages" / "001.png").is_file()
    assert (job_dir / "pages" / "manifest.json").is_file()
    report = (job_dir / "report.md").read_text(encoding="utf-8")
    assert "Early pipeline report" in report
    assert "6590093" in report
    # Must not have run layout stubs yet
    assert list(job_dir.joinpath("steps").glob("*.json")) == []
