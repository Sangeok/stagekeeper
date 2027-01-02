---
status: "active"
stage: "confirmed"
resolution: null
severity: "high"
created-at: "2027-01-02"
completed-at: null
found-in: "8ba7d9eac1f769f84a5cfadd14f392291b030be9"
owners: []
related: ["https://github.com/Sangeok/stagekeeper/pull/840#issuecomment-8299878333", "https://github.com/Sangeok/stagekeeper/pull/840#issuecomment-8299900949"]
primary-area: "verification/screen-capture"
observed-environments: ["GitHub Actions | base and head scene capture | PostgreSQL identity columns | restore failed"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Snapshot restoration prevents PR screen comparisons

## Summary

The fixture database contains always-generated identity keys. Restoring a scene from a full-row snapshot fails before the capture job can provide usable screen pairs. A successful capture wrapper alone does not establish that any screen was captured or judged.

## Symptom

Expected: every scene restores the original demo rows and references before the next scene starts. Actual: both captures on #840 reported an identity-column error; the judge had zero screen pairs.

## Reproduction

Create a disposable local test database with a parent table using `GENERATED ALWAYS AS IDENTITY` and a child that references it. Seed one row in each, snapshot the database, change the child, then call the scene restore routine. An ordinary explicit insert of the original parent key fails, including when a snapshot table contains no rows.

## Evidence

[Hosted capture log](https://github.com/Sangeok/stagekeeper/actions/runs/53254368784/job/164918748109) and the two PR comments above. The existing billing-shadow migration defines always-generated scope identifiers with child references.

## Cause

`scripts/verify/scenes.mjs` copied complete rows back with an ordinary insert. PostgreSQL rejects explicit input into an always-generated identity column unless the statement explicitly preserves the supplied keys.

## Fix

Inspect the actual public fixture columns before snapshotting. Override the system-generated value only for tables that require it. Keep the original IDs, ordinary inserts, transaction rollback and sequence high-water behavior. Reject unsupported computed generated columns before mutating fixture data.

## Verification

The regression in `tests/server/integration/scene-fixture-database.test.ts` exercises the real restore entry point, parent/child IDs, ordinary rows, the next generated ID, and rollback after an intentional failure. Product PR #840 still requires its own trusted base/head capture and judgment after the prerequisite is incorporated.

## Resolution

Open pending integration and verification. This change does not alter merge eligibility, the judge, billing data, or production.

## Review Checklist

- Confirm nonzero screenshots and check for capture errors, independently of the wrapper status.
- Verify the product PR's actual base and head before relying on its screen verdict.
