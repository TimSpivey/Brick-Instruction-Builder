"""Part matcher fitted on labeled booklet parts-list pictures.

The back of a LEGO booklet shows each piece next to its element number.
Those labeled crops are the only training pictures used here. Rebrickable
catalog photos are not used.

This is a nearest-neighbor matcher in a small PCA space, not a general
vision model. Extra manuals add more labeled pictures. That is still not
a high-accuracy claim.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

# Keep the fitted size modest so a job can refit in a second or two.
_GRAY_SIZE = 32
_COLOR_SIZE = 16
_PCA_MAX = 32


@dataclass
class LabeledCrop:
    element_id: str
    quantity: int
    crop: Image.Image


@dataclass
class FittedMatcher:
    """Gallery of booklet crops, projected with PCA fitted on those crops."""

    element_ids: list[str]
    mean: np.ndarray
    components: np.ndarray  # d x k
    gallery: np.ndarray  # n x k, L2-normalized
    raw_gallery: np.ndarray  # n x d, L2-normalized
    note: str

    def score(self, crop: Image.Image, element_id: str) -> float:
        indexes = [i for i, eid in enumerate(self.element_ids) if eid == element_id]
        if not indexes:
            return 0.0
        query = _project(embed_image(crop), self.mean, self.components)
        best = max(float(np.dot(query, self.gallery[i])) for i in indexes)
        return max(0.0, min(1.0, best))

    def rank(self, crop: Image.Image) -> list[tuple[str, float]]:
        query = _project(embed_image(crop), self.mean, self.components)
        sims = self.gallery @ query
        best: dict[str, float] = {}
        for element_id, sim in zip(self.element_ids, sims):
            score = float(max(0.0, min(1.0, sim)))
            if element_id not in best or score > best[element_id]:
                best[element_id] = score
        return sorted(best.items(), key=lambda item: -item[1])

    def save(self, path: Path) -> None:
        payload = {
            "note": self.note,
            "element_ids": self.element_ids,
            "mean": self.mean.astype(float).tolist(),
            "components": self.components.astype(float).tolist(),
            "gallery": self.gallery.astype(float).tolist(),
            "raw_gallery": self.raw_gallery.astype(float).tolist(),
        }
        path.write_text(json.dumps(payload) + "\n", encoding="utf-8")


def embed_image(image: Image.Image) -> np.ndarray:
    """Turn a booklet drawing into a vector: shape, edges, color, outline."""
    crop, mask = _prepare(image)
    painted = crop.copy()
    painted[~mask] = 255
    pil = Image.fromarray(painted)
    gray = (
        np.asarray(
            ImageOps.autocontrast(ImageOps.grayscale(pil)).resize(
                (_GRAY_SIZE, _GRAY_SIZE), Image.Resampling.BILINEAR
            ),
            dtype=np.float32,
        )
        / 255.0
    )
    color = (
        np.asarray(
            pil.resize((_COLOR_SIZE, _COLOR_SIZE), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )
        / 255.0
    )
    gx = np.zeros_like(gray)
    gy = np.zeros_like(gray)
    gx[:, 1:-1] = gray[:, 2:] - gray[:, :-2]
    gy[1:-1, :] = gray[2:, :] - gray[:-2, :]
    mag = np.sqrt(gx * gx + gy * gy)
    pix = crop[mask]
    if len(pix) == 0:
        pix = crop.reshape(-1, 3)
    hist = []
    for channel in range(3):
        counts, _ = np.histogram(pix[:, channel], bins=8, range=(0, 256), density=True)
        hist.append(counts.astype(np.float32))
    red = pix[:, 0].astype(np.int16)
    green = pix[:, 1].astype(np.int16)
    blue = pix[:, 2].astype(np.int16)
    extras = np.array(
        [
            float(np.mean((red > green + 25) & (red > blue + 25))),
            float(np.mean((blue > red + 15) & (blue + 10 > green) & (blue > 80))),
            float(np.mean((green > red + 15) & (green > blue + 10))),
            float(np.mean((red > 200) & (green > 200) & (blue > 200))),
            float(np.mean((red < 55) & (green < 55) & (blue < 55))),
            crop.shape[1] / max(1, crop.shape[0]) / 3.0,
            float(mask.mean()),
        ],
        dtype=np.float32,
    )
    vec = np.concatenate(
        [
            gray.reshape(-1) * 1.0,
            mag.reshape(-1) * 0.7,
            color.reshape(-1) * 0.55,
            np.concatenate(hist) * 1.2,
            extras * 1.4,
        ]
    ).astype(np.float32)
    norm = float(np.linalg.norm(vec)) + 1e-8
    return vec / norm


def fit_matcher(
    labeled: list[LabeledCrop],
    *,
    booklet_count: int | None = None,
) -> FittedMatcher | None:
    """Fit PCA on every labeled crop and keep a gallery row for each picture."""
    usable = [item for item in labeled if item.element_id]
    unique_ids = {item.element_id for item in usable}
    if len(unique_ids) < 2 or len(usable) < 2:
        return None
    element_ids = [item.element_id for item in usable]
    raw = np.stack([embed_image(item.crop) for item in usable]).astype(np.float32)
    mean = raw.mean(axis=0)
    centered = raw - mean
    # Rows are samples. Economy SVD gives the booklets' main picture directions.
    _u, singular, vt = np.linalg.svd(centered, full_matrices=False)
    k = int(min(_PCA_MAX, max(1, len(usable) - 1), vt.shape[0]))
    # Drop directions that carry almost no booklet variation.
    keep = [i for i in range(k) if float(singular[i]) > 1e-5]
    if not keep:
        keep = [0]
    components = vt[keep].T.astype(np.float32)
    gallery = np.stack([_project(raw[i], mean, components) for i in range(len(usable))])
    books = booklet_count if booklet_count is not None else 1
    if books <= 1:
        note = (
            f"Fitted on {len(usable)} labeled parts-list pictures from this booklet only. "
            "Not trained on Rebrickable images. One booklet is not a high-accuracy claim."
        )
    else:
        note = (
            f"Fitted on {len(usable)} labeled parts-list pictures "
            f"({len(unique_ids)} element numbers) from {books} of Tim's booklets. "
            "Not trained on Rebrickable images. This is not a high-accuracy claim."
        )
    return FittedMatcher(
        element_ids=element_ids,
        mean=mean.astype(np.float32),
        components=components,
        gallery=gallery.astype(np.float32),
        raw_gallery=raw,
        note=note,
    )


def write_harvest_labels(
    labeled: list[LabeledCrop],
    folder: Path,
    *,
    booklet_id: str | None = None,
) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    rows = []
    for index, item in enumerate(labeled, start=1):
        name = f"{index:04d}_{item.element_id}.png"
        item.crop.save(folder / name)
        row = {
            "element_id": item.element_id,
            "quantity": item.quantity,
            "crop": name,
        }
        if booklet_id:
            row["booklet_id"] = booklet_id
        rows.append(row)
    path = folder / "labels.json"
    path.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
    return path


def _project(vec: np.ndarray, mean: np.ndarray, components: np.ndarray) -> np.ndarray:
    projected = (vec - mean) @ components
    norm = float(np.linalg.norm(projected)) + 1e-8
    return (projected / norm).astype(np.float32)


def _prepare(image: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    arr = np.asarray(image.convert("RGB"))
    mask = _foreground_mask(arr)
    if int(mask.sum()) < 8:
        mask = np.ones(mask.shape, dtype=bool)
    ys, xs = np.where(mask)
    pad = 1
    left = max(0, int(xs.min()) - pad)
    top = max(0, int(ys.min()) - pad)
    right = min(arr.shape[1], int(xs.max()) + 1 + pad)
    bottom = min(arr.shape[0], int(ys.max()) + 1 + pad)
    return arr[top:bottom, left:right], mask[top:bottom, left:right]


def _foreground_mask(arr: np.ndarray) -> np.ndarray:
    red = arr[:, :, 0].astype(np.int16)
    green = arr[:, :, 1].astype(np.int16)
    blue = arr[:, :, 2].astype(np.int16)
    white = (red >= 245) & (green >= 245) & (blue >= 245)
    pale = (red >= 165) & (green >= 200) & (blue >= 220) & (blue > red + 15) & (green > red)
    callout = (blue > red + 20) & (green > red + 10) & (red > 150) & (blue > 200)
    background = white | pale | callout
    # Some parts-list pages use a flat gray wash. White pieces stay visible there.
    if arr.shape[0] >= 2 and arr.shape[1] >= 2:
        border = np.concatenate(
            [arr[0], arr[-1], arr[:, 0], arr[:, -1]],
            axis=0,
        ).astype(np.int16)
        bg = np.median(border, axis=0)
        border_delta = np.max(np.abs(border - bg), axis=1)
        city_blue = float(bg[2]) >= 235 and float(bg[1]) >= 220 and float(bg[2]) > float(bg[0]) + 15
        if float(np.median(border_delta)) <= 12 and not city_blue:
            near = np.max(np.abs(arr.astype(np.int16) - bg), axis=2) <= 18
            return ~near
    return ~background
