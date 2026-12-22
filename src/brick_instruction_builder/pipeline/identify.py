"""Pass 4 — identify each part in the step parts list.

Evidence order:
  1. Harvest the booklet parts-list pictures and pair each with its element number.
  2. Fit a small local matcher on those labeled crops, plus any extra labeled
     pictures harvested from Tim's other uploaded manuals.
  3. Re-score each step callout with that matcher, plus the booklet picture
     and an LDraw render when the LDraw library is installed.

Always returns a shortlist plus confidence. The matcher is a first cut.
It is not trained on Rebrickable images, and it is not a claim of high accuracy.
"""

from __future__ import annotations

import json
import math
import shutil
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

from brick_instruction_builder.catalog.inventory import load_bundled_inventory
from brick_instruction_builder.catalog.ldraw_render import LDrawRenderer, find_ldraw_root
from brick_instruction_builder.models import (
    Callout,
    Confidence,
    InventoryItem,
    Job,
    PartCandidate,
    StepStatus,
    load_job,
    save_job,
)
from brick_instruction_builder.pipeline.boxes import foreground_bbox
from brick_instruction_builder.pipeline.harvest import (
    harvest_root_from_env_or_default,
    load_harvest_crops,
    pdf_hash,
)
from brick_instruction_builder.pipeline.matcher import (
    FittedMatcher,
    LabeledCrop,
    fit_matcher,
    write_harvest_labels,
)
from brick_instruction_builder.pipeline.pdftext import PageText, extract_page_texts, pdf_box_to_image
from brick_instruction_builder.pipeline.regions import run_regions
from brick_instruction_builder.pipeline.review_html import write_html
from brick_instruction_builder.pipeline.steps import _read_render_scale


@dataclass
class PartsListRef:
    element_id: str
    quantity: int
    crop: Image.Image
    item: InventoryItem | None


def run_identify(job_dir: Path, *, harvest_dir: Path | None = None) -> Job:
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )
    if not job.steps or (
        job.steps and not any(s.assembly or s.callouts for s in job.steps)
    ):
        job = run_regions(job.job_dir)

    if not job.inventory:
        job.inventory = load_bundled_inventory(job.set_number)

    scale = _read_render_scale(job)
    refs = _extract_booklet_parts_list(job, scale=scale)
    renderer, ldraw_note = _maybe_renderer()
    renders: dict[str, Image.Image] = {}
    if renderer:
        for item in job.inventory:
            key = f"{item.ldraw_part}:{item.ldraw_color}"
            img = renderer.render_part(
                item.ldraw_part,
                item.ldraw_color,
                fallback=item.ldraw_part_fallback,
            )
            if img is not None:
                renders[key] = img

    out = job.passes_dir / "04-identify"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    renders_dir = out / "ldraw_renders"
    refs_dir = out / "parts_list_refs"
    renders_dir.mkdir(exist_ok=True)
    refs_dir.mkdir(exist_ok=True)
    for key, img in renders.items():
        safe = key.replace(":", "_").replace("/", "_")
        img.save(renders_dir / f"{safe}.png")
    labeled = [
        LabeledCrop(element_id=ref.element_id, quantity=ref.quantity, crop=ref.crop)
        for ref in refs
    ]
    write_harvest_labels(labeled, refs_dir)
    extra_root = harvest_root_from_env_or_default(harvest_dir)
    extra = []
    booklet_count = 1
    if extra_root is not None:
        extra = load_harvest_crops(
            extra_root,
            skip_pdf_hash=job.pdf_hash or pdf_hash(job.pdf_path),
        )
        extra_books = 0
        current_hash = job.pdf_hash or pdf_hash(job.pdf_path)
        for folder in extra_root.iterdir():
            labels_path = folder / "labels.json"
            meta_path = folder / "booklet.json"
            if not folder.is_dir() or not labels_path.is_file():
                continue
            if meta_path.is_file():
                try:
                    meta = json.loads(meta_path.read_text(encoding="utf-8"))
                except json.JSONDecodeError:
                    meta = {}
                if meta.get("pdf_hash") == current_hash:
                    continue
            try:
                rows = json.loads(labels_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                rows = []
            if rows:
                extra_books += 1
        booklet_count = 1 + extra_books
        if extra:
            labeled = labeled + extra
    matcher = fit_matcher(labeled, booklet_count=booklet_count)
    matcher_note = (
        matcher.note
        if matcher is not None
        else "Not enough labeled parts-list pictures to fit a matcher."
    )
    if matcher is not None:
        matcher.save(out / "matcher.json")

    weak = 0
    total_parts = 0
    high = 0
    for step in job.steps:
        folder = out / f"step_{step.step_number:03d}"
        folder.mkdir(parents=True, exist_ok=True)
        part_index = 0
        step_needs = False
        for callout in step.callouts:
            if callout.kind != "part" or not callout.crop:
                continue
            part_index += 1
            total_parts += 1
            crop = _load_callout_crop(job, callout)
            if crop is None:
                callout.confidence = Confidence.UNKNOWN
                step_needs = True
                continue
            crop_path = folder / f"part_{part_index:02d}.png"
            crop.save(crop_path)
            callout.crop_path = str(crop_path)
            shortlist = _shortlist(
                crop,
                inventory=job.inventory,
                refs=refs,
                renders=renders,
                matcher=matcher,
            )
            callout.candidates = shortlist
            callout.confidence = _confidence_from_shortlist(shortlist)
            if callout.confidence == Confidence.HIGH and shortlist:
                callout.chosen = shortlist[0]
                high += 1
            else:
                callout.chosen = None
                step_needs = True
                if callout.confidence in {Confidence.LOW, Confidence.UNKNOWN}:
                    weak += 1
            _write_shortlist_strip(folder / f"part_{part_index:02d}_shortlist.png", crop, shortlist, renders, refs)

        if not any(c.kind == "part" for c in step.callouts):
            step.needs_review = False
            step.status = StepStatus.PROPOSED
            step.review_notes = (
                (step.review_notes + " " if step.review_notes else "")
                + "No new parts on this step (join / overview)."
            ).strip()
        elif step_needs:
            step.needs_review = True
            step.status = StepStatus.NEEDS_REVIEW
        else:
            step.needs_review = False
            step.status = StepStatus.PROPOSED

        _write_step_identify_meta(folder, step)

    save_job(job)
    stats = {
        "total_parts": total_parts,
        "high": high,
        "weak": weak,
        "ldraw_note": ldraw_note,
        "inventory_count": len(job.inventory),
        "parts_list_refs": len(refs),
        "renders": len(renders),
        "matcher_fitted": matcher is not None,
        "matcher_note": matcher_note,
        "harvest_extra_crops": len(extra),
        "harvest_booklets": booklet_count,
    }
    write_pass4_report(job, out=out, stats=stats)
    _write_pass4_html(job, out=out, stats=stats)
    job.report_path.write_text((out / "report.md").read_text(encoding="utf-8"), encoding="utf-8")
    _write_master_review(job)
    return job


def _maybe_renderer() -> tuple[LDrawRenderer | None, str]:
    root = find_ldraw_root()
    if root is None:
        return None, (
            "LDraw library not found. Matching used the set inventory and booklet "
            "parts-list pictures only. Install the LDraw library and set LDRAWDIR "
            "to compare against part renders."
        )
    return LDrawRenderer(root), f"LDraw renders from `{root}`."


def _extract_booklet_parts_list(job: Job, *, scale: float) -> list[PartsListRef]:
    pages = extract_page_texts(job.pdf_path, page_count=job.page_count)
    page_images: dict[int, Image.Image] = {}
    for page in pages:
        image_path = job.pages_dir / f"{page.page:03d}.png"
        if image_path.is_file():
            with Image.open(image_path) as im:
                page_images[page.page] = im.convert("RGB")
    return extract_parts_list_refs(
        pages,
        page_images=page_images,
        scale=scale,
        inventory=job.inventory,
    )


def extract_parts_list_refs(
    pages: list[PageText],
    *,
    page_images: dict[int, Image.Image],
    scale: float,
    inventory: list[InventoryItem] | None = None,
) -> list[PartsListRef]:
    """Crop each labeled drawing on pages that print many element numbers."""
    inventory_by_element = {
        item.element_id: item for item in (inventory or []) if item.element_id
    }
    refs: list[PartsListRef] = []
    for page in pages:
        long_ids = [n for n in page.numbers if len(n.text) >= 6 and not n.followed_by_x]
        if len(long_ids) < 8:
            continue
        rgb = page_images.get(page.page)
        if rgb is None:
            continue
        rgb = rgb.convert("RGB")
        background = _page_background(rgb)
        margin = _paper_margin_mask(rgb, background)
        placed: list[dict] = []
        seen_labels: set[tuple[str, int, int]] = set()
        for element in long_ids:
            label_key = (element.text, int(round(element.cx)), int(round(element.top)))
            if label_key in seen_labels:
                continue
            seen_labels.add(label_key)
            qty = _quantity_above(element, page.quantities)
            e_left, e_top, e_right, e_bottom = pdf_box_to_image(
                left=element.left,
                bottom=element.bottom,
                right=element.right,
                top=element.top,
                page_height=page.height,
                scale=scale,
                page=page.page,
            )
            crop_bottom = int(e_top) - 2
            cx = (e_left + e_right) / 2.0
            if qty is not None:
                q_left, q_top, q_right, q_bottom = pdf_box_to_image(
                    left=qty.left,
                    bottom=qty.bottom,
                    right=qty.right,
                    top=qty.top,
                    page_height=page.height,
                    scale=scale,
                    page=page.page,
                )
                crop_bottom = int(q_top) - 1
                cx = (q_left + q_right) / 2.0
            placed.append(
                {
                    "element": element,
                    "qty": qty,
                    "cx": cx,
                    "crop_bottom": crop_bottom,
                    "element_bottom": int(e_bottom),
                }
            )
        columns = _column_centers([item["cx"] for item in placed])
        for item in placed:
            element = item["element"]
            qty = item["qty"]
            cx = item["cx"]
            crop_bottom = item["crop_bottom"]
            col_i = min(range(len(columns)), key=lambda i: abs(columns[i] - cx))
            crop_left, crop_right = _column_crop_bounds(columns, col_i, rgb.width)
            same_col = [
                other
                for other in placed
                if min(range(len(columns)), key=lambda i: abs(columns[i] - other["cx"])) == col_i
            ]
            above = [other for other in same_col if other["element_bottom"] < crop_bottom - 8]
            crop_top = 6 if not above else max(other["element_bottom"] for other in above) + 3
            crop_left = max(0, crop_left)
            crop_right = min(rgb.width, crop_right)
            crop_top = max(0, crop_top)
            if crop_bottom - crop_top < 8 or crop_right - crop_left < 8:
                continue
            cell_area = max(1, (crop_right - crop_left) * (crop_bottom - crop_top))
            search_left, search_right = _column_search_limits(columns, col_i, rgb.width)
            crop_left, crop_top, crop_right, crop_bottom = _expand_picture_cell(
                rgb,
                crop_left,
                crop_top,
                crop_right,
                crop_bottom,
                background=background,
                min_top=crop_top,
                max_left=search_left,
                max_right=search_right,
                margin=margin,
            )
            tight = _component_near_label(
                rgb,
                left=crop_left,
                top=crop_top,
                right=crop_right,
                bottom=crop_bottom,
                cx=columns[col_i],
                background=background,
                margin=margin,
            )
            if tight is None:
                fallback = foreground_bbox(
                    rgb,
                    left=crop_left,
                    top=crop_top,
                    right=crop_right,
                    bottom=crop_bottom,
                    ignore_blue=False,
                )
                if fallback is not None:
                    fallback_area = max(1, (fallback[2] - fallback[0]) * (fallback[3] - fallback[1]))
                    if fallback_area < 0.7 * cell_area:
                        tight = fallback
            if tight is None:
                continue
            pad = 3
            crop_left = max(0, tight[0] - pad)
            crop_top = max(0, tight[1] - pad)
            crop_right = min(rgb.width, tight[2] + pad)
            crop_bottom = min(rgb.height, tight[3] + pad)
            crop = rgb.crop((crop_left, crop_top, crop_right, crop_bottom))
            # A contest banner or customer-service panel is not a parts-list drawing.
            if crop.size[0] > rgb.width * 0.45 or crop.size[1] > rgb.height * 0.45:
                continue
            quantity = int(qty.text) if qty is not None else 1
            refs.append(
                PartsListRef(
                    element_id=element.text,
                    quantity=quantity,
                    crop=crop,
                    item=inventory_by_element.get(element.text),
                )
            )
    return refs


def _page_background(image: Image.Image) -> tuple[int, int, int]:
    """Median color of a coarse page sample. City pages are light blue; others may be gray."""
    rgb = image.convert("RGB")
    w, h = rgb.size
    pix = rgb.load()
    samples: list[tuple[int, int, int]] = []
    step_x = max(1, w // 24)
    step_y = max(1, h // 24)
    for y in range(2, max(3, h - 2), step_y):
        for x in range(2, max(3, w - 2), step_x):
            samples.append(pix[x, y])
    if not samples:
        return (255, 255, 255)
    mid = len(samples) // 2
    red = sorted(sample[0] for sample in samples)[mid]
    green = sorted(sample[1] for sample in samples)[mid]
    blue = sorted(sample[2] for sample in samples)[mid]
    return (red, green, blue)


def _background_tolerance(background: tuple[int, int, int]) -> int:
    """How far a pixel may sit from the page wash and still count as background.

    A light gray parts-list page can print a white drawing only a little
    brighter than the wash. The usual gray-page tolerance then treats that
    white fill as background and keeps only dark specks.
    """
    red, green, blue = background
    if (
        not _city_page_background(background)
        and min(red, green, blue) >= 200
        and max(red, green, blue) - min(red, green, blue) <= 12
    ):
        return 8
    return 18


def _near_background(
    pixel: tuple[int, int, int],
    background: tuple[int, int, int],
    *,
    tol: int | None = None,
) -> bool:
    limit = _background_tolerance(background) if tol is None else tol
    return (
        abs(pixel[0] - background[0]) <= limit
        and abs(pixel[1] - background[1]) <= limit
        and abs(pixel[2] - background[2]) <= limit
    )


def _city_page_background(background: tuple[int, int, int]) -> bool:
    red, green, blue = background
    return blue >= 235 and green >= 220 and blue > red + 15


def _is_page_ink(pixel: tuple[int, int, int], background: tuple[int, int, int]) -> bool:
    """True when a pixel belongs to a drawing rather than the page wash."""
    if _near_background(pixel, background):
        return False
    if not _city_page_background(background):
        return True
    red, green, blue = pixel
    if red >= 245 and green >= 245 and blue >= 245:
        return False
    if 190 <= red <= 225 and 220 <= green <= 245 and 240 <= blue <= 255:
        return False
    return True


def _paper_margin_mask(image: Image.Image, background: tuple[int, int, int]) -> bytearray:
    """Mark white paper that touches the page edge.

    Some inventory pages sit on a gray panel with a white margin. That white
    is not the page wash, and it is not a part. White pieces inside the panel
    stay unmarked because they do not touch the edge.
    """
    from collections import deque

    rgb = image.convert("RGB")
    pix = rgb.load()
    width, height = rgb.size
    mask = bytearray(width * height)

    def paper(x: int, y: int) -> bool:
        pixel = pix[x, y]
        if _near_background(pixel, background):
            return False
        return pixel[0] >= 245 and pixel[1] >= 245 and pixel[2] >= 245

    queue: deque[tuple[int, int]] = deque()

    def seed(x: int, y: int) -> None:
        index = y * width + x
        if mask[index] or not paper(x, y):
            return
        mask[index] = 1
        queue.append((x, y))

    for x in range(width):
        seed(x, 0)
        seed(x, height - 1)
    for y in range(height):
        seed(0, y)
        seed(width - 1, y)
    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if nx < 0 or ny < 0 or nx >= width or ny >= height:
                continue
            index = ny * width + nx
            if mask[index] or not paper(nx, ny):
                continue
            mask[index] = 1
            queue.append((nx, ny))
    return mask


def _component_near_label(
    image: Image.Image,
    *,
    left: int,
    top: int,
    right: int,
    bottom: int,
    cx: float,
    background: tuple[int, int, int] | None = None,
    margin: bytearray | None = None,
) -> tuple[int, int, int, int] | None:
    """Keep the drawing that sits above this label, not a neighbor that spilled in."""
    from collections import deque

    rgb = image.convert("RGB")
    pix = rgb.load()
    w, h = rgb.size
    bg = background or _page_background(rgb)

    def fg(x: int, y: int) -> bool:
        if x < left or y < top or x >= right or y >= bottom or x < 0 or y < 0 or x >= w or y >= h:
            return False
        if margin is not None and margin[y * w + x]:
            return False
        return _is_page_ink(pix[x, y], bg)

    seen: set[tuple[int, int]] = set()
    blobs: list[tuple[int, int, int, int, int]] = []
    for y in range(max(0, top), min(h, bottom)):
        for x in range(max(0, left), min(w, right)):
            if (x, y) in seen or not fg(x, y):
                continue
            q = deque([(x, y)])
            seen.add((x, y))
            minx = maxx = x
            miny = maxy = y
            area = 0
            while q:
                px, py = q.popleft()
                area += 1
                for nx, ny in ((px + 1, py), (px - 1, py), (px, py + 1), (px, py - 1)):
                    if (nx, ny) in seen or not fg(nx, ny):
                        continue
                    seen.add((nx, ny))
                    q.append((nx, ny))
                    minx = min(minx, nx)
                    maxx = max(maxx, nx)
                    miny = min(miny, ny)
                    maxy = max(maxy, ny)
            if area < 20:
                continue
            blobs.append((minx, miny, maxx + 1, maxy + 1, area))
    if not blobs:
        return None
    # A leftover label from the row above sits at the top of the cell.
    # The drawing for this label sits lower, nearer the printed number.
    lower_cut = top + 0.35 * max(1, bottom - top)
    lower = [blob for blob in blobs if blob[3] >= lower_cut]
    pool = lower or blobs
    tall = [blob for blob in pool if blob[3] - blob[1] >= 12]
    if tall and any(blob[3] - blob[1] <= 6 for blob in pool):
        pool = [blob for blob in pool if blob[3] - blob[1] > 6]
    # A neighbor plate or a customer-service circle can be larger than this
    # drawing, and a small part such as minifig legs can be smaller. Take the
    # blob nearest this label. Area only breaks a tie.
    best = min(
        pool,
        key=lambda blob: (
            abs(((blob[0] + blob[2]) / 2.0) - cx),
            -blob[4],
        ),
    )
    # A leftover quantity mark can sit on the column center and still be
    # much smaller than the drawing just below it.
    best_h = best[3] - best[1]
    if best[4] < 160 or best_h < 14:
        lower_drawings = [
            blob
            for blob in pool
            if blob[3] > best[3] + 4 and blob[4] >= max(160, best[4] * 3)
        ]
        if lower_drawings:
            best = max(lower_drawings, key=lambda blob: (blob[3], blob[4]))
    return best[0], best[1], best[2], best[3]


def _column_crop_bounds(columns: list[float], col_i: int, width: int) -> tuple[int, int]:
    """Left/right of one inventory column.

    The outer edge stays near the column when the page continues past the
    parts list, for example a contest panel beside the last inventory column.
    """
    if not columns:
        return 6, max(7, width - 6)
    if len(columns) == 1:
        return 6, max(7, width - 6)
    gaps = [columns[i + 1] - columns[i] for i in range(len(columns) - 1)]
    pitch = sorted(gaps)[len(gaps) // 2]
    half = max(24.0, pitch / 2.0)
    if col_i <= 0:
        left = max(6, int(columns[0] - half))
    else:
        left = int((columns[col_i - 1] + columns[col_i]) / 2)
    if col_i >= len(columns) - 1:
        right = min(width - 6, int(columns[-1] + half))
    else:
        right = int((columns[col_i] + columns[col_i + 1]) / 2)
    if right <= left:
        right = min(width, left + 8)
    return left, right


def _column_search_limits(columns: list[float], col_i: int, width: int) -> tuple[int, int]:
    """How far a drawing may grow before it reaches the next column."""
    if len(columns) <= 1:
        return 2, max(3, width - 2)
    if col_i <= 0:
        left = 2
    else:
        left = max(2, int(columns[col_i - 1]))
    if col_i >= len(columns) - 1:
        _bound_left, bound_right = _column_crop_bounds(columns, col_i, width)
        right = min(width - 2, bound_right)
    else:
        right = min(width - 2, int(columns[col_i + 1]))
    if right <= left:
        right = min(width - 2, left + 8)
    return left, right


def _column_centers(xs: list[float], *, gap: float = 70.0) -> list[float]:
    if not xs:
        return []
    ordered = sorted(xs)
    groups: list[list[float]] = [[ordered[0]]]
    for x in ordered[1:]:
        if x - groups[-1][-1] > gap:
            groups.append([x])
        else:
            groups[-1].append(x)
    return [sum(group) / len(group) for group in groups]


def _expand_picture_cell(
    image: Image.Image,
    left: int,
    top: int,
    right: int,
    bottom: int,
    *,
    background: tuple[int, int, int] | None = None,
    min_top: int | None = None,
    max_left: int | None = None,
    max_right: int | None = None,
    margin: bytearray | None = None,
) -> tuple[int, int, int, int]:
    """Grow a label cell if the drawing is wider than the printed number."""
    rgb = image.convert("RGB")
    pix = rgb.load()
    bg = background or _page_background(rgb)
    floor = 2 if min_top is None else max(2, min_top)
    left_limit = 2 if max_left is None else max(2, max_left)
    right_limit = rgb.width - 2 if max_right is None else min(rgb.width - 2, max_right)

    def is_ink(x: int, y: int) -> bool:
        if margin is not None and margin[y * rgb.width + x]:
            return False
        return _is_page_ink(pix[x, y], bg)

    def fg_col(x: int) -> bool:
        if x < 0 or x >= rgb.width:
            return False
        hits = 0
        for y in range(max(0, top), min(rgb.height, bottom), 2):
            if is_ink(x, y):
                hits += 1
                if hits >= 2:
                    return True
        return False

    def fg_row(y: int) -> bool:
        if y < 0 or y >= rgb.height:
            return False
        hits = 0
        for x in range(max(0, left), min(rgb.width, right), 2):
            if is_ink(x, y):
                hits += 1
                if hits >= 2:
                    return True
        return False

    # Only expand when the drawing is cut by the cell edge.
    guard = 0
    while left > left_limit and fg_col(left) and fg_col(left - 1) and guard < 80:
        left -= 2
        guard += 1
    guard = 0
    while right < right_limit and fg_col(right - 1) and fg_col(right) and guard < 80:
        right += 2
        guard += 1
    guard = 0
    while top > floor and fg_row(top) and fg_row(top - 1) and guard < 40:
        top -= 2
        guard += 1
    return left, top, right, bottom


def _quantity_above(element, quantities):
    best = None
    best_dist = 1e9
    for q in quantities:
        if q.bottom < element.top:
            continue
        # Quantity is usually just above the element id.
        dy = q.bottom - element.top
        dx = abs(q.cx - element.cx)
        if dy < -2 or dy > 30:
            continue
        dist = dy + dx
        if dist < best_dist and dx < 40:
            best = q
            best_dist = dist
    return best


def _load_callout_crop(job: Job, callout: Callout) -> Image.Image | None:
    if callout.crop_path and Path(callout.crop_path).is_file():
        return Image.open(callout.crop_path).convert("RGB")
    if not callout.crop:
        return None
    path = job.pages_dir / f"{callout.crop.page:03d}.png"
    if not path.is_file():
        return None
    with Image.open(path) as im:
        rgb = im.convert("RGB")
        box = (
            max(0, callout.crop.left),
            max(0, callout.crop.top),
            min(rgb.width, callout.crop.right),
            min(rgb.height, callout.crop.bottom),
        )
        if box[2] <= box[0] or box[3] <= box[1]:
            return None
        return rgb.crop(box)


def _shortlist(
    crop: Image.Image,
    *,
    inventory: list[InventoryItem],
    refs: list[PartsListRef],
    renders: dict[str, Image.Image],
    matcher: FittedMatcher | None = None,
) -> list[PartCandidate]:
    scored: list[PartCandidate] = []
    crop_feat = _features(crop)
    for item in inventory:
        scores: list[tuple[float, str]] = []
        ref = next((r for r in refs if r.element_id == item.element_id), None)
        match_sim = matcher.score(crop, item.element_id) if matcher is not None else None
        if match_sim is not None:
            scores.append(
                (match_sim, f"booklet matcher for element {item.element_id}")
            )
        ref_sim = None
        if ref is not None:
            ref_sim = _image_similarity(crop, ref.crop)
            scores.append((ref_sim, f"booklet parts-list picture for element {item.element_id}"))
        key = f"{item.ldraw_part}:{item.ldraw_color}"
        render_sim = None
        if key in renders:
            render_sim = _image_similarity(crop, renders[key])
            scores.append((render_sim * 0.85, f"LDraw render of {item.ldraw_part} color {item.ldraw_color}"))
        color_score = _color_similarity(crop_feat["rgb"], item.rgb)
        hist_score = _hist_similarity(crop, ref.crop) if ref is not None else color_score
        scores.append((hist_score * 0.55, f"picture color for {item.color_name or item.ldraw_color}"))
        if match_sim is not None and ref_sim is not None:
            # Matcher is fitted on this booklet's labeled parts-list crops.
            blend = (
                0.62 * match_sim
                + 0.22 * ref_sim
                + 0.08 * (render_sim or 0.0)
                + 0.08 * hist_score
            )
        elif ref_sim is not None:
            # Callouts and the booklet parts page use the same drawing style.
            blend = 0.82 * ref_sim + 0.08 * (render_sim or 0.0) + 0.10 * hist_score
        elif render_sim is not None:
            blend = 0.70 * render_sim + 0.30 * color_score
        else:
            blend = color_score * 0.7
        # Soft color gate against the booklet picture, not the mold hex.
        # Printed signs are white plastic with a red ring, so a mean-color
        # check against FFFFFF used to bury them under gray plates.
        if hist_score < 0.35 and match_sim is None:
            blend *= 0.55
        elif hist_score < 0.28:
            blend *= 0.75
        evidence = "; ".join(label for _s, label in scores[:3])
        scored.append(
            PartCandidate(
                ldraw_part=item.ldraw_part,
                ldraw_color=item.ldraw_color,
                quantity=item.quantity,
                score=round(float(blend), 4),
                evidence=evidence,
                element_id=item.element_id,
                name=item.name,
                color_name=item.color_name,
            )
        )
    scored.sort(key=lambda c: c.score, reverse=True)
    return scored[:5]


def _hist_similarity(a: Image.Image, b: Image.Image) -> float:
    """Compare color histograms of the drawings, ignoring page wash."""
    import numpy as np

    def hist(image: Image.Image):
        rgb = image.convert("RGB")
        arr_all = np.asarray(rgb, dtype=np.uint8)
        red = arr_all[:, :, 0].astype(np.int16)
        green = arr_all[:, :, 1].astype(np.int16)
        blue = arr_all[:, :, 2].astype(np.int16)
        white = (red >= 245) & (green >= 245) & (blue >= 245)
        pale = (red >= 165) & (green >= 200) & (blue >= 220) & (blue > red + 15) & (green > red)
        bg = white | pale
        arr = arr_all[~bg].astype(np.float32)
        if len(arr) == 0:
            arr = arr_all.reshape(-1, 3).astype(np.float32)
        parts = []
        for channel in range(3):
            counts, _ = np.histogram(arr[:, channel], bins=12, range=(0, 256))
            counts = counts.astype(np.float32)
            counts /= float(counts.sum()) + 1e-8
            parts.append(counts)
        return parts

    ha, hb = hist(a), hist(b)
    return float(sum(float(np.minimum(x, y).sum()) for x, y in zip(ha, hb)) / 3.0)


def _confidence_from_shortlist(shortlist: list[PartCandidate]) -> Confidence:
    if not shortlist:
        return Confidence.UNKNOWN
    best = shortlist[0].score
    second = shortlist[1].score if len(shortlist) > 1 else 0.0
    gap = best - second
    if best >= 0.74 and gap >= 0.05:
        return Confidence.HIGH
    if best >= 0.58 and gap >= 0.03:
        return Confidence.MEDIUM
    if best >= 0.40:
        return Confidence.LOW
    return Confidence.UNKNOWN


def _features(image: Image.Image) -> dict:
    rgb = image.convert("RGB")
    pix = list(rgb.getdata())
    fg = [p for p in pix if not _is_bg(p)]
    if not fg:
        fg = pix
    n = len(fg)
    mean = (
        sum(p[0] for p in fg) / n,
        sum(p[1] for p in fg) / n,
        sum(p[2] for p in fg) / n,
    )
    return {"rgb": mean}


def _color_similarity(mean: tuple[float, float, float], rgb_hex: str) -> float:
    if not rgb_hex or len(rgb_hex) < 6:
        return 0.3
    try:
        target = tuple(int(rgb_hex[i : i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return 0.3
    dist = math.sqrt(sum((mean[i] - target[i]) ** 2 for i in range(3)))
    return max(0.0, 1.0 - dist / 220.0)


def _image_similarity(a: Image.Image, b: Image.Image) -> float:
    fa, aspect_a = _normalized_mask(a)
    fb, aspect_b = _normalized_mask(b)
    # Mean absolute error on grayscale + mask overlap.
    pa = list(fa.getdata())
    pb = list(fb.getdata())
    mae = sum(abs(x - y) for x, y in zip(pa, pb, strict=True)) / (len(pa) * 255.0)
    gray = 1.0 - mae
    ma = [1 if v < 245 else 0 for v in pa]
    mb = [1 if v < 245 else 0 for v in pb]
    inter = sum(1 for x, y in zip(ma, mb, strict=True) if x and y)
    union = sum(1 for x, y in zip(ma, mb, strict=True) if x or y) or 1
    iou = inter / union
    aspect = 1.0 - min(1.0, abs(math.log(aspect_a) - math.log(aspect_b)) / 1.2)
    return 0.40 * gray + 0.40 * iou + 0.20 * aspect


def _normalized_mask(image: Image.Image) -> tuple[Image.Image, float]:
    rgb = image.convert("RGBA")
    # Composite onto white so transparent LDraw renders compare cleanly.
    bg = Image.new("RGBA", rgb.size, (255, 255, 255, 255))
    rgb = Image.alpha_composite(bg, rgb).convert("RGB")
    w, h = rgb.size
    pix = rgb.load()
    minx, miny, maxx, maxy = w, h, 0, 0
    found = False
    for y in range(h):
        for x in range(w):
            if _is_bg(pix[x, y]):
                continue
            found = True
            minx = min(minx, x)
            miny = min(miny, y)
            maxx = max(maxx, x)
            maxy = max(maxy, y)
    if found:
        rgb = rgb.crop((minx, miny, maxx + 1, maxy + 1))
        rgb = _largest_component(rgb)
    aspect = rgb.width / max(1, rgb.height)
    gray = ImageOps.grayscale(rgb)
    gray = ImageOps.autocontrast(gray)
    gray.thumbnail((48, 48), Image.Resampling.BILINEAR)
    canvas = Image.new("L", (48, 48), 255)
    canvas.paste(gray, ((48 - gray.width) // 2, (48 - gray.height) // 2))
    return canvas, aspect


def _largest_component(image: Image.Image) -> Image.Image:
    """Drop a leftover box outline so the drawing itself is compared."""
    from collections import deque

    rgb = image.convert("RGB")
    w, h = rgb.size
    pix = rgb.load()
    seen = bytearray(w * h)
    best = None
    best_area = 0
    for y in range(h):
        for x in range(w):
            idx = y * w + x
            if seen[idx] or _is_bg(pix[x, y]):
                continue
            q = deque([(x, y)])
            seen[idx] = 1
            minx = maxx = x
            miny = maxy = y
            area = 0
            while q:
                cx, cy = q.popleft()
                area += 1
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if nx < 0 or ny < 0 or nx >= w or ny >= h:
                        continue
                    nidx = ny * w + nx
                    if seen[nidx] or _is_bg(pix[nx, ny]):
                        continue
                    seen[nidx] = 1
                    q.append((nx, ny))
                    minx = min(minx, nx)
                    maxx = max(maxx, nx)
                    miny = min(miny, ny)
                    maxy = max(maxy, ny)
            if area > best_area:
                best_area = area
                best = (minx, miny, maxx + 1, maxy + 1)
    if best is None or best_area < 12:
        return rgb
    return rgb.crop(best)


def _is_bg(pixel: tuple[int, ...]) -> bool:
    r, g, b = pixel[:3]
    if r >= 245 and g >= 245 and b >= 245:
        return True
    # Pale page wash, light callout fill, and the fringe between them.
    # Dark printed blues (signs) stay as part pixels.
    if r >= 165 and g >= 200 and b >= 220 and b > r + 15 and g > r:
        return True
    return False


def _write_shortlist_strip(
    path: Path,
    crop: Image.Image,
    shortlist: list[PartCandidate],
    renders: dict[str, Image.Image],
    refs: list[PartsListRef],
) -> None:
    thumbs: list[Image.Image] = [_thumb(crop, "callout")]
    ref_by = {r.element_id: r for r in refs}
    for cand in shortlist[:3]:
        key = f"{cand.ldraw_part}:{cand.ldraw_color}"
        img = None
        label = f"{cand.score:.2f}"
        if cand.element_id in ref_by:
            img = ref_by[cand.element_id].crop
            label = f"{cand.element_id} {cand.score:.2f}"
        elif key in renders:
            img = renders[key]
        if img is None:
            img = Image.new("RGB", (64, 64), (230, 230, 230))
        thumbs.append(_thumb(img, label))
    width = sum(t.width for t in thumbs) + 8 * (len(thumbs) + 1)
    height = max(t.height for t in thumbs) + 8
    strip = Image.new("RGB", (width, height), (255, 255, 255))
    x = 8
    for thumb in thumbs:
        strip.paste(thumb, (x, 4))
        x += thumb.width + 8
    strip.save(path)


def _thumb(image: Image.Image, label: str) -> Image.Image:
    im = image.convert("RGB")
    im.thumbnail((96, 96))
    canvas = Image.new("RGB", (104, 120), (255, 255, 255))
    canvas.paste(im, ((104 - im.width) // 2, 4))
    draw = ImageDraw.Draw(canvas)
    draw.text((4, 102), label[:16], fill=(20, 20, 20))
    return canvas


def _write_step_identify_meta(folder: Path, step) -> None:
    payload = {
        "global_step": step.step_number,
        "printed_number": step.printed_number,
        "page": step.page,
        "parts": [
            {
                "quantity": c.quantity,
                "confidence": c.confidence.value,
                "chosen": None
                if not c.chosen
                else {
                    "element_id": c.chosen.element_id,
                    "name": c.chosen.name,
                    "ldraw_part": c.chosen.ldraw_part,
                    "score": c.chosen.score,
                },
                "shortlist": [
                    {
                        "element_id": p.element_id,
                        "name": p.name,
                        "color_name": p.color_name,
                        "ldraw_part": p.ldraw_part,
                        "ldraw_color": p.ldraw_color,
                        "score": p.score,
                        "evidence": p.evidence,
                    }
                    for p in c.candidates
                ],
            }
            for c in step.callouts
            if c.kind == "part"
        ],
    }
    (folder / "identify.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def write_pass4_report(job: Job, *, out: Path, stats: dict) -> Path:
    review_steps = [s.step_number for s in job.steps if s.needs_review]
    weak_matching = stats["high"] < max(1, int(stats["total_parts"] * 0.6))
    lines = [
        f"# Pass 4 — part identification — job {job.job_id}",
        "",
        "For each part picture in a step’s parts list, this pass returns a **shortlist**",
        "from the set inventory, with a confidence label. It does not force a single answer",
        "when the pictures are close.",
        "",
        "## How to review",
        "",
        "1. Open this file in a browser:",
        f"   `{out / 'index.html'}`",
        "2. Each part shows the callout crop and the top inventory matches.",
        "3. High confidence means the top match was clearly ahead. Anything else needs a glance.",
        "",
        "## Summary",
        "",
        f"- Set inventory lines: **{stats['inventory_count']}**",
        f"- Booklet parts-list pictures: **{stats['parts_list_refs']}**",
        f"- Extra harvested pictures from other booklets: **{stats.get('harvest_extra_crops', 0)}**",
        f"- Callout parts checked: **{stats['total_parts']}**",
        f"- High-confidence matches: **{stats['high']}**",
        f"- Weak / unknown matches: **{stats['weak']}**",
        f"- LDraw: {stats['ldraw_note']}",
        f"- LDraw renders made: **{stats['renders']}**",
        f"- Matcher: {stats.get('matcher_note', 'not fitted')}",
        f"- Steps that still need a person: {review_steps or 'none'}",
        "",
        "## Honest limits",
        "",
        "- Booklet callouts are small and drawn at an angle. Similar tiles and plates can swap.",
        "- Printed parts (signs, solar panel, road stripe) are harder than plain molds.",
        "- A shortlist is not a 3D placement. Where the piece goes is a later stage.",
        "- The matcher was fitted on labeled parts-list pictures from Tim's booklets.",
        "  Extra manuals add more pictures. This is still not a high-accuracy claim.",
        "  Rebrickable images were not used.",
        "",
    ]
    if weak_matching:
        lines.extend(
            [
                "## Matching quality",
                "",
                "Matching is **not strong enough** to trust unattended. This first-cut matcher",
                "was fitted on labeled booklet pictures. More of Tim's manuals can add more.",
                "Do not train on Rebrickable photos or catalog dumps.",
                "",
            ]
        )
    else:
        lines.extend(
            [
                "## Matching quality",
                "",
                "On this booklet, more callouts got a top match that was clearly ahead of the runner-up.",
                "That is not proof the part is right. Keep reviewing medium/low rows, and glance at high",
                "rows too. This is still a first cut, not a finished vision model.",
                "",
            ]
        )
    lines.extend(
        [
            "## Attribution",
            "",
            "Inventory mapping uses Rebrickable catalog data (https://rebrickable.com).",
            "LDraw part geometry is from the LDraw Parts Library.",
            "",
        ]
    )
    path = out / "report.md"
    path.write_text("\n".join(lines), encoding="utf-8")
    (out / "stats.json").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    return path


def _write_pass4_html(job: Job, *, out: Path, stats: dict) -> None:
    sections: list[str] = []
    nav: list[str] = []
    for step in job.steps:
        nav.append(f'<a href="#step-{step.step_number:03d}">{step.step_number}</a>')
        rows = []
        part_i = 0
        folder = f"step_{step.step_number:03d}"
        for callout in step.callouts:
            if callout.kind != "part":
                continue
            part_i += 1
            top = callout.candidates[0] if callout.candidates else None
            top_txt = (
                f"{top.name} ({top.color_name}) · element {top.element_id} · score {top.score}"
                if top
                else "no shortlist"
            )
            short = "<br/>".join(
                f"{c.score:.2f} — {c.name} / {c.color_name} / {c.element_id}"
                for c in callout.candidates[:3]
            )
            crop = f"{folder}/part_{part_i:02d}.png"
            strip = f"{folder}/part_{part_i:02d}_shortlist.png"
            rows.append(
                "<tr>"
                f"<td>{callout.quantity}x</td>"
                f"<td><img src='{crop}' alt='callout' style='max-width:140px'/></td>"
                f"<td>{callout.confidence.value}</td>"
                f"<td>{top_txt}<br/><small>{short}</small></td>"
                f"<td><img src='{strip}' alt='shortlist' style='max-width:360px'/></td>"
                "</tr>"
            )
        table = (
            "<table><tr><th>Qty</th><th>Callout</th><th>Confidence</th>"
            "<th>Shortlist</th><th>Pictures</th></tr>"
            + "".join(rows)
            + "</table>"
            if rows
            else "<p><em>No new parts on this step.</em></p>"
        )
        sections.append(
            f'<section id="step-{step.step_number:03d}">'
            f"<h2>Global step {step.step_number} "
            f"(printed {step.printed_number}, page {step.page})</h2>"
            f"{table}</section>"
        )
    body = f"""
  <h1>Pass 4 — identify parts</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> ·
     {stats['total_parts']} part picture(s) ·
     {stats['high']} high-confidence</p>
  <div class="note">
    <p>Each row is one piece from the step parts list. The shortlist is constrained to this set’s inventory.</p>
    <p>{stats['ldraw_note']}</p>
    <p>{stats.get('matcher_note', '')}</p>
  </div>
  <p class="nav"><strong>Jump:</strong> {" · ".join(nav)}</p>
  {"".join(sections)}
"""
    write_html(out / "index.html", title=f"Pass 4 identify — {job.set_number or job.job_id}", body=body)


def _write_master_review(job: Job) -> None:
    job.review_dir.mkdir(parents=True, exist_ok=True)
    links = []
    for name, label in (
        ("01-step-numbers", "Pass 1 — step numbers"),
        ("02-completeness", "Pass 2 — completeness check"),
        ("03-regions", "Pass 3 — assembly and parts list"),
        ("04-identify", "Pass 4 — identify parts"),
    ):
        rel = Path("..") / "passes" / name / "index.html"
        target = job.passes_dir / name / "index.html"
        if target.is_file():
            links.append(f'<li><a href="{rel.as_posix()}">{label}</a></li>')
    body = f"""
  <h1>Review all passes</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> · job <code>{job.job_id}</code></p>
  <div class="note">
    <p>Open each pass in order. Pass 1 finds numbers. Pass 2 checks the sequence.
       Pass 3 splits each step into a build picture and a parts list.
       Pass 4 names the parts, with a shortlist.</p>
  </div>
  <ol>
    {"".join(links)}
  </ol>
"""
    write_html(job.review_dir / "index.html", title=f"Review — {job.set_number or job.job_id}", body=body)
    # Also drop a copy at job root for easy finding.
    write_html(job.job_dir / "review.html", title=f"Review — {job.set_number or job.job_id}", body=body.replace('href="../passes/', 'href="passes/'))
