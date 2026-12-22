"""Pass 1 — find printed step numbers only.

City-style booklets print a tall step number next to each build picture.
This pass records those numbers and draws a blue box around each one.
It does **not** guess the assembly picture or the parts list yet.
"""

from __future__ import annotations

import json
import shutil
from dataclasses import asdict, dataclass
from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.models import (
    BoundingBox,
    Job,
    StepMiniModel,
    StepStatus,
    load_job,
    save_job,
)
from brick_instruction_builder.pipeline.pdftext import (
    PageText,
    TextRun,
    extract_page_texts,
    pdf_box_to_image,
)
from brick_instruction_builder.pipeline.review_html import write_html

# City step numbers are ~18–20 pt. Sub-build numbers in yellow boxes are ~16 pt.
MIN_STEP_HEIGHT_PT = 17.0
MIN_SUB_HEIGHT_PT = 14.5
MAX_SUB_HEIGHT_PT = 17.0
MAX_PRINTED_STEP = 200
PAGE_NUMBER_MAX_BOTTOM_PT = 30.0


@dataclass
class StepNumberHit:
    printed_number: int
    page: int
    left: float
    bottom: float
    right: float
    top: float
    page_width: float
    page_height: float
    kind: str = "step"  # step | sub_build


def looks_like_step_number(
    *,
    text: str,
    height: float,
    bottom: float,
    followed_by_x: bool,
) -> bool:
    if followed_by_x:
        return False
    if height < MIN_STEP_HEIGHT_PT:
        return False
    if bottom <= PAGE_NUMBER_MAX_BOTTOM_PT:
        return False
    if len(text) > 3:
        return False
    try:
        value = int(text)
    except ValueError:
        return False
    return 1 <= value <= MAX_PRINTED_STEP


def looks_like_sub_build_number(
    *,
    text: str,
    height: float,
    bottom: float,
    followed_by_x: bool,
) -> bool:
    if followed_by_x:
        return False
    if not (MIN_SUB_HEIGHT_PT <= height < MAX_SUB_HEIGHT_PT):
        return False
    if bottom <= PAGE_NUMBER_MAX_BOTTOM_PT:
        return False
    if len(text) > 2:
        return False
    try:
        value = int(text)
    except ValueError:
        return False
    return 1 <= value <= 20


def detect_step_numbers(pdf_path: Path, *, page_count: int) -> tuple[list[StepNumberHit], list[StepNumberHit], list[PageText]]:
    pages = extract_page_texts(pdf_path, page_count=page_count)
    steps: list[StepNumberHit] = []
    subs: list[StepNumberHit] = []
    for page in pages:
        page_steps: list[StepNumberHit] = []
        for n in page.numbers:
            if looks_like_step_number(
                text=n.text,
                height=n.height,
                bottom=n.bottom,
                followed_by_x=n.followed_by_x,
            ):
                page_steps.append(_hit_from_run(n, page, kind="step"))
            elif looks_like_sub_build_number(
                text=n.text,
                height=n.height,
                bottom=n.bottom,
                followed_by_x=n.followed_by_x,
            ):
                subs.append(_hit_from_run(n, page, kind="sub_build"))
        page_steps.sort(key=lambda h: (h.left, -h.top))
        steps.extend(page_steps)
    return steps, subs, pages


def run_steps(job_dir: Path) -> Job:
    """Pass 1: find step numbers and write a review folder."""
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )

    scale = _read_render_scale(job)
    hits, subs, pages = detect_step_numbers(job.pdf_path, page_count=job.page_count)
    job.steps = _hits_to_steps(hits, subs, scale=scale)
    save_job(job)

    out = job.passes_dir / "01-step-numbers"
    _reset_dir(out)
    _write_pass1_artifacts(job, hits=hits, subs=subs, pages=pages, scale=scale, out=out)
    write_pass1_report(job, hits=hits, subs=subs, pages=pages, out=out)
    # Keep a copy where earlier docs pointed.
    job.steps_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out / "index.html", job.steps_dir / "index.html")
    shutil.copy2(out / "report.md", job.report_path)
    return job


def _hit_from_run(n: TextRun, page: PageText, *, kind: str) -> StepNumberHit:
    return StepNumberHit(
        printed_number=int(n.text),
        page=page.page,
        left=n.left,
        bottom=n.bottom,
        right=n.right,
        top=n.top,
        page_width=page.width,
        page_height=page.height,
        kind=kind,
    )


def _hits_to_steps(
    hits: list[StepNumberHit],
    subs: list[StepNumberHit],
    *,
    scale: float,
) -> list[StepMiniModel]:
    steps: list[StepMiniModel] = []
    for index, hit in enumerate(hits, start=1):
        box = _number_box(hit, scale=scale)
        page_subs = [
            s.printed_number for s in subs if s.page == hit.page
        ]
        notes = [
            f"Printed booklet number: {hit.printed_number}.",
            f"Global step index: {index} (City books often restart numbering).",
        ]
        step = StepMiniModel(
            step_number=index,
            page=hit.page,
            status=StepStatus.PENDING,
            printed_number=hit.printed_number,
            number_box=box,
            builds_on_step=index - 1 if index > 1 else None,
            needs_review=True,
            review_notes=" ".join(notes),
            sub_build_numbers=page_subs,
        )
        step.ensure_submodel_name()
        steps.append(step)
    return steps


def _number_box(hit: StepNumberHit, *, scale: float) -> BoundingBox:
    left, top, right, bottom = pdf_box_to_image(
        left=hit.left,
        bottom=hit.bottom,
        right=hit.right,
        top=hit.top,
        page_height=hit.page_height,
        scale=scale,
        page=hit.page,
        pad=4,
    )
    return BoundingBox(left=left, top=top, right=right, bottom=bottom, page=hit.page)


def _write_pass1_artifacts(
    job: Job,
    *,
    hits: list[StepNumberHit],
    subs: list[StepNumberHit],
    pages: list[PageText],
    scale: float,
    out: Path,
) -> None:
    pages_dir = out / "pages"
    pages_dir.mkdir(parents=True, exist_ok=True)
    hits_by_page: dict[int, list[StepNumberHit]] = {}
    for hit in hits:
        hits_by_page.setdefault(hit.page, []).append(hit)
    subs_by_page: dict[int, list[StepNumberHit]] = {}
    for hit in subs:
        subs_by_page.setdefault(hit.page, []).append(hit)

    sections: list[str] = []
    nav: list[str] = []
    for page in pages:
        src = job.pages_dir / f"{page.page:03d}.png"
        overlay_name = f"page-{page.page:03d}.png"
        dest = pages_dir / overlay_name
        page_hits = hits_by_page.get(page.page, [])
        page_subs = subs_by_page.get(page.page, [])
        if src.is_file():
            with Image.open(src) as im:
                overlay = im.convert("RGB")
                draw = ImageDraw.Draw(overlay)
                for hit in page_hits:
                    box = _number_box(hit, scale=scale)
                    draw.rectangle(
                        [box.left, box.top, box.right, box.bottom],
                        outline=(30, 120, 220),
                        width=3,
                    )
                    draw.text(
                        (box.left, max(0, box.top - 14)),
                        str(hit.printed_number),
                        fill=(20, 70, 160),
                    )
                for hit in page_subs:
                    box = _number_box(hit, scale=scale)
                    draw.rectangle(
                        [box.left, box.top, box.right, box.bottom],
                        outline=(200, 140, 20),
                        width=2,
                    )
                overlay.save(dest, format="PNG")
        label = (
            f"{len(page_hits)} step number(s)"
            if page_hits
            else "no main step number"
        )
        nav.append(f'<a href="#page-{page.page:03d}">{page.page}</a>')
        img = (
            f'<a href="pages/{overlay_name}"><img src="pages/{overlay_name}" alt="page {page.page}"/></a>'
            if dest.is_file()
            else "<p><em>Page picture missing.</em></p>"
        )
        extra = ""
        if page_hits:
            nums = ", ".join(str(h.printed_number) for h in page_hits)
            extra = f"<p>Printed step number(s): <strong>{nums}</strong></p>"
        if page_subs:
            nums = ", ".join(str(h.printed_number) for h in page_subs)
            extra += (
                f"<p>Smaller numbers (often a sub-build, not a main step): {nums}</p>"
            )
        sections.append(
            f'<section id="page-{page.page:03d}"><h2>Page {page.page} — {label}</h2>'
            f"{extra}{img}</section>"
        )

    body = f"""
  <h1>Pass 1 — step numbers only</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> · job <code>{job.job_id}</code> ·
     {len(hits)} step number(s) found</p>
  <div class="note">
    <p>Blue box = tall printed step number. Orange box = smaller number, usually a sub-build inside a yellow box.</p>
    <p>This pass does <em>not</em> yet mark the assembly picture or the parts list. That is pass 3.</p>
    <p>Read <code>report.md</code> in this folder for the full list.</p>
  </div>
  <p class="nav"><strong>Pages:</strong> {" · ".join(nav)}</p>
  {"".join(sections)}
"""
    write_html(out / "index.html", title=f"Pass 1 step numbers — {job.set_number or job.job_id}", body=body)

    payload = {
        "pass": 1,
        "steps": [
            {
                "global_step": i,
                "printed_number": h.printed_number,
                "page": h.page,
            }
            for i, h in enumerate(hits, start=1)
        ],
        "sub_build_numbers": [asdict(s) for s in subs],
    }
    (out / "steps.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def write_pass1_report(
    job: Job,
    *,
    hits: list[StepNumberHit],
    subs: list[StepNumberHit],
    pages: list[PageText],
    out: Path,
) -> Path:
    printed = " ".join(str(h.printed_number) for h in hits) or "(none)"
    lines = [
        f"# Pass 1 — step numbers — job {job.job_id}",
        "",
        "This pass only finds the **printed step numbers**. It does not split pictures yet.",
        "",
        "## How to review",
        "",
        "1. Open this file in a browser:",
        f"   `{out / 'index.html'}`",
        "2. Blue box = main step number. Orange box = smaller sub-build number.",
        "3. Check that every build page you expect has a number, and cover/parts-list pages do not.",
        "",
        "## Summary",
        "",
        f"- Set number: {job.set_number or '(not given)'}",
        f"- Pages: **{job.page_count}**",
        f"- Main step numbers found: **{len(hits)}**",
        f"- Smaller sub-build numbers noted: **{len(subs)}**",
        "- Method: tall digits in the PDF text (not `Nx` quantities, not page footers)",
        "- Not machine learning",
        "",
        "## Printed numbers (in booklet order)",
        "",
        printed,
        "",
        "City books often restart 1…N for each small build. The next pass checks that sequence.",
        "",
        "## Pages and what was found",
        "",
    ]
    hits_by_page: dict[int, list[int]] = {}
    for h in hits:
        hits_by_page.setdefault(h.page, []).append(h.printed_number)
    for page in pages:
        nums = hits_by_page.get(page.page)
        if nums:
            lines.append(
                f"- Page {page.page}: printed {', '.join(str(n) for n in nums)}"
            )
        else:
            lines.append(f"- Page {page.page}: no main step number")
    lines.extend(
        [
            "",
            "## Honest limits",
            "",
            "- A scan with no text layer will find nothing.",
            "- Sub-build numbers are listed, not treated as main steps.",
            "- This pass does not know yet whether a page is a cover or a parts list; pass 2 uses that.",
            "",
            "## Next",
            "",
            "```bash",
            f"bib check-steps {job.job_dir}",
            "```",
            "",
        ]
    )
    path = out / "report.md"
    path.write_text("\n".join(lines), encoding="utf-8")
    return path


def _read_render_scale(job: Job) -> float:
    manifest = job.pages_dir / "manifest.json"
    if not manifest.is_file():
        return 2.0
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
        return float(data.get("scale", 2.0))
    except (json.JSONDecodeError, TypeError, ValueError):
        return 2.0


def _reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True, exist_ok=True)
