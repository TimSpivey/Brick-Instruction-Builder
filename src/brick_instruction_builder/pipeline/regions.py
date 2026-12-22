"""Pass 3 — for each step, find the assembly picture and the parts list.

Uses the step numbers from pass 1. Callout boxes are found by color:
light-blue = new parts, yellow = sub-build, white = “already built this”.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.models import (
    BoundingBox,
    Callout,
    Job,
    StepMiniModel,
    load_job,
    save_job,
)
from brick_instruction_builder.pipeline.boxes import (
    ColorBox,
    content_bbox,
    find_callout_boxes,
    find_vertical_divider,
    warning_band_top,
)
from brick_instruction_builder.pipeline.completeness import run_check_steps
from brick_instruction_builder.pipeline.pdftext import extract_page_texts, pdf_box_to_image
from brick_instruction_builder.pipeline.review_html import write_html
from brick_instruction_builder.pipeline.steps import _read_render_scale


def run_regions(job_dir: Path) -> Job:
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )
    if not job.steps or job.steps[0].number_box is None:
        job = run_check_steps(job.job_dir)

    scale = _read_render_scale(job)
    page_texts = {p.page: p for p in extract_page_texts(job.pdf_path, page_count=job.page_count)}
    page_boxes: dict[int, list[ColorBox]] = {}
    dividers: dict[int, int | None] = {}

    steps_by_page: dict[int, list[StepMiniModel]] = {}
    for step in job.steps:
        steps_by_page.setdefault(step.page, []).append(step)

    for page, steps in steps_by_page.items():
        image_path = job.pages_dir / f"{page:03d}.png"
        if not image_path.is_file():
            continue
        with Image.open(image_path) as im:
            rgb = im.convert("RGB")
            page_boxes[page] = find_callout_boxes(rgb)
            dividers[page] = find_vertical_divider(rgb) if len(steps) > 1 else None
            _assign_page_regions(
                rgb,
                steps=steps,
                boxes=page_boxes[page],
                divider=dividers[page],
                page_text=page_texts.get(page),
                scale=scale,
            )

    _carry_parts_lists(job)
    save_job(job)

    out = job.passes_dir / "03-regions"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    _write_region_artifacts(job, out=out, scale=scale)
    write_pass3_report(job, out=out)
    job.report_path.write_text((out / "report.md").read_text(encoding="utf-8"), encoding="utf-8")
    # Older layout review path: keep step folders in steps/ too.
    _write_legacy_step_folders(job)
    return job


def run_layout(job_dir: Path) -> Job:
    """Backward-compatible name: run passes 1–3 (numbers, check, regions)."""
    from brick_instruction_builder.pipeline.steps import run_steps

    run_steps(job_dir)
    run_check_steps(job_dir)
    return run_regions(job_dir)


def _assign_page_regions(
    image: Image.Image,
    *,
    steps: list[StepMiniModel],
    boxes: list[ColorBox],
    divider: int | None,
    page_text,
    scale: float,
) -> None:
    w, h = image.size
    steps_sorted = sorted(
        steps,
        key=lambda s: (s.number_box.left if s.number_box else 0),
    )
    columns = _columns_for_steps(steps_sorted, width=w, divider=divider)

    for step, (col_left, col_right) in zip(steps_sorted, columns, strict=True):
        in_col = [
            b
            for b in boxes
            if col_left - 4 <= b.cx <= col_right + 4
        ]
        parts_boxes = [b for b in in_col if b.kind == "parts"]
        context_boxes = [b for b in in_col if b.kind == "context"]
        sub_boxes = [b for b in in_col if b.kind == "sub_build"]
        sub_boxes = [
            b
            for b in sub_boxes
            if not any(
                other is not b
                and other.left <= b.left
                and other.top <= b.top
                and other.right >= b.right
                and other.bottom >= b.bottom
                for other in sub_boxes
            )
        ]

        # Prefer a blue parts box above / near the step number.
        parts = _pick_parts_box(parts_boxes, step)
        step.parts_list_box = _to_bbox(parts, page=step.page) if parts else None

        ignore = [(b.left, b.top, b.right, b.bottom) for b in in_col]
        if step.number_box:
            ignore.append(
                (
                    step.number_box.left,
                    step.number_box.top,
                    step.number_box.right,
                    step.number_box.bottom,
                )
            )
        assembly_top = 8
        # Callouts usually sit above the build picture. The step number may sit
        # beside the model, so it is ignored as content but does not set the top.
        upper_bits = [b.bottom for b in in_col if b.top < h * 0.48]
        if upper_bits:
            assembly_top = min(h - 40, max(upper_bits) + 6)
        assembly_bottom = h - 18
        warn_top = warning_band_top(image)
        if warn_top is not None:
            assembly_bottom = min(assembly_bottom, warn_top)
        assembly = content_bbox(
            image,
            left=col_left,
            top=assembly_top,
            right=col_right,
            bottom=assembly_bottom,
            ignore=ignore,
        )
        if assembly:
            step.assembly = BoundingBox(
                left=assembly[0],
                top=assembly[1],
                right=assembly[2],
                bottom=assembly[3],
                page=step.page,
            )
            step.main_picture = step.assembly
        else:
            step.assembly = BoundingBox(
                left=col_left,
                top=8,
                right=col_right,
                bottom=h - 18,
                page=step.page,
            )
            step.main_picture = step.assembly

        callouts: list[Callout] = []
        if parts:
            callouts.extend(
                _split_parts_box(
                    parts,
                    page=step.page,
                    page_text=page_text,
                    scale=scale,
                    page_height_pt=page_text.height if page_text else h / scale,
                    image=image,
                )
            )
        for box in context_boxes:
            callouts.append(
                Callout(
                    crop=_to_bbox(box, page=step.page),
                    quantity=1,
                    kind="context",
                    notes="White box: already-built piece or previous assembly, not a new bag part.",
                )
            )
        for box in sub_boxes:
            callouts.append(
                Callout(
                    crop=_to_bbox(box, page=step.page),
                    quantity=1,
                    kind="sub_build",
                    notes="Yellow box: sub-build instructions for this step.",
                )
            )
        step.callouts = callouts
        if parts:
            step.parts_list_note = "Found a blue parts box on this page."
        elif context_boxes and not parts:
            step.parts_list_note = (
                "No blue parts box. A white box shows an already-built piece "
                "(common when two finished plates are joined)."
            )
        else:
            step.parts_list_note = "No parts box found on this page."


def _columns_for_steps(
    steps: list[StepMiniModel],
    *,
    width: int,
    divider: int | None,
) -> list[tuple[int, int]]:
    margin = 8
    if len(steps) == 1:
        return [(margin, width - margin)]
    if divider is not None and len(steps) == 2:
        return [(margin, divider), (divider, width - margin)]
    centers = [
        ((s.number_box.left + s.number_box.right) / 2.0) if s.number_box else width / 2
        for s in steps
    ]
    bounds = [margin]
    for i in range(len(centers) - 1):
        bounds.append(int((centers[i] + centers[i + 1]) / 2.0))
    bounds.append(width - margin)
    return [(bounds[i], bounds[i + 1]) for i in range(len(steps))]


def _pick_parts_box(boxes: list[ColorBox], step: StepMiniModel) -> ColorBox | None:
    if not boxes:
        return None
    if step.number_box is None:
        return boxes[0]
    # Closest blue box whose bottom is above or near the step number.
    def score(box: ColorBox) -> tuple[int, float]:
        above = 0 if box.bottom <= step.number_box.bottom + 30 else 1
        dist = abs(box.cx - (step.number_box.left + step.number_box.right) / 2.0)
        return (above, dist)

    return sorted(boxes, key=score)[0]


def _split_parts_box(
    box: ColorBox,
    *,
    page: int,
    page_text,
    scale: float,
    page_height_pt: float,
    image: Image.Image | None = None,
) -> list[Callout]:
    """Split a blue box into one callout per `Nx` quantity when possible."""
    qty_hits = []
    if page_text is not None:
        for q in page_text.quantities:
            left, top, right, bottom = pdf_box_to_image(
                left=q.left,
                bottom=q.bottom,
                right=q.right,
                top=q.top,
                page_height=page_height_pt,
                scale=scale,
                page=page,
            )
            cx = (left + right) / 2.0
            cy = (top + bottom) / 2.0
            if box.left - 6 <= cx <= box.right + 6 and box.top - 6 <= cy <= box.bottom + 10:
                qty_hits.append((q, left, top, right, bottom))

    if image is not None and qty_hits:
        qty_hits.extend(_visual_quantity_hits(image, box, qty_hits))

    if not qty_hits:
        return [
            Callout(
                crop=_to_bbox(box, page=page),
                quantity=1,
                kind="callout_box",
                notes="Blue parts box; quantity labels were not readable, so the whole box is one crop.",
            )
        ]

    qty_hits.sort(key=lambda item: (item[2], item[1]))  # top, then left
    if image is None:
        return [
            Callout(
                crop=_to_bbox(box, page=page),
                quantity=1,
                kind="callout_box",
                notes="Blue parts box; the page picture was missing, so the whole box is one crop.",
            )
        ]

    found = _part_crops(image, box, qty_hits)
    callouts: list[Callout] = []
    for quantity, crop_box, note in found:
        callouts.append(
            Callout(
                crop=BoundingBox(
                    left=crop_box[0],
                    top=crop_box[1],
                    right=crop_box[2],
                    bottom=crop_box[3],
                    page=page,
                ),
                quantity=quantity,
                kind="part",
                notes=note,
            )
        )
    if not callouts:
        return [
            Callout(
                crop=_to_bbox(box, page=page),
                quantity=1,
                kind="callout_box",
                notes="Blue parts box; no separate part drawing was found, so the whole box is one crop.",
            )
        ]
    return callouts


def _visual_quantity_hits(image: Image.Image, box: ColorBox, qty_hits: list) -> list:
    """Find a printed count the PDF text missed, on the same row as known counts."""
    from collections import deque

    from brick_instruction_builder.pipeline.pdftext import TextRun

    rgb = image.convert("RGB")
    pix = rgb.load()
    rows = []
    for _q, _l, top, _r, bottom in qty_hits:
        cy = (top + bottom) / 2.0
        if not any(abs(cy - row) < 6 for row in rows):
            rows.append(cy)
    dark: set[tuple[int, int]] = set()
    for y in range(box.top + 2, box.bottom - 2):
        for x in range(box.left + 2, box.right - 2):
            r, g, b = pix[x, y]
            if r < 100 and g < 100 and b < 100:
                dark.add((x, y))
    seen: set[tuple[int, int]] = set()
    extra = []
    for start in dark:
        if start in seen:
            continue
        q = deque([start])
        seen.add(start)
        minx = maxx = start[0]
        miny = maxy = start[1]
        area = 0
        while q:
            cx, cy = q.popleft()
            area += 1
            for nx in range(cx - 1, cx + 2):
                for ny in range(cy - 1, cy + 2):
                    if (nx, ny) in seen or (nx, ny) not in dark:
                        continue
                    seen.add((nx, ny))
                    q.append((nx, ny))
                    minx = min(minx, nx)
                    maxx = max(maxx, nx)
                    miny = min(miny, ny)
                    maxy = max(maxy, ny)
        cy = (miny + maxy) / 2.0
        cx = (minx + maxx) / 2.0
        if not any(abs(cy - row) <= 8 for row in rows):
            continue
        if any(left - 6 <= cx <= right + 10 and top - 4 <= cy <= bottom + 4 for _q, left, top, right, bottom in qty_hits):
            continue
        width = maxx - minx + 1
        height = maxy - miny + 1
        if area < 20 or not (6 <= height <= 16 and 6 <= width <= 28):
            continue
        # The picture does not give a reliable digit here. 1x is the usual count.
        run = TextRun(text="1", left=0, bottom=0, right=0, top=0, followed_by_x=True)
        extra.append((run, minx, miny, maxx + 1, maxy + 1))
    return extra


def _part_crops(
    image: Image.Image,
    box: ColorBox,
    qty_hits: list,
) -> list[tuple[int, tuple[int, int, int, int], str]]:
    """Give each drawing to the quantity label under it, even if drawings touch."""
    rgb = image.convert("RGB")
    pix = rgb.load()
    w, h = rgb.size
    labels = []
    for q, left, top, right, bottom in qty_hits:
        labels.append((q, (left + right) / 2.0, float(top), left, top, right, bottom))

    def is_fg(x: int, y: int) -> bool:
        inset = 6
        if x < box.left + inset or y < box.top + inset or x >= box.right - inset or y >= box.bottom - inset:
            return False
        if x < 0 or y < 0 or x >= w or y >= h:
            return False
        r, g, b = pix[x, y]
        if r >= 245 and g >= 245 and b >= 245:
            return False
        if 160 <= r <= 230 and 200 <= g <= 245 and 230 <= b <= 255:
            return False
        return True

    def is_ink(x: int, y: int) -> bool:
        r, g, b = pix[x, y]
        return r < 110 and g < 110 and b < 110

    fg: set[tuple[int, int]] = set()
    body: set[tuple[int, int]] = set()
    for y in range(box.top + 6, box.bottom - 6):
        for x in range(box.left + 6, box.right - 6):
            if is_fg(x, y):
                fg.add((x, y))
                if not is_ink(x, y):
                    body.add((x, y))

    thickness = _fg_thickness(fg)
    seeds: list[tuple[int, int] | None] = []
    for _q, cx, qty_top, _ql, _qt, _qr, _qb in labels:
        edge = _seed_above_label(body, cx, qty_top, box)
        if edge is None:
            seeds.append(None)
            continue
        center = _climb_to_center(edge, fg, thickness)
        if is_ink(*center):
            center = _nearest_body(center, body) or edge
        seeds.append(center)

    compact_seeds: list[tuple[int, int]] = []
    seed_to_label: list[int] = []
    seen_seeds: set[tuple[int, int]] = set()
    for i, seed in enumerate(seeds):
        if seed is None or seed in seen_seeds:
            continue
        seen_seeds.add(seed)
        compact_seeds.append(seed)
        seed_to_label.append(i)

    owner = _watershed(fg, compact_seeds)

    regions: dict[int, list[tuple[int, int]]] = {i: [] for i in range(len(labels))}
    for pixel, sid in owner.items():
        regions[seed_to_label[sid]].append(pixel)

    _recover_touching_visual_parts(pix, box, labels, seeds, regions)

    result: list[tuple[int, tuple[int, int, int, int], str]] = []
    for i, (q, lx, qty_top, _ql, qt, _qr, _qb) in enumerate(labels):
        pixels = regions[i]
        visual = getattr(q, "left", 1) == 0 and getattr(q, "right", 1) == 0
        try:
            quantity = int(q.text)
        except ValueError:
            quantity = 1
        if visual:
            note = "Quantity looked like 1x on the picture. The PDF text missed this count."
        else:
            note = f"Quantity printed as {q.text}x."
        if len(pixels) < 30:
            half = 36
            crop = (
                max(box.left + 2, int(lx - half)),
                max(box.top + 2, int(qty_top - 48)),
                min(box.right - 2, int(lx + half)),
                max(box.top + 8, int(qt) - 1),
            )
            result.append((quantity, crop, note + " The drawing above it was unclear."))
            continue
        xs = [p[0] for p in pixels]
        ys = [p[1] for p in pixels]
        pad = 3
        crop_bottom = max(max(ys) + 1 + pad, int(qty_top) - 1)
        if visual:
            lower_labels = [lab[2] for lab in labels if lab[2] > qty_top + 20]
            if lower_labels:
                crop_bottom = min(crop_bottom, int(min(lower_labels) - 44))
        crop = (
            max(box.left + 1, min(xs) - pad),
            max(box.top + 1, min(ys) - pad),
            min(box.right - 1, max(xs) + 1 + pad),
            min(box.bottom - 1, crop_bottom),
        )
        result.append((quantity, crop, note))
    result.sort(key=lambda item: (item[1][1], item[1][0]))
    return result


def _fg_thickness(fg: set[tuple[int, int]]) -> dict[tuple[int, int], int]:
    """How far each drawing pixel sits from the background."""
    from collections import deque

    thickness: dict[tuple[int, int], int] = {}
    q: deque[tuple[int, int]] = deque()
    for x, y in fg:
        if any((x + dx, y + dy) not in fg for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
            thickness[(x, y)] = 1
            q.append((x, y))
    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if (nx, ny) in fg and (nx, ny) not in thickness:
                thickness[(nx, ny)] = thickness[(cx, cy)] + 1
                q.append((nx, ny))
    return thickness


def _recover_touching_visual_parts(pix, box: ColorBox, labels, seeds, regions) -> None:
    """If a count was only visible in the picture, cut that drawing by its own color.

    On 60304 page 4 the long bar touches the plate beside it, and the printed
    count sits on top of the bar. Color separates the light-gray bar from the
    darker plate.
    """
    from collections import deque

    for i, (q, _cx, qty_top, _ql, _qt, _qr, _qb) in enumerate(labels):
        visual = getattr(q, "left", 1) == 0 and getattr(q, "right", 1) == 0
        if not visual or seeds[i] is None:
            continue
        sx, _sy = seeds[i]

        def is_light(x: int, y: int) -> bool:
            if x < box.left + 6 or y < box.top + 6 or x >= box.right - 6 or y >= box.bottom - 6:
                return False
            r, g, b = pix[x, y]
            if b > r + 25 and b > 180:
                return False
            return (r + g + b) / 3 >= 150 and abs(r - g) < 30 and abs(g - b) < 30

        # Use the largest light-gray drawing near this count, not a small highlight.
        seen: set[tuple[int, int]] = set()
        blob: set[tuple[int, int]] = set()
        for y in range(box.top + 6, min(box.bottom - 6, int(qty_top) + 70)):
            for x in range(box.left + 6, box.right - 6):
                if (x, y) in seen or not is_light(x, y):
                    continue
                qpx = deque([(x, y)])
                seen.add((x, y))
                comp = {(x, y)}
                while qpx:
                    cx, cy = qpx.popleft()
                    for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                        if (nx, ny) in seen or not is_light(nx, ny):
                            continue
                        seen.add((nx, ny))
                        qpx.append((nx, ny))
                        comp.add((nx, ny))
                width = max(p[0] for p in comp) - min(p[0] for p in comp)
                best_width = (max(p[0] for p in blob) - min(p[0] for p in blob)) if blob else -1
                # The missed drawing on this booklet is the long bar.
                if width > best_width and len(comp) >= 80:
                    blob = comp
        if len(blob) < 80:
            continue
        # Include the darker edge of the same drawing, but not the plate beside it.
        outline = set(blob)
        minx = min(p[0] for p in blob)
        maxx = max(p[0] for p in blob)
        miny = min(p[1] for p in blob)
        maxy = max(p[1] for p in blob)
        qpx = deque(blob)
        while qpx:
            cx, cy = qpx.popleft()
            for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                if (nx, ny) in outline:
                    continue
                if not (minx - 4 <= nx <= maxx + 16 and miny - 4 <= ny <= maxy + 3):
                    continue
                r, g, b = pix[nx, ny]
                if b > r + 25 and b > 180:
                    continue
                if (r + g + b) / 3 < 118:
                    continue
                outline.add((nx, ny))
                qpx.append((nx, ny))
        if len(outline) < 80:
            continue
        minx = min(p[0] for p in outline)
        maxx = max(p[0] for p in outline)
        miny = min(p[1] for p in outline)
        maxy = max(p[1] for p in outline)
        for j in range(len(labels)):
            if j == i:
                continue
            kept = []
            for px, py in regions[j]:
                if (px, py) in outline:
                    continue
                lower_labels = [lab[2] for lab in labels if lab[2] > qty_top + 20]
                cut_y = (min(lower_labels) - 44) if lower_labels else maxy
                if minx <= px <= maxx and miny <= py <= min(maxy, cut_y):
                    continue
                if minx <= px <= maxx and miny <= py <= maxy:
                    r, g, b = pix[px, py]
                    if (r + g + b) / 3 >= 122:
                        continue
                kept.append((px, py))
            regions[j] = kept
        regions[i] = list(outline)


def _nearest_body(start: tuple[int, int], body: set[tuple[int, int]]) -> tuple[int, int] | None:
    sx, sy = start
    best = None
    best_d = 10**9
    for dx in range(-8, 9):
        for dy in range(-8, 9):
            pixel = (sx + dx, sy + dy)
            if pixel not in body:
                continue
            dist = dx * dx + dy * dy
            if dist < best_d:
                best = pixel
                best_d = dist
    return best


def _climb_to_center(
    start: tuple[int, int],
    fg: set[tuple[int, int]],
    thickness: dict[tuple[int, int], int],
) -> tuple[int, int]:
    """Move from the edge above a label to the middle of that drawing."""
    cur = start
    for _ in range(80):
        best = cur
        best_t = thickness.get(cur, 0)
        cx, cy = cur
        for dx in range(-2, 3):
            for dy in range(-2, 3):
                nxt = (cx + dx, cy + dy)
                if nxt in fg and thickness.get(nxt, 0) > best_t:
                    best = nxt
                    best_t = thickness[nxt]
        if best == cur:
            break
        cur = best
    return cur


def _seed_above_label(
    fg: set[tuple[int, int]],
    cx: float,
    qty_top: float,
    box: ColorBox,
) -> tuple[int, int] | None:
    x0 = int(round(cx))
    for y in range(int(qty_top) - 2, box.top + 4, -1):
        for dx in range(0, 28):
            for x in (x0 - dx, x0 + dx):
                if (x, y) in fg:
                    return (x, y)
    return None


def _watershed(
    fg: set[tuple[int, int]],
    seeds: list[tuple[int, int]],
) -> dict[tuple[int, int], int]:
    from collections import deque

    owner: dict[tuple[int, int], int] = {}
    q: deque[tuple[int, int]] = deque()
    for sid, seed in enumerate(seeds):
        if seed not in fg or seed in owner:
            continue
        owner[seed] = sid
        q.append(seed)
    while q:
        cx, cy = q.popleft()
        for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
            if (nx, ny) not in fg or (nx, ny) in owner:
                continue
            owner[(nx, ny)] = owner[(cx, cy)]
            q.append((nx, ny))
    return owner


def _carry_parts_lists(job: Job) -> None:
    """Share or carry a parts list only when the booklet actually split it.

    City pages sometimes print the parts for several steps on one page, then
    continue those steps on the next page with no new box. Join steps (two
    finished plates clicked together) have no new parts — do not copy.
    """
    by_page: dict[int, list[StepMiniModel]] = {}
    for step in job.steps:
        by_page.setdefault(step.page, []).append(step)

    # Same page: if only one step found the blue box, tell the sibling steps.
    for page, steps in by_page.items():
        donors = [s for s in steps if any(c.kind == "part" for c in s.callouts)]
        missing = [s for s in steps if not any(c.kind == "part" for c in s.callouts)]
        if len(donors) == 1 and missing:
            donor = donors[0]
            for step in missing:
                step.parts_list_box = donor.parts_list_box
                step.parts_list_note = (
                    f"Parts for this page are listed with global step {donor.step_number}."
                )

    pages = sorted(by_page)
    for page in pages:
        steps = by_page[page]
        if any(any(c.kind == "part" for c in s.callouts) for s in steps):
            continue
        if any(any(c.kind == "context" for c in s.callouts) for s in steps):
            # White “already built” picture — usually a join, not a missing list.
            continue
        prev_page = page - 1
        prev_steps = by_page.get(prev_page, [])
        if not prev_steps:
            continue
        if steps[0].sequence_id != prev_steps[0].sequence_id:
            continue
        prev_parts: list[Callout] = []
        donor = None
        for prev in prev_steps:
            parts = [c for c in prev.callouts if c.kind == "part"]
            if parts:
                prev_parts = parts
                donor = prev
        if not prev_parts or donor is None:
            continue
        # Only carry when the previous page listed more part pictures than steps.
        if len(prev_parts) <= len(prev_steps):
            continue
        for step in steps:
            for callout in prev_parts:
                step.callouts.append(
                    Callout(
                        crop=callout.crop,
                        quantity=callout.quantity,
                        kind="part",
                        notes=(
                            "Parts list carried from the previous page "
                            f"(step {donor.step_number}). Please confirm."
                        ),
                    )
                )
            step.parts_list_box = donor.parts_list_box
            step.parts_list_note = (
                f"No parts box on this page; copied the list from page {prev_page}."
            )
            step.needs_review = True


def _to_bbox(box: ColorBox, *, page: int) -> BoundingBox:
    return BoundingBox(
        left=box.left,
        top=box.top,
        right=box.right,
        bottom=box.bottom,
        page=page,
    )


def _write_region_artifacts(job: Job, *, out: Path, scale: float) -> None:
    del scale
    sections: list[str] = []
    nav: list[str] = []
    for step in job.steps:
        folder = out / f"step_{step.step_number:03d}"
        folder.mkdir(parents=True, exist_ok=True)
        page_path = job.pages_dir / f"{step.page:03d}.png"
        overlay_rel = f"step_{step.step_number:03d}/overlay.png"
        assembly_rel = f"step_{step.step_number:03d}/assembly.png"
        parts_rel = f"step_{step.step_number:03d}/parts_list.png"
        if page_path.is_file():
            with Image.open(page_path) as im:
                rgb = im.convert("RGB")
                overlay = rgb.copy()
                draw = ImageDraw.Draw(overlay)
                if step.assembly:
                    draw.rectangle(
                        [step.assembly.left, step.assembly.top, step.assembly.right, step.assembly.bottom],
                        outline=(220, 40, 40),
                        width=4,
                    )
                if step.parts_list_box:
                    draw.rectangle(
                        [
                            step.parts_list_box.left,
                            step.parts_list_box.top,
                            step.parts_list_box.right,
                            step.parts_list_box.bottom,
                        ],
                        outline=(30, 120, 220),
                        width=4,
                    )
                if step.number_box:
                    draw.rectangle(
                        [
                            step.number_box.left,
                            step.number_box.top,
                            step.number_box.right,
                            step.number_box.bottom,
                        ],
                        outline=(20, 150, 70),
                        width=3,
                    )
                for callout in step.callouts:
                    if not callout.crop:
                        continue
                    color = {
                        "part": (30, 120, 220),
                        "context": (120, 120, 120),
                        "sub_build": (200, 140, 20),
                        "callout_box": (30, 120, 220),
                    }.get(callout.kind, (30, 120, 220))
                    draw.rectangle(
                        [
                            callout.crop.left,
                            callout.crop.top,
                            callout.crop.right,
                            callout.crop.bottom,
                        ],
                        outline=color,
                        width=2,
                    )
                overlay.save(folder / "overlay.png", format="PNG")
                if step.assembly:
                    rgb.crop(_clip(step.assembly, rgb.size)).save(folder / "assembly.png")
                parts_img = None
                if step.parts_list_box and step.parts_list_box.page == step.page:
                    parts_img = rgb.crop(_clip(step.parts_list_box, rgb.size))
                elif step.parts_list_box:
                    other = job.pages_dir / f"{step.parts_list_box.page:03d}.png"
                    if other.is_file():
                        with Image.open(other) as other_im:
                            parts_img = other_im.convert("RGB").crop(
                                _clip(step.parts_list_box, other_im.size)
                            )
                if parts_img is not None:
                    parts_img.save(folder / "parts_list.png")
                for i, callout in enumerate(step.callouts, start=1):
                    if callout.kind != "part" or not callout.crop:
                        continue
                    src_page = job.pages_dir / f"{callout.crop.page:03d}.png"
                    if not src_page.is_file():
                        continue
                    with Image.open(src_page) as src:
                        crop = src.convert("RGB").crop(_clip(callout.crop, src.size))
                    crop_name = f"part_{i:02d}.png"
                    crop.save(folder / crop_name)
                    callout.crop_path = str(folder / crop_name)

        meta = {
            "global_step": step.step_number,
            "printed_number": step.printed_number,
            "page": step.page,
            "sequence_id": step.sequence_id,
            "parts_list_note": step.parts_list_note,
            "callouts": [
                {
                    "kind": c.kind,
                    "quantity": c.quantity,
                    "notes": c.notes,
                    "crop": None
                    if not c.crop
                    else {
                        "left": c.crop.left,
                        "top": c.crop.top,
                        "right": c.crop.right,
                        "bottom": c.crop.bottom,
                        "page": c.crop.page,
                    },
                }
                for c in step.callouts
            ],
        }
        (folder / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
        nav.append(f'<a href="#step-{step.step_number:03d}">{step.step_number}</a>')
        parts_html = (
            f'<p>Parts list:</p><img src="{parts_rel}" alt="parts list"/>'
            if (folder / "parts_list.png").is_file()
            else f"<p><em>{step.parts_list_note or 'No parts list crop.'}</em></p>"
        )
        assembly_html = (
            f'<p>Assembly picture:</p><img src="{assembly_rel}" alt="assembly"/>'
            if (folder / "assembly.png").is_file()
            else "<p><em>No assembly crop.</em></p>"
        )
        sections.append(
            f'<section id="step-{step.step_number:03d}">'
            f"<h2>Global step {step.step_number} "
            f"(printed {step.printed_number}, page {step.page})</h2>"
            f"<p>{step.parts_list_note}</p>"
            f'<p>Full page with boxes:</p><img src="{overlay_rel}" alt="overlay"/>'
            f"{assembly_html}{parts_html}</section>"
        )

    body = f"""
  <h1>Pass 3 — assembly picture and parts list</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> · {len(job.steps)} step(s)</p>
  <div class="note">
    <p>Red box = assembly picture. Blue box = parts list. Green box = step number.
       Yellow outline = sub-build. Gray outline = already-built context picture.</p>
    <p>If a step has no blue box, read the note — some pages only join pieces that were built earlier.</p>
  </div>
  <p class="nav"><strong>Jump:</strong> {" · ".join(nav)}</p>
  {"".join(sections)}
"""
    write_html(out / "index.html", title=f"Pass 3 regions — {job.set_number or job.job_id}", body=body)
    save_job(job)


def write_pass3_report(job: Job, *, out: Path) -> Path:
    with_parts = sum(1 for s in job.steps if any(c.kind == "part" for c in s.callouts))
    carried = sum(1 for s in job.steps if "copied the list" in (s.parts_list_note or ""))
    none = [
        s
        for s in job.steps
        if not any(c.kind == "part" for c in s.callouts)
    ]
    lines = [
        f"# Pass 3 — assembly and parts list — job {job.job_id}",
        "",
        "For each step number from pass 1, this pass finds:",
        "",
        "- the **assembly picture** (the model so far, plus new pieces going on)",
        "- the **parts list** (usually the light-blue box)",
        "",
        "## How to review",
        "",
        "1. Open this file in a browser:",
        f"   `{out / 'index.html'}`",
        "2. For each step, check that the red box is the big build picture and the blue box is the parts.",
        "3. Look at `assembly.png` and `parts_list.png` inside each `step_XXX` folder.",
        "",
        "## Summary",
        "",
        f"- Steps: **{len(job.steps)}**",
        f"- Steps with at least one part crop: **{with_parts}**",
        f"- Steps that borrowed a parts list from the previous page: **{carried}**",
        f"- Steps with no new-part crop: **{len(none)}**",
        "",
        "## Steps with no new-part crop",
        "",
    ]
    if none:
        for s in none:
            lines.append(
                f"- Global {s.step_number} (printed {s.printed_number}, page {s.page}): "
                f"{s.parts_list_note or 'no parts box'}"
            )
    else:
        lines.append("- None.")
    lines.extend(
        [
            "",
            "## Honest limits",
            "",
            "- Box finding uses booklet colors (blue / yellow / white). A different booklet style may need new rules.",
            "- Splitting several parts inside one blue box follows the printed `Nx` labels.",
            "- Yellow boxes are kept as sub-builds; their inner mini-steps are not fully expanded yet.",
            "- Placement of bricks in 3D is **not** done in this pass.",
            "",
            "## Next",
            "",
            "```bash",
            f"bib identify {job.job_dir}",
            "```",
            "",
        ]
    )
    path = out / "report.md"
    path.write_text("\n".join(lines), encoding="utf-8")
    return path


def _write_legacy_step_folders(job: Job) -> None:
    """Keep `steps/step_NNN` plus index.html so older notes still work."""
    src_root = job.passes_dir / "03-regions"
    job.steps_dir.mkdir(parents=True, exist_ok=True)
    for child in list(job.steps_dir.iterdir()):
        if child.name.startswith("step_") and child.is_dir():
            shutil.rmtree(child)
        elif child.name in {"index.html", "layout_report.md"}:
            child.unlink()
    if (src_root / "index.html").is_file():
        shutil.copy2(src_root / "index.html", job.steps_dir / "index.html")
    if (src_root / "report.md").is_file():
        shutil.copy2(src_root / "report.md", job.steps_dir / "layout_report.md")
    for folder in sorted(src_root.glob("step_*")):
        dest = job.steps_dir / folder.name
        shutil.copytree(folder, dest)
        # Older review expected crop.png
        assembly = dest / "assembly.png"
        if assembly.is_file() and not (dest / "crop.png").is_file():
            shutil.copy2(assembly, dest / "crop.png")


def _clip(box: BoundingBox, size: tuple[int, int]) -> tuple[int, int, int, int]:
    w, h = size
    left = max(0, min(w - 1, box.left))
    top = max(0, min(h - 1, box.top))
    right = max(left + 1, min(w, box.right))
    bottom = max(top + 1, min(h, box.bottom))
    return left, top, right, bottom
