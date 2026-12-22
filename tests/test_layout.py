"""Tests for City-style step-number heuristics and layout CLI path."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.cli import main
from brick_instruction_builder.pipeline.layout import looks_like_step_number_for_tests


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


def test_step_number_heuristic_rules() -> None:
    # Tall digit, mid-page → step
    assert looks_like_step_number_for_tests(
        text="3", height=19.0, bottom=360.0, followed_by_x=False
    )
    # Quantity 2x (even if tall)
    assert not looks_like_step_number_for_tests(
        text="2", height=29.0, bottom=36.0, followed_by_x=True
    )
    # Page footer number
    assert not looks_like_step_number_for_tests(
        text="5", height=7.3, bottom=14.0, followed_by_x=False
    )
    # Short / mid-size label (not City step height)
    assert not looks_like_step_number_for_tests(
        text="1", height=15.8, bottom=214.0, followed_by_x=False
    )
    # Element id
    assert not looks_like_step_number_for_tests(
        text="6329595", height=4.4, bottom=447.0, followed_by_x=False
    )


def test_run_through_layout_on_blank_pdf(tmp_path: Path) -> None:
    """Blank PDF has no step digits — honest empty result, still writes review files."""
    pdf = tmp_path / "blank.pdf"
    _write_minimal_pdf(pdf)
    jobs_root = tmp_path / "jobs"

    code = main(
        [
            "run",
            str(pdf),
            "--set",
            "99999",
            "--through",
            "layout",
            "--jobs-root",
            str(jobs_root),
        ]
    )
    assert code == 0

    job_dirs = [p for p in jobs_root.iterdir() if p.is_dir()]
    assert len(job_dirs) == 1
    job_dir = job_dirs[0]

    assert (job_dir / "pages" / "001.png").is_file()
    assert (job_dir / "passes" / "01-step-numbers" / "index.html").is_file()
    assert (job_dir / "passes" / "02-completeness" / "index.html").is_file()
    assert (job_dir / "passes" / "03-regions" / "index.html").is_file()
    report = (job_dir / "passes" / "01-step-numbers" / "report.md").read_text(
        encoding="utf-8"
    )
    assert "Main step numbers found: **0**" in report
    # No invented page-sized placeholder steps
    assert list(job_dir.joinpath("passes").joinpath("03-regions").glob("step_*")) == []
