"""Propose legal stud connections. Geometry decides the pose; a picture check
decides whether that pose is kept.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from brick_instruction_builder.catalog.connectivity import ConnectivityCatalog, PartConnectivity
from brick_instruction_builder.models import Confidence, PlacedPart
from brick_instruction_builder.placement.geometry import (
    Y_ROTATIONS,
    Pose,
    boxes_collide,
    connect_pose,
    identity_pose,
    near,
    pose_from_part,
    world_bbox,
    world_connector,
    xz_key,
)


MAX_CANDIDATES = 80


@dataclass
class ModelState:
    parts: list[PlacedPart] = field(default_factory=list)
    connectivity: list[PartConnectivity] = field(default_factory=list)

    def copy(self) -> "ModelState":
        return ModelState(parts=list(self.parts), connectivity=list(self.connectivity))


@dataclass
class Candidate:
    part: PlacedPart
    pose: Pose
    connections: int
    note: str


class PlacementEngine:
    def __init__(self, catalog: ConnectivityCatalog) -> None:
        self.catalog = catalog

    def lookup(self, ldraw_part: str, fallback: str = "") -> PartConnectivity | None:
        found = self.catalog.get(ldraw_part, fallback=fallback)
        if found is not None:
            return found
        if ldraw_part.endswith(".dat"):
            return self.catalog.get(ldraw_part[:-4], fallback=fallback)
        return self.catalog.get(f"{ldraw_part}.dat", fallback=fallback)

    def propose_poses(
        self,
        model: ModelState,
        *,
        ldraw_part: str,
        ldraw_color: int,
        fallback: str = "",
    ) -> tuple[list[Candidate], str]:
        conn = self.lookup(ldraw_part, fallback=fallback)
        if conn is None:
            return [], f"No stud map for {ldraw_part}."
        if conn.unsupported_reason:
            return [], conn.unsupported_reason
        if conn.clip_joined and model.parts:
            return [], (
                "Road plates join with a clip, not a top stud. "
                "This first pass does not guess that join."
            )
        if not model.parts:
            poses = []
            for rot in Y_ROTATIONS:
                pose = Pose(0.0, 0.0, 0.0, rot)
                placed = _placed(ldraw_part, ldraw_color, pose, "First piece of this build, at the origin.")
                poses.append(Candidate(placed, pose, 0, placed.notes))
            return poses, ""
        if not conn.sits_on_studs:
            return [], (
                f"{ldraw_part} has no underside stud clutch this pass can use."
            )
        free = self._free_males(model)
        if not free:
            return [], "The model so far has no free top studs."
        found: dict[tuple, Candidate] = {}
        for rot in Y_ROTATIONS:
            for female in conn.females:
                for male_world in free:
                    pose = connect_pose(
                        moving=conn,
                        female=female,
                        rotation=rot,
                        male_world=male_world,
                    )
                    hits = self._connection_count(model, conn, pose)
                    if hits < 1:
                        continue
                    # Recessed studs sit in a pocket, so a bounding-box overlap
                    # is normal once the piece has clutched.
                    key = (
                        round(pose.x, 1),
                        round(pose.y, 1),
                        round(pose.z, 1),
                        tuple(round(v, 3) for v in pose.matrix),
                    )
                    note = f"Stud connection ({hits} stud(s) lined up)."
                    placed = _placed(ldraw_part, ldraw_color, pose, note)
                    prev = found.get(key)
                    if prev is None or hits > prev.connections:
                        found[key] = Candidate(placed, pose, hits, note)
                    if len(found) >= MAX_CANDIDATES:
                        break
        ranked = sorted(found.values(), key=lambda c: c.connections, reverse=True)
        if not ranked:
            return [], "No legal stud connection fitted without a collision."
        return ranked, ""

    def _free_males(self, model: ModelState) -> list[tuple[float, float, float]]:
        occupied: set[tuple[int, int, int]] = set()
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for female in conn.females:
                occupied.add(xz_key(world_connector(pose, female)))
        free: list[tuple[float, float, float]] = []
        seen: set[tuple[int, int, int]] = set()
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for male in conn.upright_males:
                world = world_connector(pose, male)
                key = xz_key(world)
                if key in occupied or key in seen:
                    continue
                seen.add(key)
                free.append(world)
        return free

    def _collides(self, model: ModelState, conn: PartConnectivity, pose: Pose) -> bool:
        box = world_bbox(conn, pose)
        for other, other_conn in zip(model.parts, model.connectivity, strict=True):
            if boxes_collide(box, world_bbox(other_conn, pose_from_part(other))):
                return True
        return False

    def _connection_count(self, model: ModelState, conn: PartConnectivity, pose: Pose) -> int:
        males: list[tuple[float, float, float]] = []
        for part, other in zip(model.parts, model.connectivity, strict=True):
            op = pose_from_part(part)
            for male in other.upright_males:
                males.append(world_connector(op, male))
        hits = 0
        for female in conn.females:
            world = world_connector(pose, female)
            if any(near(world, male) for male in males):
                hits += 1
        return hits


def _placed(ldraw_part: str, color: int, pose: Pose, note: str) -> PlacedPart:
    name = ldraw_part if ldraw_part.endswith(".dat") else f"{ldraw_part}.dat"
    part = PlacedPart(
        ldraw_part=name,
        ldraw_color=color,
        confidence=Confidence.MEDIUM,
        notes=note,
    )
    return pose.as_placed(part)
