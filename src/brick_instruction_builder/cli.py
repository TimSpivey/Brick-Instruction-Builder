"""Command-line entry point. Language stays plain — Tim is not a coder."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from brick_instruction_builder import __version__
from brick_instruction_builder.models import load_job
from brick_instruction_builder.pipeline import (
    run_check,
    run_identify,
    run_intake,
    run_layout,
    run_pages,
    run_place,
    run_review,
    run_write,
)
from brick_instruction_builder.pipeline.review import list_uncertain_steps


def _job_path(raw: str) -> Path:
    path = Path(raw)
    if path.is_dir() and (path / "job.json").is_file():
        return path
    if path.name == "job.json" and path.is_file():
        return path.parent
    raise SystemExit(
        f"I could not find a job at: {raw}\n"
        "Pass the job folder created by `bib intake` (it contains job.json)."
    )


def cmd_intake(args: argparse.Namespace) -> int:
    job = run_intake(
        Path(args.pdf),
        set_number=args.set,
        jobs_root=Path(args.jobs_root) if args.jobs_root else None,
    )
    print("Started a new job.")
    print(f"  Job folder: {job.job_dir}")
    print(f"  PDF copy:   {job.pdf_path}")
    if job.set_number:
        print(f"  Set number: {job.set_number}")
    else:
        print("  Set number: (not given — pass --set if you know it)")
    if job.omr_note:
        print(f"  Note:       {job.omr_note}")
    print()
    print("Next: turn the PDF into page pictures:")
    print(f"  bib pages {job.job_dir}")
    return 0


def cmd_pages(args: argparse.Namespace) -> int:
    job = run_pages(_job_path(args.job), scale=args.scale)
    print(f"Saved {job.page_count} page picture(s) in:")
    print(f"  {job.pages_dir}")
    print(f"Early report: {job.report_path}")
    print()
    print("Next: find booklet steps on those pages:")
    print(f"  bib layout {job.job_dir}")
    return 0


def cmd_layout(args: argparse.Namespace) -> int:
    job = run_layout(_job_path(args.job))
    print(f"Detected {len(job.steps)} step(s) and created mini-model shells.")
    print("Each booklet step is its own mini-model (not one flat parts dump).")
    print(f"  Step folders: {job.steps_dir}")
    print(f"  Flip through:  {job.steps_dir / 'index.html'}")
    print(f"  Report:        {job.steps_dir / 'layout_report.md'}")
    print()
    print("Method: tall step numbers from the PDF text (City-style heuristic).")
    print("Not ML — check the overlays if a page looks wrong.")
    print()
    print("Next: shortlist parts for each callout:")
    print(f"  bib identify {job.job_dir}")
    return 0


def cmd_identify(args: argparse.Namespace) -> int:
    job = run_identify(_job_path(args.job))
    uncertain = list_uncertain_steps(job)
    print("Part identification pass finished (stub).")
    if uncertain:
        print(f"  Steps that still need a person: {uncertain}")
    print()
    print("Next: propose where pieces go (stops on uncertainty by default):")
    print(f"  bib place {job.job_dir}")
    return 0


def cmd_place(args: argparse.Namespace) -> int:
    job = run_place(_job_path(args.job), stop_on_uncertain=not args.continue_all)
    uncertain = list_uncertain_steps(job)
    print("Placement pass finished.")
    print("  No fake poses were invented — uncertain steps stay open.")
    if uncertain:
        print(f"  Stopped for review at step(s): {uncertain}")
        print()
        print("Next: see what needs you:")
        print(f"  bib review {job.job_dir}")
    else:
        print()
        print("Next: write the LDraw file:")
        print(f"  bib write {job.job_dir}")
    return 0


def cmd_review(args: argparse.Namespace) -> int:
    job = run_review(_job_path(args.job), accept_step=args.accept)
    if args.accept is not None:
        print(f"Marked step {args.accept} as accepted.")
        print()
        print("You can continue placement:")
        print(f"  bib place {job.job_dir}")
        return 0

    uncertain = list_uncertain_steps(job)
    print(f"Job {job.job_id} — steps that need a person:")
    if not uncertain:
        print("  None. You can write the model file.")
        print(f"  bib write {job.job_dir}")
        return 0

    for step in job.steps:
        if step.step_number in uncertain:
            note = step.review_notes or "Please check this step."
            print(f"  Step {step.step_number} (page {step.page}): {note}")
    print()
    print("After you fix a step by hand (later: with a review UI), mark it:")
    print(f"  bib review {job.job_dir} --accept N")
    return 0


def cmd_write(args: argparse.Namespace) -> int:
    job = run_write(_job_path(args.job))
    print("Wrote the LDraw file and a plain report.")
    print(f"  Model:  {job.model_path}")
    print(f"  Report: {job.report_path}")
    print()
    print("Open the model in LeoCAD to look at it.")
    print("Remember: empty step shells mean vision/placement are not done yet.")
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    result = run_check(_job_path(args.job))
    print(f"Check for job {result['job_id']}:")
    print(f"  model.mpd present: {result['model_exists']}")
    print(f"  report.md present: {result['report_exists']}")
    print(f"  steps:             {result['steps']}")
    print(f"  parts placed:      {result['parts_placed']}")
    print(f"  inventory loaded:  {result['inventory_loaded']}")
    if result["uncertain_steps"]:
        print(f"  still need you:    {result['uncertain_steps']}")
    for note in result["notes"]:
        print(f"  • {note}")
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    """Run stages in order until ``--through`` or the first hard stop."""
    through = getattr(args, "through", "write") or "write"
    print(f"Brick Instruction Builder {__version__}")
    if through == "pages":
        print("Early path: intake → page pictures + short report.")
    elif through == "layout":
        print("Layout path: intake → page pictures → step detection + review folder.")
    else:
        print("Running the pipeline the way a person builds: one step at a time.")
    print()

    job = run_intake(
        Path(args.pdf),
        set_number=args.set,
        jobs_root=Path(args.jobs_root) if args.jobs_root else None,
    )
    set_label = job.set_number or "(none)"
    print(f"1/7 Intake  → {job.job_dir}  (set {set_label})")

    job = run_pages(job.job_dir, scale=getattr(args, "scale", 2.0))
    print(f"2/7 Pages   → {job.page_count} page picture(s)")
    print(f"         Report → {job.report_path}")

    if through == "pages":
        print()
        print("Stopped after pages (as requested with --through pages).")
        print(f"Job folder: {job.job_dir}")
        print(f"Pages:      {job.pages_dir}")
        print(f"Report:     {job.report_path}")
        print()
        print("Step detection is next when you are ready:")
        print(f"  bib layout {job.job_dir}")
        return 0

    job = run_layout(job.job_dir)
    print(f"3/7 Layout  → {len(job.steps)} step mini-model(s)")
    print(f"         Review → {job.steps_dir / 'index.html'}")

    if through == "layout":
        print()
        print("Stopped after layout (as requested with --through layout).")
        print(f"Job folder: {job.job_dir}")
        print(f"Steps:      {job.steps_dir}")
        print(f"Open:       {job.steps_dir / 'index.html'}")
        print(f"Report:     {job.steps_dir / 'layout_report.md'}")
        return 0

    if not job.steps:
        print()
        print("No steps were detected, so identify/place have nothing to do.")
        print(f"Check the layout report: {job.steps_dir / 'layout_report.md'}")
        job = run_write(job.job_dir)
        print(f"Wrote empty step structure → {job.model_path.name}")
        return 0

    job = run_identify(job.job_dir)
    print("4/7 Identify → shortlists (stub; review likely required)")

    job = run_place(job.job_dir, stop_on_uncertain=True)
    uncertain = list_uncertain_steps(job)
    print("5/7 Place    → stopped for uncertain steps (by design)")
    if uncertain:
        print(f"         Needs you on step(s): {uncertain}")

    job = run_write(job.job_dir)
    print(f"6/7 Write   → {job.model_path.name} + {job.report_path.name}")

    result = run_check(job.job_dir)
    print("7/7 Check   → see notes below")
    for note in result["notes"]:
        print(f"         • {note}")

    print()
    print("Done with the automated stretch. This is a scaffold, not a finished converter.")
    print(f"Job folder: {job.job_dir}")
    print(f"Review:     bib review {job.job_dir}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="bib",
        description=(
            "Brick Instruction Builder — turn a LEGO instruction PDF into an "
            "LDraw model, one booklet step (mini-model) at a time."
        ),
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"Brick Instruction Builder {__version__}",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("intake", help="Start a job from a PDF (and optional set number).")
    p.add_argument("pdf", help="Path to the instruction PDF on your computer.")
    p.add_argument("--set", dest="set", default=None, help="LEGO set number, if you know it.")
    p.add_argument("--jobs-root", default="jobs", help="Folder where jobs are stored.")
    p.set_defaults(func=cmd_intake)

    p = sub.add_parser("pages", help="Turn PDF pages into pictures (uses pypdfium2).")
    p.add_argument("job", help="Job folder from intake.")
    p.add_argument("--scale", type=float, default=2.0, help="Render scale (default 2.0).")
    p.set_defaults(func=cmd_pages)

    p = sub.add_parser("layout", help="Find steps/callouts; create step mini-models.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_layout)

    p = sub.add_parser("identify", help="Shortlist part + color for each callout.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_identify)

    p = sub.add_parser("place", help="Propose placements; stop when unsure.")
    p.add_argument("job", help="Job folder.")
    p.add_argument(
        "--continue-all",
        action="store_true",
        help="Do not stop at the first uncertain step (still will not invent poses).",
    )
    p.set_defaults(func=cmd_place)

    p = sub.add_parser("review", help="List steps that need you, or accept one step.")
    p.add_argument("job", help="Job folder.")
    p.add_argument(
        "--accept",
        type=int,
        default=None,
        metavar="N",
        help="Mark booklet step N as accepted after you checked it.",
    )
    p.set_defaults(func=cmd_review)

    p = sub.add_parser("write", help="Write model.mpd (step mini-models) and report.md.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_write)

    p = sub.add_parser("check", help="Sanity-check the job (inventory compare later).")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_check)

    p = sub.add_parser(
        "run",
        help="Run intake→…→write in order, stopping for uncertain steps.",
    )
    p.add_argument("pdf", help="Path to the instruction PDF.")
    p.add_argument("--set", dest="set", default=None, help="LEGO set number, if you know it.")
    p.add_argument("--jobs-root", default="jobs", help="Folder where jobs are stored.")
    p.add_argument(
        "--through",
        choices=("pages", "layout", "write"),
        default="write",
        help=(
            "Stop after this stage. Use 'pages' for intake + page images only; "
            "'layout' adds step detection + an HTML/step-folder review "
            "(recommended for checking what the app thinks is a step)."
        ),
    )
    p.add_argument(
        "--scale",
        type=float,
        default=2.0,
        help="Page render scale when running pages (default 2.0).",
    )
    p.set_defaults(func=cmd_run)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except BrokenPipeError:  # pragma: no cover
        return 0


if __name__ == "__main__":
    sys.exit(main())
