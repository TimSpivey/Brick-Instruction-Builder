"""Shared data shapes for the pipeline.

Design note (human-builder approach)
------------------------------------
A booklet is not one pile of finished parts. A person builds step by step:
each numbered step adds a few pieces to what is already on the table.

So every booklet step becomes a *mini-model* — an incremental build state
(an LDraw submodel / STEP). Those mini-models are later composed into the
finished ``model.mpd``. Uncertain steps stop for human review instead of
guessing.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any
import json


class Confidence(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    UNKNOWN = "unknown"


class StepStatus(str, Enum):
    PENDING = "pending"
    PROPOSED = "proposed"
    NEEDS_REVIEW = "needs_review"
    ACCEPTED = "accepted"
    SKIPPED = "skipped"


@dataclass
class BoundingBox:
    """Crop box on a page image, in pixels (left, top, right, bottom)."""

    left: int
    top: int
    right: int
    bottom: int
    page: int


@dataclass
class PartCandidate:
    """One possible identity for a callout piece."""

    ldraw_part: str  # e.g. "3001.dat"
    ldraw_color: int  # LDraw color code
    quantity: int = 1
    score: float = 0.0
    evidence: str = ""  # short plain-language reason
    element_id: str = ""
    name: str = ""
    color_name: str = ""


@dataclass
class PlacedPart:
    """A part with a pose inside one step mini-model."""

    ldraw_part: str
    ldraw_color: int
    # LDraw type-1 line pose: x,y,z then 3x3 matrix row-major
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    a: float = 1.0
    b: float = 0.0
    c: float = 0.0
    d: float = 0.0
    e: float = 1.0
    f: float = 0.0
    g: float = 0.0
    h: float = 0.0
    i: float = 1.0
    confidence: Confidence = Confidence.UNKNOWN
    notes: str = ""


@dataclass
class Callout:
    """A parts box on a step page (picture + quantity)."""

    crop: BoundingBox | None = None
    quantity: int = 1
    candidates: list[PartCandidate] = field(default_factory=list)
    chosen: PartCandidate | None = None
    confidence: Confidence = Confidence.UNKNOWN
    kind: str = "part"  # part | context | sub_build | callout_box
    notes: str = ""
    crop_path: str = ""


@dataclass
class StepMiniModel:
    """One booklet step as its own incremental mini-model.

    This is the core unit of the pipeline: not a flat dump of final parts,
    but the build state after this step (pieces added here, plus a link to
    the previous step's state when needed).
    """

    step_number: int
    page: int
    status: StepStatus = StepStatus.PENDING
    main_picture: BoundingBox | None = None
    callouts: list[Callout] = field(default_factory=list)
    # Pieces placed during *this* step only
    added_parts: list[PlacedPart] = field(default_factory=list)
    # Optional LDraw submodel name for this step (e.g. "step_003.ldr")
    submodel_name: str = ""
    # Number printed in the booklet (City books often restart 1..N per bag).
    # ``step_number`` is our global order in the job; this is what Tim sees on paper.
    printed_number: int | None = None
    # Parent / previous step this builds on (main sequence or a sub-build)
    builds_on_step: int | None = None
    is_sub_build: bool = False
    needs_review: bool = False
    review_notes: str = ""
    omitted: list[str] = field(default_factory=list)
    # Pass 1: pixel box of the printed step digits
    number_box: BoundingBox | None = None
    # Which printed run this belongs to (City books restart 1…N per bag)
    sequence_id: int | None = None
    # Pass 3: big model picture vs the parts box for this step
    assembly: BoundingBox | None = None
    parts_list_box: BoundingBox | None = None
    parts_list_note: str = ""
    sub_build_numbers: list[int] = field(default_factory=list)

    def ensure_submodel_name(self) -> str:
        if not self.submodel_name:
            kind = "sub" if self.is_sub_build else "step"
            self.submodel_name = f"{kind}_{self.step_number:03d}.ldr"
        return self.submodel_name


@dataclass
class InventoryItem:
    """One line from a set inventory (budget of parts/colors)."""

    ldraw_part: str
    ldraw_color: int
    quantity: int
    name: str = ""
    element_id: str = ""
    color_name: str = ""
    rgb: str = ""
    ldraw_part_fallback: str = ""


@dataclass
class Job:
    """One conversion job: PDF (+ optional set number) → working folder."""

    job_id: str
    job_dir: Path
    pdf_path: Path
    set_number: str | None = None
    page_count: int = 0
    pdf_hash: str = ""
    inventory: list[InventoryItem] = field(default_factory=list)
    steps: list[StepMiniModel] = field(default_factory=list)
    omr_available: bool = False
    omr_note: str = ""

    @property
    def source_dir(self) -> Path:
        return self.job_dir / "source"

    @property
    def pages_dir(self) -> Path:
        return self.job_dir / "pages"

    @property
    def pages_text_dir(self) -> Path:
        return self.pages_dir / "text"

    @property
    def steps_dir(self) -> Path:
        return self.job_dir / "steps"

    @property
    def passes_dir(self) -> Path:
        return self.job_dir / "passes"

    @property
    def review_dir(self) -> Path:
        return self.job_dir / "review"

    @property
    def model_path(self) -> Path:
        return self.job_dir / "model.mpd"

    @property
    def report_path(self) -> Path:
        return self.job_dir / "report.md"

    @property
    def manifest_path(self) -> Path:
        return self.job_dir / "job.json"


def _to_jsonable(obj: Any) -> Any:
    if isinstance(obj, Path):
        return str(obj)
    if isinstance(obj, Enum):
        return obj.value
    if hasattr(obj, "__dataclass_fields__"):
        return {k: _to_jsonable(v) for k, v in asdict(obj).items()}
    if isinstance(obj, list):
        return [_to_jsonable(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _to_jsonable(v) for k, v in obj.items()}
    return obj


def save_job(job: Job) -> None:
    job.job_dir.mkdir(parents=True, exist_ok=True)
    job.source_dir.mkdir(exist_ok=True)
    job.pages_dir.mkdir(exist_ok=True)
    job.steps_dir.mkdir(exist_ok=True)
    payload = _to_jsonable(job)
    job.manifest_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def load_job(job_dir: Path) -> Job:
    """Reload a job manifest. Paths are restored as Path objects."""
    data = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    return _job_from_dict(data)


def _job_from_dict(data: dict[str, Any]) -> Job:
    inventory = [_inventory_from_dict(item) for item in data.get("inventory", [])]
    steps = [_step_from_dict(s) for s in data.get("steps", [])]
    return Job(
        job_id=data["job_id"],
        job_dir=Path(data["job_dir"]),
        pdf_path=Path(data["pdf_path"]),
        set_number=data.get("set_number"),
        page_count=int(data.get("page_count", 0)),
        pdf_hash=data.get("pdf_hash", ""),
        inventory=inventory,
        steps=steps,
        omr_available=bool(data.get("omr_available", False)),
        omr_note=data.get("omr_note", ""),
    )


def _inventory_from_dict(data: dict[str, Any]) -> InventoryItem:
    return InventoryItem(
        ldraw_part=data.get("ldraw_part", ""),
        ldraw_color=int(data.get("ldraw_color", 16)),
        quantity=int(data.get("quantity", 0)),
        name=data.get("name", ""),
        element_id=data.get("element_id", ""),
        color_name=data.get("color_name", ""),
        rgb=data.get("rgb", ""),
        ldraw_part_fallback=data.get("ldraw_part_fallback", ""),
    )


def _step_from_dict(data: dict[str, Any]) -> StepMiniModel:
    callouts = []
    for c in data.get("callouts", []):
        crop = BoundingBox(**c["crop"]) if c.get("crop") else None
        candidates = [_candidate_from_dict(pc) for pc in c.get("candidates", [])]
        chosen = _candidate_from_dict(c["chosen"]) if c.get("chosen") else None
        callouts.append(
            Callout(
                crop=crop,
                quantity=int(c.get("quantity", 1)),
                candidates=candidates,
                chosen=chosen,
                confidence=Confidence(c.get("confidence", "unknown")),
                kind=c.get("kind", "part"),
                notes=c.get("notes", ""),
                crop_path=c.get("crop_path", ""),
            )
        )
    added = []
    for p in data.get("added_parts", []):
        p = dict(p)
        conf = p.pop("confidence", "unknown")
        added.append(PlacedPart(**p, confidence=Confidence(conf)))
    main = BoundingBox(**data["main_picture"]) if data.get("main_picture") else None
    printed = data.get("printed_number")
    number_box = BoundingBox(**data["number_box"]) if data.get("number_box") else None
    assembly = BoundingBox(**data["assembly"]) if data.get("assembly") else None
    parts_list_box = (
        BoundingBox(**data["parts_list_box"]) if data.get("parts_list_box") else None
    )
    return StepMiniModel(
        step_number=int(data["step_number"]),
        page=int(data["page"]),
        status=StepStatus(data.get("status", "pending")),
        main_picture=main,
        callouts=callouts,
        added_parts=added,
        submodel_name=data.get("submodel_name", ""),
        printed_number=int(printed) if printed is not None else None,
        builds_on_step=data.get("builds_on_step"),
        is_sub_build=bool(data.get("is_sub_build", False)),
        needs_review=bool(data.get("needs_review", False)),
        review_notes=data.get("review_notes", ""),
        omitted=list(data.get("omitted", [])),
        number_box=number_box,
        sequence_id=data.get("sequence_id"),
        assembly=assembly,
        parts_list_box=parts_list_box,
        parts_list_note=data.get("parts_list_note", ""),
        sub_build_numbers=list(data.get("sub_build_numbers", [])),
    )


def _candidate_from_dict(data: dict[str, Any]) -> PartCandidate:
    return PartCandidate(
        ldraw_part=data.get("ldraw_part", ""),
        ldraw_color=int(data.get("ldraw_color", 16)),
        quantity=int(data.get("quantity", 1)),
        score=float(data.get("score", 0.0)),
        evidence=data.get("evidence", ""),
        element_id=data.get("element_id", ""),
        name=data.get("name", ""),
        color_name=data.get("color_name", ""),
    )
