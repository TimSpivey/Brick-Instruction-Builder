"""Stage 3 — Layout: find steps, callouts, and sub-builds on page images.

Heuristic focus (MVP): official-style **LEGO City** booklets where step
numbers are large digits in the PDF text layer. This is not machine learning
and will miss older line-art manuals, scanned paper, and some multi-column
layouts. Uncertain pages are listed honestly in the report.
"""

from __future__ import annotations

import json
import shutil
from dataclasses import dataclass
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

# Tall digit height in PDF points — City step numbers are ~18–20 pt;
# quantities (Nx), page numbers (~7 pt), and mid-size labels sit lower.
_MIN_STEP_HEIGHT_PT = 17.0
_MAX_PRINTED_STEP = 200
_PAGE_NUMBER_MAX_BOTTOM_PT = 30.0
_MARGIN_PX = 8


@dataclass
class _NumberHit:
    text: str
    left: float
    bottom: float
    right: float
    top: float
    followed_by_x: bool

    @property
    def height(self) -> float:
        return self.top - self.bottom

    @property
    def width(self) -> float:
        return self.right - self.left


@dataclass
class _StepHit:
    printed_number: int
    page: int  # 1-based
    # PDF-space box of the step digit(s)
    num_left: float
    num_bottom: float
    num_right: float
    num_top: float
    # Page size in PDF points
    page_width: float
    page_height: float
    # Assigned step region in PDF points (left, bottom, right, top)
    region_left: float
    region_bottom: float
    region_right: float
    region_top: float


@dataclass
class _PageClass:
    page: int
    kind: str  # step | cover | apps | parts_list | no_step | empty
    note: str
    step_count: int = 0


def run_layout(job_dir: Path) -> Job:
    """Detect booklet steps and create one StepMiniModel shell per step.

    Also writes inspectable artifacts under ``steps/``:
      - ``step_NNN/`` crop + overlay + meta.json
      - ``index.html`` for flipping through detections
      - ``layout_report.md`` (and refreshes job ``report.md``)
    """
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )

    scale = _read_render_scale(job)
    hits, page_classes = _detect_steps_from_pdf(job.pdf_path, page_count=job.page_count)
    steps = _hits_to_steps(hits, scale=scale)
    job.steps = steps
    save_job(job)

    _clear_steps_dir(job.steps_dir)
    _write_step_artifacts(job, hits=hits, scale=scale)
    write_layout_report(job, page_classes=page_classes, hits=hits)
    return job


def _read_render_scale(job: Job) -> float:
    manifest = job.pages_dir / "manifest.json"
    if not manifest.is_file():
        return 2.0
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
        return float(data.get("scale", 2.0))
    except (json.JSONDecodeError, TypeError, ValueError):
        return 2.0


def _detect_steps_from_pdf(
    pdf_path: Path,
    *,
    page_count: int,
) -> tuple[list[_StepHit], list[_PageClass]]:
    try:
        import pypdfium2 as pdfium
    except ImportError as exc:  # pragma: no cover
        raise SystemExit(
            "Missing dependency: pypdfium2.\n"
            "Install the project first:\n"
            "  python -m pip install -e .\n"
        ) from exc

    pdf = pdfium.PdfDocument(str(pdf_path))
    try:
        n_pages = len(pdf)
        if page_count and n_pages != page_count:
            # Prefer the rendered page count; warn via classification note.
            n_pages = min(n_pages, page_count)

        per_page_hits: list[list[_StepHit]] = []
        page_classes: list[_PageClass] = []

        for index in range(n_pages):
            page = pdf[index]
            page_w, page_h = page.get_size()
            numbers = _extract_numbers(page)
            long_ids = sum(1 for n in numbers if len(n.text) >= 5 and not n.followed_by_x)
            step_nums = [
                n
                for n in numbers
                if _looks_like_step_number(n, page_height=page_h)
            ]
            # Left-to-right reading order for multi-step pages.
            step_nums.sort(key=lambda n: (n.left, -n.top))

            hits: list[_StepHit] = []
            for n in step_nums:
                hits.append(
                    _StepHit(
                        printed_number=int(n.text),
                        page=index + 1,
                        num_left=n.left,
                        num_bottom=n.bottom,
                        num_right=n.right,
                        num_top=n.top,
                        page_width=page_w,
                        page_height=page_h,
                        region_left=0.0,
                        region_bottom=0.0,
                        region_right=page_w,
                        region_top=page_h,
                    )
                )
            _assign_regions(hits, page_w=page_w, page_h=page_h)
            per_page_hits.append(hits)

            page_classes.append(
                _classify_page(
                    page_index=index,
                    page_w=page_w,
                    page_h=page_h,
                    numbers=numbers,
                    step_count=len(hits),
                    long_ids=long_ids,
                )
            )
            page.close()
    finally:
        pdf.close()

    flat: list[_StepHit] = []
    for hits in per_page_hits:
        flat.extend(hits)
    return flat, page_classes


def _extract_numbers(page: object) -> list[_NumberHit]:
    """Pull digit runs and whether each is a quantity (followed by ``x``)."""
    textpage = page.get_textpage()  # type: ignore[attr-defined]
    try:
        n = textpage.count_chars()
        chars: list[tuple[str, tuple[float, float, float, float]]] = []
        for i in range(n):
            ch = textpage.get_text_range(i, 1)
            box = textpage.get_charbox(i)
            chars.append((ch, box))
    finally:
        textpage.close()

    hits: list[_NumberHit] = []
    i = 0
    while i < len(chars):
        ch, box = chars[i]
        if ch.isdigit():
            text = ch
            boxes = [box]
            while i + 1 < len(chars) and chars[i + 1][0].isdigit():
                i += 1
                text += chars[i][0]
                boxes.append(chars[i][1])
            j = i + 1
            while j < len(chars) and chars[j][0] in " \r\n\t":
                j += 1
            followed = j < len(chars) and chars[j][0].lower() == "x"
            left = min(b[0] for b in boxes)
            bottom = min(b[1] for b in boxes)
            right = max(b[2] for b in boxes)
            top = max(b[3] for b in boxes)
            hits.append(
                _NumberHit(
                    text=text,
                    left=left,
                    bottom=bottom,
                    right=right,
                    top=top,
                    followed_by_x=followed,
                )
            )
        i += 1
    return hits


def _looks_like_step_number(n: _NumberHit, *, page_height: float) -> bool:
    """City booklet step numbers: tall digits, not ``Nx``, not page footers."""
    del page_height  # reserved if we later use relative thresholds
    if n.followed_by_x:
        return False
    if n.height < _MIN_STEP_HEIGHT_PT:
        return False
    if n.bottom <= _PAGE_NUMBER_MAX_BOTTOM_PT:
        return False
    if len(n.text) > 3:
        return False
    try:
        value = int(n.text)
    except ValueError:
        return False
    if value < 1 or value > _MAX_PRINTED_STEP:
        return False
    return True


def _assign_regions(hits: list[_StepHit], *, page_w: float, page_h: float) -> None:
    """Split a page into left/right (or full-page) regions per step."""
    if not hits:
        return
    margin = min(12.0, page_w * 0.02)
    if len(hits) == 1:
        hits[0].region_left = margin
        hits[0].region_right = page_w - margin
        hits[0].region_bottom = margin
        hits[0].region_top = page_h - margin
        return

    # Column splits at midpoints between sorted step-number centers.
    centers = [(h.num_left + h.num_right) / 2.0 for h in hits]
    bounds = [margin]
    for i in range(len(centers) - 1):
        bounds.append((centers[i] + centers[i + 1]) / 2.0)
    bounds.append(page_w - margin)

    for i, hit in enumerate(hits):
        hit.region_left = bounds[i]
        hit.region_right = bounds[i + 1]
        hit.region_bottom = margin
        hit.region_top = page_h - margin


def _classify_page(
    *,
    page_index: int,
    page_w: float,
    page_h: float,
    numbers: list[_NumberHit],
    step_count: int,
    long_ids: int,
) -> _PageClass:
    page = page_index + 1
    del page_w, page_h
    if step_count > 0:
        note = (
            f"{step_count} step number(s) detected."
            if step_count == 1
            else f"{step_count} step numbers on one page (multi-step page)."
        )
        return _PageClass(page=page, kind="step", note=note, step_count=step_count)

    if page == 1:
        return _PageClass(
            page=page,
            kind="cover",
            note="Looks like a cover / title page (set number, no build steps).",
        )
    if page == 2 and any(n.text in {"1", "2"} for n in numbers):
        return _PageClass(
            page=page,
            kind="apps",
            note="Likely the apps / Instructions PLUS intro page, not a build step.",
        )
    if long_ids >= 8:
        return _PageClass(
            page=page,
            kind="parts_list",
            note=(
                f"Many long numbers ({long_ids}) — likely a parts list / element-id page, "
                "not a numbered build step."
            ),
        )
    if not numbers:
        return _PageClass(
            page=page,
            kind="empty",
            note="No text numbers found — could be a photo, blank, or finished-model page.",
        )
    return _PageClass(
        page=page,
        kind="no_step",
        note=(
            "No tall step-number digits matched. Could be a turn/overview page, "
            "or a layout this heuristic does not cover yet."
        ),
    )


def _pdf_region_to_image_box(
    hit: _StepHit,
    *,
    scale: float,
) -> BoundingBox:
    """Convert PDF-space region (origin bottom-left) to image pixels (top-left)."""
    left = int(hit.region_left * scale)
    right = int(hit.region_right * scale)
    top = int((hit.page_height - hit.region_top) * scale)
    bottom = int((hit.page_height - hit.region_bottom) * scale)
    if right < left:
        left, right = right, left
    if bottom < top:
        top, bottom = bottom, top
    return BoundingBox(left=left, top=top, right=right, bottom=bottom, page=hit.page)


def _pdf_number_to_image_box(hit: _StepHit, *, scale: float) -> BoundingBox:
    left = int(hit.num_left * scale)
    right = int(hit.num_right * scale)
    top = int((hit.page_height - hit.num_top) * scale)
    bottom = int((hit.page_height - hit.num_bottom) * scale)
    pad = 4
    return BoundingBox(
        left=max(0, left - pad),
        top=max(0, top - pad),
        right=right + pad,
        bottom=bottom + pad,
        page=hit.page,
    )


def _hits_to_steps(hits: list[_StepHit], *, scale: float) -> list[StepMiniModel]:
    steps: list[StepMiniModel] = []
    for index, hit in enumerate(hits, start=1):
        region = _pdf_region_to_image_box(hit, scale=scale)
        multi = sum(1 for h in hits if h.page == hit.page) > 1
        notes = [
            f"Printed booklet number: {hit.printed_number}.",
            f"Global step index: {index} (booklets often restart numbering per bag).",
        ]
        if multi:
            notes.append(
                "This page has more than one step — region is a left/right split heuristic."
            )
        notes.append(
            "Callouts / part boxes are not parsed yet; this shell only marks the step region."
        )
        step = StepMiniModel(
            step_number=index,
            page=hit.page,
            status=StepStatus.PENDING,
            main_picture=region,
            printed_number=hit.printed_number,
            builds_on_step=index - 1 if index > 1 else None,
            needs_review=True,
            review_notes=" ".join(notes),
        )
        step.ensure_submodel_name()
        steps.append(step)
    return steps


def _clear_steps_dir(steps_dir: Path) -> None:
    steps_dir.mkdir(parents=True, exist_ok=True)
    for child in steps_dir.iterdir():
        if child.name.startswith("."):
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()


def _write_step_artifacts(
    job: Job,
    *,
    hits: list[_StepHit],
    scale: float,
) -> None:
    """Per-step folder with crop, overlay, and meta — plus a simple HTML index."""
    job.steps_dir.mkdir(parents=True, exist_ok=True)
    index_rows: list[str] = []

    for step, hit in zip(job.steps, hits, strict=True):
        folder = job.steps_dir / f"step_{step.step_number:03d}"
        folder.mkdir(parents=True, exist_ok=True)

        page_path = job.pages_dir / f"{step.page:03d}.png"
        region = step.main_picture
        num_box = _pdf_number_to_image_box(hit, scale=scale)

        meta = {
            "global_step": step.step_number,
            "printed_number": step.printed_number,
            "page": step.page,
            "submodel_name": step.ensure_submodel_name(),
            "builds_on_step": step.builds_on_step,
            "region_px": {
                "left": region.left if region else None,
                "top": region.top if region else None,
                "right": region.right if region else None,
                "bottom": region.bottom if region else None,
            },
            "step_number_px": {
                "left": num_box.left,
                "top": num_box.top,
                "right": num_box.right,
                "bottom": num_box.bottom,
            },
            "review_notes": step.review_notes,
            "page_image": str(page_path.name),
        }
        (folder / "meta.json").write_text(
            json.dumps(meta, indent=2) + "\n",
            encoding="utf-8",
        )

        if not page_path.is_file():
            (folder / "MISSING_PAGE.txt").write_text(
                f"Expected page image at {page_path}\n",
                encoding="utf-8",
            )
            index_rows.append(
                _index_row(
                    step.step_number,
                    step.printed_number,
                    step.page,
                    crop_rel="",
                    overlay_rel="",
                    missing=True,
                )
            )
            continue

        with Image.open(page_path) as page_img:
            page_rgba = page_img.convert("RGBA")
            overlay = page_rgba.copy()
            if region:
                tint = Image.new("RGBA", page_rgba.size, (0, 0, 0, 0))
                ImageDraw.Draw(tint).rectangle(
                    [region.left, region.top, region.right, region.bottom],
                    fill=(220, 40, 40, 40),
                )
                overlay = Image.alpha_composite(overlay, tint)

            draw = ImageDraw.Draw(overlay, "RGBA")
            if region:
                draw.rectangle(
                    [region.left, region.top, region.right, region.bottom],
                    outline=(220, 40, 40, 255),
                    width=4,
                )
            draw.rectangle(
                [num_box.left, num_box.top, num_box.right, num_box.bottom],
                outline=(30, 120, 220, 255),
                width=3,
            )
            label = f"step {step.step_number} (printed {step.printed_number})"
            label_xy = (
                (region.left + 6) if region else 6,
                (region.top + 6) if region else 6,
            )
            draw.rectangle(
                [
                    label_xy[0],
                    label_xy[1],
                    label_xy[0] + 8 * len(label) + 8,
                    label_xy[1] + 18,
                ],
                fill=(255, 255, 255, 200),
            )
            draw.text(label_xy, label, fill=(20, 20, 20, 255))

            overlay_path = folder / "overlay.png"
            overlay.convert("RGB").save(overlay_path, format="PNG")

            if region:
                crop_box = (
                    max(0, region.left - _MARGIN_PX),
                    max(0, region.top - _MARGIN_PX),
                    min(page_rgba.width, region.right + _MARGIN_PX),
                    min(page_rgba.height, region.bottom + _MARGIN_PX),
                )
                crop = page_rgba.crop(crop_box).convert("RGB")
            else:
                crop = page_rgba.convert("RGB")
            crop_path = folder / "crop.png"
            crop.save(crop_path, format="PNG")

        index_rows.append(
            _index_row(
                step.step_number,
                step.printed_number,
                step.page,
                crop_rel=f"step_{step.step_number:03d}/crop.png",
                overlay_rel=f"step_{step.step_number:03d}/overlay.png",
                missing=False,
            )
        )

    _write_index_html(job, index_rows=index_rows)


def _index_row(
    global_step: int,
    printed: int | None,
    page: int,
    *,
    crop_rel: str,
    overlay_rel: str,
    missing: bool,
) -> str:
    if missing:
        imgs = "<p><em>Page image missing.</em></p>"
    else:
        imgs = (
            f'<a href="{overlay_rel}"><img src="{overlay_rel}" alt="overlay" '
            f'style="max-width:100%;border:1px solid #ccc"/></a>'
            f'<p><a href="{crop_rel}">Open crop</a> · '
            f'<a href="{overlay_rel}">Open overlay</a></p>'
        )
    return (
        f'<section id="step-{global_step:03d}" style="margin:2rem 0;padding-bottom:2rem;'
        f'border-bottom:1px solid #ddd">'
        f"<h2>Global step {global_step} "
        f"(printed {printed if printed is not None else '?'}, page {page})</h2>"
        f"{imgs}</section>"
    )


def _write_index_html(job: Job, *, index_rows: list[str]) -> None:
    set_label = job.set_number or "(unknown set)"
    nav = " · ".join(
        f'<a href="#step-{s.step_number:03d}">{s.step_number}</a>' for s in job.steps
    )
    body = "\n".join(index_rows) if index_rows else "<p>No steps detected.</p>"
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>Step review — set {set_label} — job {job.job_id}</title>
  <style>
    body {{ font-family: Georgia, serif; max-width: 960px; margin: 1.5rem auto; padding: 0 1rem;
           line-height: 1.4; color: #222; background: #fafafa; }}
    h1 {{ font-size: 1.6rem; }}
    .nav {{ font-size: 0.95rem; line-height: 1.8; }}
    .note {{ background: #fff8e6; border: 1px solid #e6d9a8; padding: 0.75rem 1rem; }}
  </style>
</head>
<body>
  <h1>What the app thinks is a step</h1>
  <p>Set <strong>{set_label}</strong> · job <code>{job.job_id}</code> ·
     {len(job.steps)} step(s) detected</p>
  <div class="note">
    <p>Red box = guessed step region. Blue box = tall step number from the PDF text.</p>
    <p>City booklets often <em>restart</em> printed numbers (1, 2, 3…) for each bag —
       the <strong>global</strong> step index is the app’s running order.</p>
    <p>This is a simple heuristic, not ML. Cover, apps, parts-list, and photo pages
       usually have no steps — see <code>layout_report.md</code>.</p>
  </div>
  <p class="nav"><strong>Jump:</strong> {nav or "(none)"}</p>
  {body}
</body>
</html>
"""
    (job.steps_dir / "index.html").write_text(html, encoding="utf-8")


def write_layout_report(
    job: Job,
    *,
    page_classes: list[_PageClass],
    hits: list[_StepHit],
) -> Path:
    """Plain-language layout report for Tim (also copied to ``report.md``)."""
    multi_pages = sorted(
        {
            c.page
            for c in page_classes
            if c.kind == "step" and c.step_count > 1
        }
    )
    non_step = [c for c in page_classes if c.kind != "step"]
    printed_seq = [h.printed_number for h in hits]

    lines = [
        f"# Step layout report — job {job.job_id}",
        "",
        "This report is from the **layout** stage: what the app thinks is a build step.",
        "Part identification and placement are **not** done yet.",
        "",
        "## How to review (non-coder)",
        "",
        "1. Open the step browser in a web browser (File → Open):",
        f"   `{job.steps_dir / 'index.html'}`",
        "2. Or flip through folders:",
        f"   `{job.steps_dir}/step_001/`, `step_002/`, …",
        "   - `crop.png` — the region the app assigned to that step",
        "   - `overlay.png` — full page with red region + blue step number",
        "   - `meta.json` — printed number, page, pixel boxes",
        "",
        "## Summary",
        "",
        f"- Set number: {job.set_number or '(not given)'}",
        f"- Pages in job: **{job.page_count}**",
        f"- Steps detected: **{len(job.steps)}**",
        f"- Method: PDF text-layer heuristics for tall digits "
        f"(height ≥ {_MIN_STEP_HEIGHT_PT:g} pt, not `Nx` quantities, not page footers)",
        "- **Not** machine learning — tuned for official-style City booklets first",
        "",
        "## Printed numbers (in detection order)",
        "",
        (
            " ".join(str(n) for n in printed_seq)
            if printed_seq
            else "(none — no tall step digits matched)"
        ),
        "",
        "City books often restart 1…N for each bag or road plate. "
        "Global step folders (`step_001` …) keep a single running order.",
        "",
    ]

    if multi_pages:
        lines.extend(
            [
                "## Multi-step pages",
                "",
                "These pages look like they have more than one step. "
                "Regions are a simple left/right split and may be wrong:",
                "",
                ", ".join(f"page {p}" for p in multi_pages),
                "",
            ]
        )

    if non_step:
        lines.extend(["## Pages without a detected step", ""])
        for c in non_step:
            lines.append(f"- **Page {c.page}** (`{c.kind}`): {c.note}")
        lines.append("")

    lines.extend(
        [
            "## Honest limits",
            "",
            "- Cover, apps/intro, finished-model photos, and parts lists usually have "
            "**no** step number — that is expected, not a silent failure.",
            "- If a page has steps but the PDF has **no text layer** (a scan), "
            "this heuristic will find nothing.",
            "- Callout boxes (the little part pictures) are **not** cropped yet.",
            "- Sub-builds, bags, and flip/rotate arrows are **not** detected yet.",
            "- Restarted booklet numbers are preserved as `printed_number`; "
            "do not assume printed `1` is the first step of the whole set.",
            "",
            "## Next",
            "",
            "When the step split looks right enough to continue:",
            "",
            "```bash",
            f"bib identify {job.job_dir}",
            "```",
            "",
            "Or stop here and correct the split by hand later (review UI not built yet).",
            "",
        ]
    )

    text = "\n".join(lines)
    layout_path = job.steps_dir / "layout_report.md"
    layout_path.write_text(text, encoding="utf-8")
    job.report_path.write_text(text, encoding="utf-8")
    return layout_path


# --- Test helpers (pure functions) -------------------------------------------------

def looks_like_step_number_for_tests(
    *,
    text: str,
    height: float,
    bottom: float,
    followed_by_x: bool,
) -> bool:
    """Exposed for unit tests — same rules as production filtering."""
    hit = _NumberHit(
        text=text,
        left=0.0,
        bottom=bottom,
        right=10.0,
        top=bottom + height,
        followed_by_x=followed_by_x,
    )
    return _looks_like_step_number(hit, page_height=500.0)
