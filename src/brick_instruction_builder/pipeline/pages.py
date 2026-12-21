"""Stage 2 — Pages: render PDF pages to images with pypdfium2."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.models import Job, load_job, save_job

# Default render scale (~150 DPI-ish for letter-sized pages). Keep modest for MVP.
DEFAULT_SCALE = 2.0
MAX_PAGES = 200


def run_pages(job_dir: Path, *, scale: float = DEFAULT_SCALE) -> Job:
    """Turn every PDF page into ``pages/001.png``, ``pages/002.png``, …

    Uses pypdfium2 (BSD/Apache). We deliberately do *not* use PyMuPDF here
    because of its AGPL / commercial license terms.

    TODO: Also extract the text layer (step numbers, ``2x`` quantities) with
          positions when the PDF has real text, not only pictures.
    TODO: Detect rotated pages and photograph-style scans; refuse huge jobs.
    """
    job = load_job(job_dir)
    job.pages_dir.mkdir(parents=True, exist_ok=True)

    try:
        import pypdfium2 as pdfium
    except ImportError as exc:  # pragma: no cover - install hint for non-coders
        raise SystemExit(
            "Missing dependency: pypdfium2.\n"
            "Install the project first:\n"
            "  python -m pip install -e .\n"
        ) from exc

    pdf = pdfium.PdfDocument(str(job.pdf_path))
    page_count = len(pdf)
    if page_count > MAX_PAGES:
        pdf.close()
        raise SystemExit(
            f"This PDF has {page_count} pages. The MVP stops above {MAX_PAGES} "
            "pages so a bad scan cannot fill the disk."
        )

    for index in range(page_count):
        page = pdf[index]
        bitmap = page.render(scale=scale)
        pil_image = bitmap.to_pil()
        out = job.pages_dir / f"{index + 1:03d}.png"
        pil_image.save(out, format="PNG")
        page.close()

    pdf.close()
    job.page_count = page_count
    save_job(job)
    return job
