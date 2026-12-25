"""Tiny software renderer for LDraw parts (isometric, Pillow only).

This is enough to compare a booklet callout with inventory candidates.
It is not a full LDraw viewer: no BFC culling, no stud logos, no lighting
beyond a simple shade by face direction.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from pathlib import Path

from PIL import Image, ImageDraw


@dataclass
class _Tri:
    pts: list[tuple[float, float, float]]
    color: int


def find_ldraw_root() -> Path | None:
    env = os.environ.get("LDRAWDIR") or os.environ.get("LDRAW_LIBRARY")
    candidates: list[Path] = []
    if env:
        candidates.append(Path(env))
    home = Path.home()
    candidates.extend(
        [
            home / ".cache" / "brick-instruction-builder" / "ldraw",
            Path("/tmp/ldraw-lib/ldraw"),
            Path("/usr/share/ldraw"),
            home / "ldraw",
        ]
    )
    for path in candidates:
        if (path / "parts").is_dir() and (path / "p").is_dir():
            return path
        nested = path / "ldraw"
        if (nested / "parts").is_dir() and (nested / "p").is_dir():
            return nested
    return None


def load_ldconfig_colors(root: Path) -> dict[int, tuple[int, int, int]]:
    colors: dict[int, tuple[int, int, int]] = {16: (180, 180, 180)}
    cfg = root / "LDConfig.ldr"
    if not cfg.is_file():
        return colors
    for line in cfg.read_text(encoding="utf-8", errors="replace").splitlines():
        if "!COLOUR" not in line or "CODE" not in line or "VALUE" not in line:
            continue
        try:
            code = int(line.split("CODE", 1)[1].split()[0])
            value = line.split("VALUE", 1)[1].split()[0]
            if value.startswith("#") and len(value) >= 7:
                rgb = tuple(int(value[i : i + 2], 16) for i in (1, 3, 5))
                colors[code] = rgb  # type: ignore[assignment]
        except (IndexError, ValueError):
            continue
    return colors


class LDrawRenderer:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.colors = load_ldconfig_colors(root)
        self._file_cache: dict[str, Path | None] = {}
        self._tri_cache: dict[tuple[str, int], list[_Tri]] = {}

    def render_parts(
        self,
        parts: list,
        *,
        size: int = 256,
        yaw_turns: int = 0,
    ) -> Image.Image | None:
        """Render placed parts from the same isometric-style camera as part thumbs."""
        tris: list[_Tri] = []
        yaw = _yaw_matrix(yaw_turns)
        for part in parts:
            name = part.ldraw_part if str(part.ldraw_part).endswith(".dat") else f"{part.ldraw_part}.dat"
            local = self._triangles(name, int(part.ldraw_color))
            if not local:
                continue
            pose_m = (
                part.a, part.b, part.c,
                part.d, part.e, part.f,
                part.g, part.h, part.i,
            )
            origin = (float(part.x), float(part.y), float(part.z))
            for tri in local:
                world = [_apply(pose_m, origin, p) for p in tri.pts]
                spun = [_apply(yaw, (0.0, 0.0, 0.0), p) for p in world]
                tris.append(_Tri(spun, tri.color))
        if not tris:
            return None
        rgba = _rasterize(tris, self.colors, size=size)
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(bg, rgba).convert("RGB")

    def render_part(
        self,
        part_file: str,
        color: int,
        *,
        size: int = 128,
        fallback: str = "",
    ) -> Image.Image | None:
        name = part_file if part_file.endswith(".dat") else f"{part_file}.dat"
        tris = self._triangles(name, color)
        if not tris and fallback:
            fb = fallback if fallback.endswith(".dat") else f"{fallback}.dat"
            tris = self._triangles(fb, color)
        if not tris:
            return None
        rgba = _rasterize(tris, self.colors, size=size)
        bg = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
        return Image.alpha_composite(bg, rgba).convert("RGB")

    def _triangles(self, filename: str, color: int) -> list[_Tri]:
        key = (filename.lower(), color)
        if key in self._tri_cache:
            return self._tri_cache[key]
        path = self._resolve(filename)
        if path is None:
            self._tri_cache[key] = []
            return []
        tris: list[_Tri] = []
        self._walk(
            path,
            color=color,
            matrix=(1, 0, 0, 0, 1, 0, 0, 0, 1),
            origin=(0.0, 0.0, 0.0),
            out=tris,
            depth=0,
        )
        self._tri_cache[key] = tris
        return tris

    def _walk(
        self,
        path: Path,
        *,
        color: int,
        matrix: tuple[float, ...],
        origin: tuple[float, float, float],
        out: list[_Tri],
        depth: int,
    ) -> None:
        if depth > 24:
            return
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        for raw in lines:
            line = raw.strip()
            if not line or line.startswith("0"):
                continue
            parts = line.split()
            kind = parts[0]
            if kind == "1" and len(parts) >= 15:
                try:
                    sub_color = int(parts[1])
                    x, y, z = (float(parts[2]), float(parts[3]), float(parts[4]))
                    sub_m = tuple(float(v) for v in parts[5:14])
                    sub_file = parts[14]
                except ValueError:
                    continue
                child = self._resolve(sub_file)
                if child is None:
                    continue
                world_origin = _apply(matrix, origin, (x, y, z))
                world_m = _mul(matrix, sub_m)
                use_color = color if sub_color == 16 else sub_color
                self._walk(
                    child,
                    color=use_color,
                    matrix=world_m,
                    origin=world_origin,
                    out=out,
                    depth=depth + 1,
                )
            elif kind == "3" and len(parts) >= 11:
                pts = _read_pts(parts, 3)
                if pts:
                    use = color if parts[1] == "16" else _safe_int(parts[1], color)
                    out.append(_Tri([_apply(matrix, origin, p) for p in pts], use))
            elif kind == "4" and len(parts) >= 14:
                pts = _read_pts(parts, 4)
                if pts:
                    use = color if parts[1] == "16" else _safe_int(parts[1], color)
                    world = [_apply(matrix, origin, p) for p in pts]
                    out.append(_Tri([world[0], world[1], world[2]], use))
                    out.append(_Tri([world[0], world[2], world[3]], use))

    def _resolve(self, name: str) -> Path | None:
        key = name.replace("\\", "/").lower()
        if key in self._file_cache:
            return self._file_cache[key]
        rel = name.replace("\\", "/")
        search = [
            self.root / rel,
            self.root / "parts" / rel,
            self.root / "p" / rel,
            self.root / "parts" / "s" / Path(rel).name,
            self.root / "p" / "48" / Path(rel).name,
            self.root / "unofficial" / "parts" / Path(rel).name,
            self.root / "unofficial" / "p" / Path(rel).name,
        ]
        found = next((p for p in search if p.is_file()), None)
        if found is None:
            # Case-insensitive fallback for odd references.
            target = Path(rel).name.lower()
            for folder in (self.root / "parts", self.root / "p", self.root / "parts" / "s"):
                if not folder.is_dir():
                    continue
                for child in folder.iterdir():
                    if child.name.lower() == target:
                        found = child
                        break
                if found:
                    break
        self._file_cache[key] = found
        return found


def _read_pts(parts: list[str], n: int) -> list[tuple[float, float, float]] | None:
    try:
        nums = [float(v) for v in parts[2 : 2 + n * 3]]
    except ValueError:
        return None
    if len(nums) != n * 3:
        return None
    return [(nums[i], nums[i + 1], nums[i + 2]) for i in range(0, len(nums), 3)]


def _safe_int(raw: str, default: int) -> int:
    try:
        return int(raw)
    except ValueError:
        return default


def _mul(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
    # 3x3 row-major multiply. LDraw stores a b c / d e f / g h i.
    out = []
    for r in range(3):
        for c in range(3):
            out.append(
                a[r * 3 + 0] * b[0 * 3 + c]
                + a[r * 3 + 1] * b[1 * 3 + c]
                + a[r * 3 + 2] * b[2 * 3 + c]
            )
    return tuple(out)


def _apply(
    matrix: tuple[float, ...],
    origin: tuple[float, float, float],
    point: tuple[float, float, float],
) -> tuple[float, float, float]:
    x, y, z = point
    nx = matrix[0] * x + matrix[1] * y + matrix[2] * z + origin[0]
    ny = matrix[3] * x + matrix[4] * y + matrix[5] * z + origin[1]
    nz = matrix[6] * x + matrix[7] * y + matrix[8] * z + origin[2]
    return nx, ny, nz


def _rasterize(
    tris: list[_Tri],
    colors: dict[int, tuple[int, int, int]],
    *,
    size: int,
) -> Image.Image:
    # Isometric-ish view similar to booklet camera: look from +X+Y-Z.
    ang = math.radians(30)
    cam: list[tuple[float, float, float]] = []
    for tri in tris:
        for x, y, z in tri.pts:
            # LDraw Y is down; flip so models sit upright.
            yy = -y
            px = (x - z) * math.cos(ang)
            py = yy + (x + z) * math.sin(ang) * 0.5
            depth = x + z + yy
            cam.append((px, py, depth))

    xs = [p[0] for p in cam]
    ys = [p[1] for p in cam]
    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    span = max(maxx - minx, maxy - miny, 1.0)
    pad = 8
    scale = (size - 2 * pad) / span

    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    faces: list[tuple[float, list[tuple[float, float]], tuple[int, int, int]]] = []
    i = 0
    for tri in tris:
        pts = cam[i : i + 3]
        i += 3
        depth = sum(p[2] for p in pts) / 3.0
        poly = []
        for px, py, _d in pts:
            sx = pad + (px - minx) * scale
            sy = size - (pad + (py - miny) * scale)
            poly.append((sx, sy))
        base = colors.get(tri.color, (160, 160, 160))
        shade = _shade(tri.pts, base)
        faces.append((depth, poly, shade))

    faces.sort(key=lambda f: f[0])
    for _d, poly, shade in faces:
        draw.polygon(poly, fill=shade + (255,))
    return img


def _yaw_matrix(turns: int) -> tuple[float, ...]:
    t = turns % 4
    if t == 1:
        return (0, 0, 1, 0, 1, 0, -1, 0, 0)
    if t == 2:
        return (-1, 0, 0, 0, 1, 0, 0, 0, -1)
    if t == 3:
        return (0, 0, -1, 0, 1, 0, 1, 0, 0)
    return (1, 0, 0, 0, 1, 0, 0, 0, 1)


def _shade(
    pts: list[tuple[float, float, float]],
    base: tuple[int, int, int],
) -> tuple[int, int, int]:
    ax, ay, az = pts[0]
    bx, by, bz = pts[1]
    cx, cy, cz = pts[2]
    ux, uy, uz = bx - ax, by - ay, bz - az
    vx, vy, vz = cx - ax, cy - ay, cz - az
    nx = uy * vz - uz * vy
    ny = uz * vx - ux * vz
    nz = ux * vy - uy * vx
    length = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    ndot = abs(ny) / length
    factor = 0.55 + 0.45 * ndot
    return tuple(max(0, min(255, int(c * factor))) for c in base)  # type: ignore[return-value]
