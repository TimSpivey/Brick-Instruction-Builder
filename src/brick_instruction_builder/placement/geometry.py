"""Right-angle poses and stud math. Coordinates come from part geometry only."""

from __future__ import annotations

from dataclasses import dataclass

from brick_instruction_builder.catalog.connectivity import Connector, PartConnectivity
from brick_instruction_builder.models import PlacedPart


# Four upright rotations around LDraw Y (Y points down).
Y_ROTATIONS: tuple[tuple[float, ...], ...] = (
    (1, 0, 0, 0, 1, 0, 0, 0, 1),
    (0, 0, 1, 0, 1, 0, -1, 0, 0),
    (-1, 0, 0, 0, 1, 0, 0, 0, -1),
    (0, 0, -1, 0, 1, 0, 1, 0, 0),
)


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
