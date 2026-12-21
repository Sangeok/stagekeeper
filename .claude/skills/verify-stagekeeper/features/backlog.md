# Backlog

## Sub-features

- The list: one row per backlog item with key, title, type, who added it, area and board state (§8).
- **Show removed** / **Hide removed** (§8).
- **Add backlog item** form: Title, Type, Area, Source, **Add** (§8). A row's title link opens the
  same form as **Edit** (`?edit=<key>`).
- Row actions: **Put on the board** (pipeline, assignee and evidence) and **Remove** (§8).

## How to get to it (user POV)

The Backlog project tab, `/p/<slug>/backlog`, or **Open backlog** from an empty banner (§5).

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline. Step 4 needs its own launch, or do it before step 5.

1. Open `<url>/p/demo/backlog`. Expect rows K-1, K-2, K-3, K-6 and K-7; only K-7 is not on the board
   (§8 second line) and has `button "Put on the board"`. Press `link "Show removed"`; K-4, K-5 and K-8
   appear: K-4 and K-8 read "On board: Implemented" with the §8 Implemented mark, and K-5 reads
   "On board: Accepted" with the Accepted mark.
2. In the Add backlog item form, fill `textbox "Title"` and press `button "Add"`. Expect a new row with
   the key the server assigns (`ITEM-01`; the seeded `K-` keys do not affect it). Re-read: reload;
   the row is still there.
3. On K-7, press `button "Put on the board"`. The row shows `combobox "Pipeline"`,
   `combobox "Assignee"`, the Evidence textbox (`owner`) and a submit `button "Put on the board"`.
   Press it. With the baseline three items are open, so after a few seconds the form shows the
   server's sentence "open items: 3 (max 2)" (§8).
4. To see it succeed: open K-6 and K-2 item pages and discard each (`button "More actions"` →
   `button "Discard"` → the confirming `button "Discard"`), leaving one item open. Then put K-7 on the
   board. Expect the §8 toast for K-7; re-read: reload, the row's §8 second line says it is on the board
   in Planning.
5. On K-6 (open), press that row's `button "Remove"`. Expect the §8 "open on the board" sentence. On
   K-7 before it is on the board, press its `button "Remove"`; the row leaves the list and
   `link "Show removed"` lists it with the §8 Removed mark.

## Gotchas

- Every row has its own `button "Remove"`; take the one inside the row's `listitem`.
- Results of Put on the board arrive after a server round trip; wait for the toast or the sentence
  under the form before reading the page.
- Keys come from the server; do not type one.
