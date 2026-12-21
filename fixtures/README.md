# Local fixtures (not committed)

Put instruction PDFs you are allowed to use **here** for local runs. Full official LEGO booklets are copyrighted — this folder is gitignored for `*.pdf` so those files stay on your machine and do not land in the public GitHub repo.

## Suggested file for the first real test

Tim’s test booklet is **LEGO City 60304** Road Plates. The downloaded instruction PDF is often named `6590093.pdf` (that number is the instruction document id, **not** the set number on the cover). Copy it here as:

```text
fixtures/6590093.pdf
```

(About 9 MB / ~40 pages.)

## Run through step detection

From the project root, after `python -m pip install -e .`:

```bash
bib run fixtures/6590093.pdf --set 60304 --through layout
```

Pass `--set 60304` so the job records the set on the cover. If you omit `--set`, intake may infer `6590093` from the filename.

You should get a job folder under `jobs/` with:

- `source/instructions.pdf` — a copy of the booklet used for this job
- `pages/001.png` … — one picture per PDF page
- `steps/index.html` — open in a browser to flip through “what the app thinks is a step”
- `steps/step_001/` … — `crop.png`, `overlay.png`, `meta.json` per step
- `steps/layout_report.md` — counts, multi-step pages, cover/parts-list notes

## Pages only (no step detection)

```bash
bib run fixtures/6590093.pdf --set 60304 --through pages
```
