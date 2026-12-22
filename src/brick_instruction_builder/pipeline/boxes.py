"""Find City-style callout boxes on a page picture (simple color blobs)."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass

from PIL import Image


@dataclass
class ColorBox:
    left: int
    top: int
    right: int
    bottom: int
    kind: str  # parts | sub_build | context
    area: int

    @property
    def width(self) -> int:
        return self.right - self.left

    @property
    def height(self) -> int:
        return self.bottom - self.top

    @property
    def cx(self) -> float:
        return (self.left + self.right) / 2.0

    @property
    def cy(self) -> float:
        return (self.top + self.bottom) / 2.0


# Sampled from official City booklet renders (page background is ~212,237,252).
_PARTS_BLUE = (178, 215, 243)
_SUB_YELLOW = (255, 245, 203)
_WHITE = (255, 255, 255)


def find_callout_boxes(image: Image.Image) -> list[ColorBox]:
    rgb = image.convert("RGB")
    boxes: list[ColorBox] = []
    boxes.extend(_components(rgb, _is_parts_blue, kind="parts", min_area=400, min_h=24))
    boxes.extend(_components(rgb, _is_sub_yellow, kind="sub_build", min_area=400, min_h=24))
    # White "already built this" pictures. Skip tiny specks and full-page washes.
    page_area = rgb.width * rgb.height
    for box in _components(rgb, _is_white, kind="context", min_area=1200, min_h=40):
        if box.area > page_area * 0.45:
            continue
        boxes.append(box)
    boxes.sort(key=lambda b: (b.top, b.left))
    return boxes


def find_vertical_divider(image: Image.Image) -> int | None:
    """Return x of a tall dark divider, if the page is split into two steps."""
    rgb = image.convert("RGB")
    w, h = rgb.size
    pix = rgb.load()
    best_x = None
    best_score = 0
    x0 = int(w * 0.35)
    x1 = int(w * 0.65)
    for x in range(x0, x1):
        dark = 0
        for y in range(int(h * 0.08), int(h * 0.92)):
            r, g, b = pix[x, y]
            if r < 50 and g < 50 and b < 50:
                dark += 1
        if dark > best_score:
            best_score = dark
            best_x = x
    if best_x is None:
        return None
    if best_score < h * 0.35:
        return None
    return best_x


def foreground_bbox(
    image: Image.Image,
    *,
    left: int,
    top: int,
    right: int,
    bottom: int,
    ignore_blue: bool = True,
) -> tuple[int, int, int, int] | None:
    """Tight box around drawn pixels inside a window."""
    rgb = image.convert("RGB")
    pix = rgb.load()
    minx, miny = right, bottom
    maxx, maxy = left, top
    found = False
    for y in range(max(0, top), min(rgb.height, bottom)):
        for x in range(max(0, left), min(rgb.width, right)):
            pixel = pix[x, y]
            if _is_background(pixel):
                continue
            if ignore_blue and _is_parts_blue(pixel):
                continue
            if _is_sub_yellow(pixel):
                continue
            found = True
            minx = min(minx, x)
            miny = min(miny, y)
            maxx = max(maxx, x)
            maxy = max(maxy, y)
    if not found:
        return None
    return (minx, miny, maxx + 1, maxy + 1)


def warning_band_top(image: Image.Image) -> int | None:
    """Top of a bottom warning box, if this page has one.

    The warning panel starts with a thin gray border. A road plate is a tall
    gray area, so a long gray run is ignored.
    """
    rgb = image.convert("RGB")
    w, h = rgb.size
    pix = rgb.load()
    xs = list(range(0, w, 3))
    samples = max(1, len(xs))
    y = int(h * 0.72)
    while y < h - 8:
        if _border_ratio(pix, xs, y, samples) < 0.40:
            y += 1
            continue
        start = y
        while y < h - 4 and _border_ratio(pix, xs, y, samples) >= 0.40:
            y += 1
        run = y - start
        if 1 <= run <= 6 and start > h * 0.75 and _looks_like_warning_text(pix, xs, y, h, samples):
            return max(8, start - 4)
    return None


def _looks_like_warning_text(pix, xs: list[int], y0: int, height: int, samples: int) -> bool:
    """True when thin dark text follows the border, not a gray road plate."""
    text_rows = 0
    plate_rows = 0
    for y in range(y0, min(height - 4, y0 + 36)):
        dark = 0
        plate = 0
        for x in xs:
            r, g, b = pix[x, y]
            if r < 70 and g < 70 and b < 70:
                dark += 1
            elif abs(r - g) < 18 and abs(g - b) < 18 and 70 <= r <= 160:
                plate += 1
        if plate / samples > 0.18:
            plate_rows += 1
        elif 0.03 <= dark / samples <= 0.70:
            text_rows += 1
    return text_rows >= 4 and plate_rows <= 2


def _border_ratio(pix, xs: list[int], y: int, samples: int) -> float:
    border = 0
    for x in xs:
        r, g, b = pix[x, y]
        wash = 190 <= r <= 225 and 220 <= g <= 245 and 240 <= b <= 255
        if wash or (r < 50 and g < 50 and b < 50):
            continue
        if abs(r - g) < 25 and abs(g - b) < 25 and 40 <= r <= 180:
            border += 1
    return border / samples


def content_bbox(
    image: Image.Image,
    *,
    left: int,
    top: int,
    right: int,
    bottom: int,
    ignore: list[tuple[int, int, int, int]] | None = None,
) -> tuple[int, int, int, int] | None:
    """Bounding box of non-background pixels inside a rectangle."""
    rgb = image.convert("RGB")
    pix = rgb.load()
    ignore = ignore or []
    minx, miny = right, bottom
    maxx, maxy = left, top
    found = False
    step = 2
    for y in range(max(0, top), min(rgb.height, bottom), step):
        for x in range(max(0, left), min(rgb.width, right), step):
            if any(ix0 <= x <= ix1 and iy0 <= y <= iy1 for ix0, iy0, ix1, iy1 in ignore):
                continue
            r, g, b = pix[x, y]
            if _is_background((r, g, b)):
                continue
            found = True
            minx = min(minx, x)
            miny = min(miny, y)
            maxx = max(maxx, x)
            maxy = max(maxy, y)
    if not found:
        return None
    pad = 8
    return (
        max(left, minx - pad),
        max(top, miny - pad),
        min(right, maxx + pad),
        min(bottom, maxy + pad),
    )


def _components(
    image: Image.Image,
    pred,
    *,
    kind: str,
    min_area: int,
    min_h: int,
) -> list[ColorBox]:
    w, h = image.size
    pix = image.load()
    seen = bytearray(w * h)
    boxes: list[ColorBox] = []
    for y in range(h):
        row = y * w
        for x in range(w):
            idx = row + x
            if seen[idx] or not pred(pix[x, y]):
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
                    if seen[nidx] or not pred(pix[nx, ny]):
                        continue
                    seen[nidx] = 1
                    q.append((nx, ny))
                    if nx < minx:
                        minx = nx
                    elif nx > maxx:
                        maxx = nx
                    if ny < miny:
                        miny = ny
                    elif ny > maxy:
                        maxy = ny
            height = maxy - miny + 1
            if area >= min_area and height >= min_h:
                boxes.append(
                    ColorBox(
                        left=minx,
                        top=miny,
                        right=maxx + 1,
                        bottom=maxy + 1,
                        kind=kind,
                        area=area,
                    )
                )
    return boxes


def _near(pixel: tuple[int, int, int], target: tuple[int, int, int], tol: int) -> bool:
    return (
        abs(pixel[0] - target[0]) <= tol
        and abs(pixel[1] - target[1]) <= tol
        and abs(pixel[2] - target[2]) <= tol
    )


def _is_parts_blue(pixel: tuple[int, int, int]) -> bool:
    return _near(pixel, _PARTS_BLUE, 20)


def _is_sub_yellow(pixel: tuple[int, int, int]) -> bool:
    return _near(pixel, _SUB_YELLOW, 22)


def _is_white(pixel: tuple[int, int, int]) -> bool:
    return pixel[0] >= 248 and pixel[1] >= 248 and pixel[2] >= 248


def _is_background(pixel: tuple[int, int, int]) -> bool:
    r, g, b = pixel
    # Pale City page wash, plus near-white.
    if r >= 245 and g >= 245 and b >= 245:
        return True
    if 190 <= r <= 225 and 220 <= g <= 245 and 240 <= b <= 255:
        return True
    return False
