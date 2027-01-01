# Brick Instruction Builder

Builds LDraw models from LEGO instruction booklets, one step at a time, and shows each model next to the printed step so it can be checked.

The goal is an app that builds the LDraw file of a set from its instruction booklets alone, run by one person without help from an AI assistant.

| Set | In this repository |
| --- | --- |
| 76467 | All four booklets, joined into one model of 739 pieces. Step 37 of booklet 6619360 is the finished house. Step 168 of booklet 6619357 adds no pieces and has no model. The minifigures are left out. |
| 60447 | All 75 steps of the truck. Its minifigure is left out. |
| 60500 | All 108 steps |

Some of these steps were placed or corrected by hand.

LEGO is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project.

## Where this is going

This is the plan. Except where it says so, it is **not built yet**; the rest of this page describes the app as it is now.

Today the app works from the first step to the last. It has to settle each step before it goes on, so an unsure step stops the build it belongs to, although a later page often shows the answer. The plan is to go through the booklet twice.

1. **Forward pass: find what is possible.** A first version is built, for the steps after one that stays pending: see "Going on past a pending step" below. Before anything is placed, the app maps the whole booklet: models, submodels, sub-steps, pieces, and where parts join. The small parts are built first, which the app does already. Then every step gets a list of all its possible answers. A step with several answers does not stop the build.
2. **Backward pass: rule out what is wrong.** A first version is built, for one unsure step at a time: see "Settling an unsure step" below. A step with one obvious answer is an **anchor**. It is compared only with the options of the step before it. That settles that step, which then settles the one before it, and so on. The options of different steps are never multiplied with each other, so the work only adds up. If the anchor's piece does not touch the unsure piece, the unsure step is compared with the last step whose piece does touch it.
3. **Relationships, not only positions.** The app records which bricks and submodels connect, and how. This starts with models and submodels, and is also what tells the backward pass which pieces touch.
4. **Pending steps.** A step that still has several likely answers stays pending. Any pending step can be opened, in any order. It shows its options with the most likely one first, and locking in the right one makes that step an anchor too, which can settle others.
5. **A simpler screen.** This is built: see "The step screen" below. For now a build looks at no more than eight steps past one that stays pending, and only what you lock in yourself settles the pending step before it, not a step that is clear by itself.

For example, step 10 has two places that fit equally well, and step 11 has only one. If the piece of step 11 can only connect to one of the two, step 10 is settled without a question.

## Start the viewer

You need Windows and [Node.js](https://nodejs.org/) 22 or newer.

Run `start-viewer.cmd`. The viewer opens at http://localhost:5178. The first build on a new computer also fetches the LDraw parts library and the Rebrickable tables (about 210 MB), once.

To look at the sets that are in this repository already, run `get-downloads.cmd` once first. It fetches the booklets of set 76467 as well, or those of another set with `get-downloads.cmd <set>`.

## Add a set

1. Press **Add a set**, fill in the set number and press **Find its booklets**. The app looks on LEGO's website.
2. With more than one booklet, check the order. Remove what you do not want, for example the booklet of another model in the same box.
3. Press **Add and build**. The app downloads the booklets, reads them, looks up the parts and starts building.

If LEGO's website does not list the set, choose the PDFs from your PC in the same window. Booklets without step numbers, as in sets for age 4+, cannot be read yet.

If the app missed where building starts, press **Point out step 1**, go to the page with the arrows, and drag a box around step 1: its parts, its number and its picture. The steps are then found again from there. If the app had found steps before that page, choose whether to leave them out, or whether this is one more build in the same booklet that starts counting at 1 again. A booklet with several builds shows them as "build 1" and "build 2"; their files are `step-001.ldr` and `step-10001.ldr`. Steps that have a model already never move to another page.

## What is where

| Folder | What it holds | In this repository |
| --- | --- | --- |
| `viewer\` | The viewer and the scripts below | Yes |
| `models\<set>\<booklet>\step-NNN.ldr` | One LDraw model per step | Yes |
| `data\<set>\scan.json` | Steps and pieces found in the booklets | Yes |
| `data\<set>\parts.json` | LEGO ID to LDraw part and color | Yes |
| `data\<set>\starts.json` | Where step 1 was pointed out by hand | Yes |
| `data\<set>\step-rectangles.json`, `pieces.json` | Corrections made by hand in the viewer | Yes |
| `data\<set>\step-fixes.json`, `step-checks.json` | Steps and sub steps corrected, and pages marked right or wrong, in the steps list | Yes |
| `data\<set>\checks.json` | Steps confirmed as right and pieces marked wrong, with their exact placements | Yes |
| `data\<set>\pieces\` | Piece pictures cut out of the booklets | No, LEGO's artwork |
| `data\<set>\booklets.json` | The set's name and the building order of its booklets, for a set added in the viewer | Yes |
| `booklets\<set>\` | LEGO's PDFs | No, LEGO's copyright |
| `ldraw\`, `data\rebrickable\` | Parts library and tables | No, large downloads |
| `ldraw-unofficial\` | LDraw parts still waiting for review, used only when the library lacks a part | No, large download |
| `ldraw-shadow\` | The LDCad Shadow Library: where parts connect. Without it the program goes by the shapes of the parts alone | No, `node get-downloads.js --libraries` fetches it |
| `ldraw-own\` | Parts drawn in this project because LDraw does not have them: 4652, the hood of set 60447, and 60447-winch-rope, the rope of its winch, wound up. `node ldraw-own\make-4652.js` and `node ldraw-own\make-60447-winch-rope.js` write them again after a size is changed | Yes |
| `animate\` | Scripts that make a Blender animation of a set being built from its step models | Yes, without the recordings and sounds |

## Scripts

Run these inside `viewer\`:

- `node scan.js <set>` finds the steps and pieces in the booklets. It never touches the corrections made by hand.
- `node identify.js <set>` links each LEGO ID to an LDraw part.
- `node place-step.js <set> <booklet.pdf> <step>` works out where a step's new piece or small assembly goes and writes the step's model. Add `--dry` to try it without saving, or `--trial` to place a finished step as if its booklet did not outline new pieces and compare that with the saved model. Where the pictures are not enough, `--assembly <file.ldr>` gives how the pieces of a small assembly go together, `--rest "x,y,z,turn"` gives where a piece lies that nothing holds, and `--without <element>` leaves a piece out.
- `node ask-step.js <set> <booklet.pdf> <step> [--dry]` asks Claude about a step that `place-step.js` is not sure of. See "Asking Claude" below.
- `node settle.js <set> <booklet.pdf> <step> [--dry]` tries to settle a step that `place-step.js` is not sure of, from the steps after it. See "Settling an unsure step" below.
- `node build-set.js <set>` does that for every step without a model, one after the other. See "Build a whole set" below.
- `node join-booklets.js <set> <booklet.pdf>` puts a finished booklet's model on what the booklets before it built, and writes the booklet's last steps. It tries every place where free studs meet, on level and leaning plates, compares each with the last page, turns a hinge under it a little if that fits better, and stops when two places fit about as well. Do the booklets in order. Add `--dry` to try it without saving, `--replace` to write the steps again, and `--quick` to look only from the side this set is printed from.
- `node movement.js <set> <booklet.pdf> <step> [--dry] [--degrees <how far>]` writes a step in which a part of the model only moves. See "A step in which a part moves" below.
- `node export-ldraw.js <set> <booklet.pdf> [step] [--all] [--zip | --io]` writes the file described under Export to `exports\<set>\`.
- `node cut-decals.js <set>` cuts the prints and stickers listed in `data\<set>\decals.json` out of the booklets and a scan of the sticker sheet in `stickers\`. The viewer and the exports then show them on their pieces. The pictures are LEGO's artwork, so they stay out of this repository.
- `node check-models.js <set>` compares the models with the steps checked in the viewer and lists what changed. Run it after changing the placement code.
- `node overlaps.js <set> <booklet.pdf> [step] [--joins]` lists pieces whose plastic goes into each other, and how deep. With `--joins` it only looks between booklets.

## The step screen

The tree at the left holds the whole set: booklet, step, and sub steps such as 12.1. It is how you get around. Type a number and press **Go** to jump to a step of the open booklet. Where a booklet's numbers start over, a line shows it, and **Go** pressed again opens the other step with that number. The funnel button filters the steps by state, and folds or unfolds the tree.

| State | Meaning |
| --- | --- |
| Checked | You confirmed it |
| Solved | The app worked it out, and you have not checked it |
| Pending | There are likely places to choose from |
| No answer yet | The app tried, and found nothing to choose from |
| Look again, Marked wrong | It changed since you checked it, or you marked a piece in it |
| Not built yet | The build has not come to it |

The booklet and the model are side by side, and what you can do with the step is below them. **Next step** and **Finished** show another picture of the booklet in place of this step's.

A pending step shows its options, the most likely one first. Point at one to see it large in the model, with its new pieces outlined in red. **Lock in** saves it and marks the step as Checked; **Undo** takes that back until a later step stands on it. **None of these** opens the tools for placing by hand. A step that is solved shows the same options with **See other options**, if the app found more than one.

`viewer\options.js` reads the options from `data\<set>\places\`, where `place-step.js` keeps up to eight likely places for each step it tried. They have an order but no percentages, and they no longer count once the step before changes.

## Build a whole set

Press **Build this set** in the viewer. It reads the booklets first if that was not done yet, then builds every step that has no model, and shows each one as it is done. It goes on when you close the page, as long as the viewer's own window stays open. **Stop** ends it, and **Carry on building** starts again at the first step without a model. **Build from this step** begins with the build that the open step belongs to, at its first step without a model, and stays with it until it stops. Opening a step where a build stopped shows why.

Building starts with the small parts: the assemblies in the boxes beside all steps that have no model yet, as those need nothing of the model (`place-step.js --parts`). The bar tells how many are ready, and **Next small part** opens the next one that has to be put together by hand. Look the finished ones over, because some come out wrong. Each is used when the building gets to its step.

### When the model is turned on the page

On most pages the model stands as it did in the step before, but it can be turned, or turned over so that its underside shows. `place-step.js` normally sees that from the colors and the turn sign. As a check it counts how many of the model's lines it finds on the page. If that is less than about a third, it looks from other sides, above and below, and changes sides only if another one finds far more lines. That can take a few minutes on a step. To look from a side of your own choice, use `--from <around>,<up>[,over[,<roll>]]`, in degrees.

### Settling an unsure step

When a step has several likely places, or its best one does not match well enough, the build looks at the steps after it before it stops (`settle.js`):

1. It makes a long list of likely places, up to 80.
2. It lays each of them over the step's own page and the pages of the next two steps. Options that explain those pages clearly worse than the best one are out. If even the best one explains them no better than leaving the pieces out, the right place is not in the list.
3. It places the next step on each option that is left, once each. An option is out if the next step does not show its pieces where it has them, has no clear answer on it, or explains its page clearly worse.

The step is written only if one option is left and the next step has a clear answer on it. If no place matched the step's own page well, the one left must also stand out on the pages by itself, because the right place may be missing from the list. Otherwise it stays pending, with the best option first. This takes a few minutes for each unsure step. A step that stayed pending is not looked at again until something it depends on changes. A step settled this way shows as Solved, so it is worth a look, like every other solved step.

### Asking Claude

Claude is also asked when a step ran out of time, or when the app could not tell how a piece is lifted off the model, as long as the page itself was read.

With "Ask Claude when unsure" switched on, the build asks Claude (Opus) before it looks at the steps after an unsure one (`ask-step.js`). The app does the exact work, and Claude only looks:

1. The app reads the page and lists the places where a new piece can go, from the connection points of the pieces: studs, recesses, pins and clips (`point-placer.js`). Arrows on the page tell where a hovering piece lands (`page-arrows.js`).
2. For each new piece it makes one picture with up to six numbered places. Each place has the page, the model with the piece there, and the same model with the piece in pink (`question.js`).
3. Claude names the place that the page shows, or none of them. After "none" the next six are shown, up to four times. When a piece moves, the pieces beside it are asked about again. An answer that is not sure counts only when a second look says the same.

The step is written only if every new piece is confirmed. Otherwise the build goes on as described above. A step can take up to four questions per piece, and four more. A question is about 3,800 tokens.

It is off until you switch it on, because it sends pictures of the page and of the model to Claude and counts towards your Claude plan. It uses [Claude Code](https://code.claude.com/docs/en/setup) on your own PC with your own sign-in: install it, type `claude` in PowerShell, and sign in once. There is no API key. What was asked and answered is kept in `data/<set>/asked/`, so the same is not asked twice.

When another place looks just the same on the page but is not the same, such as a panel with a plate behind it that could be upside down, the step stays open. Under the model of a step that was settled this way, "What Claude said" gives the reason for each piece.

On 24 steps of set 21319, most of which the app got wrong or was not sure of, 19 were confirmed and right, 1 was confirmed with a tile a little too low, 3 stayed open, and 1 could not be compared. With this on, set 60500 was built from step 1 to 108 in one run of 70 minutes, without a stop and the same as the checked models. Claude was asked about 2 of its steps. That set was also used to improve the app, so a new set will do less well.

### Going on past a pending step

When a step stays pending, the build looks at up to eight steps after it, with the pending pieces left out (`ahead.js`). So nothing stands on a guess. A step is clear if it has a sure answer without those pieces, and its answer explains the page better than the next best one where the two differ. The steps after it can then use its pieces. Any other step is pending too, and its pieces are left out as well. After two of those in a row it ends, because too much is missing by then.

The message about the pending step tells which steps are clear and which are pending. All of them can be opened in the step tree, in any order. A clear step shows as Solved, with its one answer. A pending one shows its options, on a model without the pending pieces, and one can be locked in there. That choice can be undone, and nothing is written to the models yet: it is kept in `data/<set>/ahead`. When the pending step has its model, the build places the later steps as usual, and a step that was locked in as it was locked in, unless its pieces would go into others by then. Such a step then shows as Solved, not as Checked. After locking one in, the next build first uses it to settle the pending step (`ahead.js --settle`). What was locked in is certain, so an option that goes into its pieces is out. The other options are laid over the pages together with the pieces that are known. The step is written only if the best option leads by far; it then shows as Solved. Otherwise it stays pending, with only the options that are still possible, and the build looks at the steps after it again, with your answer in place. `node ahead.js <set> <booklet.pdf> <step>` does it by hand.

A step that it cannot do holds up only the build it belongs to: other booklets, and other builds in the same booklet, go on. At the end it lists every place where it stopped, and **Next stop** goes through them. Joining a booklet to the ones before it waits until those are finished.

Where a white box with a faded picture stands above the parts, a part of the model is built apart. The builder starts a new model there, goes on with it even when the main model is stopped at an earlier step, and puts it back on the main model in the step that shows that (a step without new pieces). `node submodels.js <set>` lists the steps where such a part starts. Before the part is put back, the builder compares it with the faded picture, and stops once if they differ. Small or hidden pieces do not show in that picture, so a match does not prove that every piece is right.

It stops by itself at a step it is not sure of, cannot work out or takes more than 15 minutes over, or when a piece it would build on is marked wrong, and says why. It also stops when a piece would not stand straight on its studs. A piece on a part that is swung at a hinge takes the angle of that part. Once that step has a model, it can carry on. Models that are there already are never changed. Where it found places but is not sure of them, the step is pending, and you choose one (see "The step screen"). **Place by hand** lets you put the pieces there yourself (see below). The last lines of what went wrong are in `data\<set>\build.json`.

Each booklet starts from an empty model. Where a later booklet ends by setting its model on the earlier ones, the build does that too, with `join-booklets.js`.

## Learning from what was placed by hand

Steps that were placed by hand or marked **Checked** teach the builder when it can trust its first choice. A minute and a half after such a step was saved, the viewer tries it again in the background, as if it had not been placed yet, and compares its answer with yours. It never does this while a set is being built, and does one step at a time. What it learns goes in `data\<set>\learned.json`, and `viewer\learned-start.json` holds what was learned before. The next build uses it right away: an answer that was refused as "does not match the page well enough" now counts when answers like it were right in the steps learned from. It can only learn this from booklets that draw a red line around the new pieces.

- `node learn.js [<set>]` practices all new steps at once.
- `node practice.js <set>` tries the steps placed by hand again and shows how many it gets right; `--all` does the same with the checked ones.

## Placing pieces by hand

When a build stops at a step it cannot work out or is not sure of, press **Paint the new pieces**. The model of the step before is shown beside the page. Brush over all that you can see of the new pieces, and nothing else; it does not have to be exact. Press **Try again with my paint**, and the app tries that step again, once with the edge of your paint in place of the red line and once with the paint only to choose between its answers. If it is sure, it goes on building. If not, it shows its best guess for you to look at. The paint is kept in `data/<set>/paint`, and once you have built on from that step, the app learns from it as it does from a step placed by hand.

When a build stops, or a piece stands in the wrong place, open that step and press **Place by hand**. The pieces of the step are listed at the top, and the one in hand is drawn next to them, seen from its recesses.

When a step has small numbered pictures, **Place by hand** shows a button for each of them: 12.1, 12.2, 12.3. Each opens what is built up to that picture, and says whether the app built it. Place only what that picture adds and save it. Then go on with the next one yourself, or let the app build on from there. The finished part goes on the model as one piece. The step numbers of the booklet stay as they are.

- **Stud to recess:** click a stud or recess on the piece, then the one it goes with on the model, or the other way round. Only what fits together stays marked. Pins, bars and holes work the same way. The piece snaps into place, and **Turn a quarter** turns it about that stud.
- **Windows:** a window comes with its glass in it, so it goes on like any other piece. To put the glass in yourself, press **Take assembly apart**, place the frame, then click a purple pin of the glass and the purple dot it goes with in the opening of the frame. **Turn 15°** pushes the glass of a wide window open.
- **More pairs:** a second and third pair fix the place and the turn together, also for a piece that stands at an angle. A pair that does not agree with the others is left out, and the viewer says by how much it was off.
- **Likely places:** where the builder found places but was not sure, **Show** and **Next** go through them, the best one first. You can move the pieces from there.
- **Mirror the other side:** when the same piece stands on one side of the model and its place on the other side is empty, as with wheels, this button shows. Point at it to see the piece there, press it to put it there, or press **No**. Nothing goes there by itself. A left piece is offered opposite its right one. It only shows on a model that is mostly the same on both sides, such as a vehicle; on a house a mirrored place is hardly ever right (`mirror.js`).
- **Use corners:** for a piece that no stud holds. Click a corner on the piece, then the corner on the model it should touch. The piece first lies over the one you clicked; **Turn a quarter** or a second pair of corners sets the turn, and a third one a piece at an angle. A pin or bar also goes into a clip: click its end, then the clip. **Turn over** puts it in from the other side, **Slide** moves it along, and **Turn 15°** turns it round. A hole that goes right through has a dot at both ends, so a piece can go on a pin or axle either way up; **Turn over** swaps the ends.
- **Tools and other things minifigures hold:** the purple rings around a handle go with a clip. Click the end of the handle, then the clip; **Slide** moves it up or down, **Turn over** swaps its ends (`grips.js` finds the handles).
- **Other position on pin:** a long pin holds more than one piece. A piece goes to the first place that is free, and this button moves it to the next one. When a piece ends up inside another, the viewer says so and opens **Move and turn**, which shifts and turns it by any amount.
- **Slide:** a piece on an axle or bar can go anywhere along it. Click the hole, then the round dot at the end of the axle, and drag the slider or press the arrows beside it.
- **Move and turn:** for the last bit.

An assembly moves as one; **Take assembly apart** gives its pieces one by one. In a step that puts a part back that was built apart, that whole part is the piece in hand. When that step also adds pieces, or already has a model beside the rest, press **Join the parts**, there or beside **Place by hand**. It shows on the last step of a part that is still built apart. A part that the booklet needs twice ("2x") is offered twice. Tick **This step starts a model of its own** when the page draws something new beside the model: its largest piece is put on the empty canvas, and the others go on that. To begin with another piece, press **Take off**, choose it, and press **Start with this piece**. The viewer tells how many studs a piece is joined by, and whether it goes into another piece.

**Lock in this position** writes the step's model, marks the step as Checked if no piece was left out, and works out how it stands on the page, so that the build can carry on from it. If later steps have a model already, a piece that you move is moved there too, but what was built on it stays where it was. The files as they were before are kept in `data\<set>\by-hand\`. Steps that join a later booklet to the earlier ones cannot be changed this way.

## Reporting a problem

When a step looks wrong or a build stops, open that step and press **Report a problem**. Add a note if you like, click a piece in the model if it is about one, and press **Save report**. It goes in a folder of its own in `reports\`, with `report.md` to read first: the step, the pieces it needs and the pieces placed, why the last build stopped, the version of the program, the models of that step and the one before, and pictures. Nothing in the models or your marks changes. Reports show booklet pages, so they stay out of this repository.

## Checking a step

Open a step in the viewer and press **Mark as checked** if every piece is placed correctly, or **Wrong piece** and then click the piece that is off. Press **Wrong orientation** instead when it is the right piece turned the wrong way. That mark stays until the piece is turned; moving it is not enough. The line below the model says when a step is worth checking: when it has small pieces, three or more pieces at once, or a turned model.

The file keeps the placements themselves, so rewriting or reordering a model does not matter. If a piece of a checked step moves, the step asks to be looked at again.

## Export

Open a step in the viewer and press **Export**. Both buttons save to your downloads, in the format picked beside them:

- **For BrickLink Studio (.io)** carries the stickers drawn as LDraw shapes, which Studio would skip in a plain LDraw file. Prints that are not drawn yet are pictures.
- **With part files (.zip)** is for programs that have no LDraw parts library.
- **Plain LDraw (.ldr)** has only the model. Its stickers are pictures stored Studio's way.

- **Export all steps up to this one** has every step up to the open one, with a `0 STEP` line between them, so it opens as building steps. Small assemblies are submodels with their own steps.
- **Export this step** has the model as shown, without the `0 STEP` lines of the steps before it.

The booklet sometimes starts a separate build and joins it later. While there is more than one, **Export all steps up to this one** opens a window that shows each build with a checkbox, and asks whether they go in one file, side by side, or in a file each. Builds you leave out are not in the file, nor are the parts only they need. From the step that joins a build on, it is a submodel with its own steps. The last steps of booklets 2 to 4 hold everything built so far in one file. `{ "oneFile": true }` in `data\<set>\export.json`, as set 60500 has, makes one file the first choice.

BrickLink Studio does not know a few parts by LDraw's number and shows a black box with a red mark for them. The Studio and plain exports use the number Studio knows instead (`STUDIO_PARTS` in `export-ldraw.js`). The zip keeps LDraw's own.

The zip has the model at the top, and beside it every part file it uses, unchanged, in the usual LDraw folders (`parts\`, `parts\s\`, `p\` and so on), plus the LDraw colors and the parts' license. `README.txt` in the zip lists the parts that stand in for a slightly different piece. A piece with drawn stickers (`drawn` in `decals.json`) is a part of its own there, such as `2431-76467d12.dat`: the plain part, the set and the sticker's number. It holds the plain part and the sticker, and `README.txt` lists which plain part each one enhances. Stickers that are not drawn yet are left out.

Every export is read back and compared with the step's model before it is saved.

## Checking the parts list

**Parts list** in the viewer shows every entry of the booklet's parts list beside the LDraw part it was matched to, doubtful ones first. Mark each as **Looks right** or **Looks wrong**, or click the 3D part to turn it and correct it. Marks are saved in `data\<set>\part-checks.json`, corrections in `pieces.json`.

## Checking the steps

**Steps list** in the viewer shows every booklet page with the steps and sub steps that were found on it, each in a frame with its number. Pages where the numbers do not add up are marked as doubtful, and say why. Mark each page as **Looks right** or **Looks wrong**. If a step changes after that, its page asks to be looked at again.

Sub steps have the number that is printed beside them, such as 62.1. A box without a number where pieces are put together gets a letter, such as 25a, also when it says 2x. A box that only shows one piece larger is no sub step. Where the sign of a sticker points at a sub step, the sign is in its frame, and the sticker's number stands beside it. The build expects no new piece there.

**Correct this page** lets you drag a frame, change a number, take out what is no step, and draw a step or sub step that was missed. A step goes on over two pages when you draw it on the second page with the same number. The build uses these corrections, and reading the booklet again keeps them. A step that has a model, a check, paint or pieces placed by hand cannot be renumbered or taken out, because that would lose them. Its frame can still be changed.

## How a piece is placed

This is how it works now, one step at a time. See "Where this is going" for what will change.

1. The model so far is laid over the printed step, at the angle and size of the step before. If that does not fit, the model was turned, so far always by a multiple of 22.5 degrees.
2. The view is settled by laying the model's lines over the printed lines, to about a sixth of a point. The booklet's camera looks at the middle of the model from about 200 studs away, so there is a slight perspective.
3. Each new piece is drawn once in each of its four quarter turns. Trying a stud only means sliding that drawing over the page. It counts what becomes right and wrong, including studs that should be hidden under the model, and how much of the booklet's red line runs along the piece's edge.
4. Several loose pieces in one step are placed in whatever order they join, keeping the five best ways after each piece.
5. A close look at every new piece compares its lines with the page in each turn that fills the same squares. This tells which way a small slope faces, which hardly changes the page as a whole.

A piece shown lifted off the model, with red arrows, is recognised where it is drawn and then set down on the studs its arrows point at. The next step's page confirms it.

A small assembly shown in its own box is built first, following the arrows in the box, and then attached as if it were one piece. It is saved as a submodel inside the step's file.

An answer that does not match well enough, or has a rival that fits about as well, is not written. `--accept` writes it anyway, and `--check` repeats the close look for a step that is already placed.

A model with a hinge brick (3831 with 3830) can stand at another angle on the page than in the saved model. `hinge-pose.js` measures that angle on each page. If it is clear, `place-step.js` turns that half to match while it compares and places, then turns it back before it saves, so saved steps keep their own angle.

Booklets often print the same picture on the next page, only moved along on the paper. `same-view.js` recognizes that by the printed lines, and then the view of the step before is moved along as well. That is quick, and it also works where a part of the model runs off the paper.

Some booklets, such as the one of set 60447, draw no line around new pieces. Then the page is compared with the model so far (`page-match.js`): every way to add the pieces in the parts box is drawn with its lines, and the one that explains the page best wins, if no other comes close. Drawing something where the page is bare counts heaviest against it. The model is also tried turned whenever it does not fit, with or without a sign to turn it. A piece with a sticker or a print is compared by its outline only, because the page shows other colors on it.

In such booklets, a black arrow with a white edge can run from a sub step box to the spot where the small build goes (`callout-arrows.js`). Then only places at its tip count. A hinge plate (2429 with 2430) that the page shows open is placed open, at the angle that fits best, and the same for all hinges of a step. A small build that is turned over in its box is tried on the model both ways. A page picture that is stored in tiles is put together first.

What often still needs a hand there: small assemblies of round pieces, hinged lids, and pieces that just lie loose, such as the things in a crate.

A hinge is attached by its base, and its other half is then swung to the angle that fits the step picture best. Whatever is put on that half later tilts with it.

Before a step is written, the step before is checked on its picture: the page must fit better with that step's pieces than without them. Pieces join by studs, which may point up, sideways or at a tilt, or sit half a stud over on a jumper. They also join by pins, axles, and bars in clips or holes.

### A step in which a part moves

Some steps add no pieces: red arrows show a part of the model that swings, such as the cabin of set 60494 that closes in step 74 of build 2. `movement.js` finds the half of the model that is on hinge bricks. The page shows that half on its way, so where it ends up comes from the pages after it. The half is tried at each angle where the two halves stand square to each other and do not go into each other. The model at each of those angles is compared with up to three later pages, and the angle that shows best on all of them wins, if it leads clearly. From that step on, the saved models have the half in its new place (`0 !MOVED` in the step's file). The steps before it keep it where it was.

If the later pages do not tell it clearly, the build stops there. Open the step and press **Set the angle**: a slider turns the half in the model, **Next square angle** goes through the likely angles, and **Save this angle** writes the step. The angle can be changed that way until a later step of the build has a model. If a piece of an earlier step is corrected by hand, the steps after the movement get the correction too, turned along.

An export has its pieces in their own steps, with the half where it ends up from the start, as LDraw files have no movements. So far this works for hinge bricks (3831 with 3830) only, not for a dump bed that tips, a tailgate, or an axle that is pushed in.

## Credits

Parts come from the [LDraw Parts Library](https://library.ldraw.org/) (CC BY 2.0 and 4.0). Where parts connect comes in part from the [LDCad Shadow Library](https://github.com/RolandMelkert/LDCadShadowLibrary) by Roland Melkert and contributors ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), used unchanged. Part numbers and colors come from [Rebrickable](https://rebrickable.com/downloads/).

The code is under the MIT license, see `LICENSE`.
