# Brick Instruction Builder

Turn a **LEGO building-instruction PDF** into notes and pictures you can check, one booklet step at a time. The long-term goal is an **LDraw model file** you can open in [LeoCAD](https://www.leocad.org/). A placement pass can snap studs, clips, bars, and hinges together and stop when the booklet picture does not agree.

LEGO is a trademark of the LEGO Group. This project is independent and not affiliated with or endorsed by the LEGO Group.

---

## What this does (in plain English)

A booklet is a sequence of pictures for a **person**. It does not contain 3D coordinates.

This tool reads the booklet in **five passes**, the way Tim asked to check the work:

1. **Find the step numbers** — only the printed numbers, nothing else.
2. **Check that the steps look complete** — each run should count 1, 2, 3… without a gap. City books often restart at 1 for each small build; that is normal.
3. **For each step, find the assembly picture and the parts list.**
4. **Identify each part** in that list. The tool first copies the pictures from the back of the booklet and pairs each picture with the element number printed under it. It then fits a small local matcher on those labeled pictures and scores the step callouts again. You still get a shortlist and a confidence label, not a forced guess.
5. **Place the identified parts** for each step. Before the first piece of a small build, the booklet picture is read to decide orientation (studs generally face up, Z+). Each step is written to its own LDraw file as the whole model at that step. The next step copies that model into a new file, and only after the current step matches the booklet on piece, position, and facing. If orientation is unclear, the pictures disagree, or part ID is not high confidence, that step stops. Coordinates come from the part shapes, not from a language model.

This matcher is a **first cut**. It started on LEGO City **60304**, then added labeled parts-list pictures from more of Tim’s own manuals. It is **not** a finished vision model, and these booklets are not enough to claim high accuracy. Rebrickable catalog photos must not be used to train it. Official PDFs and harvested crops stay on your computer.

Each booklet step is stored as its own mini-model, in its own file. The next step may build on that file, and only after the current step has been checked. That matches how a person builds.

---

## What this is for (and what it is not)

**Good first target**

- The test booklet: LEGO City **60304** Road Plates
- Official-style City pages with tall step numbers
- You are willing to open a review page and look

**Not promised yet**

- One-click conversion of any booklet
- 3D placement of every piece
- Technic, minifigures, stickers, or pins
- A finished vision model that works on every booklet

---

## How a non-coder runs this

You need **Python 3.10 or newer**.

### 1. Open the project folder

```bash
cd Brick-Instruction-Builder
```

### 2. Install

```bash
python -m pip install -e .
```

That installs `pypdfium2`, which turns PDF pages into pictures.

### 3. Put the instruction PDF in the local fixtures folder

Official booklets are copyrighted. Keep the PDF on your computer. The `fixtures/*.pdf` files are gitignored.

The first test file is often named `6590093.pdf`. That number is the **instruction file id**, not the set number. The set on the cover is **60304**.

```bash
cp /path/to/6590093.pdf fixtures/6590093.pdf
```

### 4. Run the reading passes, then placement (recommended)

```bash
bib run fixtures/6590093.pdf --set 60304 --through identify
bib place jobs/<job-folder> --continue-all
```

Always pass `--set 60304` for this booklet.

`--continue-all` keeps going after a step needs you, so the review page can show the whole booklet. Without that flag, placement stops at the first unsure step.

The command prints a `jobs/<job-folder>/` path. Open this file in a web browser (File → Open):

```text
jobs/<job-folder>/review/index.html
```

That page links to all five passes.

### 5. How to review each pass

**Pass 1 — step numbers**

- Open `jobs/<job-folder>/passes/01-step-numbers/index.html`
- Blue box = main step number
- Orange box = smaller number, usually a sub-build (for example the two lamp-head steps)
- Cover, parts list, and finished-model pages should have **no** blue box

**Pass 2 — completeness**

- Open `jobs/<job-folder>/passes/02-completeness/index.html`
- You should see several runs that restart at 1, then a longer run 1…16 for the road
- A gap such as 2 then 4 would be flagged

**Pass 3 — assembly and parts list**

- Open `jobs/<job-folder>/passes/03-regions/index.html`
- Red box = assembly picture
- Blue box = parts list
- Some steps only join pieces built earlier and have no new parts — the note should say so

**Pass 4 — identify parts**

- Open `jobs/<job-folder>/passes/04-identify/index.html`
- Each part picture gets a shortlist from the 60304 inventory
- The matcher was fitted on labeled parts-list pictures from this booklet and, if present, `jobs/harvest`
- High confidence = the top match was clearly ahead
- Medium / low = please look
- Compare a row with the shortlist picture: the callout is on the left, then the top three inventory pictures

Optional: install the [LDraw parts library](https://library.ldraw.org/) and set `LDRAWDIR` to that folder so pass 4 can compare against simple part renders. Pass 5 needs that library to draw the proposed fit.

**Pass 5 — placement**

- Open `jobs/<job-folder>/passes/05-placement/index.html`
- Left picture = booklet step. Right picture = proposed fit.
- Green **proposed** = the step check agreed on piece, position, and facing. Still glance at it.
- Red **needs review** = the tool stopped. It did not guess a pose, and it did not start the next step.
- Each step writes its own LDraw file, such as `step_001.ldr`, with the whole model at that step.

### 6. Run one pass at a time

```bash
bib intake fixtures/6590093.pdf --set 60304
bib pages jobs/<job-folder>
bib steps jobs/<job-folder>
bib check-steps jobs/<job-folder>
bib regions jobs/<job-folder>
bib identify jobs/<job-folder>
bib place jobs/<job-folder> --continue-all
```

`bib layout` still runs passes 1–3 together.

### 7. Add labeled pictures from more of your own booklets

Pass 4 can fit the matcher on extra parts-list pictures from other manuals you already have:

```bash
bib harvest /path/to/your-pdf-folder --out jobs/harvest
bib identify jobs/<job-folder> --harvest jobs/harvest
```

Keep the PDFs and the harvest folder on your computer. They stay off git. A multi-booklet set often prints the parts list only in the last booklet. Harvest copies a page only when it can read the printed element numbers.

---

## Commands at a glance

| Command | What it does |
| --- | --- |
| `bib intake PDF --set 60304` | Start a job folder |
| `bib pages JOB` | Save each PDF page as a picture |
| `bib steps JOB` | Pass 1: find step numbers |
| `bib check-steps JOB` | Pass 2: sequence / completeness |
| `bib regions JOB` | Pass 3: assembly picture + parts list |
| `bib harvest PDF_OR_FOLDER` | Copy labeled parts-list pictures from Tim’s booklets |
| `bib identify JOB` | Pass 4: part shortlists |
| `bib layout JOB` | Passes 1–3 together |
| `bib run PDF --set 60304 --through identify` | Reading passes, then stop for review |
| `bib place JOB` | Pass 5: placement; stop when unsure |
| `bib write JOB` | Write `model.mpd` from the step mini-models |

---

## Honest limits

- Tuned first for this City booklet style (tall step numbers, blue parts boxes).
- A scan with no PDF text layer will not find step numbers.
- Splitting several parts inside one blue box can still mix two drawings when they touch. On this booklet, one lamp bar sits against a plate and its printed count is missing from the PDF text.
- A high confidence label means the top picture match was clearly ahead. It is not proof the part is right. Similar gray tiles often score close together.
- Printed parts (signs, solar tile, road stripe) are harder than plain bricks.
- Part ID is a shortlist, not proof. Placement only trusts a high-confidence ID.
- Placement uses first-cut studs, clips, bars, and click hinges. It does not promise Technic, minifigures, or pins.
- Road plates in 60304 may join along a matching edge. The picture still has to agree.
- A picture check can still be fooled by a bad crop. Empty step files mean placement stopped.
- The mini matcher is a first cut on Tim’s own manuals. It was not trained on Rebrickable images. More booklets help, but they are not a high-accuracy claim.
- Some booklets in a multi-booklet set have no parts-list page. Those files add no labeled pictures.
- Harvest reads the printed element numbers. A parts-list page can use a gray background instead of City blue; the crop should still be the drawing above the number.
- An extract that is only inventory pages can still be harvested. A white page margin, a contest panel, or a customer-service circle beside the parts list should stay out of the crop.
- A light gray parts-list page can print a white drawing only a little brighter than the page. That drawing still has to stay in the crop.

Inventory mapping for set 60304 uses booklet element numbers plus [Rebrickable](https://rebrickable.com/downloads/) catalog data (please credit Rebrickable). LDraw geometry, when used, comes from the LDraw Parts Library.

---

## Development (optional)

```bash
python -m pip install -e ".[dev]"
pytest
```

---

## License

MIT — see `LICENSE`.
