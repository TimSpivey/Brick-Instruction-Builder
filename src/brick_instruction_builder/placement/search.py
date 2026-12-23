"""Propose legal stud, clip, bar, and hinge connections.

Geometry decides the pose; a picture check decides whether that pose is kept.
"""

from __future__ import annotations

from dataclasses import dataclass, field

from brick_instruction_builder.catalog.connectivity import ConnectivityCatalog, PartConnectivity
from brick_instruction_builder.models import Confidence, PlacedPart
from brick_instruction_builder.placement.geometry import (
    CUBE_ROTATIONS,
    HINGE_CLICKS,
    Y_ROTATIONS,
    Pose,
    align_axis_rotation,
    axes_parallel,
    bar_samples,
    connect_pose,
    near,
    pose_from_part,
    road_join_poses,
    rotate_vec,
    snap_point_pose,
    twist_around,
    world_bar,
    world_connector,
    xz_key,
)


MAX_CANDIDATES = 120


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
            return [], f"No connection map for {ldraw_part}."
        if conn.unsupported_reason:
            return [], conn.unsupported_reason
        if not model.parts:
            poses = []
            for rot in Y_ROTATIONS:
                pose = Pose(0.0, 0.0, 0.0, rot)
                placed = _placed(ldraw_part, ldraw_color, pose, "First piece of this build, at the origin.")
                poses.append(Candidate(placed, pose, 0, placed.notes))
            return poses, ""

        found: dict[tuple, Candidate] = {}
        self._add_stud_candidates(found, model, conn, ldraw_part, ldraw_color)
        self._add_hinge_candidates(found, model, conn, ldraw_part, ldraw_color)
        self._add_clip_candidates(found, model, conn, ldraw_part, ldraw_color)
        self._add_bar_candidates(found, model, conn, ldraw_part, ldraw_color)
        self._add_road_candidates(found, model, conn, ldraw_part, ldraw_color)
        ranked = sorted(found.values(), key=lambda c: c.connections, reverse=True)
        if not ranked:
            return [], (
                f"No legal stud, clip, bar, or hinge connection fitted for {ldraw_part}."
            )
        # A 2 x 2 tile should sit on four studs when four are free. Overhangs
        # stay out of the picture check so a tall pole cannot hide a bad sit.
        # Road-edge joins count as two clips, so they must not be compared
        # with a stud stack and then dropped.
        road = [cand for cand in ranked if "road-plate" in cand.note.lower()]
        others = [cand for cand in ranked if "road-plate" not in cand.note.lower()]
        if others:
            best_hits = others[0].connections
            if best_hits >= 2 and conn.sits_on_studs:
                others = [cand for cand in others if cand.connections >= best_hits]
        # Road joins stay in front so the picture shortlist can see them.
        ranked = road + others
        return ranked, ""

    def _add_stud_candidates(
        self,
        found: dict[tuple, Candidate],
        model: ModelState,
        conn: PartConnectivity,
        ldraw_part: str,
        ldraw_color: int,
    ) -> None:
        if not conn.sits_on_studs:
            return
        free = self._free_males(model)
        if not free:
            return
        side = any(male.axis != "y" for _world, male in free)
        rotations = CUBE_ROTATIONS if side else Y_ROTATIONS
        for rot in rotations:
            for female in conn.females:
                female_dir = rotate_vec(rot, female.direction)
                for male_world, male in free:
                    if not axes_parallel(female_dir, male.direction, tol=0.35):
                        continue
                    pose = connect_pose(
                        moving=conn,
                        female=female,
                        rotation=rot,
                        male_world=male_world,
                    )
                    hits = self._connection_count(model, conn, pose)
                    if hits < 1:
                        continue
                    note = f"Stud connection ({hits} stud(s) lined up)."
                    self._remember(found, ldraw_part, ldraw_color, pose, hits, note)

    def _add_hinge_candidates(
        self,
        found: dict[tuple, Candidate],
        model: ModelState,
        conn: PartConnectivity,
        ldraw_part: str,
        ldraw_color: int,
    ) -> None:
        if not conn.hinges:
            return
        free = self._free_hinges(model)
        if not free:
            return
        for hinge in conn.hinges:
            for target_world, target in free:
                base = align_axis_rotation(hinge.direction, target.direction)
                if base is None:
                    continue
                flipped = align_axis_rotation(
                    hinge.direction,
                    (-target.direction[0], -target.direction[1], -target.direction[2]),
                )
                for aligned in (base, flipped):
                    if aligned is None:
                        continue
                    for angle in HINGE_CLICKS:
                        rot = twist_around(target.direction, angle, aligned)
                        pose = snap_point_pose(
                            local_point=(hinge.x, hinge.y, hinge.z),
                            rotation=rot,
                            world_point=target_world,
                        )
                        hits = max(1, self._connection_count(model, conn, pose))
                        note = "Hinge connection from matching click-hinge fingers."
                        self._remember(found, ldraw_part, ldraw_color, pose, hits, note)

    def _add_clip_candidates(
        self,
        found: dict[tuple, Candidate],
        model: ModelState,
        conn: PartConnectivity,
        ldraw_part: str,
        ldraw_color: int,
    ) -> None:
        if not conn.clips:
            return
        bars = self._free_bars(model)
        if not bars:
            return
        for clip in conn.clips:
            for bar in bars:
                aligned = align_axis_rotation(clip.direction, bar.direction)
                flipped = align_axis_rotation(
                    clip.direction,
                    (-bar.direction[0], -bar.direction[1], -bar.direction[2]),
                )
                for base in (aligned, flipped):
                    if base is None:
                        continue
                    for turn in range(4):
                        rot = twist_around(bar.direction, turn * 1.57079632679, base)
                        for sample in bar_samples(bar, step=12.0):
                            pose = snap_point_pose(
                                local_point=(clip.x, clip.y, clip.z),
                                rotation=rot,
                                world_point=sample,
                            )
                            hits = max(1, self._connection_count(model, conn, pose))
                            note = "Clip connection onto a bar."
                            self._remember(found, ldraw_part, ldraw_color, pose, hits, note)

    def _add_bar_candidates(
        self,
        found: dict[tuple, Candidate],
        model: ModelState,
        conn: PartConnectivity,
        ldraw_part: str,
        ldraw_color: int,
    ) -> None:
        holes = self._free_bar_slots(model)
        if conn.bars and holes:
            for bar in conn.bars:
                for end in (bar.point_at(0.0), bar.point_at(1.0)):
                    for hole_world, hole in holes:
                        aligned = align_axis_rotation(bar.direction, hole.direction)
                        flipped = align_axis_rotation(
                            bar.direction,
                            (-hole.direction[0], -hole.direction[1], -hole.direction[2]),
                        )
                        for base in (aligned, flipped):
                            if base is None:
                                continue
                            for turn in range(4):
                                rot = twist_around(hole.direction, turn * 1.57079632679, base)
                                pose = snap_point_pose(
                                    local_point=end,
                                    rotation=rot,
                                    world_point=hole_world,
                                )
                                hits = max(1, self._connection_count(model, conn, pose))
                                note = "Bar connection into a hollow stud or bar hole."
                                self._remember(found, ldraw_part, ldraw_color, pose, hits, note)
        if conn.bar_holes:
            bars = self._free_bars(model)
            for hole in conn.bar_holes:
                for bar in bars:
                    for end in (bar.point_at(0.0), bar.point_at(1.0)):
                        aligned = align_axis_rotation(hole.direction, bar.direction)
                        if aligned is None:
                            continue
                        for turn in range(4):
                            rot = twist_around(bar.direction, turn * 1.57079632679, aligned)
                            pose = snap_point_pose(
                                local_point=(hole.x, hole.y, hole.z),
                                rotation=rot,
                                world_point=end,
                            )
                            hits = max(1, self._connection_count(model, conn, pose))
                            note = "Bar hole connection onto a bar."
                            self._remember(found, ldraw_part, ldraw_color, pose, hits, note)

    def _add_road_candidates(
        self,
        found: dict[tuple, Candidate],
        model: ModelState,
        conn: PartConnectivity,
        ldraw_part: str,
        ldraw_color: int,
    ) -> None:
        if not conn.road_piece:
            return
        for part, other in zip(model.parts, model.connectivity, strict=True):
            if not other.road_piece:
                continue
            for pose in road_join_poses(conn, other, pose_from_part(part)):
                note = "Road-plate clip join along a matching edge."
                self._remember(found, ldraw_part, ldraw_color, pose, 2, note)

    def _remember(
        self,
        found: dict[tuple, Candidate],
        ldraw_part: str,
        ldraw_color: int,
        pose: Pose,
        hits: int,
        note: str,
    ) -> None:
        key = (
            round(pose.x, 1),
            round(pose.y, 1),
            round(pose.z, 1),
            tuple(round(v, 3) for v in pose.matrix),
        )
        placed = _placed(ldraw_part, ldraw_color, pose, note)
        prev = found.get(key)
        if prev is None or hits > prev.connections:
            found[key] = Candidate(placed, pose, hits, note)
        if len(found) > MAX_CANDIDATES * 3:
            # Keep the search bounded; ranking later keeps the best fits.
            weakest = min(found.values(), key=lambda c: c.connections)
            if weakest.connections <= hits:
                drop = next(k for k, v in found.items() if v is weakest)
                if drop != key:
                    found.pop(drop, None)

    def _free_males(
        self, model: ModelState
    ) -> list[tuple[tuple[float, float, float], object]]:
        occupied: list[tuple[float, float, float]] = []
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for female in conn.females:
                occupied.append(world_connector(pose, female))
        free = []
        seen: set[tuple[int, int, int]] = set()
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for male in conn.males:
                world = world_connector(pose, male)
                key = xz_key(world)
                if any(near(world, other) for other in occupied) or key in seen:
                    continue
                seen.add(key)
                direction = rotate_vec(pose.matrix, male.direction)
                free.append(
                    (
                        world,
                        type(male)(
                            male.x,
                            male.y,
                            male.z,
                            male.kind,
                            male.axis,
                            direction[0],
                            direction[1],
                            direction[2],
                        ),
                    )
                )
        return free

    def _free_hinges(self, model: ModelState) -> list[tuple[tuple[float, float, float], object]]:
        used: list[tuple[float, float, float]] = []
        hinges = []
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for hinge in conn.hinges:
                world = world_connector(pose, hinge)
                hinges.append((world, pose, hinge))
        free = []
        for i, (world, pose, hinge) in enumerate(hinges):
            partners = sum(1 for other, _p, _h in hinges if near(world, other, tol=2.0))
            if partners > 1:
                continue
            direction = rotate_vec(pose.matrix, hinge.direction)
            free.append(
                (
                    world,
                    type(hinge)(
                        hinge.x, hinge.y, hinge.z, hinge.kind, hinge.axis, *direction
                    ),
                )
            )
            used.append(world)
        return free

    def _free_bars(self, model: ModelState):
        bars = []
        clips = []
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for bar in conn.bars:
                bars.append(world_bar(pose, bar))
            for clip in conn.clips:
                clips.append(world_connector(pose, clip))
        free = []
        for bar in bars:
            taken = any(
                any(near(clip, sample, tol=6.0) for sample in bar_samples(bar, step=8.0))
                for clip in clips
            )
            if not taken:
                free.append(bar)
        return free

    def _free_bar_slots(self, model: ModelState):
        slots = []
        occupied_bars = []
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for bar in conn.bars:
                occupied_bars.append(world_bar(pose, bar))
        for part, conn in zip(model.parts, model.connectivity, strict=True):
            pose = pose_from_part(part)
            for hole in list(conn.hollows) + list(conn.bar_holes):
                world = world_connector(pose, hole)
                if any(
                    near(world, bar.point_at(0.0), tol=4.0) or near(world, bar.point_at(1.0), tol=4.0)
                    for bar in occupied_bars
                ):
                    continue
                direction = rotate_vec(pose.matrix, hole.direction)
                slots.append(
                    (
                        world,
                        type(hole)(
                            hole.x, hole.y, hole.z, hole.kind, hole.axis, *direction
                        ),
                    )
                )
        return slots

    def _connection_count(self, model: ModelState, conn: PartConnectivity, pose: Pose) -> int:
        hits = 0
        males: list[tuple[float, float, float]] = []
        occupied: list[tuple[float, float, float]] = []
        hinges: list[tuple[float, float, float]] = []
        bars = []
        holes = []
        for part, other in zip(model.parts, model.connectivity, strict=True):
            op = pose_from_part(part)
            for male in other.males:
                males.append(world_connector(op, male))
            for female in other.females:
                occupied.append(world_connector(op, female))
            for hinge in other.hinges:
                hinges.append(world_connector(op, hinge))
            for bar in other.bars:
                bars.append(world_bar(op, bar))
            for hole in list(other.hollows) + list(other.bar_holes):
                holes.append(world_connector(op, hole))
        for female in conn.females:
            world = world_connector(pose, female)
            # A stud already under another piece is not a free connection.
            if any(near(world, taken, tol=1.6) for taken in occupied):
                continue
            if any(near(world, male, tol=1.6) for male in males):
                hits += 1
        for hinge in conn.hinges:
            world = world_connector(pose, hinge)
            if any(near(world, other, tol=2.0) for other in hinges):
                hits += 1
        for clip in conn.clips:
            world = world_connector(pose, clip)
            if any(any(near(world, sample, tol=6.0) for sample in bar_samples(bar, step=8.0)) for bar in bars):
                hits += 1
        for bar in conn.bars:
            ends = (pose.apply((bar.x1, bar.y1, bar.z1)), pose.apply((bar.x2, bar.y2, bar.z2)))
            if any(near(end, hole, tol=4.0) for end in ends for hole in holes):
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
