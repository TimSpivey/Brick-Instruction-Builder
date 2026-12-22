"""Pass 2 — logic check that the step numbers look complete.

City booklets restart printed numbers (1, 2, 3…) for each small build, then
often run a longer 1…N sequence for the road. This pass groups those runs,
flags gaps or repeats, and notes pages with no step number.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from brick_instruction_builder.models import Job, load_job, save_job
from brick_instruction_builder.pipeline.pdftext import extract_page_texts
from brick_instruction_builder.pipeline.review_html import write_html
from brick_instruction_builder.pipeline.steps import run_steps


@dataclass
class SequenceRun:
    sequence_id: int
    printed: list[int]
    pages: list[int]
    global_steps: list[int]
    gaps: list[str] = field(default_factory=list)


@dataclass
class CompletenessResult:
    sequences: list[SequenceRun]
    flags: list[str]
    page_notes: list[str]
    ok: bool


def check_step_sequence(job: Job) -> CompletenessResult:
    flags: list[str] = []
    sequences: list[SequenceRun] = []
    current: SequenceRun | None = None
    seq_id = 0

    for step in job.steps:
        printed = step.printed_number
        if printed is None:
            flags.append(f"Global step {step.step_number} has no printed number.")
            continue
        start_new = current is None or printed == 1 and current.printed and printed <= current.printed[-1]
        if start_new:
            seq_id += 1
            current = SequenceRun(
                sequence_id=seq_id,
                printed=[],
                pages=[],
                global_steps=[],
            )
            sequences.append(current)
        assert current is not None
        if current.printed:
            expected = current.printed[-1] + 1
            if printed != expected:
                msg = (
                    f"Sequence {current.sequence_id}: after printed {current.printed[-1]} "
                    f"came {printed} (expected {expected})."
                )
                current.gaps.append(msg)
                flags.append(msg)
        elif printed != 1:
            msg = (
                f"Sequence {current.sequence_id} starts at printed {printed}, not 1."
            )
            current.gaps.append(msg)
            flags.append(msg)
        current.printed.append(printed)
        current.pages.append(step.page)
        current.global_steps.append(step.step_number)
        step.sequence_id = current.sequence_id

    if not job.steps:
        flags.append("No step numbers were found. Later passes have nothing to split.")

    page_notes = _page_notes(job) if job.pdf_path.is_file() else []
    ok = not flags
    return CompletenessResult(
        sequences=sequences,
        flags=flags,
        page_notes=page_notes,
        ok=ok,
    )


def run_check_steps(job_dir: Path) -> Job:
    job = load_job(job_dir)
    if job.page_count == 0:
        raise SystemExit(
            "No pages yet. Run the pages stage first:\n"
            f"  bib pages {job.job_dir}"
        )
    if not job.steps:
        # Allow running pass 2 even if the user skipped the pass-1 command.
        job = run_steps(job.job_dir)

    result = check_step_sequence(job)
    save_job(job)

    out = job.passes_dir / "02-completeness"
    out.mkdir(parents=True, exist_ok=True)
    write_pass2_report(job, result=result, out=out)
    job.report_path.write_text((out / "report.md").read_text(encoding="utf-8"), encoding="utf-8")
    return job


def write_pass2_report(job: Job, *, result: CompletenessResult, out: Path) -> Path:
    lines = [
        f"# Pass 2 — completeness check — job {job.job_id}",
        "",
        "This pass does **not** look at pictures. It only asks: do the printed step",
        "numbers form complete runs, and which pages have no step number?",
        "",
        "## How to review",
        "",
        "1. Open this folder’s `index.html` in a browser.",
        "2. Read the sequences below. A City booklet may restart at 1 several times — that is normal.",
        "3. A **gap** (for example 2 then 4) is a problem. Tell someone if you see one.",
        "",
        "## Result",
        "",
        f"- Steps found in pass 1: **{len(job.steps)}**",
        f"- Number runs (sequences): **{len(result.sequences)}**",
        f"- Logic check: **{'looks complete' if result.ok else 'flags to review'}**",
        "",
        "## Sequences",
        "",
    ]
    for seq in result.sequences:
        printed = " ".join(str(n) for n in seq.printed)
        pages = ", ".join(str(p) for p in seq.pages)
        lines.append(
            f"- Run {seq.sequence_id}: printed `{printed}` on pages {pages} "
            f"(global steps {seq.global_steps[0]}–{seq.global_steps[-1]})"
        )
        for gap in seq.gaps:
            lines.append(f"  - FLAG: {gap}")
    if not result.sequences:
        lines.append("- (none)")

    lines.extend(["", "## Flags", ""])
    if result.flags:
        for flag in result.flags:
            lines.append(f"- {flag}")
    else:
        lines.append("- None. Each run starts at 1 and counts up with no gaps.")

    lines.extend(["", "## Pages without a main step number", ""])
    for note in result.page_notes:
        lines.append(f"- {note}")

    lines.extend(
        [
            "",
            "## Honest limits",
            "",
            "- Restarting at 1 is expected in this City booklet (lamps, signs, then the road).",
            "- A finished-model overview page with no number is expected, not a missed step.",
            "- This check cannot see a step whose number failed to extract from the PDF text.",
            "",
            "## Next",
            "",
            "```bash",
            f"bib regions {job.job_dir}",
            "```",
            "",
        ]
    )
    report = out / "report.md"
    report.write_text("\n".join(lines), encoding="utf-8")

    flag_html = (
        "<div class='ok'><p>No sequence gaps. Restarts at 1 are listed as separate runs.</p></div>"
        if result.ok
        else "<div class='warn'><p>Some sequence problems were flagged. See the list below.</p></div>"
    )
    seq_rows = "".join(
        "<tr>"
        f"<td>{seq.sequence_id}</td>"
        f"<td>{' '.join(str(n) for n in seq.printed)}</td>"
        f"<td>{', '.join(str(p) for p in seq.pages)}</td>"
        f"<td>{'none' if not seq.gaps else '; '.join(seq.gaps)}</td>"
        "</tr>"
        for seq in result.sequences
    )
    notes = "".join(f"<li>{n}</li>" for n in result.page_notes)
    flags = "".join(f"<li>{f}</li>" for f in result.flags) or "<li>None</li>"
    body = f"""
  <h1>Pass 2 — did we find every step?</h1>
  <p>Set <strong>{job.set_number or "(unknown set)"}</strong> · {len(job.steps)} step number(s) ·
     {len(result.sequences)} number run(s)</p>
  {flag_html}
  <div class="note">
    <p>This page is a logic check only. Open pass 1 if you want to see the blue boxes on each page.</p>
  </div>
  <h2>Number runs</h2>
  <table>
    <tr><th>Run</th><th>Printed numbers</th><th>Pages</th><th>Gaps</th></tr>
    {seq_rows or "<tr><td colspan='4'>No steps</td></tr>"}
  </table>
  <h2>Flags</h2>
  <ul>{flags}</ul>
  <h2>Pages with no main step number</h2>
  <ul>{notes}</ul>
"""
    write_html(out / "index.html", title=f"Pass 2 completeness — {job.set_number or job.job_id}", body=body)
    (out / "check.json").write_text(
        json.dumps(
            {
                "ok": result.ok,
                "flags": result.flags,
                "sequences": [
                    {
                        "sequence_id": s.sequence_id,
                        "printed": s.printed,
                        "pages": s.pages,
                        "global_steps": s.global_steps,
                        "gaps": s.gaps,
                    }
                    for s in result.sequences
                ],
                "page_notes": result.page_notes,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    return report


def _page_notes(job: Job) -> list[str]:
    pages = extract_page_texts(job.pdf_path, page_count=job.page_count)
    steps_on = {s.page for s in job.steps}
    first_step_page = min(steps_on) if steps_on else None
    last_step_page = max(steps_on) if steps_on else None
    notes: list[str] = []
    for page in pages:
        if page.page in steps_on:
            continue
        long_ids = sum(1 for n in page.numbers if len(n.text) >= 5 and not n.followed_by_x)
        if page.page == 1:
            notes.append(f"Page {page.page}: cover / title — no build step expected.")
        elif page.page == 2:
            notes.append(
                f"Page {page.page}: apps / Instructions PLUS intro — no build step expected."
            )
        elif long_ids >= 8:
            notes.append(
                f"Page {page.page}: parts list (many long element numbers) — no build step expected."
            )
        elif not page.raw:
            notes.append(
                f"Page {page.page}: no text numbers — likely a photo, ad, or blank page."
            )
        elif (
            first_step_page
            and last_step_page
            and first_step_page < page.page < last_step_page
        ):
            notes.append(
                f"Page {page.page}: sits between build pages and has no step number. "
                "Often a finished-model overview; please glance at the page picture."
            )
        else:
            notes.append(
                f"Page {page.page}: no tall step number. Could be an overview, legal page, or back cover."
            )
    return notes
