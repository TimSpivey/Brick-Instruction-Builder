"""Stage 2 — Pages: render PDF pages to images with pypdfium2."""

from __future__ import annotations

import json
from pathlib import Path

from brick_instruction_builder.models import Job, load_job, save_job

# Default render scale (~150 DPI-ish for letter-sized pages). Keep modest for MVP.
DEFAULT_SCALE = 2.0
MAX_PAGES = 200


def run_pages(job_dir: Path, *, scale: float = DEFAULT_SCALE) -> Job:
    """Turn every PDF page into ``pages/001.png``, ``pages/002.png``, …

    Uses pypdfium2 (BSD/Apache). We deliberately do *not* use PyMuPDF here
    because of its AGPL / commercial license terms.

    Also writes a short early-stage ``report.md`` and optional text snippets
    under ``pages/text/`` when the PDF has a real text layer.

    TODO: Detect rotated pages and photograph-style scans; refuse huge jobs.
    """
    job = load_job(job_dir)
    job.pages_dir.mkdir(parents=True, exist_ok=True)
    job.pages_text_dir.mkdir(parents=True, exist_ok=True)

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

    page_meta: list[dict[str, object]] = []
    for index in range(page_count):
        page = pdf[index]
        bitmap = page.render(scale=scale)
        pil_image = bitmap.to_pil()
        out = job.pages_dir / f"{index + 1:03d}.png"
        pil_image.save(out, format="PNG")

        text_chars = 0
        text_preview = ""
        try:
            textpage = page.get_textpage()
            text = (textpage.get_text_bounded() or "").strip()
            textpage.close()
            text_chars = len(text)
            text_preview = text[:500]
            if text:
                (job.pages_text_dir / f"{index + 1:03d}.txt").write_text(
                    text + "\n",
                    encoding="utf-8",
                )
        except Exception:
            # Some pages are picture-only; missing text is normal for booklets.
            text_chars = 0
            text_preview = ""

        page_meta.append(
            {
                "page": index + 1,
                "image": out.name,
                "width_px": pil_image.width,
                "height_px": pil_image.height,
                "text_chars": text_chars,
                "text_preview": text_preview,
            }
        )
        page.close()

    pdf.close()
    job.page_count = page_count
    (job.pages_dir / "manifest.json").write_text(
        json.dumps(
            {
                "page_count": page_count,
                "scale": scale,
                "pages": page_meta,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    save_job(job)
    write_early_pages_report(job, page_meta=page_meta, scale=scale)
    return job


def write_early_pages_report(
    job: Job,
    *,
    page_meta: list[dict[str, object]],
    scale: float,
) -> Path:
    """Plain-language report after intake + pages (before layout stubs)."""
    text_pages = sum(1 for p in page_meta if int(p.get("text_chars", 0)) > 0)
    sample = page_meta[0] if page_meta else None
    lines = [
        f"# Early pipeline report — job {job.job_id}",
        "",
        "This report is from the **intake + pages** stages only.",
        "Step detection, part ID, and placement are not done yet.",
        "Each booklet step will still become its own mini-model (`StepMiniModel`) later.",
        "",
        "## Job",
        "",
        f"- Job folder: `{job.job_dir}`",
        f"- Set number: {job.set_number or '(not given)'}",
        f"- PDF (job copy): `{job.pdf_path}`",
        f"- PDF hash (short): `{job.pdf_hash}`",
        f"- Pages rendered: **{job.page_count}**",
        f"- Render scale: {scale}",
        f"- Pages with extracted text: {text_pages} / {job.page_count}",
        "",
        "## Folders",
        "",
        f"- `source/instructions.pdf` — booklet copy for this job",
        f"- `pages/001.png` … `pages/{job.page_count:03d}.png` — page pictures",
        f"- `pages/text/` — text snippets when the PDF has a text layer",
        f"- `pages/manifest.json` — sizes and text previews per page",
        f"- `steps/` — empty until `bib layout` creates StepMiniModel shells",
        "",
    ]
    if sample:
        lines.extend(
            [
                "## First page sample",
                "",
                f"- Image: `pages/{sample['image']}` "
                f"({sample['width_px']}×{sample['height_px']} px)",
                f"- Text characters on page 1: {sample['text_chars']}",
                "",
            ]
        )
    if job.omr_note:
        lines.extend(["## Notes", "", job.omr_note, ""])
    lines.extend(
        [
            "## Next",
            "",
            "When you are ready to find step numbers (pass 1):",
            "",
            f"```bash",
            f"bib steps {job.job_dir}",
            f"```",
            "",
            "Or run intake through part identification:",
            "",
            "```bash",
            f"bib run path/to/instructions.pdf --set {job.set_number or 'SET'} --through identify",
            "```",
            "",
        ]
    )
    job.report_path.write_text("\n".join(lines), encoding="utf-8")
    return job.report_path
