# Inbox

## Sub-features

- Decision cards (§6, §7): the gate card for K-2 (`before-implement`) and the on-hold card for K-1.
- Gate action **Approve implementation** with its hint and toast (§3).
- **More actions**: Send back · Put on hold · Discard, with their notes and confirmation (§3, §6).
- Resume: **Resume planning** / "Resume implementation instead" on the on-hold card (§3).
- Help: "What this decision does" and "Evidence and result" (§6).

## How to get to it (user POV)

Board → `link "Open inbox"`, or the Inbox project tab (`link "Inbox 2"` with its count, §7).

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline. Do step 2 before steps 3 and 4: they remove the cards.

1. Open `<url>/p/demo/inbox`. Expect two `article` cards: `heading "Add search to the catalog"`
   (K-2) with the **Verified** chip, `docs/plans/K-2.md` and `4f6c2a9`; and
   `heading "Show order totals in the cart"` (K-1) on hold.
2. On K-2, press `button "More actions"`. Expect Send back, Put on hold and Discard. Press
   `button "Discard"`; expect the §6 confirmation for K-2. Press `button "Cancel"`; the card stays.
3. On K-2, press `button "Approve implementation"`. Expect the §3 toast for K-2 and the card gone.
   Re-read: `/p/demo/items/K-2` shows the §11 status line for an implementing item waiting for
   dev and a History row `in_review → implementing` by `human` (§11).
4. On K-1, press `button "Resume planning"`. Expect the §3 resume toast and, with no card left, the
   §7 empty Inbox. Re-read: `/p/demo/items/K-1` shows the §11 status line for planning.

Database re-read for steps 3 and 4: the latest `TransitionEvent` rows for K-2 and K-1 are
`in_review → implementing` and `on_hold → planning`, actor `human`, channel `web`.

## Gotchas

- The Discard confirmation adds a second `button "Discard"` after `button "Cancel"`; the confirm is
  the last one.
- Approving does not start dev — no coding client is attached. The next-step box (§5) keeps naming the
  first ready item (K-3), not necessarily the one you approved.
- "Read the plan ↗" opens GitHub at a demo repository that does not exist (404).
- K-6 is Proposed but its run does not wait at a gate (the demo pipeline has only
  `before-implement`), so it has no card here (§7).
