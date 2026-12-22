"""Load a set inventory used as a budget for part identification.

The bundled 60304 list uses booklet element numbers from the official parts
page, mapped with Rebrickable catalog downloads. Rebrickable asks for
attribution; that data must not be used to train a model.
"""

from __future__ import annotations

import json
from importlib import resources
from pathlib import Path

from brick_instruction_builder.models import InventoryItem


def load_bundled_inventory(set_number: str | None) -> list[InventoryItem]:
    if not set_number:
        return []
    key = set_number.strip().split("-")[0]
    try:
        root = resources.files("brick_instruction_builder").joinpath("data")
        path = root.joinpath(f"{key}.json")
        if not path.is_file():
            return []
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, OSError, json.JSONDecodeError, AttributeError):
        # Fallback for editable installs that expose a real filesystem path.
        fallback = Path(__file__).resolve().parent.parent / "data" / f"{key}.json"
        if not fallback.is_file():
            return []
        payload = json.loads(fallback.read_text(encoding="utf-8"))

    items: list[InventoryItem] = []
    for row in payload.get("items", []):
        items.append(
            InventoryItem(
                ldraw_part=row.get("ldraw_part", ""),
                ldraw_color=int(row.get("ldraw_color", 16)),
                quantity=int(row.get("quantity", 0)),
                name=row.get("name", ""),
                element_id=str(row.get("element_id", "")),
                color_name=row.get("color_name", ""),
                rgb=row.get("rgb", ""),
                ldraw_part_fallback=row.get("ldraw_part_fallback") or "",
            )
        )
    return items
