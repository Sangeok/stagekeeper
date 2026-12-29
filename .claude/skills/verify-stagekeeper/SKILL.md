---
name: verify-stagekeeper
description: Launch the Stagekeeper web app on this machine with demo data, sign in, drive its screens in a browser and keep before/after evidence for the pull request. Use when a change touches a screen (src/app, src/fsd) or when asked to run, start, screenshot or check the Stagekeeper app.
---

# Verify Stagekeeper

This skill runs the real app — a production build served by `next start` — against a throwaway
database with demo data, so you can see a screen change working and show it in the pull request.
It covers the signed-in web screens. Other checks (unit, integration, rehearsals, CI) are in
[verification.md](../../../docs/architecture/verification.md).

Corrections to these steps go in this folder only. `.agents/skills/verify-stagekeeper/SKILL.md`
points Codex here; do not copy this content there.

## Launch

```sh
npm run app:verify -- launch            # build, then start
npm run app:verify -- launch --reuse-build   # skip the build when .next is current
```

Run it from the worktree you are changing, after `npm ci` and
`node node_modules/prisma/build/index.js generate`. One run per worktree; a second launch is refused.

What it does, in order:

1. Starts `@prisma/dev` (PGlite) in a child process. Its data folder is redirected into the run
   folder, so nothing is left in your home folder.
2. Creates `stagekeeper_test_<run>`, applies the migrations and refuses any database that is not a
   loopback `stagekeeper_test_*` database distinct from your `DATABASE_URL`.
3. Seeds the demo data below.
4. Runs `npm run build` (unless `--reuse-build` finds `.next/BUILD_ID`) and starts the app on a free
   `127.0.0.1` port.
5. Prints the URL, the session cookie file, the Playwright storage state, the evidence folder and the
   database URL location. It ends once `/projects` shows the demo project to the demo user.

Demo data (fixture only — no real accounts or tokens):

| What | Value |
| --- | --- |
| User | `demo-owner`, Pro plan, signed in by the cookie |
| Project | **Demo shop**, `demo-org/demo-shop`, `/p/demo` |
| K-1 | On hold — Inbox card with resume buttons |
| K-2 | In review at the implementation gate — Inbox card with **Approve implementation** |
| K-3 | Implementing |
| K-4 | Implemented, acceptance failed — item page with **Run acceptance again** |
| K-5 | Accepted |
| K-6 | Proposed |
| K-7 | Backlog only, not on the board |
| K-8 | Implemented on the **Implementation check** pipeline, waiting at impl-verify for your commit of `docs/agents/impl-verifier/K-8.md` |

Actions change this data. To start again from it, run cleanup and launch.

## Doctor

```sh
npm run app:verify -- doctor
```

Read-only. It checks that this process can listen on `127.0.0.1`, that the database and app processes
of the recorded run answer on their control ports, that the database answers, that `/projects`
shows the demo project to the demo session, and that the files have not changed since the build.
Each failing line says what to do next. "The files changed after the build" means your browser is
showing old code: run cleanup, then launch.

## Drive

Sign in, then work from the [feature map](features/README.md):

1. Open `<url>/login`.
2. Set `document.cookie` to the line in `session-cookie.txt` (for example with the browser tool's
   evaluate call). Scripts that create a Playwright context can pass `storage-state.json` instead.
3. Open `<url>/projects`.

Find controls by role and accessible name from the accessibility snapshot — `button "Approve
implementation"`, `link "Open inbox"` — or by URL. Do not use CSS classes, element order or refs
from an earlier snapshot. Use the screens a user uses; do not change the database to make a screen
pass.

To re-read a side effect in the database, connect to the `database.url` in the run's `state.json`
(only a `stagekeeper_test_*` database is ever written there).

Known limits:

- PGlite has one database session. The child process passes one transaction at a time through to it,
  so the app is correct but not concurrent, and a request that waited on a second connection inside a
  transaction would hang until its timeout.
- No coding client or runner is attached. Agent steps do not advance by themselves; screens say
  "waiting for dev".
- GitHub links point to `demo-org/demo-shop`, which does not exist, and open a 404 page.

## Evidence

Launch prints the evidence folder: `<OS temp>/stagekeeper-verify/evidence/<branch>/`. It is outside
the repository and survives cleanup.

- Once the pull request is open, the `screen-capture` workflow captures every page and every scene in
  `tests/screens/` of the base and the pull request at 375px and 1280px (AGENTS.md, "Screenshots and
  recordings"). For a state reached by clicking, typing or changing the demo data, add a scene
  (`docs/architecture/verification.md`, "화면 촬영의 장면") instead of capturing it by hand. Capture
  **before** evidence yourself only for what neither captures: pending screens, the dark theme and
  states a scene cannot reach. Launch on the unchanged code, take
  those screenshots, clean up, then make the change and launch again.
- The `screen-judge` workflow then checks each captured screen against the items the pull request's
  `## Screen checks` lists for it (`docs/architecture/verification.md`, "화면 체크리스트"). Write those
  items while you look at your own capture. Pictures you capture yourself are not judged.
- A claim is an action, the state it produced, and that state read again through a second path —
  the item page, another tab, or the database. Keep the accessibility snapshot text with each
  screenshot.
- Write a short note per feature in the evidence folder: what you did, what you saw, what you re-read.
- Claude's Playwright MCP writes screenshots only inside the session's checkout, relative to its root.
  Pass `filename: ".playwright-mcp/<name>.png"` (that folder is ignored by git) and move the file into
  the evidence folder right away. A bare file name lands in the checkout root as an untracked file,
  and `npm run verify:media` fails on it there: it reads untracked files too and accepts images only in
  `public/` and the app's metadata images.
- Put the before and after images in the pull request's **Screens** section as AGENTS.md
  ("Screenshots and recordings") describes: write the body file in the evidence folder, reference each
  image there as `![before](./before.png)`, and pass the same files with `--attach`. A screen you could
  not capture gets `Not captured: <reason>` instead. In the **Verification** section, list what you
  drove and what you did not verify.

## Cleanup

```sh
npm run app:verify -- cleanup
```

It stops only the processes of the recorded run: it asks each one to stop through its control port
with the run's token, or, when the port does not answer, checks that the process command line carries
the run marker before signalling it. It never stops a process by name. It copies the logs into the
evidence folder as `logs-<run>/`, removes the run folder and keeps the evidence.

If cleanup cannot confirm that a process stopped, it keeps the run recorded and says so; run it again
(outside a sandbox if you are in one). Do not delete the run folder by hand. Run cleanup before you
close the task's worktree. The `.next` build output stays in the worktree as an ignored build cache.

## Codex

- Run launch, doctor and cleanup with network access enabled, or outside the sandbox. In the default
  Codex sandbox the app cannot listen on `127.0.0.1`, and launch stops with that message.
- Verified on macOS with
  `codex sandbox -c sandbox_mode="workspace-write" -c sandbox_workspace_write.network_access=true -- npm run app:verify -- <command>`:
  launch, doctor and cleanup each ran in their own sandbox call and found the run through its control
  ports. Without network access, doctor reports the processes as not inspectable and cleanup keeps
  the run recorded.
- Codex cannot write to your home folder; the run and evidence folders are under the OS temp folder.

## Windows

The helper tests run on Windows CI (`windows-role-runtime`). Launching and driving the app from an
agent on Windows has not been verified (에이전트 쪽 Windows 미확인).

## Helpers

| File | Role |
| --- | --- |
| [`scripts/verify/stagekeeper.ts`](../../../scripts/verify/stagekeeper.ts) | `launch`, `doctor`, `cleanup` (`npm run app:verify`) |
| [`scripts/verify/database-server.mjs`](../../../scripts/verify/database-server.mjs) | Database child: `@prisma/dev`, the one-session proxy and its control port |
| [`scripts/verify/serial-proxy.mjs`](../../../scripts/verify/serial-proxy.mjs) | Passes one transaction at a time to the single PGlite session |
| [`scripts/verify/app-server.mjs`](../../../scripts/verify/app-server.mjs) | App child: `next start` and its control port |
| [`scripts/verify/control.mjs`](../../../scripts/verify/control.mjs) | Control port: status and stop, only with the run token |
| [`scripts/verify/seed.ts`](../../../scripts/verify/seed.ts) | Demo data |
| [`scripts/verify/database.mjs`](../../../scripts/verify/database.mjs), [`processes.mjs`](../../../scripts/verify/processes.mjs), [`run-files.mjs`](../../../scripts/verify/run-files.mjs) | Database creation and checks, process ownership, run paths |

Tests: `node --test scripts/verify/*.test.mjs` (also part of `npm run check`). Why this skill is
shaped this way: [ADR-0012](../../../docs/ADR/0012-verify-screen-changes-with-a-project-skill.md).
