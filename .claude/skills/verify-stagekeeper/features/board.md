# Board

## Sub-features

- Turn banner at the top of every project tab (§5): headline, detail line, **Open inbox**, and the
  "Next, in Claude Code" box with the `group "Coding client"` radios.
- Activity: one line per item, linking to the item page (§6).
- Team: one line per executor in the pipeline graph (§6).
- Project tabs: Board · Inbox · Backlog · Pipeline · History (§4).

## How to get to it (user POV)

`/projects` → the project row. The Board is the project's first tab, `/p/<slug>`.

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline.

1. Open `<url>/p/demo`. Expect the §5 "you" turn with a detail line naming K-2 (ready for approval),
   K-4 (failed acceptance) and K-8 (waiting for your commit), and the §5 pm-blocked second line.
2. Read Activity: one link per item K-1 to K-6 and K-8 in the §6 forms (K-7 is not on the board). K-4
   ends with `Implemented`, K-5 with `Accepted`, and K-8 reads `waiting for your commit · impl-verify`
   with `Implemented`.
   K-8 is on the Implementation check pipeline. Team shows `dev` `Awaiting review` and `impl-verifier`
   `Waiting for your commit on K-8` (§6).
3. Press `radio "Codex"` in `group "Coding client"`. Expect the box to switch to its Codex forms for
   K-8 (the commit) and K-3 (§5). Press `radio "Claude Code"` to switch back.
4. Press `link "Open inbox"`. Expect `/p/demo/inbox` (see [inbox](inbox.md)).
5. Back on the Board, press the Activity link whose name starts with "K-3". Expect
   `/p/demo/items/K-3`.

## Gotchas

- Activity link names run the key, the line and the state together (`link "K-3waiting for
  devDefault Implementing"`); match the start.
- The seeded run activity is older than 60 minutes, so K-3 reads in the §5 "before dispatch" form
  from the start, and the agents' turn never shows its live dot: no runner or coding client is
  attached.
