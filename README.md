# Brick Instruction Builder

Turn a **LEGO building-instruction PDF** into an **LDraw model file** you can open in [LeoCAD](https://www.leocad.org/).

This is an early **MVP scaffold**. The folders, commands, and step structure are real. The “look at the pictures and place the bricks” brains are **not** finished yet — those stages stop and ask you instead of guessing.

LEGO is a trademark of the LEGO Group. This project is independent and not affiliated with or endorsed by the LEGO Group.

---

## What this does (in plain English)

A booklet is a sequence of pictures for a **person** building on a table. It does **not** contain 3D coordinates.

So this tool follows the booklet the way a human builder would:

1. Open the PDF and save each page as a picture.
2. Find each numbered **step**.
3. For that step only, figure out which new pieces were added (and their colors).
4. Figure out where those pieces sit on the model so far.
5. If anything is unclear, **stop and ask you** — it will not keep going with a wrong guess.
6. Save a model file (`model.mpd`) plus a short report of what still needs work.

### The important design idea: every step is a mini-model

When you build a set, you do not dump every brick at once. You finish step 1, then step 2, and so on.

This project stores **each booklet step as its own mini-model** (an LDraw submodel / build step). Those mini-models are then composed into the finished `model.mpd`. That is different from one flat list of all final parts with no step structure.

---

## What the MVP is for (and what it is not)

**Good first targets**

- Small official-style sets (roughly under ~150 pieces)
- Ordinary stud parts: bricks, plates, tiles, slopes
- You are willing to review uncertain steps

**Not promised (do not expect these yet)**

- One-click unattended conversion of any booklet
- Technic pins, axles, and complex connections
- Minifigure assembly
- Stickers
- Large or highly detailed sets

---

## How a non-coder runs this

You need a computer with **Python 3.10 or newer**. On Mac or Windows, install Python from [python.org](https://www.python.org/downloads/) if you do not already have it. On Linux, use your usual package manager.

### 1. Download this project

If you use GitHub Desktop or `git`, clone this repository. Or download the ZIP from GitHub and unzip it. Open a terminal (Terminal on Mac, PowerShell or Command Prompt on Windows) and go into the project folder:

```bash
cd Brick-Instruction-Builder
```

### 2. Create a private Python environment (recommended)

```bash
python -m venv .venv
```

Activate it:

- **Mac / Linux:** `source .venv/bin/activate`
- **Windows (PowerShell):** `.venv\Scripts\Activate.ps1`

### 3. Install this tool

```bash
python -m pip install -e .
```

That also installs `pypdfium2`, which turns PDF pages into pictures. (We use **pypdfium2**, not PyMuPDF.)

### 4. Get an instruction PDF

Download the official building instructions for your set from [LEGO’s building instructions page](https://www.lego.com/en-us/service/building-instructions). Keep the PDF on your computer. You will point the tool at that file path.

Please respect LEGO’s rules about instruction booklets — this tool is meant for **your own local use** of PDFs you are allowed to have.

### 5. Put your PDF somewhere local

Official booklets are copyrighted. Keep them on your machine. A convenient place in this repo is the gitignored `fixtures/` folder (see `fixtures/README.md`):

```bash
# example: Tim's first test set
cp /path/to/6590093.pdf fixtures/6590093.pdf
```

### 6. Run the early pipeline (intake + pages)

For the first real booklet, stop after page pictures and a short report:

```bash
bib run fixtures/6590093.pdf --set 6590093 --through pages
```

If the filename starts with the set number (like `6590093.pdf`), you can omit `--set` and intake will infer it.

You should get a `jobs/<job-folder>/` with:

- `source/instructions.pdf` — a copy of the booklet for this job
- `pages/001.png` … — one picture per PDF page
- `pages/text/` — text snippets when the PDF has a text layer
- `report.md` — early-stage report (set id, page count, paths)

**Full stub pipeline** (still stops for human review; layout/ID/place are stubs):

```bash
bib run path/to/instructions.pdf --set 12345
```

**Or run one stage at a time** (same order a builder would):

```bash
bib intake path/to/instructions.pdf --set 12345
bib pages jobs/<job-folder>
bib layout jobs/<job-folder>
bib identify jobs/<job-folder>
bib place jobs/<job-folder>
bib review jobs/<job-folder>
bib write jobs/<job-folder>
bib check jobs/<job-folder>
```

The `intake` command prints the exact `jobs/...` folder name to use.

### 7. Open the result

- `jobs/<job-folder>/report.md` — what happened so far (after `--through pages`, this is the early report)
- `jobs/<job-folder>/pages/` — pictures of each PDF page
- `jobs/<job-folder>/source/` — booklet copy used for the job
- `jobs/<job-folder>/model.mpd` — after `bib write`; open in LeoCAD
- `jobs/<job-folder>/steps/` — one mini-model shell per booklet step (after `bib layout`)

Until vision and placement are implemented, the model file will mainly show the **step structure**, not a finished brick-perfect build. That is expected for this scaffold.

---

## Commands at a glance

| Command | What it does |
| --- | --- |
| `bib intake PDF [--set N]` | Start a job folder for one booklet |
| `bib pages JOB` | Save each PDF page as a PNG picture |
| `bib layout JOB` | Create one mini-model shell per step |
| `bib identify JOB` | Shortlist part + color for callouts (stub) |
| `bib place JOB` | Propose poses; **stops** when unsure |
| `bib review JOB` | List steps that need you |
| `bib review JOB --accept N` | Mark step N accepted after you checked it |
| `bib write JOB` | Write `model.mpd` + `report.md` |
| `bib check JOB` | Quick sanity status |
| `bib run PDF [--set N]` | Run the sequence above until review |
| `bib run PDF --through pages` | Intake + page images + early report only |

Help for any command:

```bash
bib --help
bib place --help
```

---

## Pipeline (how the pieces fit)

```text
PDF (+ optional set number)
  → page images (pypdfium2)
  → steps / callouts / sub-builds
  → inventory-constrained part ID
  → placement with human review
  → model.mpd (step mini-models) + report
```

Design notes live in the project docs that describe the PDF → LDraw approach. BrickBuilderMCP / LegoMCP is a useful LDraw toolkit for other workflows; **this project is not a fork of it**, and it does not use that project as the PDF engine.

---

## Project layout

```text
src/brick_instruction_builder/
  cli.py                 # the `bib` command
  models.py              # Job, StepMiniModel, callouts, placements
  pipeline/              # one module per stage (stubs where noted)
  ldraw/                 # writes .mpd from step mini-models
fixtures/                # local PDFs for Tim (*.pdf gitignored)
jobs/                    # your local runs land here (not committed)
tests/                   # small smoke tests
```

---

## Development (optional)

```bash
python -m pip install -e ".[dev]"
pytest
```

---

## License

MIT — see `LICENSE`.

LDraw part files (when you install the LDraw library separately) have their own attribution requirements. Rebrickable data, when used later, needs attribution and must not be used to train models.
