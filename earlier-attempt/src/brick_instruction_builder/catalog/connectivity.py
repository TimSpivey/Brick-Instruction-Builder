"""Connection points for LEGO parts used in placement.

Reads studs, clips, bars, click hinges, and hollow studs from the LDraw
library when it is installed. A bundled 60304 snapshot is the fallback so
tests and first runs still have legal connection points without inventing
coordinates.

Pins, Technic axles, and minifigure parts stay unsupported.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from importlib import resources
from pathlib import Path

from brick_instruction_builder.catalog.ldraw_render import find_ldraw_root


STUD = 20.0  # LDU per stud
PLATE = 8.0
BRICK = 24.0

_MALE_NAMES = {
    "stud.dat",
    "stud2.dat",
    "stud2a.dat",
    "stud10.dat",
    "stud15.dat",
}
_FEMALE_NAMES = {
    "stud3.dat",
    "stud4.dat",
    "stud4a.dat",
    "stud4h.dat",
    "stud4f.dat",
    "stud4f4n.dat",
    "2-4stud4.dat",
    "stud4od.dat",
}
_UNSUPPORTED_HINTS = (
    "pin",
    "technic",
    "minifig",
)
_HOLLOW_STUD_NAMES = {"stud2.dat", "stud2a.dat", "stud3.dat"}
_BAR_CYLINDERS = {"4-4cyli.dat", "4-4cylo.dat", "4-4cylc.dat", "4-4cyls.dat"}


@dataclass(frozen=True)
class Connector:
    x: float
    y: float
    z: float
    kind: str  # male | female | clip | hinge | hollow | bar_hole
    axis: str = "y"  # y = upright stud; other = side
    ax: float = 0.0
    ay: float = 1.0
    az: float = 0.0

    @property
    def direction(self) -> tuple[float, float, float]:
        return (self.ax, self.ay, self.az)


@dataclass(frozen=True)
class Bar:
    x1: float
    y1: float
    z1: float
    x2: float
    y2: float
    z2: float

    @property
    def length(self) -> float:
        return math.dist((self.x1, self.y1, self.z1), (self.x2, self.y2, self.z2))

    def point_at(self, t: float) -> tuple[float, float, float]:
        return (
            self.x1 + (self.x2 - self.x1) * t,
            self.y1 + (self.y2 - self.y1) * t,
            self.z1 + (self.z2 - self.z1) * t,
        )

    @property
    def direction(self) -> tuple[float, float, float]:
        length = self.length or 1.0
        return (
            (self.x2 - self.x1) / length,
            (self.y2 - self.y1) / length,
            (self.z2 - self.z1) / length,
        )


@dataclass
class PartConnectivity:
    ldraw_part: str
    title: str = ""
    males: list[Connector] = field(default_factory=list)
    females: list[Connector] = field(default_factory=list)
    clips: list[Connector] = field(default_factory=list)
    hinges: list[Connector] = field(default_factory=list)
    bars: list[Bar] = field(default_factory=list)
    hollows: list[Connector] = field(default_factory=list)
    bar_holes: list[Connector] = field(default_factory=list)
    min_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0)
    max_xyz: tuple[float, float, float] = (0.0, 0.0, 0.0)
    unsupported_reason: str = ""
    source: str = ""

    @property
    def stud_placeable(self) -> bool:
        return not self.unsupported_reason and bool(self.males or self.females)

    @property
    def sits_on_studs(self) -> bool:
        return not self.unsupported_reason and bool(self.females)

    @property
    def receives_studs(self) -> bool:
        return any(m.axis == "y" for m in self.males)

    @property
    def clip_joined(self) -> bool:
        return "cutout" in self.title.lower()

    @property
    def road_piece(self) -> bool:
        if self.clip_joined:
            return True
        title = self.title.lower()
        wide = (self.max_xyz[0] - self.min_xyz[0]) >= 80 or (self.max_xyz[2] - self.min_xyz[2]) >= 80
        return wide and "without studs" in title and self.height <= 20

    @property
    def height(self) -> float:
        return max(0.0, self.max_xyz[1] - self.min_xyz[1])

    @property
    def upright_males(self) -> list[Connector]:
        return [m for m in self.males if m.axis == "y"]

    @property
    def has_special_connect(self) -> bool:
        return bool(self.clips or self.hinges or self.bars or self.hollows or self.bar_holes)


class ConnectivityCatalog:
    def __init__(self, parts: dict[str, PartConnectivity], *, source: str) -> None:
        self.parts = {k.lower(): v for k, v in parts.items()}
        self.source = source

    def get(self, ldraw_part: str, fallback: str = "") -> PartConnectivity | None:
        key = _norm(ldraw_part)
        found = self.parts.get(key)
        if found is not None:
            return found
        if fallback:
            return self.parts.get(_norm(fallback))
        # Printed molds often share studs with the plain part.
        plain = key.replace(".dat", "")
        if "p" in plain:
            base = plain.split("p", 1)[0] + ".dat"
            return self.parts.get(base)
        return None


def load_connectivity(
    *,
    set_number: str | None = None,
    ldraw_root: Path | None = None,
    extra_parts: list[str] | None = None,
) -> ConnectivityCatalog:
    root = ldraw_root or find_ldraw_root()
    bundled = _load_bundled(set_number)
    names = set(bundled.parts) if bundled else set()
    for part in extra_parts or []:
        names.add(_norm(part))
    extracted: dict[str, PartConnectivity] = {}
    if root is not None:
        extractor = _LDrawWalker(root)
        for name in sorted(names) or []:
            conn = extractor.extract(name)
            if conn is None and name.endswith(".dat"):
                # Printed file names such as 15210p01.dat may be missing; try the plain mold.
                plain = name.split("p", 1)[0] + ".dat" if "p" in name[:-4] else ""
                if plain:
                    conn = extractor.extract(plain)
            if conn is not None:
                extracted[name] = conn
        # Also extract any extra parts even when no bundled snapshot exists.
        for part in extra_parts or []:
            key = _norm(part)
            if key not in extracted:
                conn = extractor.extract(key)
                if conn is not None:
                    extracted[key] = conn
    if extracted:
        merged = dict(bundled.parts) if bundled else {}
        merged.update(extracted)
        source = f"LDraw library at {root}"
        if bundled:
            source += f"; bundled {set_number} snapshot as fallback"
        return ConnectivityCatalog(merged, source=source)
    if bundled:
        return bundled
    return ConnectivityCatalog({}, source="no connectivity data")


def extract_part(ldraw_part: str, *, ldraw_root: Path | None = None) -> PartConnectivity | None:
    root = ldraw_root or find_ldraw_root()
    if root is None:
        return None
    return _LDrawWalker(root).extract(ldraw_part)


def _load_bundled(set_number: str | None) -> ConnectivityCatalog | None:
    if not set_number:
        return None
    key = set_number.strip().split("-")[0]
    try:
        root = resources.files("brick_instruction_builder").joinpath("data")
        path = root.joinpath(f"connectivity_{key}.json")
        if not path.is_file():
            return None
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError, AttributeError):
        fallback = Path(__file__).resolve().parent.parent / "data" / f"connectivity_{key}.json"
        if not fallback.is_file():
            return None
        payload = json.loads(fallback.read_text(encoding="utf-8"))
    parts = {}
    for name, row in payload.get("parts", {}).items():
        parts[name] = _part_from_dict(name, row, source="bundled")
    return ConnectivityCatalog(parts, source=f"bundled connectivity for {key}")


def dump_catalog(catalog: ConnectivityCatalog, path: Path, *, set_number: str) -> None:
    payload = {
        "set_number": set_number,
        "source": (
            "Stud, clip, bar, and hinge points extracted from the LDraw Parts Library. "
            "CC BY 2.0 / 4.0. Not a placement of any booklet."
        ),
        "parts": {name: _part_to_dict(part) for name, part in sorted(catalog.parts.items())},
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def _part_to_dict(part: PartConnectivity) -> dict:
    return {
        "title": part.title,
        "unsupported_reason": part.unsupported_reason,
        "min_xyz": list(part.min_xyz),
        "max_xyz": list(part.max_xyz),
        "males": [_conn_to_dict(c) for c in part.males],
        "females": [_conn_to_dict(c) for c in part.females],
        "clips": [_conn_to_dict(c) for c in part.clips],
        "hinges": [_conn_to_dict(c) for c in part.hinges],
        "hollows": [_conn_to_dict(c) for c in part.hollows],
        "bar_holes": [_conn_to_dict(c) for c in part.bar_holes],
        "bars": [_bar_to_dict(b) for b in part.bars],
    }


def _part_from_dict(name: str, row: dict, *, source: str) -> PartConnectivity:
    return PartConnectivity(
        ldraw_part=_norm(name),
        title=row.get("title", ""),
        males=[_conn_from_dict(c, "male") for c in row.get("males", [])],
        females=[_conn_from_dict(c, "female") for c in row.get("females", [])],
        clips=[_conn_from_dict(c, "clip") for c in row.get("clips", [])],
        hinges=[_conn_from_dict(c, "hinge") for c in row.get("hinges", [])],
        hollows=[_conn_from_dict(c, "hollow") for c in row.get("hollows", [])],
        bar_holes=[_conn_from_dict(c, "bar_hole") for c in row.get("bar_holes", [])],
        bars=[_bar_from_dict(b) for b in row.get("bars", [])],
        min_xyz=tuple(row.get("min_xyz") or (0, 0, 0)),  # type: ignore[arg-type]
        max_xyz=tuple(row.get("max_xyz") or (0, 0, 0)),  # type: ignore[arg-type]
        unsupported_reason=row.get("unsupported_reason", ""),
        source=source,
    )


def _conn_to_dict(conn: Connector) -> dict:
    return {
        "x": conn.x,
        "y": conn.y,
        "z": conn.z,
        "axis": conn.axis,
        "ax": conn.ax,
        "ay": conn.ay,
        "az": conn.az,
    }


def _conn_from_dict(row: dict, kind: str) -> Connector:
    axis = row.get("axis", "y")
    ax = float(row["ax"]) if "ax" in row else (1.0 if axis == "x" else 0.0)
    ay = float(row["ay"]) if "ay" in row else (1.0 if axis == "y" else 0.0)
    az = float(row["az"]) if "az" in row else (1.0 if axis == "z" else 0.0)
    return Connector(
        x=float(row["x"]),
        y=float(row["y"]),
        z=float(row["z"]),
        kind=kind,
        axis=axis,
        ax=ax,
        ay=ay,
        az=az,
    )


def _bar_to_dict(bar: Bar) -> dict:
    return {
        "x1": bar.x1,
        "y1": bar.y1,
        "z1": bar.z1,
        "x2": bar.x2,
        "y2": bar.y2,
        "z2": bar.z2,
    }


def _bar_from_dict(row: dict) -> Bar:
    return Bar(
        x1=float(row["x1"]),
        y1=float(row["y1"]),
        z1=float(row["z1"]),
        x2=float(row["x2"]),
        y2=float(row["y2"]),
        z2=float(row["z2"]),
    )


def _norm(name: str) -> str:
    raw = name.replace("\\", "/").split("/")[-1].lower()
    return raw if raw.endswith(".dat") else f"{raw}.dat"


class _LDrawWalker:
    def __init__(self, root: Path) -> None:
        self.root = root
        self._file_cache: dict[str, Path | None] = {}

    def extract(self, ldraw_part: str) -> PartConnectivity | None:
        name = _norm(ldraw_part)
        path = self._resolve(name)
        if path is None:
            return None
        males: list[Connector] = []
        females: list[Connector] = []
        clips: list[Connector] = []
        hinges: list[Connector] = []
        bars: list[Bar] = []
        hollows: list[Connector] = []
        xs: list[float] = []
        ys: list[float] = []
        zs: list[float] = []
        title = ""
        flags: set[str] = set()
        title_out: list[str] = []
        self._walk(
            path,
            matrix=(1, 0, 0, 0, 1, 0, 0, 0, 1),
            origin=(0.0, 0.0, 0.0),
            males=males,
            females=females,
            clips=clips,
            hinges=hinges,
            bars=bars,
            hollows=hollows,
            xs=xs,
            ys=ys,
            zs=zs,
            flags=flags,
            title_out=title_out,
            depth=0,
        )
        if title_out:
            title = title_out[0]
        if not xs:
            xs, ys, zs = [0.0], [0.0], [0.0]
        min_xyz = (min(xs), min(ys), min(zs))
        max_xyz = (max(xs), max(ys), max(zs))
        # Receptacle opening is the underside plane, not the tube center.
        bottom = max_xyz[1]
        males = _unique(males)
        tube_females = _unique(
            [Connector(c.x, bottom, c.z, "female", c.axis) for c in females if c.axis == "y"]
        )
        females = _infer_females(
            males=males,
            tubes=tube_females,
            min_xyz=min_xyz,
            max_xyz=max_xyz,
            title=title,
        )
        clips = _unique(clips)
        hinges = _unique(hinges)
        hollows = _unique(hollows)
        bars = _unique_bars(bars)
        bar_holes = _infer_bar_holes(title, bars, min_xyz, max_xyz)
        reason = _unsupported_reason(title, flags, males)
        return PartConnectivity(
            ldraw_part=name,
            title=title,
            males=males,
            females=females,
            clips=clips,
            hinges=hinges,
            bars=bars,
            hollows=hollows,
            bar_holes=bar_holes,
            min_xyz=min_xyz,
            max_xyz=max_xyz,
            unsupported_reason=reason,
            source="ldraw",
        )

    def _walk(
        self,
        path: Path,
        *,
        matrix: tuple[float, ...],
        origin: tuple[float, float, float],
        males: list[Connector],
        females: list[Connector],
        clips: list[Connector],
        hinges: list[Connector],
        bars: list[Bar],
        hollows: list[Connector],
        xs: list[float],
        ys: list[float],
        zs: list[float],
        flags: set[str],
        title_out: list[str],
        depth: int,
    ) -> None:
        if depth > 24:
            return
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        if depth == 0:
            for raw in lines:
                if raw.startswith("0 ") and not raw.startswith("0 !") and not raw.startswith("0 Name"):
                    title_out.append(raw[2:].strip())
                    break
        for raw in lines:
            line = raw.strip()
            if not line:
                continue
            if line.startswith("0"):
                continue
            parts = line.split()
            kind = parts[0]
            if kind == "1" and len(parts) >= 15:
                try:
                    x, y, z = (float(parts[2]), float(parts[3]), float(parts[4]))
                    sub_m = tuple(float(v) for v in parts[5:14])
                    sub_file = parts[14]
                except ValueError:
                    continue
                world_origin = _apply(matrix, origin, (x, y, z))
                world_m = _mul(matrix, sub_m)
                base = Path(sub_file.replace("\\", "/")).name.lower()
                axis = _axis_from_matrix(world_m)
                direction = _axis_vector(world_m)
                if base in _MALE_NAMES:
                    males.append(
                        Connector(
                            world_origin[0],
                            world_origin[1],
                            world_origin[2],
                            "male",
                            axis,
                            *direction,
                        )
                    )
                    if base in _HOLLOW_STUD_NAMES:
                        hollows.append(
                            Connector(
                                world_origin[0],
                                world_origin[1],
                                world_origin[2],
                                "hollow",
                                axis,
                                *direction,
                            )
                        )
                    if axis != "y":
                        flags.add("side-stud")
                    continue
                if base in _FEMALE_NAMES:
                    females.append(
                        Connector(
                            world_origin[0],
                            world_origin[1],
                            world_origin[2],
                            "female",
                            axis,
                            *direction,
                        )
                    )
                    if base in _HOLLOW_STUD_NAMES:
                        hollows.append(
                            Connector(
                                world_origin[0],
                                world_origin[1],
                                world_origin[2],
                                "hollow",
                                axis,
                                *direction,
                            )
                        )
                    continue
                if _is_clip_prim(base):
                    clips.append(
                        Connector(
                            world_origin[0],
                            world_origin[1],
                            world_origin[2],
                            "clip",
                            axis,
                            *direction,
                        )
                    )
                    continue
                if _is_hinge_prim(base):
                    hx, hy, hz = _hinge_axis(world_m)
                    hinges.append(
                        Connector(
                            world_origin[0],
                            world_origin[1],
                            world_origin[2],
                            "hinge",
                            _axis_from_matrix(world_m),
                            hx,
                            hy,
                            hz,
                        )
                    )
                    continue
                bar = _bar_from_cylinder(base, world_origin, world_m)
                if bar is not None:
                    bars.append(bar)
                if base.startswith("stug"):
                    child = self._resolve(sub_file)
                    if child is not None:
                        self._walk(
                            child,
                            matrix=world_m,
                            origin=world_origin,
                            males=males,
                            females=females,
                            clips=clips,
                            hinges=hinges,
                            bars=bars,
                            hollows=hollows,
                            xs=xs,
                            ys=ys,
                            zs=zs,
                            flags=flags,
                            title_out=title_out,
                            depth=depth + 1,
                        )
                    continue
                child = self._resolve(sub_file)
                if child is None:
                    continue
                self._walk(
                    child,
                    matrix=world_m,
                    origin=world_origin,
                    males=males,
                    females=females,
                    clips=clips,
                    hinges=hinges,
                    bars=bars,
                    hollows=hollows,
                    xs=xs,
                    ys=ys,
                    zs=zs,
                    flags=flags,
                    title_out=title_out,
                    depth=depth + 1,
                )
            elif kind in {"2", "3", "4", "5"}:
                n = {"2": 2, "3": 3, "4": 4, "5": 4}[kind]
                pts = _read_pts(parts, n)
                if not pts:
                    continue
                for p in pts:
                    wx, wy, wz = _apply(matrix, origin, p)
                    xs.append(wx)
                    ys.append(wy)
                    zs.append(wz)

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
        ]
        found = next((p for p in search if p.is_file()), None)
        self._file_cache[key] = found
        return found


def _infer_females(
    *,
    males: list[Connector],
    tubes: list[Connector],
    min_xyz: tuple[float, float, float],
    max_xyz: tuple[float, float, float],
    title: str,
) -> list[Connector]:
    """Underside clutch points sit on the same XZ grid as the studs they grip."""
    bottom = max_xyz[1]
    upright = [m for m in males if m.axis == "y"]
    females: list[Connector] = []
    if upright:
        for male in upright:
            females.append(Connector(male.x, bottom, male.z, "female", "y"))
    title_l = title.lower()
    looks_like_tile = "tile" in title_l or "slope" in title_l
    looks_like_plate = "plate" in title_l or "brick" in title_l
    tall_organic = (max_xyz[1] - min_xyz[1]) > 40
    grid = _bbox_stud_grid(min_xyz, max_xyz, bottom)
    organic = any(word in title_l for word in ("plant", "leaf", "tree"))
    long_bar = title_l.startswith("bar ")
    if upright and grid and (looks_like_tile or looks_like_plate) and not organic and not long_bar:
        # A 2 x 2 tile or hinge plate may show only one underside tube, or
        # top studs on one side only. The clutch still sits on the full grid.
        if len(grid) > len(females) and _females_fit_grid(females, grid):
            females = list(grid)
    if not upright and tall_organic and tubes:
        females.extend(tubes)
    elif not upright and (tubes or looks_like_tile):
        if grid:
            females.extend(grid)
        else:
            females.extend(tubes)
    elif not females and tubes:
        females.extend(tubes)
    return _unique(females)


def _females_fit_grid(females: list[Connector], grid: list[Connector]) -> bool:
    if not females:
        return True
    grid_xz = {(round(c.x, 1), round(c.z, 1)) for c in grid}
    cx = sum(c.x for c in grid) / len(grid)
    cz = sum(c.z for c in grid) / len(grid)
    for female in females:
        key = (round(female.x, 1), round(female.z, 1))
        if key in grid_xz:
            continue
        if abs(female.x - cx) <= 1.0 and abs(female.z - cz) <= 1.0:
            continue
        return False
    return True


def _bbox_stud_grid(
    min_xyz: tuple[float, float, float],
    max_xyz: tuple[float, float, float],
    bottom: float,
) -> list[Connector]:
    width = max_xyz[0] - min_xyz[0]
    depth = max_xyz[2] - min_xyz[2]
    if width < 8 or depth < 8:
        return []
    nx = max(1, int(round(width / STUD)))
    nz = max(1, int(round(depth / STUD)))
    if nx * nz > 64:
        return []
    cx = (min_xyz[0] + max_xyz[0]) / 2.0
    cz = (min_xyz[2] + max_xyz[2]) / 2.0
    out: list[Connector] = []
    for ix in range(nx):
        for iz in range(nz):
            x = cx + (ix - (nx - 1) / 2.0) * STUD
            z = cz + (iz - (nz - 1) / 2.0) * STUD
            out.append(Connector(x, bottom, z, "female", "y"))
    return out


def _unsupported_reason(title: str, flags: set[str], males: list[Connector]) -> str:
    blob = f"{title} {' '.join(sorted(flags))}".lower()
    for hint in _UNSUPPORTED_HINTS:
        if hint in blob:
            if hint == "pin" and "pin hole" in blob:
                continue
            return (
                f"This piece uses a {hint.strip()} connection. "
                "This pass does not place pins, Technic, or minifigures."
            )
    return ""


def _is_clip_prim(base: str) -> bool:
    name = base[:-4] if base.endswith(".dat") else base
    return name.startswith("clip") and name[4:5].isdigit()


def _is_hinge_prim(base: str) -> bool:
    name = base[:-4] if base.endswith(".dat") else base
    return name.startswith("clh") and len(name) > 3 and name[3].isdigit()


def _axis_vector(matrix: tuple[float, ...]) -> tuple[float, float, float]:
    bx, by, bz = matrix[1], matrix[4], matrix[7]
    length = math.sqrt(bx * bx + by * by + bz * bz) or 1.0
    return (bx / length, by / length, bz / length)


def _hinge_axis(matrix: tuple[float, ...]) -> tuple[float, float, float]:
    # Click-hinge primitives use local X as the finger axle.
    bx, by, bz = matrix[0], matrix[3], matrix[6]
    length = math.sqrt(bx * bx + by * by + bz * bz) or 1.0
    return (bx / length, by / length, bz / length)


def _bar_from_cylinder(
    base: str,
    origin: tuple[float, float, float],
    matrix: tuple[float, ...],
) -> Bar | None:
    if base not in _BAR_CYLINDERS:
        return None
    sx = math.sqrt(matrix[0] ** 2 + matrix[3] ** 2 + matrix[6] ** 2)
    sy = math.sqrt(matrix[1] ** 2 + matrix[4] ** 2 + matrix[7] ** 2)
    sz = math.sqrt(matrix[2] ** 2 + matrix[5] ** 2 + matrix[8] ** 2)
    if not (3.3 <= sx <= 4.7 and 3.3 <= sz <= 4.7 and sy >= 7.5):
        return None
    dx, dy, dz = matrix[1], matrix[4], matrix[7]
    return Bar(origin[0], origin[1], origin[2], origin[0] + dx, origin[1] + dy, origin[2] + dz)


def _unique_bars(bars: list[Bar]) -> list[Bar]:
    kept: list[Bar] = []
    for bar in sorted(bars, key=lambda b: b.length, reverse=True):
        if bar.length < 7.5:
            continue
        duplicate = False
        for other in kept:
            if _bars_overlap(bar, other):
                duplicate = True
                break
        if not duplicate:
            kept.append(bar)
    return kept


def _bars_overlap(a: Bar, b: Bar) -> bool:
    mid_a = a.point_at(0.5)
    mid_b = b.point_at(0.5)
    if math.dist(mid_a, mid_b) > 3.0:
        return False
    da, db = a.direction, b.direction
    dot = abs(da[0] * db[0] + da[1] * db[1] + da[2] * db[2])
    return dot > 0.9


def _infer_bar_holes(
    title: str,
    bars: list[Bar],
    min_xyz: tuple[float, float, float],
    max_xyz: tuple[float, float, float],
) -> list[Connector]:
    title_l = title.lower()
    if "flower stem" not in title_l and "bar and hole" not in title_l:
        return []
    # Plant stems in this booklet take a flower bar in the top hole.
    top = min_xyz[1]
    cx = (min_xyz[0] + max_xyz[0]) / 2.0
    cz = (min_xyz[2] + max_xyz[2]) / 2.0
    if bars:
        # Prefer the stem axis nearest the top of the part.
        best = min(bars, key=lambda b: min(b.y1, b.y2))
        end = best.point_at(0.0) if best.y1 <= best.y2 else best.point_at(1.0)
        return [Connector(end[0], top, end[2], "bar_hole", "y", 0.0, 1.0, 0.0)]
    return [Connector(cx, top, cz, "bar_hole", "y", 0.0, 1.0, 0.0)]


def _unique(items: list[Connector]) -> list[Connector]:
    seen: set[tuple[float, float, float, str]] = set()
    out: list[Connector] = []
    for item in items:
        key = (
            round(item.x, 2),
            round(item.y, 2),
            round(item.z, 2),
            item.axis,
            round(item.ax, 2),
            round(item.ay, 2),
            round(item.az, 2),
        )
        if key in seen:
            continue
        seen.add(key)
        out.append(item)
    return out


def _axis_from_matrix(matrix: tuple[float, ...]) -> str:
    # Local Y axis of the stud primitive.
    bx, by, bz = matrix[1], matrix[4], matrix[7]
    if abs(by) >= 0.9 and abs(bx) < 0.2 and abs(bz) < 0.2:
        return "y"
    if abs(bx) >= 0.9:
        return "x"
    if abs(bz) >= 0.9:
        return "z"
    return "other"


def _read_pts(parts: list[str], n: int) -> list[tuple[float, float, float]] | None:
    try:
        nums = [float(v) for v in parts[2 : 2 + n * 3]]
    except ValueError:
        return None
    if len(nums) != n * 3:
        return None
    return [(nums[i], nums[i + 1], nums[i + 2]) for i in range(0, len(nums), 3)]


def _mul(a: tuple[float, ...], b: tuple[float, ...]) -> tuple[float, ...]:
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
