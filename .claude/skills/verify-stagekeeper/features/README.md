# Feature map

One file per area a user reaches from the signed-in app. Each says what is there, how a user gets
to it, how to drive it with this skill and what trips a run up.

## Baseline

Every file starts from the demo data that `launch` seeds (the table in [SKILL.md](../SKILL.md#launch)),
signed in as `demo-owner`, with the app at the URL launch printed (`<url>` below). A
"Preconditions:" line names anything beyond that. Actions change the data; when a file needs the
seeded state again, run cleanup and launch.

## Writing rules

- Screen copy is defined in [product-copy.md](../../../../docs/conventions/product-copy.md). Point to
  its section (`§7`) for an expected result instead of copying the sentence here, so a copy change
  does not leave this map wrong.
- The controls you press are named as accessibility role and name, as the snapshot prints them:
  `button "Approve implementation"`, `link "Open inbox"`. These names are the handles a driver
  needs; keep them exact. When a name also carries a hint or several texts run together, say
  "whose name starts with".
- Each file has exactly four `##` sections: Sub-features · How to get to it (user POV) · Driving it
  with verify-stagekeeper · Gotchas. "Driving it" starts with a `Preconditions:` line.
- A step ends in an observable result and, for a change, a second read that confirms it: the item
  page, another tab, or the database.

## Reporting

In the pull request's Verification section, list each feature you drove with its result, and each
one you skipped with the reason. "Not driven" is a valid entry; a guess is not.

## Index

| Feature | Screens | Last driven end to end |
| --- | --- | --- |
| [projects](projects.md) | `/projects`, app header | 2026-12-08, macOS, Claude Code + Playwright MCP |
| [board](board.md) | `/p/demo` | 2026-12-08, macOS, Claude Code + Playwright MCP |
| [inbox](inbox.md) | `/p/demo/inbox` | 2026-12-08, macOS, Claude Code + Playwright MCP |
| [item-detail](item-detail.md) | `/p/demo/items/<key>` | 2026-12-08, macOS, Claude Code + Playwright MCP |
| [backlog](backlog.md) | `/p/demo/backlog` | 2026-12-08, macOS, Claude Code + Playwright MCP |

Codex drove launch, doctor and cleanup only (see [SKILL.md](../SKILL.md#codex)).

Not mapped yet: Pipeline (§18), History (§19), Devices (§9), Billing, Connect, New project, and the
public pages (`/`, `/docs`). Add a file here when a change needs one.
