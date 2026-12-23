"""Orientation and per-step file checks. No booklet PDF required."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.catalog.connectivity import load_connectivity
from brick_instruction_builder.models import (
    Callout,
    Confidence,
    Job,
    PartCandidate,
    PlacedPart,
    StepMiniModel,
    StepStatus,
    save_job,
)
from brick_instruction_builder.pipeline.place import run_place
from brick_instruction_builder.placement.orientation import decide_orientation
from brick_instruction_builder.placement.geometry import near, pose_from_part, world_connector
from brick_instruction_builder.placement.search import ModelState, PlacementEngine
from brick_instruction_builder.placement.step_check import check_step_file, read_ldr_parts


def _studs_up_plate_picture() -> Image.Image:
    """A flat plate drawing with a grid of stud tops, studs facing up."""
    im = Image.new("RGB", (220, 160), (186, 214, 232))
    draw = ImageDraw.Draw(im)
    draw.polygon([(40, 78), (110, 38), (180, 78), (110, 118)], fill=(36, 140, 58))
    # 4 x 4 stud tops on the upper face.
    for row in range(4):
        for col in range(4):
            cx = 78 + col * 16 - row * 8
            cy = 58 + row * 12 + col * 6
            draw.ellipse((cx - 5, cy - 4, cx + 5, cy + 4), fill=(70, 180, 95), outline=(18, 80, 32))
    return im


def _blank_picture() -> Image.Image:
    return Image.new("RGB", (120, 80), (186, 214, 232))


def test_orientation_reads_studs_up_as_z_plus() -> None:
    decision = decide_orientation(_studs_up_plate_picture())
    assert decision.clear
    assert decision.stud_axis == "Z+"
    assert decision.stud_count >= 8
    assert any("studs face up" in item.lower() or "Z+" in item for item in decision.evidence)


def test_orientation_stops_when_picture_is_unclear() -> None:
    decision = decide_orientation(_blank_picture())
    assert not decision.clear
    assert "clear" in decision.reason.lower() or "cannot" in decision.reason.lower()


def test_step_file_check_rejects_missing_piece(tmp_path: Path) -> None:
    catalog = load_connectivity(set_number="60304", extra_parts=["3031.dat"])
    engine = PlacementEngine(catalog)
    path = tmp_path / "step_001.ldr"
    path.write_text(
        "0 FILE step_001.ldr\n"
        "1 2 0 0 0 1 0 0 0 1 0 0 0 1 3031.dat\n"
        "0 STEP\n",
        encoding="utf-8",
    )
    result = check_step_file(
        step_path=path,
        picture=_studs_up_plate_picture(),
        expected_parts=[("87079.dat", 72)],
        previous_parts=[],
        orientation=decide_orientation(_studs_up_plate_picture()),
        catalog_lookup=engine.lookup,
        renderer=None,
        yaw=0,
        first_step=True,
    )
    assert not result.ok
    assert "does not contain" in result.reason


def test_failed_step_does_not_write_the_next_step(tmp_path: Path) -> None:
    job_dir = tmp_path / "job"
    pages = job_dir / "pages"
    pages.mkdir(parents=True)
    Image.new("RGB", (40, 40), (200, 220, 240)).save(pages / "001.png")
    regions = job_dir / "passes" / "03-regions" / "step_001"
    regions.mkdir(parents=True)
    _blank_picture().save(regions / "assembly.png")
    step1 = StepMiniModel(
        step_number=1,
        page=1,
        printed_number=1,
        sequence_id=1,
        status=StepStatus.PROPOSED,
    )
    step2 = StepMiniModel(
        step_number=2,
        page=1,
        printed_number=2,
        sequence_id=1,
        status=StepStatus.PROPOSED,
    )
    cand = PartCandidate(
        ldraw_part="3031.dat",
        ldraw_color=2,
        score=0.9,
        element_id="4243821",
        name="Plate 4 x 4",
    )
    for step in (step1, step2):
        step.callouts = [
            Callout(
                quantity=1,
                candidates=[cand],
                chosen=cand,
                confidence=Confidence.HIGH,
                kind="part",
            )
        ]
    job = Job(
        job_id="t",
        job_dir=job_dir,
        pdf_path=tmp_path / "x.pdf",
        set_number="60304",
        page_count=1,
        steps=[step1, step2],
    )
    save_job(job)
    out = run_place(job_dir, stop_on_uncertain=True)
    assert out.steps[0].needs_review
    assert out.steps[1].added_parts == []
    # Step 2 must not start after step 1 fails.
    assert not (job_dir / "passes" / "05-placement" / "step_002").exists()
    step2_file = job_dir / "submodels" / "step_002.ldr"
    assert not step2_file.is_file()


def test_occupied_studs_are_not_counted_twice() -> None:
    catalog = load_connectivity(set_number="60304", extra_parts=["3031.dat", "87079.dat", "98549.dat"])
    engine = PlacementEngine(catalog)
    model = ModelState()
    first, why = engine.propose_poses(model, ldraw_part="3031.dat", ldraw_color=2)
    assert first, why
    model.parts.append(first[0].part)
    model.connectivity.append(engine.lookup("3031.dat"))
    poles, why = engine.propose_poses(model, ldraw_part="98549.dat", ldraw_color=71)
    assert poles, why
    model.parts.append(poles[0].part)
    model.connectivity.append(engine.lookup("98549.dat"))
    tiles, why = engine.propose_poses(model, ldraw_part="87079.dat", ldraw_color=72)
    assert tiles, why
    pole_conn = engine.lookup("98549.dat")
    pole_females = []
    pole_pose = pose_from_part(poles[0].part)
    for female in pole_conn.females:
        pole_females.append(world_connector(pole_pose, female))
    tile = engine.lookup("87079.dat")
    for cand in tiles:
        shared = 0
        for female in tile.females:
            world = world_connector(cand.pose, female)
            if any(near(world, taken, tol=1.6) for taken in pole_females):
                shared += 1
        assert shared == 0
        assert cand.connections <= 8
