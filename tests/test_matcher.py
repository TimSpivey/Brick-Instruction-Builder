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


def _inventory_page(*, background: tuple[int, int, int], part: tuple[int, int, int]) -> tuple[Image.Image, object]:
    from brick_instruction_builder.pipeline.pdftext import PageText, TextRun

    image = Image.new("RGB", (280, 320), background)
    draw = ImageDraw.Draw(image)
    # Two columns. Image y grows downward; each drawing sits above its number.
    draw.rectangle([24, 28, 72, 66], fill=part)
    draw.rectangle([164, 28, 220, 66], fill=(40, 90, 180))
    draw.rectangle([24, 88, 72, 126], fill=(30, 140, 60))
    draw.rectangle([164, 88, 220, 126], fill=(180, 40, 40))
    draw.rectangle([24, 148, 72, 186], fill=(200, 160, 40))
    draw.rectangle([164, 148, 220, 186], fill=(90, 50, 140))
    draw.rectangle([24, 208, 72, 246], fill=(20, 20, 20))
    draw.rectangle([164, 208, 220, 246], fill=(240, 120, 40))
    numbers = []
    quantities = []
    labels = [
        (20, 250, "6317588", "1"),
        (160, 250, "6265742", "2"),
        (20, 190, "4243821", "5"),
        (160, 190, "4560184", "4"),
        (20, 130, "4211052", "6"),
        (160, 130, "6329595", "1"),
        (20, 70, "6170708", "4"),
        (160, 70, "6334233", "2"),
    ]
    for x, top, element_id, qty in labels:
        numbers.append(
            TextRun(element_id, x, top - 8, x + 36, top, followed_by_x=False)
        )
        quantities.append(
            TextRun(qty, x, top + 2, x + 10, top + 10, followed_by_x=True)
        )
        numbers.append(quantities[-1])
    page = PageText(
        page=1,
        width=280,
        height=320,
        numbers=numbers,
        quantities=quantities,
        raw="",
    )
    return image, page


def test_parts_list_harvest_keeps_the_drawing_not_the_quantity() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs

    image, page = _inventory_page(background=(178, 215, 243), part=(220, 30, 30))
    refs = extract_parts_list_refs([page], page_images={1: image}, scale=1.0, inventory=[])
    assert len(refs) == 8
    sign = next(ref for ref in refs if ref.element_id == "6317588")
    assert sign.crop.size[0] >= 30
    assert sign.crop.size[1] >= 30
    pixels = list(sign.crop.getdata())
    reds = sum(1 for r, g, b in pixels if r > 180 and g < 80 and b < 80)
    assert reds > 40


def test_parts_list_harvest_prefers_the_drawing_over_a_leftover_quantity() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs
    from brick_instruction_builder.pipeline.pdftext import PageText, TextRun

    # PDF y grows upward. Each drawing sits a little right of its number, and
    # the quantity mark from the row above sits on the column center.
    height = 520
    image = Image.new("RGB", (180, height), (227, 227, 227))
    draw = ImageDraw.Draw(image)
    numbers = []
    quantities = []
    for index in range(8):
        pdf_top = 470 - index * 56
        image_top = height - pdf_top - 36
        draw.rectangle([78, image_top, 112, image_top + 28], fill=(32, 32, 32))
        numbers.append(TextRun(f"61274{index:02d}", 52, pdf_top - 8, 88, pdf_top, followed_by_x=False))
        quantities.append(TextRun("1", 64, pdf_top + 2, 74, pdf_top + 10, followed_by_x=True))
        numbers.append(quantities[-1])
    page = PageText(page=1, width=180, height=height, numbers=numbers, quantities=quantities, raw="")
    refs = extract_parts_list_refs([page], page_images={1: image}, scale=1.0, inventory=[])
    assert len(refs) == 8
    last = next(ref for ref in refs if ref.element_id == "6127407")
    assert last.crop.size[0] >= 28
    assert last.crop.size[1] >= 22
    pixels = list(last.crop.getdata())
    dark = sum(1 for red, green, blue in pixels if red < 60 and green < 60 and blue < 60)
    assert dark > 40


def test_parts_list_harvest_keeps_a_white_drawing_on_a_light_gray_page() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs

    # Light gray wash sits close to a white fill. A wide background tolerance
    # would keep only the dark speck and drop the drawing.
    image, page = _inventory_page(background=(227, 227, 227), part=(242, 242, 242))
    refs = extract_parts_list_refs([page], page_images={1: image}, scale=1.0, inventory=[])
    assert len(refs) == 8
    white = next(ref for ref in refs if ref.element_id == "6317588")
    assert white.crop.size[0] >= 40
    assert white.crop.size[1] >= 30
    pixels = list(white.crop.getdata())
    whites = sum(1 for red, green, blue in pixels if red >= 235 and green >= 235 and blue >= 235)
    assert whites > 40


def test_parts_list_harvest_reads_a_gray_page() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs

    image, page = _inventory_page(background=(137, 144, 147), part=(245, 245, 245))
    refs = extract_parts_list_refs([page], page_images={1: image}, scale=1.0, inventory=[])
    assert len(refs) == 8
    white = next(ref for ref in refs if ref.element_id == "6317588")
    assert white.crop.size[0] < 80
    assert white.crop.size[1] < 80
    pixels = list(white.crop.getdata())
    whites = sum(1 for r, g, b in pixels if r > 230 and g > 230 and b > 230)
    assert whites > 40
    assert embed_image(white.crop).shape[0] > 10


def test_parts_list_harvest_ignores_a_white_margin_beside_a_gray_panel() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs
    from brick_instruction_builder.pipeline.pdftext import PageText, TextRun

    image, page = _inventory_page(background=(137, 144, 147), part=(40, 40, 40))
    wide = Image.new("RGB", (360, 320), (255, 255, 255))
    wide.paste(image, (80, 0))
    shifted_numbers = [
        TextRun(run.text, run.left + 80, run.bottom, run.right + 80, run.top, run.followed_by_x)
        for run in page.numbers
    ]
    shifted_quantities = [
        TextRun(run.text, run.left + 80, run.bottom, run.right + 80, run.top, run.followed_by_x)
        for run in page.quantities
    ]
    shifted = PageText(
        page=1,
        width=360,
        height=320,
        numbers=shifted_numbers,
        quantities=shifted_quantities,
        raw="",
    )
    refs = extract_parts_list_refs([shifted], page_images={1: wide}, scale=1.0, inventory=[])
    assert len(refs) == 8
    plate = next(ref for ref in refs if ref.element_id == "6317588")
    pixels = list(plate.crop.getdata())
    dark = sum(1 for red, green, blue in pixels if red < 80 and green < 80 and blue < 80)
    white = sum(1 for red, green, blue in pixels if red > 245 and green > 245 and blue > 245)
    assert dark > 40
    assert white < dark


def test_parts_list_harvest_ignores_a_panel_beside_the_last_column() -> None:
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs

    image, page = _inventory_page(background=(227, 227, 227), part=(180, 40, 40))
    wide = Image.new("RGB", (460, 320), (227, 227, 227))
    wide.paste(image, (0, 0))
    ImageDraw.Draw(wide).rectangle([320, 20, 440, 280], fill=(20, 70, 140))
    page.width = 460
    refs = extract_parts_list_refs([page], page_images={1: wide}, scale=1.0, inventory=[])
    assert len(refs) == 8
    last = next(ref for ref in refs if ref.element_id == "6265742")
    assert last.crop.size[0] < 90
    pixels = list(last.crop.getdata())
    panel = sum(1 for pixel in pixels if pixel == (20, 70, 140))
    part = sum(1 for pixel in pixels if pixel == (40, 90, 180))
    assert panel == 0
    assert part > 40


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
