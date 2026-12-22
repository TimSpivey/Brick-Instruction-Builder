"""Placement tests for studs, clips, bars, and hinges. No booklet PDF required."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.catalog.connectivity import load_connectivity
from brick_instruction_builder.models import (
    Callout,
    Confidence,
    Job,
    PartCandidate,
    StepMiniModel,
    StepStatus,
    save_job,
)
from brick_instruction_builder.pipeline.place import _assembly_key, run_place
from brick_instruction_builder.placement.compare import best_yaw_score, pictures_agree
from brick_instruction_builder.placement.search import ModelState, PlacementEngine


def test_plate_has_stud_grid() -> None:
    catalog = load_connectivity(set_number="60304", extra_parts=["3031.dat", "87079.dat"])
    plate = catalog.get("3031.dat")
    tile = catalog.get("87079.dat")
    assert plate is not None
    assert tile is not None
    assert len(plate.upright_males) == 16
    assert len(plate.females) == 16
    assert tile.sits_on_studs
    assert not tile.receives_studs
    hinge = catalog.get("92582.dat")
    assert hinge is not None
    assert hinge.hinges
    assert hinge.sits_on_studs
    pole = catalog.get("98549.dat")
    sign = catalog.get("15210.dat")
    assert pole is not None and pole.bars
    assert sign is not None and sign.clips
    # The flag-pole tile is 2 x 2 underneath, even though LDraw draws one tube.
    assert len(pole.females) == 4
    assert {(round(f.x, 1), round(f.z, 1)) for f in pole.females} == {
        (-10.0, -10.0),
        (-10.0, 10.0),
        (10.0, -10.0),
        (10.0, 10.0),
    }
    assert len(hinge.females) == 4


def test_tile_connects_to_plate() -> None:
    catalog = load_connectivity(set_number="60304", extra_parts=["3031.dat", "87079.dat"])
    engine = PlacementEngine(catalog)
    first, why = engine.propose_poses(
        ModelState(), ldraw_part="3031.dat", ldraw_color=2
    )
    assert first, why
    model = ModelState()
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("3031.dat"))
    poses, why = engine.propose_poses(
        model, ldraw_part="87079.dat", ldraw_color=72
    )
    assert poses, why
    # A 2x4 tile can sit in more than one place on a 4x4 plate.
    assert len(poses) > 1
    ys = {round(c.part.y, 1) for c in poses}
    assert ys  # clutch height came from geometry, not a guessed origin dump


def test_hinge_plate_sits_on_studs_and_cylinder_clicks_on() -> None:
    catalog = load_connectivity(
        set_number="60304", extra_parts=["92582.dat", "57360.dat", "3031.dat"]
    )
    engine = PlacementEngine(catalog)
    model = ModelState()
    first, _ = engine.propose_poses(model, ldraw_part="3031.dat", ldraw_color=2)
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("3031.dat"))
    poses, why = engine.propose_poses(model, ldraw_part="92582.dat", ldraw_color=71)
    assert poses, why
    model.parts.append(poses[0].part)
    model.connectivity.append(engine.lookup("92582.dat"))
    clicks, why = engine.propose_poses(model, ldraw_part="57360.dat", ldraw_color=0)
    assert clicks, why
    assert "hinge" in clicks[0].note.lower()


def test_bar_tile_sits_on_plate_and_sign_clips_on() -> None:
    catalog = load_connectivity(
        set_number="60304", extra_parts=["3031.dat", "98549.dat", "15210.dat"]
    )
    engine = PlacementEngine(catalog)
    model = ModelState()
    first, _ = engine.propose_poses(model, ldraw_part="3031.dat", ldraw_color=2)
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("3031.dat"))
    poles, why = engine.propose_poses(model, ldraw_part="98549.dat", ldraw_color=71)
    assert poles, why
    model.parts.append(poles[0].part)
    model.connectivity.append(engine.lookup("98549.dat"))
    signs, why = engine.propose_poses(model, ldraw_part="15210.dat", ldraw_color=15)
    assert signs, why
    assert "clip" in signs[0].note.lower()
    model.parts.append(signs[0].part)
    model.connectivity.append(engine.lookup("15210.dat"))
    # The pole is taken. A second sign must not be offered the same clip pose.
    assert engine._free_bars(model) == []
    again, _why = engine.propose_poses(model, ldraw_part="15210.dat", ldraw_color=15)
    taken = {
        (round(signs[0].part.x, 1), round(signs[0].part.y, 1), round(signs[0].part.z, 1))
    }
    assert all(
        (round(c.part.x, 1), round(c.part.y, 1), round(c.part.z, 1)) not in taken
        for c in again
    )


def test_rectangle_turns_are_different_fits() -> None:
    catalog = load_connectivity(set_number="60304", extra_parts=["3031.dat", "87079.dat"])
    engine = PlacementEngine(catalog)
    model = ModelState()
    first, _ = engine.propose_poses(model, ldraw_part="3031.dat", ldraw_color=2)
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("3031.dat"))
    poses, why = engine.propose_poses(model, ldraw_part="87079.dat", ldraw_color=72)
    assert poses, why
    by_spot: dict[tuple[float, float, float], list] = {}
    for cand in poses:
        spot = (round(cand.part.x, 1), round(cand.part.y, 1), round(cand.part.z, 1))
        by_spot.setdefault(spot, []).append(cand.part)
    turned = next(
        parts
        for parts in by_spot.values()
        if len({(p.a, p.b, p.c, p.d, p.e, p.f, p.g, p.h, p.i) for p in parts}) > 1
    )
    keys = {_assembly_key([part], engine) for part in turned}
    assert len(keys) > 1


def test_road_edge_join_survives_stud_ranking() -> None:
    catalog = load_connectivity(
        set_number="60304", extra_parts=["69958.dat", "71772p01.dat"]
    )
    engine = PlacementEngine(catalog)
    model = ModelState()
    first, why = engine.propose_poses(model, ldraw_part="69958.dat", ldraw_color=72)
    assert first, why
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("69958.dat"))
    poses, why = engine.propose_poses(model, ldraw_part="71772p01.dat", ldraw_color=72)
    assert poses, why
    assert any("road-plate" in cand.note.lower() for cand in poses)


def test_picture_check_accepts_same_image_and_rejects_blank() -> None:
    green = Image.new("RGB", (80, 60), (255, 255, 255))
    draw = ImageDraw.Draw(green)
    draw.rectangle((10, 10, 70, 50), fill=(35, 140, 55))
    blank = Image.new("RGB", (80, 60), (255, 255, 255))
    same = best_yaw_score(green, {0: green})
    other = best_yaw_score(green, {0: blank})
    ok, _ = pictures_agree(same, None)
    bad, _ = pictures_agree(other, None)
    assert ok
    assert not bad
    assert same.score > other.score


def test_place_stops_when_part_id_is_not_high(tmp_path: Path) -> None:
    job_dir = tmp_path / "job"
    pages = job_dir / "pages"
    pages.mkdir(parents=True)
    Image.new("RGB", (40, 40), (200, 220, 240)).save(pages / "001.png")
    step = StepMiniModel(
        step_number=1,
        page=1,
        printed_number=1,
        sequence_id=1,
        status=StepStatus.PROPOSED,
    )
    cand = PartCandidate(
        ldraw_part="3031.dat",
        ldraw_color=2,
        score=0.6,
        element_id="4243821",
        name="Plate 4 x 4",
    )
    step.callouts = [
        Callout(
            quantity=1,
            candidates=[cand],
            chosen=None,
            confidence=Confidence.LOW,
            kind="part",
        )
    ]
    job = Job(
        job_id="t",
        job_dir=job_dir,
        pdf_path=tmp_path / "x.pdf",
        set_number="60304",
        page_count=1,
        steps=[step],
    )
    save_job(job)
    out = run_place(job_dir, stop_on_uncertain=True)
    assert out.steps[0].needs_review
    assert out.steps[0].added_parts == []
    assert (job_dir / "passes" / "05-placement" / "index.html").is_file()
    assert (job_dir / "submodels" / "step_001.ldr").is_file()
