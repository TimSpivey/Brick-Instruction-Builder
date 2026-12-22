# Local fixtures (not committed)

Put instruction PDFs you are allowed to use **here** for local runs. Full official LEGO booklets are copyrighted — this folder is gitignored for `*.pdf` so those files stay on your machine and do not land in the public GitHub repo.

## Suggested file for the first real test

Tim’s test booklet is **LEGO City 60304** Road Plates. The downloaded instruction PDF is often named `6590093.pdf` (that number is the instruction document id, **not** the set number on the cover). Copy it here as:

```text
fixtures/6590093.pdf
```

## Run the four review passes

From the project root, after `python -m pip install -e .`:

```bash
bib run fixtures/6590093.pdf --set 60304 --through identify
```

Then open `jobs/<job-folder>/review/index.html` in a browser.

Pass `--set 60304`. If you omit `--set`, intake may infer `6590093` from the filename.
