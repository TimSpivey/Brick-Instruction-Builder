"""End-to-end smoke test through the stub pipeline with a tiny PDF."""

from __future__ import annotations

from pathlib import Path

import pytest

from brick_instruction_builder.cli import main


def _write_minimal_pdf(path: Path) -> None:
    """Write a one-page PDF without extra dependencies."""
    # Minimal valid PDF: one blank page, letter-ish MediaBox.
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


@pytest.fixture()
def sample_pdf(tmp_path: Path) -> Path:
    pdf = tmp_path / "sample.pdf"
    _write_minimal_pdf(pdf)
    return pdf


def test_run_pipeline_stops_for_review(tmp_path: Path, sample_pdf: Path) -> None:
    jobs_root = tmp_path / "jobs"
    code = main(
        [
            "run",
            str(sample_pdf),
            "--set",
            "99999",
            "--jobs-root",
            str(jobs_root),
        ]
    )
    assert code == 0

    job_dirs = [p for p in jobs_root.iterdir() if p.is_dir()]
    assert len(job_dirs) == 1
    job_dir = job_dirs[0]

    assert (job_dir / "job.json").is_file()
    assert (job_dir / "pages" / "001.png").is_file()
    assert (job_dir / "model.mpd").is_file()
    assert (job_dir / "report.md").is_file()
    assert (job_dir / "passes" / "01-step-numbers" / "index.html").is_file()
    assert (job_dir / "review" / "index.html").is_file()

    # Blank PDF has no tall step digits — layout must not invent placeholders.
    model = (job_dir / "model.mpd").read_text(encoding="utf-8")
    assert "0 FILE step_001.ldr" not in model
    assert "0 TODO: no steps detected yet" in model or "no steps" in model.lower()

    assert main(["review", str(job_dir)]) == 0
    assert main(["check", str(job_dir)]) == 0
