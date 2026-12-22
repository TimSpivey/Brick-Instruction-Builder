"""Command-line entry point. Language stays plain — Tim is not a coder."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from brick_instruction_builder import __version__
from brick_instruction_builder.models import load_job
from brick_instruction_builder.pipeline import (
    run_check,
    run_check_steps,
    run_harvest,
    run_identify,
    run_intake,
    run_layout,
    run_pages,
    run_place,
    run_regions,
    run_review,
    run_steps,
    run_write,
)
from brick_instruction_builder.pipeline.review import list_uncertain_steps

THROUGH_CHOICES = (
    "pages",
    "steps",
    "check-steps",
    "regions",
    "layout",
    "identify",
    "place",
    "write",
)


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
    if job.inventory:
        print(f"  Inventory:  {len(job.inventory)} part line(s) loaded")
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
    print("Next: find the printed step numbers (pass 1):")
    print(f"  bib steps {job.job_dir}")
    return 0


def cmd_steps(args: argparse.Namespace) -> int:
    job = run_steps(_job_path(args.job))
    print(f"Pass 1 found {len(job.steps)} step number(s).")
    print(f"  Review: {job.passes_dir / '01-step-numbers' / 'index.html'}")
    print(f"  Report: {job.passes_dir / '01-step-numbers' / 'report.md'}")
    print()
    print("Next: check that the numbers form complete runs (pass 2):")
    print(f"  bib check-steps {job.job_dir}")
    return 0


def cmd_check_steps(args: argparse.Namespace) -> int:
    job = run_check_steps(_job_path(args.job))
    print("Pass 2 finished — sequence / completeness check.")
    print(f"  Review: {job.passes_dir / '02-completeness' / 'index.html'}")
    print(f"  Report: {job.passes_dir / '02-completeness' / 'report.md'}")
    print()
    print("Next: find each step’s assembly picture and parts list (pass 3):")
    print(f"  bib regions {job.job_dir}")
    return 0


def cmd_regions(args: argparse.Namespace) -> int:
    job = run_regions(_job_path(args.job))
    print(f"Pass 3 split {len(job.steps)} step(s) into assembly + parts list.")
    print(f"  Review: {job.passes_dir / '03-regions' / 'index.html'}")
    print(f"  Report: {job.passes_dir / '03-regions' / 'report.md'}")
    print()
    print("Next: identify each part in those lists (pass 4):")
    print(f"  bib identify {job.job_dir}")
    return 0


def cmd_layout(args: argparse.Namespace) -> int:
    job = run_layout(_job_path(args.job))
    print("Ran passes 1–3 (step numbers, completeness, assembly/parts list).")
    print(f"Detected {len(job.steps)} step(s).")
    print(f"  All-pass review: {job.review_dir / 'index.html'}")
    print(f"  Pass 3:          {job.passes_dir / '03-regions' / 'index.html'}")
    print()
    print("Next: identify parts:")
    print(f"  bib identify {job.job_dir}")
    return 0


def cmd_harvest(args: argparse.Namespace) -> int:
    source = Path(args.source)
    out = Path(args.out)
    results = run_harvest(
        source,
        out_root=out,
        set_number=args.set,
    )
    total = sum(item.crop_count for item in results)
    print(f"Harvested {total} labeled parts-list picture(s) from {len(results)} booklet(s).")
    print(f"  Folder: {out}")
    print("  PDFs and crops stay on this computer. They are not committed.")
    for item in results:
        set_label = item.set_number or "(set number not given)"
        print(
            f"  {item.pdf_name}: set {set_label}, "
            f"{item.crop_count} picture(s), pages {item.parts_list_pages or 'none found'}"
        )
    print()
    print("Next: identify a job so pass 4 can fit the matcher on these pictures:")
    print("  bib identify JOB")
    return 0


def cmd_identify(args: argparse.Namespace) -> int:
    job = run_identify(
        _job_path(args.job),
        harvest_dir=Path(args.harvest) if args.harvest else None,
    )
    uncertain = list_uncertain_steps(job)
    print("Pass 4 finished — part shortlists against the set inventory.")
    print(f"  Review: {job.passes_dir / '04-identify' / 'index.html'}")
    print(f"  All passes: {job.review_dir / 'index.html'}")
    if uncertain:
        print(f"  Steps that still need a person: {uncertain}")
    print()
    print("Next: propose stud placements and stop when unsure:")
    print(f"  bib place {job.job_dir}")
    return 0


def cmd_place(args: argparse.Namespace) -> int:
    job = run_place(_job_path(args.job), stop_on_uncertain=not args.continue_all)
    uncertain = list_uncertain_steps(job)
    placed = [s.step_number for s in job.steps if s.status.value == "proposed" and not s.needs_review]
    print("Placement pass finished.")
    print("  Stud connections only. Coordinates came from part geometry, not a guess.")
    print(f"  Proposed steps: {placed or 'none'}")
    print(f"  Review page: {job.passes_dir / '05-placement' / 'index.html'}")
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
    print("Open the picture review in a browser:")
    print(f"  {job.review_dir / 'index.html'}")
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
    print("Remember: empty step shells mean placement is not done yet.")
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
    if through == "layout":
        through = "regions"
    print(f"Brick Instruction Builder {__version__}")
    print("Passes: page pictures → step numbers → completeness → assembly/parts → identify → place.")
    print()

    job = run_intake(
        Path(args.pdf),
        set_number=args.set,
        jobs_root=Path(args.jobs_root) if args.jobs_root else None,
    )
    set_label = job.set_number or "(none)"
    print(f"Intake  → {job.job_dir}  (set {set_label})")

    job = run_pages(job.job_dir, scale=getattr(args, "scale", 2.0))
    print(f"Pages   → {job.page_count} page picture(s)")

    if through == "pages":
        print()
        print("Stopped after pages.")
        print(f"Job folder: {job.job_dir}")
        return 0

    job = run_steps(job.job_dir)
    print(f"Pass 1  → {len(job.steps)} step number(s)")
    print(f"         Review → {job.passes_dir / '01-step-numbers' / 'index.html'}")
    if through == "steps":
        print()
        print("Stopped after pass 1 (step numbers).")
        return 0

    job = run_check_steps(job.job_dir)
    print("Pass 2  → completeness check")
    print(f"         Review → {job.passes_dir / '02-completeness' / 'index.html'}")
    if through == "check-steps":
        print()
        print("Stopped after pass 2 (completeness).")
        return 0

    job = run_regions(job.job_dir)
    print(f"Pass 3  → assembly + parts list for {len(job.steps)} step(s)")
    print(f"         Review → {job.passes_dir / '03-regions' / 'index.html'}")
    if through == "regions":
        print()
        print("Stopped after pass 3 (assembly and parts list).")
        return 0

    job = run_identify(job.job_dir)
    print("Pass 4  → part shortlists")
    print(f"         Review → {job.passes_dir / '04-identify' / 'index.html'}")
    print(f"         All passes → {job.review_dir / 'index.html'}")
    if through == "identify":
        print()
        print("Stopped after pass 4 (identify). Placement is next.")
        print(f"Job folder: {job.job_dir}")
        return 0

    if not job.steps:
        print()
        print("No steps were detected, so place has nothing to do.")
        job = run_write(job.job_dir)
        print(f"Wrote empty step structure → {job.model_path.name}")
        return 0

    job = run_place(job.job_dir, stop_on_uncertain=True)
    uncertain = list_uncertain_steps(job)
    print("Pass 5  → stud placement")
    print(f"         Review → {job.passes_dir / '05-placement' / 'index.html'}")
    if through == "place":
        print()
        print("Stopped after pass 5 (placement).")
        print(f"Job folder: {job.job_dir}")
        return 0
    if uncertain:
        print(f"         Needs you on step(s): {uncertain}")

    job = run_write(job.job_dir)
    print(f"Write   → {job.model_path.name} + {job.report_path.name}")

    result = run_check(job.job_dir)
    print("Check   → see notes below")
    for note in result["notes"]:
        print(f"         • {note}")

    print()
    print("Done with the automated stretch. Placement is still unfinished.")
    print(f"Job folder: {job.job_dir}")
    print(f"Review:     {job.review_dir / 'index.html'}")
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

    p = sub.add_parser("steps", help="Pass 1: find printed step numbers only.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_steps)

    p = sub.add_parser("check-steps", help="Pass 2: check that step numbers look complete.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_check_steps)

    p = sub.add_parser("regions", help="Pass 3: assembly picture and parts list for each step.")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_regions)

    p = sub.add_parser("layout", help="Run passes 1–3 together (old command name).")
    p.add_argument("job", help="Job folder.")
    p.set_defaults(func=cmd_layout)

    p = sub.add_parser(
        "harvest",
        help="Copy labeled parts-list pictures from a PDF or a folder of PDFs.",
    )
    p.add_argument("source", help="One instruction PDF, or a folder of PDFs.")
    p.add_argument(
        "--set",
        dest="set",
        default=None,
        help="LEGO set number from the cover, if you know it. Not used as training data.",
    )
    p.add_argument(
        "--out",
        default="jobs/harvest",
        help="Folder for harvested pictures (default jobs/harvest). Keep this off git.",
    )
    p.set_defaults(func=cmd_harvest)

    p = sub.add_parser("identify", help="Pass 4: shortlist part + color for each callout.")
    p.add_argument("job", help="Job folder.")
    p.add_argument(
        "--harvest",
        default=None,
        help="Folder of harvested parts-list pictures from other booklets.",
    )
    p.set_defaults(func=cmd_identify)

    p = sub.add_parser("place", help="Propose placements; stop when unsure.")
    p.add_argument("job", help="Job folder.")
    p.add_argument(
        "--continue-all",
        action="store_true",
        help="Keep going after a step needs review (still will not invent poses).",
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
        help="Run intake→… in order. Stop with --through.",
    )
    p.add_argument("pdf", help="Path to the instruction PDF.")
    p.add_argument("--set", dest="set", default=None, help="LEGO set number, if you know it.")
    p.add_argument("--jobs-root", default="jobs", help="Folder where jobs are stored.")
    p.add_argument(
        "--through",
        choices=THROUGH_CHOICES,
        default="write",
        help=(
            "Stop after this stage. Recommended review stop: identify "
            "(all four reading passes)."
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
