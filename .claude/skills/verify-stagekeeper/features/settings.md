# Settings

## Sub-features

- Account (§23), Connected devices (§9), account usage (§24) and plan comparison (§21).
- The selected link in the Settings navigation follows the page, including the Plan page at `/billing`.

## How to get to it (user POV)

In the app header, open Settings beside your GitHub login. The Devices link and plan badge also
open the same navigation, with Devices or Billing selected.

## Driving it with verify-stagekeeper

Preconditions: none beyond the baseline.

1. From `/projects`, press the link whose name starts with "Settings". Expect `/settings/account`.
2. In the Settings navigation press `link "Usage"`. Expect `/settings/usage` and the idle state from
   §24. Reload the page to confirm the percentage and the selected link.
3. Press `link "Billing"`. Expect the §21 Plan table at `/billing`, with no usage bar. Open the Pro
   badge from `/projects` to confirm the same view.
4. Press `link "Devices"`. Expect `/settings/devices` and the §9 empty state. Return to Usage.

5. On the idle demo account, confirm **Reset passes** shows one and `button "Reset usage"` is disabled.
   For the active account use the isolated account usage rehearsal with `--interactive` and open
   `http://127.0.0.1:55477/settings/usage`. Press `button "Reset usage"`, verify no radio is selected,
   choose `radio` whose name starts with "No expiry", and press `button "Use 1 pass"`.
   Reload to check that the percentage is zero, the balance decreased by one and the reset time stayed
   the same. End the rehearsal at `/finish`. Add `--single-pass` for the one-group case.

## Gotchas

- The demo owner has no active window. The HTTP account usage rehearsal exercises active, capped,
  unlimited and expired windows.
- Leave the subscription, account deletion and sign-out controls untouched during this navigation check.
