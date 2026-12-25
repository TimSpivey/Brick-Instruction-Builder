"""Right-angle poses and connection math. Coordinates come from part geometry only."""

from __future__ import annotations

import itertools
import math
from dataclasses import dataclass

from brick_instruction_builder.catalog.connectivity import Bar, Connector, PartConnectivity
from brick_instruction_builder.models import PlacedPart


# Four upright rotations around LDraw Y (Y points down).
Y_ROTATIONS: tuple[tuple[float, ...], ...] = (
    (1, 0, 0, 0, 1, 0, 0, 0, 1),
    (0, 0, 1, 0, 1, 0, -1, 0, 0),
    (-1, 0, 0, 0, 1, 0, 0, 0, -1),
    (0, 0, -1, 0, 1, 0, 1, 0, 0),
)


def cube_rotations() -> tuple[tuple[float, ...], ...]:
    """The 24 right-angle rotations of a cube, including side-stud turns."""
    found: list[tuple[float, ...]] = []
    for perm in itertools.permutations(range(3)):
        for signs in itertools.product((-1.0, 1.0), repeat=3):
            cols = []
            for axis, sign in zip(perm, signs, strict=True):
                col = [0.0, 0.0, 0.0]
                col[axis] = sign
                cols.append(col)
            matrix = (
                cols[0][0], cols[1][0], cols[2][0],
                cols[0][1], cols[1][1], cols[2][1],
                cols[0][2], cols[1][2], cols[2][2],
            )
            if _det(matrix) > 0.5:
                found.append(matrix)
    return tuple(found)


HINGE_CLICKS = tuple(i * (2.0 * math.pi / 7.0) for i in range(7))


@dataclass
class Pose:
    x: float
    y: float
    z: float
    matrix: tuple[float, ...]

    def apply(self, point: tuple[float, float, float]) -> tuple[float, float, float]:
        return _apply(self.matrix, (self.x, self.y, self.z), point)

    def as_placed(self, part: PlacedPart) -> PlacedPart:
        a, b, c, d, e, f, g, h, i = self.matrix
        part.x, part.y, part.z = self.x, self.y, self.z
        part.a, part.b, part.c = a, b, c
        part.d, part.e, part.f = d, e, f
        part.g, part.h, part.i = g, h, i
        return part


def identity_pose() -> Pose:
    return Pose(0.0, 0.0, 0.0, Y_ROTATIONS[0])


def pose_from_part(part: PlacedPart) -> Pose:
    return Pose(
        part.x,
        part.y,
        part.z,
        (part.a, part.b, part.c, part.d, part.e, part.f, part.g, part.h, part.i),
    )


def rotate_pose_y(pose: Pose, turns: int) -> Pose:
    rot = Y_ROTATIONS[turns % 4]
    matrix = _mul(rot, pose.matrix)
    x, y, z = _apply(rot, (0.0, 0.0, 0.0), (pose.x, pose.y, pose.z))
    return Pose(x, y, z, matrix)


def world_connector(pose: Pose, conn: Connector) -> tuple[float, float, float]:
    return pose.apply((conn.x, conn.y, conn.z))


def connect_pose(
    *,
    moving: PartConnectivity,
    female: Connector,
    rotation: tuple[float, ...],
    male_world: tuple[float, float, float],
) -> Pose:
    """Place ``moving`` so one underside clutch sits on ``male_world``."""
    local = _apply(rotation, (0.0, 0.0, 0.0), (female.x, female.y, female.z))
    origin = (
        male_world[0] - local[0],
        male_world[1] - local[1],
        male_world[2] - local[2],
    )
    return Pose(origin[0], origin[1], origin[2], rotation)


def snap_point_pose(
    *,
    local_point: tuple[float, float, float],
    rotation: tuple[float, ...],
    world_point: tuple[float, float, float],
) -> Pose:
    local = _apply(rotation, (0.0, 0.0, 0.0), local_point)
    return Pose(
        world_point[0] - local[0],
        world_point[1] - local[1],
        world_point[2] - local[2],
        rotation,
    )


def rotate_vec(matrix: tuple[float, ...], vec: tuple[float, float, float]) -> tuple[float, float, float]:
    return _apply(matrix, (0.0, 0.0, 0.0), vec)


def axes_parallel(
    a: tuple[float, float, float],
    b: tuple[float, float, float],
    *,
    tol: float = 0.25,
) -> bool:
    dot = abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
    na = math.sqrt(a[0] ** 2 + a[1] ** 2 + a[2] ** 2) or 1.0
    nb = math.sqrt(b[0] ** 2 + b[1] ** 2 + b[2] ** 2) or 1.0
    return (dot / (na * nb)) >= (1.0 - tol)


def twist_around(
    axis: tuple[float, float, float],
    angle: float,
    base: tuple[float, ...],
) -> tuple[float, ...]:
    rot = _axis_angle(axis, angle)
    return _mul(rot, base)


def align_axis_rotation(
    local_axis: tuple[float, float, float],
    world_axis: tuple[float, float, float],
) -> tuple[float, ...] | None:
    src = _norm(local_axis)
    dst = _norm(world_axis)
    if src is None or dst is None:
        return None
    dot = max(-1.0, min(1.0, src[0] * dst[0] + src[1] * dst[1] + src[2] * dst[2]))
    if dot > 0.999:
        return (1, 0, 0, 0, 1, 0, 0, 0, 1)
    if dot < -0.999:
        helper = (1.0, 0.0, 0.0) if abs(src[0]) < 0.9 else (0.0, 1.0, 0.0)
        axis = _norm(_cross(src, helper))
        if axis is None:
            return None
        return _axis_angle(axis, math.pi)
    axis = _norm(_cross(src, dst))
    if axis is None:
        return None
    return _axis_angle(axis, math.acos(dot))


def bar_samples(bar: Bar, *, step: float = 10.0) -> list[tuple[float, float, float]]:
    length = bar.length
    if length < 1:
        return [bar.point_at(0.5)]
    count = max(1, int(round(length / step)))
    return [bar.point_at(i / count) for i in range(count + 1)]


def world_bar(pose: Pose, bar: Bar) -> Bar:
    a = pose.apply((bar.x1, bar.y1, bar.z1))
    b = pose.apply((bar.x2, bar.y2, bar.z2))
    return Bar(a[0], a[1], a[2], b[0], b[1], b[2])


def road_join_poses(
    moving: PartConnectivity,
    placed: PartConnectivity,
    placed_pose: Pose,
) -> list[Pose]:
    """Slide two road pieces together along a shared edge, same height."""
    poses: list[Pose] = []
    placed_box = world_bbox(placed, placed_pose)
    for rot in Y_ROTATIONS:
        trial = Pose(0.0, placed_pose.y, 0.0, rot)
        box = world_bbox(moving, trial)
        width = box[1][0] - box[0][0]
        depth = box[1][2] - box[0][2]
        # Keep the moving piece on the same table plane as the placed road.
        y = placed_pose.y + (placed.min_xyz[1] - moving.min_xyz[1])
        candidates = [
            (placed_box[1][0] - box[0][0], y, placed_pose.z),
            (placed_box[0][0] - box[1][0], y, placed_pose.z),
            (placed_pose.x, y, placed_box[1][2] - box[0][2]),
            (placed_pose.x, y, placed_box[0][2] - box[1][2]),
        ]
        # Nudge so the centers line up on the shared edge.
        for x, yy, z in candidates:
            pose = Pose(x, yy, z, rot)
            other = world_bbox(moving, pose)
            gap_x = min(abs(other[0][0] - placed_box[1][0]), abs(other[1][0] - placed_box[0][0]))
            gap_z = min(abs(other[0][2] - placed_box[1][2]), abs(other[1][2] - placed_box[0][2]))
            overlap_x = min(other[1][0], placed_box[1][0]) - max(other[0][0], placed_box[0][0])
            overlap_z = min(other[1][2], placed_box[1][2]) - max(other[0][2], placed_box[0][2])
            if (gap_x <= 1.5 and overlap_z > 20) or (gap_z <= 1.5 and overlap_x > 20):
                poses.append(pose)
        _ = (width, depth)
    return poses


def world_bbox(conn: PartConnectivity, pose: Pose) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
    corners = []
    xs = (conn.min_xyz[0], conn.max_xyz[0])
    ys = (conn.min_xyz[1], conn.max_xyz[1])
    zs = (conn.min_xyz[2], conn.max_xyz[2])
    for x in xs:
        for y in ys:
            for z in zs:
                corners.append(pose.apply((x, y, z)))
    min_c = tuple(min(p[i] for p in corners) for i in range(3))
    max_c = tuple(max(p[i] for p in corners) for i in range(3))
    return min_c, max_c  # type: ignore[return-value]


def boxes_collide(
    a: tuple[tuple[float, float, float], tuple[float, float, float]],
    b: tuple[tuple[float, float, float], tuple[float, float, float]],
    *,
    eps: float = 0.6,
) -> bool:
    for i in range(3):
        overlap = min(a[1][i], b[1][i]) - max(a[0][i], b[0][i])
        if overlap <= eps:
            return False
    return True


def near(a: tuple[float, float, float], b: tuple[float, float, float], *, tol: float = 1.0) -> bool:
    return abs(a[0] - b[0]) <= tol and abs(a[1] - b[1]) <= tol and abs(a[2] - b[2]) <= tol


def xz_key(point: tuple[float, float, float]) -> tuple[int, int, int]:
    return (int(round(point[0])), int(round(point[1])), int(round(point[2])))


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


def _det(m: tuple[float, ...]) -> float:
    return (
        m[0] * (m[4] * m[8] - m[5] * m[7])
        - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6])
    )


def _cross(
    a: tuple[float, float, float],
    b: tuple[float, float, float],
) -> tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _norm(v: tuple[float, float, float]) -> tuple[float, float, float] | None:
    length = math.sqrt(v[0] ** 2 + v[1] ** 2 + v[2] ** 2)
    if length < 1e-8:
        return None
    return (v[0] / length, v[1] / length, v[2] / length)


def _axis_angle(axis: tuple[float, float, float], angle: float) -> tuple[float, ...]:
    x, y, z = axis
    c = math.cos(angle)
    s = math.sin(angle)
    t = 1.0 - c
    return (
        t * x * x + c,
        t * x * y - s * z,
        t * x * z + s * y,
        t * x * y + s * z,
        t * y * y + c,
        t * y * z - s * x,
        t * x * z - s * y,
        t * y * z + s * x,
        t * z * z + c,
    )


CUBE_ROTATIONS = cube_rotations()
