"""Tests for the four reading passes (no booklet PDF required)."""

from __future__ import annotations

from pathlib import Path

from brick_instruction_builder.catalog.inventory import load_bundled_inventory
from brick_instruction_builder.models import Job, StepMiniModel, save_job
from brick_instruction_builder.pipeline.boxes import find_callout_boxes
from brick_instruction_builder.pipeline.completeness import check_step_sequence
from brick_instruction_builder.pipeline.steps import looks_like_sub_build_number
from PIL import Image, ImageDraw


def test_bundled_60304_inventory_has_booklet_counts() -> None:
    items = load_bundled_inventory("60304")
    assert len(items) == 30
    assert sum(i.quantity for i in items) == 112
    ids = {i.element_id for i in items}
    assert "6325635" in ids  # 16x16 road plate
    assert "4560184" in ids  # 2x4 tile


def test_completeness_flags_gap_and_allows_restart() -> None:
    job = Job(
        job_id="t",
        job_dir=Path("/tmp/unused"),
        pdf_path=Path("/tmp/unused.pdf"),
        steps=[
            StepMiniModel(step_number=1, page=3, printed_number=1),
            StepMiniModel(step_number=2, page=3, printed_number=2),
            StepMiniModel(step_number=3, page=4, printed_number=4),  # gap
            StepMiniModel(step_number=4, page=6, printed_number=1),  # restart
            StepMiniModel(step_number=5, page=6, printed_number=2),
        ],
    )
    result = check_step_sequence(job)
    assert result.ok is False
    assert any("expected 3" in flag for flag in result.flags)
    assert len(result.sequences) == 2
    assert result.sequences[1].printed == [1, 2]


def test_sub_build_height_is_not_a_main_step() -> None:
    assert looks_like_sub_build_number(
        text="1", height=15.8, bottom=214.0, followed_by_x=False
    )
    assert not looks_like_sub_build_number(
        text="1", height=18.7, bottom=267.0, followed_by_x=False
    )


def test_same_shape_beats_different_shape() -> None:
    from brick_instruction_builder.pipeline.identify import _image_similarity

    plate = Image.new("RGB", (80, 50), (178, 215, 243))
    draw = ImageDraw.Draw(plate)
    draw.polygon([(10, 28), (40, 12), (70, 28), (40, 44)], fill=(35, 140, 55))
    plate_ref = plate.resize((60, 38))
    tile = Image.new("RGB", (40, 40), (212, 237, 252))
    ImageDraw.Draw(tile).ellipse([8, 8, 32, 32], fill=(40, 170, 70))
    assert _image_similarity(plate, plate_ref) > _image_similarity(plate, tile)


def test_warning_band_and_tight_crop() -> None:
    from brick_instruction_builder.pipeline.boxes import foreground_bbox, warning_band_top

    im = Image.new("RGB", (240, 200), (212, 237, 252))
    draw = ImageDraw.Draw(im)
    draw.rectangle([40, 30, 90, 70], fill=(40, 140, 40))
    draw.line([20, 168, 220, 168], fill=(90, 96, 100))
    draw.line([20, 169, 220, 169], fill=(90, 96, 100))
    for y in range(174, 196):
        draw.line([40, y, 170, y], fill=(20, 20, 20))
    tight = foreground_bbox(im, left=0, top=0, right=240, bottom=120, ignore_blue=False)
    assert tight is not None
    assert tight[0] <= 42 and tight[2] >= 88
    assert warning_band_top(im) is not None


def test_finds_blue_parts_box_on_synthetic_page() -> None:
    im = Image.new("RGB", (200, 160), (212, 237, 252))
    draw = ImageDraw.Draw(im)
    draw.rounded_rectangle([20, 16, 120, 70], radius=8, fill=(178, 215, 243))
    boxes = find_callout_boxes(im)
    parts = [b for b in boxes if b.kind == "parts"]
    assert parts
    box = parts[0]
    assert box.left <= 22
    assert box.right >= 118
