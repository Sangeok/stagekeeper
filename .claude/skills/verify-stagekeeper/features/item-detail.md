# Item detail

## Sub-features

- Header, status line and progress rail (§11).
- "What to do now": the next-step line, or the **Acceptance failed** block with
  **Run acceptance again** (§11).
- Evidence · Result · Validation, Documents, History (§11).
- Other actions: **Reopen** while done (§3, §11); **Hold, send back or discard** for Proposed and
  In review items (§11).

## How to get to it (user POV)

Board → an Activity line, or an Inbox card's key. The URL is `/p/<slug>/items/<key>`.

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline.

1. Open `<url>/p/demo/items/K-4`. Expect the §11 status line for a failed acceptance and the §11
   Acceptance failed block with condition 2 and the seeded note "The receipt email is not sent when
   the cart has a discount."
2. Press `button "Run acceptance again"`. Expect the §11 success toast for K-4. Re-read: reload; the
   status line is the §11 waiting-for-acceptance form, the block is gone and History has the §11
   row for the rerun.
3. Open `<url>/p/demo/items/K-5` (done and accepted). Press `button "Reopen implementation"`. Expect
   the row replaced by a textbox whose name starts with "Note to dev", a confirm
   `button "Reopen implementation"` and `button "Cancel"` (§11). Press the confirm with the note
   empty: expect the §3 "Add a note" error. Press `button "Cancel"` unless you mean to reopen.
4. Open `<url>/p/demo/items/K-6` (Proposed). Expect `heading "Hold, send back or discard"` with
   `button "More actions"` under Other actions (§11).

## Gotchas

- Document links (Plan, reports) open GitHub at the demo repository and 404.
- K-4, K-5 and K-8 are removed from the backlog because they are done; Reopen puts the backlog entry back
  (§3).
- Change pipeline needs a Proposed item with a slots run; no seeded item has one, so the control is
  absent.
