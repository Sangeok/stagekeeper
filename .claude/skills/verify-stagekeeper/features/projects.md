# Projects

## Sub-features

- Project list with the connected-repository summary line and one row per project (§10).
- Row open counts: open items and open agent runs, or "Nothing open" (§10).
- App header: the project menu (All projects · New project) and **Devices** (§4).
- New project and plan selection (§10) — not drivable here; see Gotchas.

## How to get to it (user POV)

After sign-in the app opens `/projects`. From a project page, the header's project menu has
"All projects".

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline.

1. Open `<url>/projects`. Expect the §10 summary line for one repository on the Pro plan and one row
   with the §10 open count for three open items.
2. Press `link "Demo shop demo-org/demo-shop main"`. Expect `<url>/p/demo` with the Board
   (see [board](board.md)).
3. In the header, press the project menu `generic "Demo shop"`, then `link "All projects"`. Expect
   `/projects` again.

## Gotchas

- New project, plan limits and "Use this project" need the GitHub App and billing; the demo has one
  connected Pro project and no Not selected rows.
- GitHub links go to `demo-org/demo-shop`, which does not exist.
- Open counts change as you drive the other features; compare with the baseline only right after
  launch.
