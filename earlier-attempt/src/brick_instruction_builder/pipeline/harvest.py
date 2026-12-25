"""Harvest labeled parts-list pictures from instruction PDFs.

The back of a City booklet usually shows each piece next to its element number.
This module copies those pictures and pairs each one with the printed number.
PDFs and harvested crops stay on disk; they are not committed.

Rebrickable catalog photos are not used.
"""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

from brick_instruction_builder.pipeline.matcher import LabeledCrop, write_harvest_labels
from brick_instruction_builder.pipeline.pdftext import extract_page_texts

DEFAULT_HARVEST_DIR = Path("jobs/harvest")
HARVEST_SCALE = 2.0


@dataclass
class BookletHarvest:
    booklet_id: str
    pdf_name: str
    pdf_hash: str
    set_number: str | None
    page_count: int
    parts_list_pages: list[int]
    crop_count: int
    unique_elements: int
    folder: Path


def pdf_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()[:16]


def harvest_pdf(
    pdf_path: Path,
    out_root: Path,
    *,
    set_number: str | None = None,
    booklet_id: str | None = None,
    scale: float = HARVEST_SCALE,
) -> BookletHarvest:
    """Render parts-list pages and save labeled crops under ``out_root/<booklet_id>``."""
    from brick_instruction_builder.pipeline.identify import extract_parts_list_refs

    pdf_path = pdf_path.resolve()
    if not pdf_path.is_file():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")

    try:
        import pypdfium2 as pdfium
    except ImportError as exc:  # pragma: no cover
        raise SystemExit(
            "Missing dependency: pypdfium2.\n"
            "Install the project first:\n"
            "  python -m pip install -e .\n"
        ) from exc

    booklet_id = (booklet_id or pdf_path.stem).strip()
    folder = out_root / booklet_id
    if folder.exists():
        for old in folder.glob("*"):
            if old.is_file():
                old.unlink()
    folder.mkdir(parents=True, exist_ok=True)

    pdf = pdfium.PdfDocument(str(pdf_path))
    page_count = len(pdf)
    pages = extract_page_texts(pdf_path, page_count=page_count)
    parts_pages: list[int] = []
    page_images: dict[int, Image.Image] = {}
    for page in pages:
        long_ids = [n for n in page.numbers if len(n.text) >= 6 and not n.followed_by_x]
        if len(long_ids) < 8:
            continue
        parts_pages.append(page.page)
        bitmap = pdf[page.page - 1].render(scale=scale)
        page_images[page.page] = bitmap.to_pil().convert("RGB")
    pdf.close()

    refs = extract_parts_list_refs(
        pages,
        page_images=page_images,
        scale=scale,
        inventory=[],
    )
    labeled = [
        LabeledCrop(element_id=ref.element_id, quantity=ref.quantity, crop=ref.crop)
        for ref in refs
    ]
    write_harvest_labels(labeled, folder, booklet_id=booklet_id)
    unique = {item.element_id for item in labeled}
    info = BookletHarvest(
        booklet_id=booklet_id,
        pdf_name=pdf_path.name,
        pdf_hash=pdf_hash(pdf_path),
        set_number=set_number,
        page_count=page_count,
        parts_list_pages=parts_pages,
        crop_count=len(labeled),
        unique_elements=len(unique),
        folder=folder,
    )
    (folder / "booklet.json").write_text(
        json.dumps(
            {
                "booklet_id": info.booklet_id,
                "pdf_name": info.pdf_name,
                "pdf_hash": info.pdf_hash,
                "set_number": info.set_number,
                "page_count": info.page_count,
                "parts_list_pages": info.parts_list_pages,
                "crop_count": info.crop_count,
                "unique_elements": info.unique_elements,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    _update_manifest(out_root)
    return info


def harvest_folder(
    pdf_dir: Path,
    out_root: Path,
    *,
    set_numbers: dict[str, str] | None = None,
    scale: float = HARVEST_SCALE,
) -> list[BookletHarvest]:
    """Harvest every PDF in a folder. Set numbers come from covers, not filenames."""
    pdfs = sorted(pdf_dir.glob("*.pdf")) + sorted(pdf_dir.glob("*.PDF"))
    seen: set[Path] = set()
    unique_pdfs: list[Path] = []
    for path in pdfs:
        resolved = path.resolve()
        if resolved not in seen:
            seen.add(resolved)
            unique_pdfs.append(path)
    results: list[BookletHarvest] = []
    mapping = set_numbers or {}
    for pdf in unique_pdfs:
        set_number = mapping.get(pdf.name) or mapping.get(pdf.stem)
        results.append(
            harvest_pdf(
                pdf,
                out_root,
                set_number=set_number,
                booklet_id=pdf.stem,
                scale=scale,
            )
        )
    _update_manifest(out_root)
    return results


def run_harvest(
    source: Path,
    *,
    out_root: Path,
    set_number: str | None = None,
    scale: float = HARVEST_SCALE,
) -> list[BookletHarvest]:
    """Harvest one PDF or every PDF in a folder."""
    source = source.resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        mapping = {}
        return harvest_folder(source, out_root, set_numbers=mapping, scale=scale)
    if source.is_file():
        return [
            harvest_pdf(
                source,
                out_root,
                set_number=set_number,
                booklet_id=source.stem,
                scale=scale,
            )
        ]
    raise FileNotFoundError(f"No PDF or folder at: {source}")


def load_harvest_crops(
    harvest_root: Path,
    *,
    skip_pdf_hash: str | None = None,
) -> list[LabeledCrop]:
    """Load labeled crops from every booklet folder under ``harvest_root``."""
    if not harvest_root.is_dir():
        return []
    crops: list[LabeledCrop] = []
    for folder in sorted(p for p in harvest_root.iterdir() if p.is_dir()):
        meta_path = folder / "booklet.json"
        if skip_pdf_hash and meta_path.is_file():
            try:
                meta = json.loads(meta_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                meta = {}
            if meta.get("pdf_hash") == skip_pdf_hash:
                continue
        labels_path = folder / "labels.json"
        if not labels_path.is_file():
            continue
        rows = json.loads(labels_path.read_text(encoding="utf-8"))
        for row in rows:
            crop_path = folder / row["crop"]
            if not crop_path.is_file():
                continue
            with Image.open(crop_path) as im:
                crops.append(
                    LabeledCrop(
                        element_id=str(row["element_id"]),
                        quantity=int(row.get("quantity") or 1),
                        crop=im.convert("RGB"),
                    )
                )
    return crops


def harvest_root_from_env_or_default(explicit: Path | None = None) -> Path | None:
    import os

    if explicit is not None:
        return explicit
    env = os.environ.get("BIB_HARVEST", "").strip()
    if env:
        return Path(env)
    if DEFAULT_HARVEST_DIR.is_dir():
        return DEFAULT_HARVEST_DIR
    return None


def _update_manifest(out_root: Path) -> Path:
    booklets = []
    total_crops = 0
    for folder in sorted(p for p in out_root.iterdir() if p.is_dir()):
        meta_path = folder / "booklet.json"
        if not meta_path.is_file():
            continue
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        booklets.append(meta)
        total_crops += int(meta.get("crop_count") or 0)
    path = out_root / "manifest.json"
    path.write_text(
        json.dumps(
            {
                "booklet_count": len(booklets),
                "crop_count": total_crops,
                "booklets": booklets,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return path
