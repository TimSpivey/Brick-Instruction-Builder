# Earlier attempt

The first version of this project, in Python. It is kept for reference only and is no longer developed. The app that is in use is in `viewer\`; see the [README of the project](../README.md) for how it works and where it is going.

It read a booklet in five passes: find the step numbers, check that none are missing, find the picture and parts list of each step, identify the parts, and place them. It was tried mainly on LEGO City set 60304 and stopped for review wherever it was unsure.

## Run it

You need Python 3.10 or newer, and your own copy of the booklet as a PDF. Run this in this folder:

```bash
python -m pip install -e .
bib run <booklet.pdf> --set 60304 --through identify
bib place jobs/<job-folder> --continue-all
```

Then open `jobs/<job-folder>/review/index.html` in a browser. Placement also needs the [LDraw parts library](https://library.ldraw.org/), with `LDRAWDIR` set to its folder. `bib --help` lists the other commands.

Booklets and pictures cut out of them are LEGO's copyright and stay out of this repository.

## Credits

Set lists and part numbers use [Rebrickable](https://rebrickable.com/downloads/) catalog data, which must not be used to train a machine-learning model. Part shapes come from the LDraw Parts Library (CC BY). See also `src/brick_instruction_builder/data/README.md`.

LEGO is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project. The code is under the MIT license, see `LICENSE` in the main folder.
