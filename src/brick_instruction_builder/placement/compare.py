"""Compare a booklet step picture with a render of the proposed fit.

The score is a picture check, not a source of coordinates. A weak or tied
score means the step stops for review.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from PIL import Image, ImageOps


MATCH_MIN = 0.48
GAP_MIN = 0.010
COLOR_MIN = 0.45
IOU_MIN = 0.36
# Booklet steps often draw the new piece floating above the model. The
# snapped render is shorter, so the outline match is allowed to be looser.
MATCH_MIN_EXPLODED = 0.40
IOU_MIN_EXPLODED = 0.25


@dataclass
class PictureScore:
    score: float
    yaw_turns: int
    iou: float
    color: float
    aspect: float
    exploded: bool = False


def score_against_picture(
    picture: Image.Image,
    render: Image.Image,
) -> PictureScore:
    # Caller already chose a yaw; this compares one pair.
    iou, color, aspect, exploded = _pair_scores(picture, render)
    # Color catches a gray tile proposed for a green plate. Silhouette still
    # has to look like the same kind of drawing.
    score = 0.40 * iou + 0.20 * aspect + 0.40 * color
    return PictureScore(score, 0, iou, color, aspect, exploded)


def best_yaw_score(
    picture: Image.Image,
    renders_by_yaw: dict[int, Image.Image],
) -> PictureScore:
    best = PictureScore(-1.0, 0, 0.0, 0.0, 0.0)
    for yaw, render in renders_by_yaw.items():
        iou, color, aspect, exploded = _pair_scores(picture, render)
        score = 0.40 * iou + 0.20 * aspect + 0.40 * color
        if score > best.score:
            best = PictureScore(score, yaw, iou, color, aspect, exploded)
    return best


def pictures_agree(
    best: PictureScore,
    runner_up: PictureScore | None,
    *,
    require_unique: bool = True,
) -> tuple[bool, str]:
    if best.color < COLOR_MIN:
        return False, (
            f"The proposed fit color does not match the step picture "
            f"({best.color:.2f})."
        )
    iou_min = IOU_MIN_EXPLODED if best.exploded else IOU_MIN
    match_min = MATCH_MIN_EXPLODED if best.exploded else MATCH_MIN
    if best.iou < iou_min:
        return False, (
            f"The proposed outline does not match the step picture "
            f"(iou {best.iou:.2f})."
        )
    if best.score < match_min:
        return False, (
            f"The proposed fit scored {best.score:.2f} against the step picture "
            f"(need {match_min:.2f})."
        )
    if (
        require_unique
        and runner_up is not None
        and (best.score - runner_up.score) < GAP_MIN
    ):
        return False, (
            f"Two fits looked too similar ({best.score:.2f} vs {runner_up.score:.2f})."
        )
    return True, f"Picture check {best.score:.2f}."


def load_assembly_picture(path) -> Image.Image | None:
    try:
        with Image.open(path) as im:
            return im.convert("RGB")
    except OSError:
        return None


def _pair_scores(
    picture: Image.Image, render: Image.Image
) -> tuple[float, float, float, bool]:
    exploded = _picture_blobs(picture) >= 2
    iou = _mask_iou(picture, render, exploded=exploded)
    color = _mean_color_score(picture, render)
    _a, aspect_a = _normalized(picture, exploded=exploded)
    _b, aspect_b = _normalized(render)
    aspect = 1.0 - min(
        1.0,
        abs(math.log(max(aspect_a, 1e-3)) - math.log(max(aspect_b, 1e-3))) / 1.2,
    )
    return iou, color, aspect, exploded


def _mask_iou(picture: Image.Image, render: Image.Image, *, exploded: bool = False) -> float:
    a, _ = _normalized(picture, exploded=exploded)
    b, _ = _normalized(render)
    pa = np.asarray(a, dtype=np.int16)
    pb = np.asarray(b, dtype=np.int16)
    ma = pa < 245
    mb = pb < 245
    inter = np.logical_and(ma, mb).sum()
    union = np.logical_or(ma, mb).sum() or 1
    return float(inter) / float(union)


def _mean_fg(image: Image.Image) -> np.ndarray | None:
    arr = np.asarray(image.convert("RGB"))
    mask = _largest_mask(~_background_mask(arr))
    pix = arr[mask]
    if len(pix) == 0:
        return None
    return pix.mean(axis=0)


def _mean_color_score(picture: Image.Image, render: Image.Image) -> float:
    mp = _mean_fg(picture)
    mr = _mean_fg(render)
    if mp is None or mr is None:
        return 0.0
    # Lift shaded LDraw paint so it can meet booklet lighting.
    peak_r = float(mr.max()) or 1.0
    peak_p = float(mp.max()) or 1.0
    mr = mr * (peak_p / peak_r)
    dist = float(np.linalg.norm(mp - mr))
    return max(0.0, 1.0 - dist / 170.0)


def _normalized(image: Image.Image, *, exploded: bool = False) -> tuple[Image.Image, float]:
    rgb = image.convert("RGB")
    arr = np.asarray(rgb)
    mask = ~_background_mask(arr)
    if exploded:
        mask = _model_mask(arr)
    else:
        mask = _largest_mask(mask)
    if mask.any():
        ys, xs = np.where(mask)
        rgb = rgb.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))
        keep = mask[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1]
        painted = np.asarray(rgb).copy()
        painted[~keep] = 255
        rgb = Image.fromarray(painted)
    aspect = rgb.width / max(1, rgb.height)
    gray = ImageOps.grayscale(rgb)
    gray = ImageOps.autocontrast(gray)
    gray.thumbnail((112, 112), Image.Resampling.BILINEAR)
    canvas = Image.new("L", (112, 112), 255)
    canvas.paste(gray, ((112 - gray.width) // 2, (112 - gray.height) // 2))
    return canvas, aspect


def _largest_mask(mask: np.ndarray) -> np.ndarray:
    """Keep the model drawing; drop page numbers and stray marks."""
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    best = None
    best_area = 0
    for y in range(h):
        for x in range(w):
            if seen[y, x] or not mask[y, x]:
                continue
            stack = [(x, y)]
            seen[y, x] = True
            cells = []
            while stack:
                cx, cy = stack.pop()
                cells.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if nx < 0 or ny < 0 or nx >= w or ny >= h:
                        continue
                    if seen[ny, nx] or not mask[ny, nx]:
                        continue
                    seen[ny, nx] = True
                    stack.append((nx, ny))
            if len(cells) > best_area:
                best_area = len(cells)
                best = cells
    out = np.zeros_like(mask, dtype=bool)
    if best and best_area >= 20:
        for x, y in best:
            out[y, x] = True
    return out


def _hist_similarity(a: Image.Image, b: Image.Image) -> float:
    def hist(image: Image.Image):
        arr_all = np.asarray(image.convert("RGB"), dtype=np.uint8)
        bg = _background_mask(arr_all)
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


def _background_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    white = (red >= 245) & (green >= 245) & (blue >= 245)
    pale = (red >= 165) & (green >= 200) & (blue >= 220) & (blue > red + 15) & (green > red)
    return white | pale


def _red_arrow_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    return (red > 150) & (red > green + 50) & (red > blue + 50)


_BLOB_CACHE: dict[int, int] = {}


def _picture_blobs(image: Image.Image) -> int:
    key = id(image)
    cached = _BLOB_CACHE.get(key)
    if cached is not None:
        return cached
    arr = np.asarray(image.convert("RGB"))
    mask = _model_mask(arr)
    count = _count_blobs(mask)
    if len(_BLOB_CACHE) > 64:
        _BLOB_CACHE.clear()
    _BLOB_CACHE[key] = count
    return count


def _model_mask(arr: np.ndarray) -> np.ndarray:
    """Keep the drawn bricks. Drop page rules, step numbers, and red arrows."""
    fg = ~(_background_mask(arr) | _red_arrow_mask(arr))
    out = np.zeros_like(fg, dtype=bool)
    for cells in _components(fg):
        xs = [c[0] for c in cells]
        ys = [c[1] for c in cells]
        width = max(xs) - min(xs) + 1
        height = max(ys) - min(ys) + 1
        if len(cells) < 700 or width <= 4 or height <= 4:
            continue
        for x, y in cells:
            out[y, x] = True
    return out


def _count_blobs(mask: np.ndarray) -> int:
    return len(_components(mask))


def _components(mask: np.ndarray) -> list[list[tuple[int, int]]]:
    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    found: list[list[tuple[int, int]]] = []
    for y in range(h):
        for x in range(w):
            if seen[y, x] or not mask[y, x]:
                continue
            stack = [(x, y)]
            seen[y, x] = True
            cells: list[tuple[int, int]] = []
            while stack:
                cx, cy = stack.pop()
                cells.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if nx < 0 or ny < 0 or nx >= w or ny >= h:
                        continue
                    if seen[ny, nx] or not mask[ny, nx]:
                        continue
                    seen[ny, nx] = True
                    stack.append((nx, ny))
            found.append(cells)
    return found
