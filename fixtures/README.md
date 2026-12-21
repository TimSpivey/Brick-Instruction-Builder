# Local fixtures (not committed)

Put instruction PDFs you are allowed to use **here** for local runs. Full official LEGO booklets are copyrighted — this folder is gitignored for `*.pdf` so those files stay on your machine and do not land in the public GitHub repo.

## Suggested file for the first real test

Tim’s test booklet is set **6590093**. Copy it into this folder as:

```text
fixtures/6590093.pdf
```

(About 9 MB / ~40 pages.) If you already have it in the Project uploads area, copy from there into this folder before running `bib`.

## Run intake + page render only

From the project root, after `python -m pip install -e .`:

```bash
bib run fixtures/6590093.pdf --set 6590093 --through pages
```

If you omit `--set`, intake will try to read the set number from the filename (`6590093.pdf` → `6590093`).

You should get a job folder under `jobs/` with:

- `source/instructions.pdf` — a copy of the booklet used for this job
- `pages/001.png` … — one picture per PDF page
- `pages/text/` — extracted text snippets when the PDF has a text layer
- `report.md` — a short early-stage report (page count, set id, paths)

Later stages (`layout`, identify, place, …) are still stubs; use `--through pages` until those are wired.
