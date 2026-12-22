"""Pass 5 — Place: propose stud connections, then check the step picture.

Each booklet step is its own mini-model. New pieces may only use ordinary
top-stud connections and right-angle turns. Coordinates come from part
geometry, never from a language model. If part ID is not high confidence,
or the step picture and the proposed fit disagree, the step stops for review.
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from PIL import Image, ImageDraw

from brick_instruction_builder.catalog.connectivity import load_connectivity
from brick_instruction_builder.catalog.inventory import load_bundled_inventory
from brick_instruction_builder.catalog.ldraw_render import LDrawRenderer, find_ldraw_root
from brick_instruction_builder.ldraw.writer import write_model_mpd, write_report
from brick_instruction_builder.models import (
    Confidence,
    Job,
    PlacedPart,
    StepMiniModel,
    StepStatus,
    load_job,
    save_job,
)
from brick_instruction_builder.pipeline.identify import run_identify
from brick_instruction_builder.pipeline.review_html import write_html
from brick_instruction_builder.placement.compare import (
    best_yaw_score,
    load_assembly_picture,
    pictures_agree,
)
from brick_instruction_builder.placement.search import Candidate, ModelState, PlacementEngine


def run_place(job_dir: Path, *, stop_on_uncertain: bool = True) -> Job:
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )
    if not job.steps:
        save_job(job)
        return job
    if not any(_step_identified(step) for step in job.steps):
        job = run_identify(job.job_dir)
    if not job.inventory:
        job.inventory = load_bundled_inventory(job.set_number)

    extra = []
    fallbacks: dict[str, str] = {}
    for item in job.inventory:
        extra.append(item.ldraw_part)
        if item.ldraw_part_fallback:
            extra.append(item.ldraw_part_fallback)
            fallbacks[item.ldraw_part] = item.ldraw_part_fallback
    catalog = load_connectivity(set_number=job.set_number, extra_parts=extra)
    engine = PlacementEngine(catalog)
    renderer, ldraw_note = _maybe_renderer()

    out = job.passes_dir / "05-placement"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)
    sub_dir = job.job_dir / "submodels"
    if sub_dir.exists():
        shutil.rmtree(sub_dir)
    sub_dir.mkdir(parents=True, exist_ok=True)

    sequence_model: dict[int, ModelState] = {}
    sequence_yaw: dict[int, int] = {}
    sequence_blocked: dict[int, int] = {}
    stats = {
        "placed": 0,
        "review": 0,
        "skipped_empty": 0,
        "parts_placed": 0,
        "ldraw_note": ldraw_note,
        "connectivity": catalog.source,
        "stopped_early": False,
    }

    for step in job.steps:
        seq = int(step.sequence_id or 1)
        if step.printed_number == 1 or seq not in sequence_model:
            sequence_model[seq] = ModelState()
            sequence_yaw[seq] = 0
            step.builds_on_step = None
        else:
            prev = _previous_in_sequence(job, step)
            step.builds_on_step = prev.step_number if prev else None

        folder = out / f"step_{step.step_number:03d}"
        folder.mkdir(parents=True, exist_ok=True)
        picture = _assembly_image(job, step)
        if picture is not None:
            picture.save(folder / "assembly.png")
        working = sequence_model[seq].copy()

        blocked_at = sequence_blocked.get(seq)
        if blocked_at is not None:
            _mark_review(
                step,
                f"Stopped because global step {blocked_at} in this build still needs a person. "
                "Later poses were not guessed.",
            )
            _write_step_artifacts(
                job, step, folder, sub_dir, sequence_model[seq], renderer, sequence_yaw[seq], picture
            )
            stats["review"] += 1
            save_job(job)
            if stop_on_uncertain:
                stats["stopped_early"] = True
                break
            continue

        reason = _precheck(step)
        if reason:
            _mark_review(step, reason)
            sequence_blocked[seq] = step.step_number
            _write_step_artifacts(
                job, step, folder, sub_dir, sequence_model[seq], renderer, sequence_yaw[seq], picture
            )
            stats["review"] += 1
            save_job(job)
            if stop_on_uncertain:
                stats["stopped_early"] = True
                break
            continue

        model = sequence_model[seq]
        working = model.copy()
        new_parts = _physical_parts(step)
        if not new_parts:
            ok, note, yaw = _check_picture(
                picture, model, renderer, preferred_yaw=sequence_yaw[seq]
            )
            if model.parts and ok:
                step.added_parts = []
                step.status = StepStatus.PROPOSED
                step.needs_review = False
                step.review_notes = (
                    "No new parts on this step. The model so far still matches the picture. "
                    + note
                )
                sequence_yaw[seq] = yaw
                stats["skipped_empty"] += 1
                stats["placed"] += 1
            else:
                _mark_review(
                    step,
                    "This step adds no new parts (join or overview). "
                    + (note or "The picture does not match a stud-only model so far."),
                )
                sequence_blocked[seq] = step.step_number
                stats["review"] += 1
            _write_step_artifacts(
                job, step, folder, sub_dir, sequence_model[seq], renderer, sequence_yaw[seq], picture
            )
            save_job(job)
            if step.needs_review and stop_on_uncertain:
                stats["stopped_early"] = True
                break
            continue

        working = model.copy()
        added: list[PlacedPart] = []
        fail = ""
        yaw = sequence_yaw[seq]
        for ldraw_part, color, fallback in new_parts:
            candidates, why = engine.propose_poses(
                working,
                ldraw_part=ldraw_part,
                ldraw_color=color,
                fallback=fallback or fallbacks.get(ldraw_part, ""),
            )
            if not candidates:
                fail = why or f"Could not place {ldraw_part}."
                break
            chosen, yaw, score_note, ok = _pick_candidate(
                picture,
                working,
                candidates,
                engine,
                renderer,
                preferred_yaw=yaw,
            )
            if not ok or chosen is None:
                fail = score_note
                # Keep the best attempt on the review page only.
                if chosen is not None:
                    _save_attempt_render(
                        folder, working, chosen, engine, renderer, yaw
                    )
                break
            conn = engine.lookup(ldraw_part, fallback=fallback)
            working.parts.append(chosen.part)
            if conn is not None:
                working.connectivity.append(conn)
            added.append(chosen.part)

        if fail:
            step.added_parts = []
            _mark_review(step, fail)
            sequence_blocked[seq] = step.step_number
            stats["review"] += 1
        else:
            ok, note, yaw = _check_picture(
                picture, working, renderer, preferred_yaw=yaw
            )
            if not ok:
                step.added_parts = []
                _mark_review(
                    step,
                    "The step picture and the proposed fit disagree. " + note,
                )
                sequence_blocked[seq] = step.step_number
                stats["review"] += 1
                _save_model_render(folder / "proposed.png", working, renderer, yaw)
            else:
                for part in added:
                    part.confidence = Confidence.HIGH
                step.added_parts = added
                step.status = StepStatus.PROPOSED
                step.needs_review = False
                step.review_notes = (
                    f"Proposed {len(added)} stud placement(s). {note} "
                    "Please still glance at the overlay."
                )
                sequence_model[seq] = working
                sequence_yaw[seq] = yaw
                stats["placed"] += 1
                stats["parts_placed"] += len(added)

        _write_step_artifacts(
            job,
            step,
            folder,
            sub_dir,
            working,
            renderer,
            sequence_yaw[seq],
            picture,
        )
        save_job(job)
        if step.needs_review and stop_on_uncertain:
            stats["stopped_early"] = True
            break

    write_model_mpd(job)
    write_report(job)
    _write_place_report(job, out=out, stats=stats)
    _write_place_html(job, out=out, stats=stats)
    job.report_path.write_text((out / "report.md").read_text(encoding="utf-8"), encoding="utf-8")
    _write_master_review(job)
    save_job(job)
    (out / "stats.json").write_text(json.dumps(stats, indent=2) + "\n", encoding="utf-8")
    return job


def _step_identified(step: StepMiniModel) -> bool:
    return any(c.kind == "part" and (c.candidates or c.chosen) for c in step.callouts) or (
        not any(c.kind == "part" for c in step.callouts)
    )


def _previous_in_sequence(job: Job, step: StepMiniModel) -> StepMiniModel | None:
    prev = None
    for other in job.steps:
        if other.step_number >= step.step_number:
            break
        if other.sequence_id == step.sequence_id:
            prev = other
    return prev


def _precheck(step: StepMiniModel) -> str:
    note = (step.parts_list_note or "").lower()
    if "copied the list" in note or "listed with global step" in note:
        return (
            "The parts list on this step was copied from another picture, "
            "so the added pieces are not trusted."
        )
    weak = []
    for callout in step.callouts:
        if callout.kind != "part":
            continue
        if callout.confidence != Confidence.HIGH or callout.chosen is None:
            weak.append(callout)
    if weak:
        return (
            "Part ID is not high confidence on this step, so placement stopped. "
            "A shortlist is not enough to pick a 3D pose."
        )
    return ""


def _physical_parts(step: StepMiniModel) -> list[tuple[str, int, str]]:
    parts: list[tuple[str, int, str]] = []
    for callout in step.callouts:
        if callout.kind != "part" or callout.chosen is None:
            continue
        qty = max(1, int(callout.quantity or 1))
        for _ in range(qty):
            parts.append(
                (
                    callout.chosen.ldraw_part,
                    callout.chosen.ldraw_color,
                    "",
                )
            )
    return parts


def _pick_candidate(
    picture: Image.Image | None,
    model: ModelState,
    candidates: list[Candidate],
    engine: PlacementEngine,
    renderer: LDrawRenderer | None,
    *,
    preferred_yaw: int,
) -> tuple[Candidate | None, int, str, bool]:
    if picture is None:
        return None, preferred_yaw, "No assembly picture to check the fit against.", False
    if renderer is None:
        return None, preferred_yaw, (
            "LDraw library not found, so the proposed fit could not be rendered "
            "against the step picture."
        ), False
    scored: list[tuple[float, Candidate, int, str]] = []
    # Prefer better-connected poses, then keep the search small.
    shortlist = candidates[:24]
    for cand in shortlist:
        trial = model.copy()
        trial.parts.append(cand.part)
        conn = engine.lookup(cand.part.ldraw_part)
        if conn is not None:
            trial.connectivity.append(conn)
        renders = {}
        yaws = [preferred_yaw] if model.parts else [0, 1, 2, 3]
        if model.parts and preferred_yaw not in yaws:
            yaws.append(preferred_yaw)
        if model.parts:
            yaws = [preferred_yaw, (preferred_yaw + 1) % 4, (preferred_yaw + 2) % 4, (preferred_yaw + 3) % 4]
        for yaw in yaws:
            img = renderer.render_parts(trial.parts, size=180, yaw_turns=yaw)
            if img is not None:
                renders[yaw] = img
        if not renders:
            continue
        best = best_yaw_score(picture, renders)
        scored.append((best.score, cand, best.yaw_turns, f"Picture check {best.score:.2f}."))
    if not scored:
        return None, preferred_yaw, "Could not render any legal stud fit.", False
    scored.sort(key=lambda row: row[0], reverse=True)
    best_score, best_cand, best_yaw, note = scored[0]
    runner = None
    if len(scored) > 1:
        # Ignore near-duplicate symmetric poses of the same score.
        for score, _c, _y, _n in scored[1:]:
            if abs(score - best_score) > 1e-6:
                from brick_instruction_builder.placement.compare import PictureScore

                runner = PictureScore(score, 0, 0, 0, 0)
                break
    from brick_instruction_builder.placement.compare import PictureScore

    best_full = None
    # Recover iou/color from the winning render for the accept/reject rules.
    renders = {}
    trial = model.copy()
    trial.parts.append(best_cand.part)
    conn = engine.lookup(best_cand.part.ldraw_part)
    if conn is not None:
        trial.connectivity.append(conn)
    for yaw_i in range(4):
        img = renderer.render_parts(trial.parts, size=180, yaw_turns=yaw_i)
        if img is not None:
            renders[yaw_i] = img
    from brick_instruction_builder.placement.compare import best_yaw_score as _best

    best_full = _best(picture, renders) if renders else PictureScore(best_score, best_yaw, 0, 0, 0)
    ok, agree_note = pictures_agree(
        best_full,
        runner,
        require_unique=bool(model.parts),
    )
    return best_cand, best_yaw, agree_note if not ok else note, ok


def _check_picture(
    picture: Image.Image | None,
    model: ModelState,
    renderer: LDrawRenderer | None,
    *,
    preferred_yaw: int,
) -> tuple[bool, str, int]:
    if not model.parts:
        return False, "Nothing has been placed in this build yet.", preferred_yaw
    if picture is None:
        return False, "No assembly picture to check.", preferred_yaw
    if renderer is None:
        return False, "LDraw library not found, so the fit could not be checked.", preferred_yaw
    renders = {}
    for yaw in range(4):
        img = renderer.render_parts(model.parts, size=180, yaw_turns=yaw)
        if img is not None:
            renders[yaw] = img
    if not renders:
        return False, "The proposed model could not be rendered.", preferred_yaw
    best = best_yaw_score(picture, renders)
    ok, note = pictures_agree(best, None, require_unique=False)
    return ok, note, best.yaw_turns if ok else preferred_yaw


def _mark_review(step: StepMiniModel, reason: str) -> None:
    step.needs_review = True
    step.status = StepStatus.NEEDS_REVIEW
    step.added_parts = []
    step.review_notes = reason


def _assembly_image(job: Job, step: StepMiniModel) -> Image.Image | None:
    path = job.passes_dir / "03-regions" / f"step_{step.step_number:03d}" / "assembly.png"
    if path.is_file():
        return load_assembly_picture(path)
    if step.assembly:
        page = job.pages_dir / f"{step.assembly.page:03d}.png"
        if page.is_file():
            with Image.open(page) as im:
                rgb = im.convert("RGB")
                box = (
                    max(0, step.assembly.left),
                    max(0, step.assembly.top),
                    min(rgb.width, step.assembly.right),
                    min(rgb.height, step.assembly.bottom),
                )
                if box[2] > box[0] and box[3] > box[1]:
                    return rgb.crop(box)
    return None


def _maybe_renderer() -> tuple[LDrawRenderer | None, str]:
    root = find_ldraw_root()
    if root is None:
        return None, (
            "LDraw library not found. Placement can still list stops, but it will "
            "not accept a fit without a render check. Set LDRAWDIR."
        )
    return LDrawRenderer(root), f"LDraw renders from `{root}`."


def _write_step_artifacts(
    job: Job,
    step: StepMiniModel,
    folder: Path,
    sub_dir: Path,
    model: ModelState,
    renderer: LDrawRenderer | None,
    yaw: int,
    picture: Image.Image | None,
) -> None:
    name = step.ensure_submodel_name()
    body = _submodel_text(step)
    (folder / name).write_text(body, encoding="utf-8")
    (sub_dir / name).write_text(body, encoding="utf-8")
    step_folder = job.steps_dir / f"step_{step.step_number:03d}"
    step_folder.mkdir(parents=True, exist_ok=True)
    (step_folder / name).write_text(body, encoding="utf-8")
    render = None
    if renderer is not None and model.parts:
        render = renderer.render_parts(model.parts, size=220, yaw_turns=yaw)
        if render is not None:
            render.save(folder / "model.png")
    overlay = _overlay(picture, render, step)
    overlay.save(folder / "overlay.png")
    meta = {
        "global_step": step.step_number,
        "printed_number": step.printed_number,
        "status": step.status.value,
        "needs_review": step.needs_review,
        "review_notes": step.review_notes,
        "added_parts": [
            {
                "ldraw_part": p.ldraw_part,
                "ldraw_color": p.ldraw_color,
                "x": p.x,
                "y": p.y,
                "z": p.z,
                "notes": p.notes,
            }
            for p in step.added_parts
        ],
    }
    (folder / "place.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")


def _submodel_text(step: StepMiniModel) -> str:
    name = step.ensure_submodel_name()
    lines = [
        f"0 FILE {name}",
        f"0 Booklet step {step.step_number} (printed {step.printed_number}, page {step.page})",
        "0 Name: " + name,
        "0 Author: Brick Instruction Builder",
        "0 // Stud-only first placement pass. Review before trusting poses.",
    ]
    if step.needs_review:
        lines.append(f"0 REVIEW: {step.review_notes}")
        lines.append("0 TODO: placement not accepted")
    for part in step.added_parts:
        lines.append(
            f"1 {part.ldraw_color} {part.x:g} {part.y:g} {part.z:g} "
            f"{part.a:g} {part.b:g} {part.c:g} {part.d:g} {part.e:g} {part.f:g} "
            f"{part.g:g} {part.h:g} {part.i:g} {part.ldraw_part}"
        )
    lines.append("0 STEP")
    lines.append("")
    return "\n".join(lines)


def _overlay(
    picture: Image.Image | None,
    render: Image.Image | None,
    step: StepMiniModel,
) -> Image.Image:
    left = picture.convert("RGB") if picture is not None else Image.new("RGB", (220, 160), (240, 240, 240))
    right = render.convert("RGB") if render is not None else Image.new("RGB", (220, 160), (250, 250, 250))
    left.thumbnail((320, 240))
    right.thumbnail((320, 240))
    h = max(left.height, right.height) + 36
    canvas = Image.new("RGB", (left.width + right.width + 24, h), (255, 255, 255))
    canvas.paste(left, (8, 28))
    canvas.paste(right, (16 + left.width, 28))
    draw = ImageDraw.Draw(canvas)
    status = "needs review" if step.needs_review else "proposed"
    draw.text((8, 8), f"Step {step.step_number}  booklet picture", fill=(20, 20, 20))
    draw.text((16 + left.width, 8), f"Proposed fit ({status})", fill=(20, 20, 20))
    return canvas


def _save_model_render(
    path: Path,
    model: ModelState,
    renderer: LDrawRenderer | None,
    yaw: int,
) -> None:
    if renderer is None or not model.parts:
        return
    img = renderer.render_parts(model.parts, size=220, yaw_turns=yaw)
    if img is not None:
        img.save(path)


def _save_attempt_render(
    folder: Path,
    model: ModelState,
    chosen: Candidate,
    engine: PlacementEngine,
    renderer: LDrawRenderer | None,
    yaw: int,
) -> None:
    trial = model.copy()
    trial.parts.append(chosen.part)
    conn = engine.lookup(chosen.part.ldraw_part)
    if conn is not None:
        trial.connectivity.append(conn)
    _save_model_render(folder / "attempt.png", trial, renderer, yaw)


def _write_place_report(job: Job, *, out: Path, stats: dict) -> None:
    review = [s.step_number for s in job.steps if s.needs_review]
    placed = [s.step_number for s in job.steps if s.status == StepStatus.PROPOSED and not s.needs_review]
    lines = [
        f"# Pass 5 — placement — job {job.job_id}",
        "",
        "Each step starts from the model so far. New pieces may only snap onto",
        "ordinary top studs, with right-angle turns. The proposed fit is then",
        "rendered and compared with the booklet picture. If they disagree, or",
        "part ID is not high confidence, the step stops for review.",
        "",
        "No language model wrote these coordinates.",
        "",
        "## How to review",
        "",
        "1. Open this file in a browser:",
        f"   `{out / 'index.html'}`",
        "2. Left picture = booklet assembly. Right picture = proposed fit.",
        "3. A red **needs review** row is a stop, not a finished pose.",
        "",
        "## Summary",
        "",
        f"- Steps in this job: **{len(job.steps)}**",
        f"- Steps with a proposed fit: **{stats['placed']}**",
        f"- Steps stopped for review: **{stats['review']}**",
        f"- Parts placed: **{stats['parts_placed']}**",
        f"- Connectivity: {stats['connectivity']}",
        f"- LDraw: {stats['ldraw_note']}",
        f"- Steps that still need a person: {review or 'none'}",
        f"- Proposed steps: {placed or 'none'}",
        "",
        "## Honest limits",
        "",
        "- Stud-only, right-angle, ordinary bricks/plates/tiles/slopes.",
        "- No Technic, minifigures, stickers, hinges, clips, bars, or pins.",
        "- Road plates join with clips. This pass will not guess that join.",
        "- A picture check can still be fooled by a bad crop or a turned model.",
        "- Empty step shells mean placement stopped. Do not treat them as a finished model.",
        "",
    ]
    (out / "report.md").write_text("\n".join(lines), encoding="utf-8")


def _write_place_html(job: Job, *, out: Path, stats: dict) -> None:
    nav = []
    sections = []
    for step in job.steps:
        nav.append(f'<a href="#step-{step.step_number:03d}">{step.step_number}</a>')
        folder = f"step_{step.step_number:03d}"
        klass = "warn" if step.needs_review else "ok"
        overlay = out / folder / "overlay.png"
        img = (
            f"<p><img src='{folder}/overlay.png' alt='overlay'/></p>"
            if overlay.is_file()
            else ""
        )
        sections.append(
            f'<section id="step-{step.step_number:03d}">'
            f"<h2>Global step {step.step_number} "
            f"(printed {step.printed_number}, page {step.page})</h2>"
            f"<div class='{klass}'><p><strong>{step.status.value}</strong> — "
            f"{step.review_notes or 'No note.'}</p></div>"
            f"{img}"
            f"<p>LDraw: <code>{folder}/{step.ensure_submodel_name()}</code></p>"
            "</section>"
        )
    body = f"""
  <h1>Pass 5 — placement</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> ·
     {stats['placed']} proposed · {stats['review']} need review</p>
  <div class="note">
    <p>Stud-only first pass. If the picture and the fit disagree, the step stays open.</p>
    <p>{stats['ldraw_note']}</p>
  </div>
  <p class="nav"><strong>Jump:</strong> {" · ".join(nav)}</p>
  {"".join(sections)}
"""
    write_html(out / "index.html", title=f"Pass 5 placement — {job.set_number or job.job_id}", body=body)
    # Copy a convenient index next to the job review files.
    write_html(
        job.review_dir / "placement.html",
        title=f"Pass 5 placement — {job.set_number or job.job_id}",
        body=body.replace("src='step_", "src='../passes/05-placement/step_"),
    )


def _write_master_review(job: Job) -> None:
    job.review_dir.mkdir(parents=True, exist_ok=True)
    links = []
    for name, label in (
        ("01-step-numbers", "Pass 1 — step numbers"),
        ("02-completeness", "Pass 2 — completeness check"),
        ("03-regions", "Pass 3 — assembly and parts list"),
        ("04-identify", "Pass 4 — identify parts"),
        ("05-placement", "Pass 5 — placement"),
    ):
        rel = Path("..") / "passes" / name / "index.html"
        target = job.passes_dir / name / "index.html"
        if target.is_file():
            links.append(f'<li><a href="{rel.as_posix()}">{label}</a></li>')
    body = f"""
  <h1>Review all passes</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> · job <code>{job.job_id}</code></p>
  <div class="note">
    <p>Open each pass in order. Pass 5 proposes stud placements and stops when
       the booklet picture and the fit disagree.</p>
  </div>
  <ol>
    {"".join(links)}
  </ol>
"""
    write_html(job.review_dir / "index.html", title=f"Review — {job.set_number or job.job_id}", body=body)
    write_html(
        job.job_dir / "review.html",
        title=f"Review — {job.set_number or job.job_id}",
        body=body.replace('href="../passes/', 'href="passes/'),
    )
