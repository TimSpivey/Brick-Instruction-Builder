"""Tests for the first-cut booklet matcher (no official PDF required)."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.pipeline.identify import _shortlist
from brick_instruction_builder.pipeline.matcher import LabeledCrop, embed_image, fit_matcher
from brick_instruction_builder.models import InventoryItem
from brick_instruction_builder.pipeline.identify import PartsListRef


def _sign() -> Image.Image:
    im = Image.new("RGB", (48, 48), (178, 215, 243))
    draw = ImageDraw.Draw(im)
    draw.ellipse([6, 6, 42, 42], fill=(220, 30, 30))
    draw.ellipse([12, 12, 36, 36], fill=(250, 250, 250))
    draw.rectangle([18, 20, 30, 28], fill=(20, 20, 20))
    return im


def _hinge() -> Image.Image:
    im = Image.new("RGB", (56, 36), (178, 215, 243))
    draw = ImageDraw.Draw(im)
    draw.polygon([(6, 22), (28, 8), (50, 22), (28, 32)], fill=(150, 155, 160))
    draw.ellipse([22, 12, 34, 22], fill=(90, 94, 98))
    return im


def _plate() -> Image.Image:
    im = Image.new("RGB", (64, 40), (212, 237, 252))
    draw = ImageDraw.Draw(im)
    draw.polygon([(6, 24), (32, 8), (58, 24), (32, 36)], fill=(35, 140, 55))
    return im


def test_embed_same_picture_is_closer_than_a_different_shape() -> None:
    sign = embed_image(_sign())
    sign_again = embed_image(_sign().resize((40, 40)))
    hinge = embed_image(_hinge())
    same = float(sign @ sign_again)
    other = float(sign @ hinge)
    assert same > other


def test_fitted_matcher_ranks_the_labeled_sign_first() -> None:
    labeled = [
        LabeledCrop("6317588", 1, _sign()),
        LabeledCrop("6265742", 2, _hinge()),
        LabeledCrop("4243821", 5, _plate()),
    ]
    matcher = fit_matcher(labeled)
    assert matcher is not None
    ranked = matcher.rank(_sign())
    assert ranked[0][0] == "6317588"
    assert ranked[0][1] > ranked[1][1]


def test_shortlist_prefers_sign_over_hinge_when_matcher_is_fitted() -> None:
    sign = _sign()
    hinge = _hinge()
    plate = _plate()
    inventory = [
        InventoryItem(
            ldraw_part="30261p02.dat",
            ldraw_color=15,
            quantity=1,
            element_id="6317588",
            name="Speed sign",
            color_name="White",
            rgb="FFFFFF",
        ),
        InventoryItem(
            ldraw_part="92582.dat",
            ldraw_color=71,
            quantity=2,
            element_id="6265742",
            name="Hinge plate",
            color_name="Light Bluish Gray",
            rgb="A0A5A9",
        ),
        InventoryItem(
            ldraw_part="3031.dat",
            ldraw_color=2,
            quantity=5,
            element_id="4243821",
            name="Plate 4 x 4",
            color_name="Green",
            rgb="237841",
        ),
    ]
    refs = [
        PartsListRef("6317588", 1, sign, inventory[0]),
        PartsListRef("6265742", 2, hinge, inventory[1]),
        PartsListRef("4243821", 5, plate, inventory[2]),
    ]
    matcher = fit_matcher(
        [LabeledCrop(r.element_id, r.quantity, r.crop) for r in refs]
    )
    shortlist = _shortlist(
        sign,
        inventory=inventory,
        refs=refs,
        renders={},
        matcher=matcher,
    )
    assert shortlist[0].element_id == "6317588"


def test_harvest_labels_write_element_numbers(tmp_path: Path) -> None:
    from brick_instruction_builder.pipeline.matcher import write_harvest_labels

    labeled = [
        LabeledCrop("6317588", 1, _sign()),
        LabeledCrop("6265742", 2, _hinge()),
    ]
    path = write_harvest_labels(labeled, tmp_path)
    text = path.read_text(encoding="utf-8")
    assert "6317588" in text
    assert (tmp_path / "0001_6317588.png").is_file()
    assert (tmp_path / "0002_6265742.png").is_file()


def test_matcher_keeps_a_second_picture_of_the_same_element() -> None:
    labeled = [
        LabeledCrop("6317588", 1, _sign()),
        LabeledCrop("6317588", 1, _sign().resize((40, 40))),
        LabeledCrop("6265742", 2, _hinge()),
        LabeledCrop("4243821", 5, _plate()),
    ]
    matcher = fit_matcher(labeled, booklet_count=2)
    assert matcher is not None
    assert matcher.element_ids.count("6317588") == 2
    assert matcher.score(_sign(), "6317588") > matcher.score(_sign(), "6265742")
    ranked = matcher.rank(_sign())
    assert ranked[0][0] == "6317588"
    assert "2 of Tim's booklets" in matcher.note
