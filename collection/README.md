# Collection of sets and instructions

Pairs LEGO sets that fans have already built as LDraw files with LEGO's own booklets, and narrows them down to the pairs where both add the same pieces in the same steps. Those pairs hold a known answer for every page, which can be used to score the app, and maybe to train a model later.

| File | What it holds |
| --- | --- |
| `catalog.csv` | Every set that was looked at, with the stage where it dropped out and why, and links to the fan file and LEGO's page |
| `shortlist.csv` | The sets that are left, best match first |
| `funnel.json` | How many sets dropped out at each stage |
| `picks.json` | The 12 sets to start with, and whether Tim chose them or they are only suggested. Shown in the `pick` column of the lists |
| `positions.json` | Colors and places checked against the pages, for the suggested sets |
| `sets.json`, `booklets.json` | The two lists this starts from |

The booklets, the pictures from them and the fan files are on Tim's PC only (`booklets\`, `pieces\`, `scans\`, `files\`). The booklets are LEGO's copyright. The fan files come from the [LDraw Official Model Repository](https://library.ldraw.org/omr/sets) and belong to their authors, under the license named in each file (CC BY 2.0 or 4.0). The catalog lists both for each set.

## Stages

Run these in order, inside `collection\`. Everything that was fetched is kept, so a stage can be stopped and run again. No server is asked more than once every 1.2 seconds.

1. `node 1-list.js` lists the sets in the repository.
2. `node 2-booklets.js` looks up which of them have a booklet on LEGO's website. LEGO offers them from 1996 on; `--sample` looks up 25 older ones to check that.
3. `node 3-fanfiles.js` fetches the fan files and counts pieces and steps, and parts that LDraw lacks. It leaves out sets from before 2010, as the step finder could read none of the 33 older booklets that were tried.
4. `node 4-readable.js <set> ...` downloads booklets and lets the app's step finder read them. Nothing is built.
5. `node 5-compare.js <set> ...` matches the pictures in each parts box to the parts list, and lays the order in which the fan file adds parts beside it. `--show` prints it step by step.
6. `node 6-catalog.js` writes the lists above.
7. `node 7-positions.js <set>` compares colors, draws the fan's model over the booklet picture of each step, and tries each new piece in 13 other places. `--spoil` moves one piece per step on purpose, to see whether that is noticed. Run stage 6 again afterwards to put the results in the lists.
8. `node 8-pieces.js <set>` checks which piece each picture in a parts box was taken for, with the fan's file as the answer key, and writes `which-piece\<set>.json` (kept on Tim's PC). Only steps where the fan's file adds as many pieces as the booklet count.

The rules for dropping a set are in `select.js`.

## How to read the numbers

- **same pieces %**: booklet steps where the fan file adds exactly the same pieces, in a run of steps in the same order. With the steps of a file mixed up, this comes out at or near 0, so it is not chance.
- **about the same %**: the same, but at least 60% of the pieces agree. The app sometimes takes a piece in the parts box for another one, so this is closer to the truth for older booklets.
- **same color %** and **place confirmed %**: only for the sets that stage 7 was run on. *Place confirmed* counts the new pieces, in steps that could be laid over the page, that fit the picture better where the fan put them than in the other places. The rest is not proof of a mistake: ten steps with pieces called wrong were looked at, and none showed a piece clearly in a wrong place. The causes were dark pieces on black pages, a drawing slightly off, parts turned or tilted differently, and pieces added a step earlier or later.
- **3-in-1**: such a set has the pieces for one of its three models at a time, never for all three together. The fan files hold one model each. Each model is compared by itself, and each may use the full parts list. The percentages count only the models that have a matching fan file. The same goes for Technic sets with a second model. The columns `3-in-1`, `models compared one by one` and `models without a matching fan file` tell which models a set has here.
- **Which piece a picture shows**: over all 204 sets, 59,615 pictures were in steps that agree for at least 60%. 97.4% got the same piece as in the fan's file, and in 431 (0.7%) the app and the fan name two different pieces of the parts list. Some of those are the fan's choice and not a mistake of the app. The rest of the differences are pieces that the parts list, as the app read it, does not have: another number for the same color, or an entry that the app had dropped. The comparison in the lists was made before the app read cut-off pictures and large parts-list pieces whole (2026-12-30). On the 36 sets of up to 1,500 pieces with the most mix-ups, that put 38 pictures right and 2 wrong. The 79 differences in 184 of the sets where the app was sure were looked at by eye: 8 were clearly mistakes of the app, 7 of them a wrong color. The app now marks a picture as a guess when its color is off and another piece that fits about as well has the right one. That finds 7 of the 8, and marks 143 of about 32,000 right ones for nothing.
- **What is not compared**: minifigures. In the piece columns, colors and places do not count either. A mold variant or a print counts as the same part.
- **step 1 to be pointed out**: the booklet prints its step numbers in a size that the app does not look for by itself. In the app, **Point out step 1** solves that.
