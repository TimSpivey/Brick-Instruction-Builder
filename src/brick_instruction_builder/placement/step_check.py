"""Check one step model against that step's booklet picture.

The old placer kept the legal snap with the highest picture score. A high
score is not the same thing as the right piece, the right spot, or the
right facing. This check reads those three things from the booklet and
from the step file. If any of them disagree, the step fails and the next
step must not start.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from brick_instruction_builder.models import PlacedPart
from brick_instruction_builder.placement.compare import (
    best_yaw_score,
    pictures_agree,
    score_against_picture,
)
from brick_instruction_builder.placement.orientation import (
    OrientationDecision,
    find_stud_tops,
    studs_face_up_in_model,
)


# Same isometric camera as the LDraw renderer.
_CAM_ANG = math.radians(30)


@dataclass
class StepCheckResult:
    ok: bool
    notes: list[str] = field(default_factory=list)
    reason: str = ""

    def summary(self) -> str:
        if self.ok:
            return "Step check passed. " + " ".join(self.notes)
        return self.reason or "Step check failed."


def read_ldr_parts(path: Path) -> list[PlacedPart]:
    parts: list[PlacedPart] = []
    if not path.is_file():
        return parts
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line.startswith("1 "):
            continue
        bits = line.split()
        if len(bits) < 15:
            continue
        try:
            nums = [float(v) for v in bits[2:14]]
        except ValueError:
            continue
        parts.append(
            PlacedPart(
                ldraw_part=bits[14],
                ldraw_color=int(float(bits[1])),
                x=nums[0],
                y=nums[1],
                z=nums[2],
                a=nums[3],
                b=nums[4],
                c=nums[5],
                d=nums[6],
                e=nums[7],
                f=nums[8],
                g=nums[9],
                h=nums[10],
                i=nums[11],
            )
        )
    return parts


def check_step_file(
    *,
    step_path: Path,
    picture: Image.Image | None,
    expected_parts: list[tuple[str, int]],
    previous_parts: list[PlacedPart],
    orientation: OrientationDecision | None,
    catalog_lookup,
    renderer,
    yaw: int,
    first_step: bool,
) -> StepCheckResult:
    """Check piece, position, and facing in one step file."""
    notes: list[str] = []
    if picture is None:
        return StepCheckResult(False, reason="No booklet picture to check this step against.")
    if not step_path.is_file():
        return StepCheckResult(False, reason=f"Step file {step_path.name} was not written.")

    placed = read_ldr_parts(step_path)
    if not placed:
        return StepCheckResult(False, reason=f"{step_path.name} has no placed pieces.")

    piece_ok, piece_note = _check_pieces(placed, expected_parts, previous_parts)
    notes.append(piece_note)
    if not piece_ok:
        return StepCheckResult(False, notes, piece_note)

    if first_step:
        if orientation is None or not orientation.clear:
            return StepCheckResult(
                False,
                notes,
                "Orientation was not decided from the booklet, so step 1 cannot pass.",
            )
        if orientation.stud_axis != "Z+":
            return StepCheckResult(
                False,
                notes,
                f"Step 1 orientation is {orientation.stud_axis}, not studs Z+.",
            )
        pos_ok, pos_note = _check_first_piece_free_space(placed)
        notes.append(pos_note)
        if not pos_ok:
            return StepCheckResult(False, notes, pos_note)
        face_ok, face_note = studs_face_up_in_model(placed, catalog_lookup)
        notes.append(face_note)
        if not face_ok:
            return StepCheckResult(False, notes, face_note)
        studs = find_stud_tops(picture)
        if len(studs) < 8:
            return StepCheckResult(
                False,
                notes,
                "The step 1 picture does not show studs clearly enough to confirm facing.",
            )
        notes.append(f"Booklet picture still shows {len(studs)} stud tops, facing up.")
    else:
        pos_ok, pos_note = _check_sits_on_previous(placed, previous_parts, catalog_lookup)
        notes.append(pos_note)
        if not pos_ok:
            return StepCheckResult(False, notes, pos_note)
        face_ok, face_note = _check_facing_against_picture(
            picture, placed, previous_parts, yaw
        )
        notes.append(face_note)
        if not face_ok:
            return StepCheckResult(False, notes, face_note)

    if renderer is None:
        return StepCheckResult(
            False,
            notes,
            "LDraw library not found, so the step file could not be drawn against the picture.",
        )
    renders = {}
    yaws = [yaw] if not first_step else range(4)
    for turn in yaws:
        img = renderer.render_parts(placed, size=180, yaw_turns=turn)
        if img is not None:
            renders[turn] = img
    if not renders:
        return StepCheckResult(False, notes, "The step file could not be rendered.")
    best = best_yaw_score(picture, renders)
    agree, pic_note = pictures_agree(best, None, require_unique=False)
    notes.append(pic_note)
    if not agree:
        return StepCheckResult(
            False,
            notes,
            "The step picture and the model in the step file disagree. " + pic_note,
        )
    color_ok, color_note = _check_picture_color(picture, placed, renderer, best.yaw_turns)
    notes.append(color_note)
    if not color_ok:
        return StepCheckResult(False, notes, color_note)
    return StepCheckResult(True, notes, "")


def layout_score(
    picture: Image.Image,
    previous_parts: list[PlacedPart],
    trial_parts: list[PlacedPart],
    yaw: int,
) -> float:
    """How well new pieces sit where the booklet draws them. 0..1."""
    if not previous_parts:
        return 1.0
    book = _picture_layout(picture)
    model = _model_layout(previous_parts, trial_parts, yaw)
    if book is None or model is None:
        return 0.0
    return _layout_agreement(book, model)


def draw_axes_on_render(render: Image.Image, parts: list[PlacedPart], yaw: int = 0) -> Image.Image:
    """Draw Tim's axes on a model picture: Z+ up, X and Y on the plate."""
    canvas = render.convert("RGB").copy()
    if not parts:
        return canvas
    origin = _model_origin(parts)
    axis_len = 50.0
    points = {
        "O": origin,
        "X": (origin[0] + axis_len, origin[1], origin[2]),
        "Y": (origin[0], origin[1], origin[2] + axis_len),
        "Z+": (origin[0], origin[1] - axis_len, origin[2]),
    }
    projected = {name: _project(pt, yaw) for name, pt in points.items()}
    # Fit projection into the render the same way a thumbnail sits in the frame.
    xs = [p[0] for p in projected.values()]
    ys = [p[1] for p in projected.values()]
    # Use part projections to scale like the renderer.
    part_pts = []
    for part in parts:
        part_pts.append(_project((part.x, part.y, part.z), yaw))
        part_pts.append(_project((part.x + 40, part.y, part.z), yaw))
        part_pts.append(_project((part.x - 40, part.y, part.z), yaw))
        part_pts.append(_project((part.x, part.y, part.z + 40), yaw))
        part_pts.append(_project((part.x, part.y, part.z - 40), yaw))
        part_pts.append(_project((part.x, part.y - 8, part.z), yaw))
    px = [p[0] for p in part_pts]
    py = [p[1] for p in part_pts]
    minx, maxx = min(px), max(px)
    miny, maxy = min(py), max(py)
    span = max(maxx - minx, maxy - miny, 1.0)
    pad = 18
    scale = (min(canvas.size) - 2 * pad) / span

    def to_screen(pt: tuple[float, float]) -> tuple[float, float]:
        sx = pad + (pt[0] - minx) * scale
        sy = canvas.height - (pad + (pt[1] - miny) * scale)
        return sx, sy

    draw = ImageDraw.Draw(canvas)
    origin_s = to_screen(projected["O"])
    colors = {"X": (200, 30, 30), "Y": (30, 90, 200), "Z+": (20, 140, 40)}
    for name, color in colors.items():
        tip = to_screen(projected[name])
        draw.line([origin_s, tip], fill=color, width=3)
        draw.ellipse((tip[0] - 3, tip[1] - 3, tip[0] + 3, tip[1] + 3), fill=color)
        draw.text((tip[0] + 4, tip[1] - 10), name, fill=color)
    draw.text((8, 8), "studs Z+", fill=(20, 20, 20))
    return canvas


def side_by_side(picture: Image.Image, model: Image.Image, title_right: str) -> Image.Image:
    left = picture.convert("RGB")
    right = model.convert("RGB")
    left.thumbnail((360, 280))
    right.thumbnail((360, 280))
    h = max(left.height, right.height) + 36
    canvas = Image.new("RGB", (left.width + right.width + 24, h), (255, 255, 255))
    canvas.paste(left, (8, 28))
    canvas.paste(right, (16 + left.width, 28))
    draw = ImageDraw.Draw(canvas)
    draw.text((8, 8), "Booklet step picture", fill=(20, 20, 20))
    draw.text((16 + left.width, 8), title_right, fill=(20, 20, 20))
    return canvas


def _check_pieces(
    placed: list[PlacedPart],
    expected_parts: list[tuple[str, int]],
    previous_parts: list[PlacedPart],
) -> tuple[bool, str]:
    want = [_norm_part(p, c) for p, c in expected_parts]
    have_prev = [_norm_part(p.ldraw_part, p.ldraw_color) for p in previous_parts]
    have = [_norm_part(p.ldraw_part, p.ldraw_color) for p in placed]
    for item in have_prev:
        if item not in have:
            return False, "The step file is missing a piece from the previous step."
        have.remove(item)
    for item in want:
        if item not in have:
            return False, (
                f"The step file does not contain the booklet piece {item[0]} "
                f"in colour {item[1]}."
            )
        have.remove(item)
    if have:
        extra = ", ".join(f"{p} colour {c}" for p, c in have)
        return False, f"The step file has extra pieces that the booklet step does not add: {extra}."
    return True, f"The step file has the booklet pieces ({len(want)} new)."


def _check_first_piece_free_space(placed: list[PlacedPart]) -> tuple[bool, str]:
    if len(placed) != 1:
        return False, "Step 1 should place the first piece alone in free space."
    part = placed[0]
    if abs(part.x) > 1.0 or abs(part.z) > 1.0:
        return False, (
            f"The first piece is not in free space at the origin "
            f"(it sits at {part.x:g}, {part.y:g}, {part.z:g})."
        )
    return True, "The first piece sits alone in free space."


def _check_sits_on_previous(
    placed: list[PlacedPart],
    previous_parts: list[PlacedPart],
    catalog_lookup,
) -> tuple[bool, str]:
    if not previous_parts:
        return False, "This step has no previous model to sit on."
    prev_keys = {
        (p.ldraw_part, round(p.x, 1), round(p.y, 1), round(p.z, 1)) for p in previous_parts
    }
    new_parts = [
        p
        for p in placed
        if (p.ldraw_part, round(p.x, 1), round(p.y, 1), round(p.z, 1)) not in prev_keys
    ]
    if not new_parts:
        return True, "No new pieces; the previous model is unchanged."
    boxes = []
    for part in previous_parts:
        conn = catalog_lookup(part.ldraw_part)
        if conn is None:
            continue
        boxes.append(_world_box(conn, part))
    if not boxes:
        return False, "The previous model has no shape to sit on."
    min_x = min(b[0][0] for b in boxes) - 16
    max_x = max(b[1][0] for b in boxes) + 16
    min_z = min(b[0][2] for b in boxes) - 16
    max_z = max(b[1][2] for b in boxes) + 16
    max_y = max(b[1][1] for b in boxes) + 8
    for part in new_parts:
        conn = catalog_lookup(part.ldraw_part)
        if conn is None:
            return False, f"No shape for {part.ldraw_part}."
        box = _world_box(conn, part)
        cx = (box[0][0] + box[1][0]) / 2.0
        cz = (box[0][2] + box[1][2]) / 2.0
        if cx < min_x or cx > max_x or cz < min_z or cz > max_z or box[0][1] > max_y:
            return False, "A new piece does not sit on the plate or the earlier model."
    return True, "New pieces sit on the earlier model."


def _check_facing_against_picture(
    picture: Image.Image,
    placed: list[PlacedPart],
    previous_parts: list[PlacedPart],
    yaw: int,
) -> tuple[bool, str]:
    book = _picture_layout(picture)
    model = _model_layout(previous_parts, placed, yaw)
    if book is None:
        return False, "The booklet picture does not show where the new piece sits or which way it faces."
    if model is None:
        return False, "The model layout could not be read."
    score = _layout_agreement(book, model)
    if score < 0.55:
        return False, (
            f"The new piece facing or position does not match the booklet "
            f"(layout {score:.2f})."
        )
    return True, f"New piece position and facing match the booklet (layout {score:.2f})."


def _check_picture_color(picture, placed, renderer, yaw: int) -> tuple[bool, str]:
    render = renderer.render_parts(placed, size=180, yaw_turns=yaw)
    if render is None:
        return False, "The model could not be rendered for a colour check."
    scored = score_against_picture(picture, render)
    if scored.color < 0.45:
        return False, f"The model colour does not match the booklet ({scored.color:.2f})."
    return True, f"Colour matches the booklet ({scored.color:.2f})."


def _picture_layout(picture: Image.Image) -> dict | None:
    arr = np.asarray(picture.convert("RGB"))
    plate = _plate_mask(arr)
    if int(plate.sum()) < 40:
        # First-step pictures are only the plate; later pictures still have it.
        fg = _fg_mask(arr)
        if int(fg.sum()) < 40:
            return None
        plate = fg
    new = _new_piece_mask(arr, plate)
    pc = _centroid(plate)
    if pc is None:
        return None
    span = _span(plate)
    result = {"plate": pc, "span": span, "new": None, "new_span": None}
    nc = _centroid(new) if new is not None and int(new.sum()) >= 25 else None
    if nc is not None:
        result["new"] = ((nc[0] - pc[0]) / span, (nc[1] - pc[1]) / span)
        result["new_span"] = _span(new) / span
        result["new_aspect"] = _aspect(new)
    return result


def _model_layout(
    previous_parts: list[PlacedPart],
    placed: list[PlacedPart],
    yaw: int,
) -> dict | None:
    if not previous_parts:
        return None
    prev_proj = [_project((p.x, p.y, p.z), yaw) for p in previous_parts]
    pc = (
        sum(p[0] for p in prev_proj) / len(prev_proj),
        sum(p[1] for p in prev_proj) / len(prev_proj),
    )
    # Plate span from projected corners of the first previous part.
    base = previous_parts[0]
    corners = [
        _project((base.x + dx, base.y, base.z + dz), yaw)
        for dx, dz in ((-40, -40), (-40, 40), (40, -40), (40, 40))
    ]
    span = max(
        max(c[0] for c in corners) - min(c[0] for c in corners),
        max(c[1] for c in corners) - min(c[1] for c in corners),
        1.0,
    )
    prev_keys = {
        (p.ldraw_part, round(p.x, 1), round(p.y, 1), round(p.z, 1)) for p in previous_parts
    }
    new_parts = [
        p
        for p in placed
        if (p.ldraw_part, round(p.x, 1), round(p.y, 1), round(p.z, 1)) not in prev_keys
    ]
    result = {"plate": pc, "span": span, "new": None, "new_span": None}
    if new_parts:
        # Use the piece that sits on the plate, not a tall pole tip.
        sitters = sorted(new_parts, key=lambda p: p.y, reverse=True)
        focus = sitters[0]
        npj = _project((focus.x, focus.y, focus.z), yaw)
        result["new"] = ((npj[0] - pc[0]) / span, (npj[1] - pc[1]) / span)
        # Facing: long axis of a rectangle, from the pose.
        result["new_axis"] = _part_long_axis_image(focus, yaw)
    return result


def _layout_agreement(book: dict, model: dict) -> float:
    if book.get("new") is None and model.get("new") is None:
        return 1.0
    if book.get("new") is None or model.get("new") is None:
        return 0.0
    bx, by = book["new"]
    mx, my = model["new"]
    dist = math.hypot(bx - mx, by - my)
    pos = max(0.0, 1.0 - dist / 0.85)
    # Same side of the plate: signs of the offset should agree when the
    # booklet offset is large enough to read.
    side = 1.0
    if abs(bx) > 0.12 and abs(mx) > 0.05 and (bx > 0) != (mx > 0):
        side *= 0.25
    if abs(by) > 0.12 and abs(my) > 0.05 and (by > 0) != (my > 0):
        side *= 0.25
    face = 1.0
    book_aspect = book.get("new_aspect")
    model_axis = model.get("new_axis")
    if book_aspect is not None and model_axis is not None and book_aspect > 1.25:
        # A long tile lying left-right looks wide; front-back looks taller.
        book_wide = book_aspect >= 1.0
        model_wide = abs(model_axis[0]) >= abs(model_axis[1])
        if book_wide != model_wide:
            face = 0.2
    return max(0.0, min(1.0, 0.7 * pos * side + 0.3 * face))


def _part_long_axis_image(part: PlacedPart, yaw: int) -> tuple[float, float]:
    # Local X of the part, projected.
    axis = _rotate_pose(part, (20.0, 0.0, 0.0))
    origin = _project((part.x, part.y, part.z), yaw)
    tip = _project((part.x + axis[0], part.y + axis[1], part.z + axis[2]), yaw)
    return (tip[0] - origin[0], tip[1] - origin[1])


def _plate_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    fg = _fg_mask(arr)
    return fg & (green > red + 18) & (green > blue + 8) & (green > 70)


def _new_piece_mask(arr: np.ndarray, plate: np.ndarray) -> np.ndarray | None:
    fg = _fg_mask(arr)
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    gray = (
        fg
        & ~plate
        & (np.abs(red - green) < 28)
        & (np.abs(green - blue) < 28)
        & (red >= 55)
        & (red <= 210)
    )
    black = fg & ~plate & (red < 55) & (green < 55) & (blue < 55)
    # Prefer the piece sitting on the plate: gray tiles / hinge plates.
    if int(gray.sum()) >= 25:
        return _keep_near_plate(gray, plate)
    if int(black.sum()) >= 25:
        return _keep_near_plate(black, plate)
    other = fg & ~plate
    if int(other.sum()) >= 25:
        return _keep_near_plate(other, plate)
    return None


def _keep_near_plate(mask: np.ndarray, plate: np.ndarray) -> np.ndarray:
    pc = _centroid(plate)
    if pc is None:
        return mask
    # Drop page numbers and distant callouts: keep blobs near the plate.
    height, width = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    keep = np.zeros_like(mask, dtype=bool)
    span = _span(plate)
    for y in range(height):
        for x in range(width):
            if seen[y, x] or not mask[y, x]:
                continue
            stack = [(x, y)]
            seen[y, x] = True
            cells = []
            while stack:
                cx, cy = stack.pop()
                cells.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if nx < 0 or ny < 0 or nx >= width or ny >= height:
                        continue
                    if seen[ny, nx] or not mask[ny, nx]:
                        continue
                    seen[ny, nx] = True
                    stack.append((nx, ny))
            if len(cells) < 20:
                continue
            cx = sum(p[0] for p in cells) / len(cells)
            cy = sum(p[1] for p in cells) / len(cells)
            if math.hypot(cx - pc[0], cy - pc[1]) <= span * 1.6:
                for px, py in cells:
                    keep[py, px] = True
    return keep


def _fg_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    white = (red >= 245) & (green >= 245) & (blue >= 245)
    pale = (red >= 165) & (green >= 200) & (blue >= 220) & (blue > red + 15) & (green > red)
    red_arrow = (red > 150) & (red > green + 50) & (red > blue + 50)
    return ~(white | pale | red_arrow)


def _centroid(mask: np.ndarray) -> tuple[float, float] | None:
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return None
    return float(xs.mean()), float(ys.mean())


def _span(mask: np.ndarray) -> float:
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return 1.0
    return float(max(xs.max() - xs.min() + 1, ys.max() - ys.min() + 1, 1))


def _aspect(mask: np.ndarray) -> float:
    ys, xs = np.where(mask)
    if len(xs) == 0:
        return 1.0
    w = float(xs.max() - xs.min() + 1)
    h = float(ys.max() - ys.min() + 1)
    return w / max(h, 1.0)


def _world_box(conn, part: PlacedPart):
    matrix = (
        part.a, part.b, part.c,
        part.d, part.e, part.f,
        part.g, part.h, part.i,
    )
    corners = []
    for x in (conn.min_xyz[0], conn.max_xyz[0]):
        for y in (conn.min_xyz[1], conn.max_xyz[1]):
            for z in (conn.min_xyz[2], conn.max_xyz[2]):
                corners.append(_apply(matrix, (part.x, part.y, part.z), (x, y, z)))
    xs = [c[0] for c in corners]
    ys = [c[1] for c in corners]
    zs = [c[2] for c in corners]
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def _model_origin(parts: list[PlacedPart]) -> tuple[float, float, float]:
    xs = [p.x for p in parts]
    ys = [p.y for p in parts]
    zs = [p.z for p in parts]
    return (sum(xs) / len(xs), min(ys), sum(zs) / len(zs))


def _project(point: tuple[float, float, float], yaw: int) -> tuple[float, float]:
    x, y, z = _yaw_point(point, yaw)
    yy = -y
    px = (x - z) * math.cos(_CAM_ANG)
    py = yy + (x + z) * math.sin(_CAM_ANG) * 0.5
    return px, py


def _yaw_point(point: tuple[float, float, float], yaw: int) -> tuple[float, float, float]:
    x, y, z = point
    t = yaw % 4
    if t == 1:
        return (z, y, -x)
    if t == 2:
        return (-x, y, -z)
    if t == 3:
        return (-z, y, x)
    return (x, y, z)


def _rotate_pose(part: PlacedPart, local: tuple[float, float, float]) -> tuple[float, float, float]:
    return _apply(
        (part.a, part.b, part.c, part.d, part.e, part.f, part.g, part.h, part.i),
        (0.0, 0.0, 0.0),
        local,
    )


def _apply(matrix, origin, point):
    x, y, z = point
    return (
        matrix[0] * x + matrix[1] * y + matrix[2] * z + origin[0],
        matrix[3] * x + matrix[4] * y + matrix[5] * z + origin[1],
        matrix[6] * x + matrix[7] * y + matrix[8] * z + origin[2],
    )


def _norm_part(name: str, color: int) -> tuple[str, int]:
    part = name if name.endswith(".dat") else f"{name}.dat"
    return part.lower(), int(color)
