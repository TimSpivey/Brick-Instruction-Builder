"""Decide model orientation from a booklet step picture.

The first piece of a small build is not dropped in a guessed pose. Vision
looks at that step's picture first. Studs generally face up. In the axes
Tim marked on the traffic-light plate, that up direction is Z+.

LDraw files still use LDraw's own Y axis (Y points down). Studs facing Z+
in the checked model means the studded face is the top face: LDraw -Y.

If the picture does not make orientation clear, this module says so and
placement must stop.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from PIL import Image


# Tim's sketch: studs up is Z+. The plate lies in the X/Y plane.
DEFAULT_STUD_AXIS = "Z+"


@dataclass
class OrientationDecision:
    clear: bool
    stud_axis: str
    axes: dict[str, str]
    evidence: list[str] = field(default_factory=list)
    stud_count: int = 0
    reason: str = ""

    def as_dict(self) -> dict:
        return {
            "clear": self.clear,
            "stud_axis": self.stud_axis,
            "axes": self.axes,
            "evidence": self.evidence,
            "stud_count": self.stud_count,
            "reason": self.reason,
            "ldraw_mapping": {
                "Z+": "LDraw -Y (studs point up out of the plate)",
                "X": "LDraw X (along one plate edge)",
                "Y": "LDraw Z (along the other plate edge)",
            },
        }


def decide_orientation(picture: Image.Image | None) -> OrientationDecision:
    """Read facing from the booklet picture. Default is studs up, Z+."""
    axes = {
        "studs": DEFAULT_STUD_AXIS,
        "X": "along one plate edge",
        "Y": "along the other plate edge",
        "Z": "up, out of the studs",
    }
    if picture is None:
        return OrientationDecision(
            False,
            "",
            axes,
            reason="No booklet picture, so orientation cannot be read.",
        )

    rgb = picture.convert("RGB")
    arr = np.asarray(rgb)
    mask = _model_mask(arr)
    if int(mask.sum()) < 80:
        return OrientationDecision(
            False,
            "",
            axes,
            reason="The step picture does not show a clear piece, so orientation cannot be read.",
        )

    studs = find_stud_tops(rgb, mask)
    ys, xs = np.where(mask)
    width = int(xs.max() - xs.min() + 1)
    height = int(ys.max() - ys.min() + 1)
    evidence = [
        f"The booklet drawing is {width} by {height} pixels.",
        f"Found {len(studs)} stud tops on the visible face.",
    ]

    if len(studs) >= 8 and _studs_on_top_face(studs, mask):
        evidence.append(
            "The studs sit on the upper face of a plate lying flat, "
            "so the studs face up."
        )
        evidence.append("Chosen axes: studs Z+, plate in the X/Y plane.")
        return OrientationDecision(
            True,
            DEFAULT_STUD_AXIS,
            axes,
            evidence=evidence,
            stud_count=len(studs),
            reason="Studs face up (Z+), read from the booklet picture.",
        )

    if len(studs) >= 4 and _studs_on_side_face(studs, mask):
        return OrientationDecision(
            False,
            "",
            axes,
            evidence=evidence,
            stud_count=len(studs),
            reason=(
                "The picture shows studs on a side face, not clearly facing up. "
                "Orientation is not clear, so placement stops."
            ),
        )

    return OrientationDecision(
        False,
        "",
        axes,
        evidence=evidence,
        stud_count=len(studs),
        reason=(
            "The booklet picture does not make orientation clear. "
            "Studs facing up could not be confirmed, so placement stops."
        ),
    )


def find_stud_tops(
    picture: Image.Image,
    mask: np.ndarray | None = None,
) -> list[tuple[float, float]]:
    """Return stud-top centres visible in a booklet drawing."""
    rgb = picture.convert("RGB")
    arr = np.asarray(rgb).astype(np.float32)
    if mask is None:
        mask = _model_mask(arr.astype(np.uint8))
    if not mask.any():
        return []
    green = arr[:, :, 1]
    red = arr[:, :, 0]
    blue = arr[:, :, 2]
    ys, xs = np.where(mask)
    y0, y1 = int(ys.min()), int(ys.max())
    x0, x1 = int(xs.min()), int(xs.max())
    width = max(1, x1 - x0 + 1)
    rad = max(2, int(round(width / 50.0)))
    min_d = max(7.0, width / 16.0)
    height, img_w = green.shape
    candidates: list[tuple[float, float, float]] = []
    # Stud tops are bright disks with a darker rim, sitting on the top face.
    top_limit = y0 + 0.72 * max(1, y1 - y0)
    for y in range(max(rad + 2, y0), min(height - rad - 2, y1 + 1)):
        if y > top_limit:
            continue
        for x in range(max(rad + 2, x0), min(img_w - rad - 2, x1 + 1)):
            if not mask[y, x]:
                continue
            patch = green[y - rad : y + rad + 1, x - rad : x + rad + 1]
            if green[y, x] + 0.5 < float(patch.max()):
                continue
            if green[y, x] < 130:
                continue
            if green[y, x] < red[y, x] + 8 or green[y, x] < blue[y, x]:
                # Keep gray and black studs too, if they are locally bright.
                if not (abs(int(red[y, x]) - int(green[y, x])) < 28 and green[y, x] >= 90):
                    continue
            ring = []
            r2 = rad + 2
            for dy in range(-r2, r2 + 1):
                for dx in range(-r2, r2 + 1):
                    d2 = dx * dx + dy * dy
                    if rad * rad <= d2 <= r2 * r2:
                        ring.append(float(green[y + dy, x + dx]))
            if not ring:
                continue
            contrast = float(green[y, x] - (sum(ring) / len(ring)))
            if contrast < 12.0:
                continue
            candidates.append((contrast, float(x), float(y)))
    candidates.sort(reverse=True)
    kept: list[tuple[float, float]] = []
    for _contrast, x, y in candidates:
        if all((x - kx) ** 2 + (y - ky) ** 2 >= min_d ** 2 for kx, ky in kept):
            kept.append((x, y))
    return kept


def studs_face_up_in_model(parts: list, catalog_lookup) -> tuple[bool, str]:
    """True when studded plates sit with the studs facing up (Z+).

    LDraw Y points down. A plate placed identity has its studs on the top
    face (smaller Y) and its body toward +Y. A flip turns that over.
    The stored stud-axis sign is not used: LDraw stud primitives are often
    mirrored, so the pose of the plate is the reliable facing.
    """
    if not parts:
        return False, "No parts in the model."
    checked = 0
    for part in parts:
        conn = catalog_lookup(part.ldraw_part)
        if conn is None or not conn.upright_males:
            continue
        # Local +Y of an unturned plate points down in LDraw. Studs sit on
        # the opposite face. After a pose, that local +Y must still point
        # down (world +Y) so the studs still face up / Z+.
        local_down = _rotate(
            (
                part.a, part.b, part.c,
                part.d, part.e, part.f,
                part.g, part.h, part.i,
            ),
            (0.0, 1.0, 0.0),
        )
        if local_down[1] < 0.7:
            return False, (
                f"{part.ldraw_part} is not sitting studs-up "
                f"(plate down-axis {tuple(round(v, 2) for v in local_down)})."
            )
        checked += 1
    if checked == 0:
        return False, "The model has no studded plate to confirm Z+ facing."
    return True, f"{checked} studded piece(s) sit with studs facing up (Z+)."


def _studs_on_top_face(studs: list[tuple[float, float]], mask: np.ndarray) -> bool:
    ys, _xs = np.where(mask)
    y0, y1 = float(ys.min()), float(ys.max())
    span = max(1.0, y1 - y0)
    on_top = sum(1 for _x, y in studs if y <= y0 + 0.70 * span)
    return on_top >= max(8, int(0.7 * len(studs)))


def _studs_on_side_face(studs: list[tuple[float, float]], mask: np.ndarray) -> bool:
    ys, _xs = np.where(mask)
    y0, y1 = float(ys.min()), float(ys.max())
    span = max(1.0, y1 - y0)
    on_side = sum(1 for _x, y in studs if y > y0 + 0.55 * span)
    return on_side >= 4


def _model_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    white = (red >= 245) & (green >= 245) & (blue >= 245)
    pale = (red >= 165) & (green >= 200) & (blue >= 220) & (blue > red + 15) & (green > red)
    red_arrow = (red > 150) & (red > green + 50) & (red > blue + 50)
    fg = ~(white | pale | red_arrow)
    # Drop tiny marks such as leftover step digits.
    return _keep_large(fg, min_area=60)


def _keep_large(mask: np.ndarray, *, min_area: int) -> np.ndarray:
    height, width = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    out = np.zeros_like(mask, dtype=bool)
    for y in range(height):
        for x in range(width):
            if seen[y, x] or not mask[y, x]:
                continue
            stack = [(x, y)]
            seen[y, x] = True
            cells: list[tuple[int, int]] = []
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
            if len(cells) >= min_area:
                for cx, cy in cells:
                    out[cy, cx] = True
    return out


def _rotate(matrix: tuple[float, ...], direction: tuple[float, float, float]) -> tuple[float, float, float]:
    x, y, z = direction
    return (
        matrix[0] * x + matrix[1] * y + matrix[2] * z,
        matrix[3] * x + matrix[4] * y + matrix[5] * z,
        matrix[6] * x + matrix[7] * y + matrix[8] * z,
    )
