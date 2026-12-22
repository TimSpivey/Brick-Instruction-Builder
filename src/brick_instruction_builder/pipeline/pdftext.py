"""Shared PDF text helpers (pypdfium2). Positions stay in PDF points."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass
class TextRun:
    text: str
    left: float
    bottom: float
    right: float
    top: float
    followed_by_x: bool = False

    @property
    def height(self) -> float:
        return self.top - self.bottom

    @property
    def width(self) -> float:
        return self.right - self.left

    @property
    def cx(self) -> float:
        return (self.left + self.right) / 2.0

    @property
    def cy(self) -> float:
        return (self.bottom + self.top) / 2.0


@dataclass
class PageText:
    page: int  # 1-based
    width: float
    height: float
    numbers: list[TextRun]
    quantities: list[TextRun]
    raw: str


def extract_page_texts(pdf_path: Path, *, page_count: int | None = None) -> list[PageText]:
    try:
        import pypdfium2 as pdfium
    except ImportError as exc:  # pragma: no cover
        raise SystemExit(
            "Missing dependency: pypdfium2.\n"
            "Install the project first:\n"
            "  python -m pip install -e .\n"
        ) from exc

    pdf = pdfium.PdfDocument(str(pdf_path))
    try:
        n_pages = len(pdf)
        if page_count:
            n_pages = min(n_pages, page_count)
        pages: list[PageText] = []
        for index in range(n_pages):
            page = pdf[index]
            page_w, page_h = page.get_size()
            textpage = page.get_textpage()
            try:
                n = textpage.count_chars()
                chars: list[tuple[str, tuple[float, float, float, float]]] = []
                for i in range(n):
                    chars.append((textpage.get_text_range(i, 1), textpage.get_charbox(i)))
                raw = (textpage.get_text_bounded() or "").strip()
            finally:
                textpage.close()
            numbers = _digit_runs(chars)
            quantities = [n for n in numbers if n.followed_by_x]
            pages.append(
                PageText(
                    page=index + 1,
                    width=page_w,
                    height=page_h,
                    numbers=numbers,
                    quantities=quantities,
                    raw=raw,
                )
            )
            page.close()
        return pages
    finally:
        pdf.close()


def _digit_runs(
    chars: list[tuple[str, tuple[float, float, float, float]]],
) -> list[TextRun]:
    hits: list[TextRun] = []
    i = 0
    while i < len(chars):
        ch, box = chars[i]
        if ch.isdigit():
            text = ch
            boxes = [box]
            while i + 1 < len(chars) and chars[i + 1][0].isdigit():
                i += 1
                text += chars[i][0]
                boxes.append(chars[i][1])
            j = i + 1
            while j < len(chars) and chars[j][0] in " \r\n\t":
                j += 1
            followed = j < len(chars) and chars[j][0].lower() == "x"
            if followed:
                boxes.append(chars[j][1])
            hits.append(
                TextRun(
                    text=text,
                    left=min(b[0] for b in boxes),
                    bottom=min(b[1] for b in boxes),
                    right=max(b[2] for b in boxes),
                    top=max(b[3] for b in boxes),
                    followed_by_x=followed,
                )
            )
        i += 1
    return hits


def pdf_box_to_image(
    *,
    left: float,
    bottom: float,
    right: float,
    top: float,
    page_height: float,
    scale: float,
    page: int,
    pad: int = 0,
) -> tuple[int, int, int, int]:
    """PDF origin is bottom-left; page images are top-left."""
    img_left = int(left * scale) - pad
    img_right = int(right * scale) + pad
    img_top = int((page_height - top) * scale) - pad
    img_bottom = int((page_height - bottom) * scale) + pad
    if img_right < img_left:
        img_left, img_right = img_right, img_left
    if img_bottom < img_top:
        img_top, img_bottom = img_bottom, img_top
    return max(0, img_left), max(0, img_top), img_right, img_bottom
