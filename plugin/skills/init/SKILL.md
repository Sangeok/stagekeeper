---
name: init
description: Connect this repository to Stagekeeper — write harness.json, generate the agent definitions and conventions, register the MCP server once per machine, sync the roster. Use when the user says "connect to Stagekeeper" or "/harness:init".
---

# harness:init

Use the owner's existing native Claude Code installation and login. Do not require WSL,
a VM/container, another client login, or manual verifier-skill installation to connect
Stagekeeper. On Windows execute this package's helpers through
`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <absolute-plugin-root>/bin/harness.ps1 <task> <existing arguments>`.
Use task `init` for harness-init.mjs, `connect` for harness-connect.mjs, `session` for
harness-session.mjs and `watch` for harness-watch.mjs. Translate every Node helper command below
through this launcher on Windows and quote its absolute path when it contains spaces.
The launcher uses the verified Node an install bundle includes, or the Node.js in PATH for a
plugin installed from source, without changing persistent execution policy. A plugin installed
from source needs Node.js in PATH on every operating system; if it is missing, say so and stop.
Read the complete verifier this plugin includes at `skills/reconciling-proposals-with-codebase`
and follow the reconciliation contract below. If an install bundle lacks its Node runtime or the
plugin lacks the verifier, report a Stagekeeper packaging failure and stop; do not turn it into
extra owner setup steps.

Precondition: the user has created the project on the web. This device connects to Stagekeeper
through the browser: the user never copies, pastes or exports a token, and you never see one.

**Connect this device before step 1.** `harness-connect.mjs` prints one JSON line with a state and
never the token.

- Run `node "$CLAUDE_PLUGIN_ROOT/bin/harness-connect.mjs" --check`. `connected` (exit 0): this
  device already has a working connection; keep it and go on. `disconnected` (exit 3, reason
  `missing` or `revoked`): connect it as below.
- `--check` also lists `plaintextLines` when a shell profile still holds an older `HARNESS_TOKEN`
  line. Name each file and line number; never show a line's content. When it is `connected` with
  `source` `env`, that line is what connects this device: recommend connecting it through the
  browser (`--start` and `--wait` below) and then deleting those lines, and run `--start` only
  when the user agrees; otherwise keep the existing connection. When `source` is `store`, ask the
  user to delete those lines.
- Run `--start`. It creates a connect request and opens the browser when it can. Tell the user, in a
  message, the `url` and `code` it printed: open that page, sign in with GitHub, type the code and
  choose Allow. The page never fills in the code.
- Then run `--wait`. Give the command at least 120 seconds (the default 2-minute timeout is
  enough). While it exits 2 (`waiting`), run `--wait` again; the request stays open until its
  `expiresAt`. If your shell stops the command sooner, run `--wait` again too. `connected`
  (exit 0) means the connection is saved on this device: go on with step 1.
- Exit 4 ends the request. `denied`: the user refused it on the web; stop unless they want to try
  again. `expired`, `used` (an earlier `--wait` already received it and its result was lost),
  `unknown` or `not-started`: tell the user and start again from `--check` when they want to.
- Exit 1: show its message and stop. A 429 message names the wait; do not retry sooner.
- After a new connection, finish init, then tell the user to restart Claude Code from a new
  terminal (macOS, Linux) or a new Claude Code window (Windows): only a new process reads the saved
  connection. If the output lists `plaintextLines`, name each file and line, never its content,
  and ask the user to delete that old `HARNESS_TOKEN` line. If it gives `manualLine`, ask them to
  add that line to their shell profile.
- The server comes from `--server`, then `HARNESS_SERVER`, then the saved connection, then
  `https://stagekeeper.dev`. `--wait` uses the server its request started on. When an existing
  `.mcp.json` still has a `harness` entry, or this repository uses its own server (end of step 4),
  pass that base URL with `--server` to `--check` and `--start` as well.

Never ask for a token in chat, never read one out of a repository `.env` file, and never print
one. The saved connection is a **user token** (`hu_`). It carries only who the user is, so one
connection works in every repository on this device; the project comes from `harness.json`'s
`project.slug`.

**A user token (`hu_`) requires both configuration and request scope.** The repository's
`harness.json` must contain `project.slug`, and every project-scoped REST or
`mcp__harness__*` request must send that value as `project`. The generator sends it for
template fetches and runbook-version reports; this skill sends it for its MCP calls.

On `RATE_LIMITED` or HTTP 429, state the returned wait and stop this attempt. Do not retry immediately
or connect again to bypass the wait. For runbook-report 429, keep all generated files; the
version was not recorded, so rerun init after the wait before declaring it complete. If a gate
approval was recorded but next advice failed, retry `pipeline_next` after the wait, not `gate_approve`.
`USAGE_LIMIT_REACHED` is separate: new runs wait until `resetAt`; an already open run may resume.

If an older configuration has no slug, recover it in step 1 before generation or
project-scoped MCP calls.
If a valid slug is already present but a request says `project required`, inspect the
caller: it has not sent the project scope. Update the harness plugin and reload the
skill when using an older version; for a direct MCP call, include `project` explicitly.
Repeating the same unscoped request or merely rerunning an older init does not fix it.

Before creating or updating any repository files, complete the verification-skill
preflight in [references/reconciliation-contract.md](references/reconciliation-contract.md).
The plugin includes the complete package. Check the actual resolved skill and
its supporting files, not just its name in a list. If the plugin's copy is missing or
incompatible, report a Stagekeeper packaging failure and stop before step 1; repair/update
the plugin and repeat preflight.

Ask one question at a time. **Run `--register` or write `harness.json` only after a yes.**

1. If there's no `harness.json`, **do not interview the user.** Build one draft and show it once.
   - `project`: `node "$CLAUDE_PLUGIN_ROOT/bin/harness-init.mjs" --register` prints the five
     fields (`owner`·`repo`·`branch`·`name`·`slug`). It reads `origin` and the repository's
     default branch from git and registers the repository, **or returns the existing project
     when it is already registered** — rerunning is safe and creates nothing the second time.
     **Run it only after the draft's yes.** Until then, take `owner`/`repo` from `origin` by the
     rules in the plugin's `lib/github/repo-url.mjs` and `branch` from the repository's default
     branch, and leave `slug` to the registration; after it, confirm the returned owner/repo
     matches the draft.
     If it says the server has no `/api/projects`, that server predates this route; fall back
     to asking. If it answers 401, this device's connection no longer works: start again from
     `harness-connect.mjs --check`.

     Write a valid returned `slug` into the draft. A user token requires a verified slug
     before project-scoped requests; never invent one from the repository name. If the
     server cannot return it, obtain the exact registered identity from the owner.
   - `workspaces`: read `package.json` scripts and the test runner to propose `path` ·
     `<name>-dev` · verify commands. Derive `id` from the agent name (`web-dev` → `web`).
     **This is the one thing only the user knows** — agent names are the roster's unique key,
     so a wrong one leaves an orphan row on the server. Everything else you fill in.
   - Leave `knowledge`, `scout`, and `readOnly` **out of the draft and do not ask** — all three
     are optional in the schema and the generated files read correctly without them.
   - **Never write `language`.** The default (`en`) is the seeded template language; copying the
     project's stored language into `harness.json` makes the template fetch ask for a language
     that has no templates, and init fails with 404.
   - Show the finished draft once and take corrections. Say in the same message which
     repository registration adds: each plan allows a set number of connected repositories
     (Free: 1, Pro: 5), a repository registered for the first time uses one of them, and one
     already registered on the web does not. After the yes, register, add the returned slug,
     and write the file.
   If `harness.json` already exists, preserve it. If `project.slug` is missing:
   - Recover a verified slug before generation or project-scoped MCP calls.
     Parse `origin` using the rules in the plugin's `lib/github/repo-url.mjs`, then compare its
     owner/repo with the configured `project.owner`/`project.repo` before running
     `--register`. Resolve any mismatch explicitly before registration; do not register
     a different repository or silently replace the configured project identity.
     Show which repository `--register` will add or confirm, with the same plan note as a new
     draft, and get a yes. Then run `--register`, confirm its returned owner/repo matches the
     configuration, and require a valid returned slug. Missing or conflicting identity blocks
     this recovery.
   - When recovery succeeds, add only `project.slug`; the yes before `--register` covers it.
     Never invent a slug. Preserve every other field, including workspaces, agent names, branch, language, knowledge, scout, and
     readOnly. Do not rebuild or globally replace the existing configuration.
   If a slug already exists, retain it; do not register or replace it merely because a
   request omitted `project`.
2. Run `node "$CLAUDE_PLUGIN_ROOT/bin/harness-init.mjs" --dry-run`. **Do not ask for the server
   URL** — the generator resolves it in order: `--server`, then `HARNESS_SERVER`, then the saved
   connection, then the `harness` entry in an existing `.mcp.json`, then `https://stagekeeper.dev`.
   A `--server` value may keep its `/api/mcp` tail, which the generator strips. If it stops with
   `Not connected: run harness-connect`, connect this device as above and rerun.
   Show the dry run and get a yes before writing. The draft's yes in step 1 covers registering
   and `harness.json`, not these files: show the dry run and ask again. Ask on every run: a rerun
   with an existing `harness.json`, a clean tree, or a dry run that lists only managed files still
   waits for the yes, and the request to run init is not that yes. If the output has `refuse:`
   lines, ask whether to `--adopt` as its own question — a clean repository never reaches it.
   **Do not pass `--owner`**: the generator no longer writes any server, so the flag has no job
   and only prints a note saying where the approval server moved. Step 4 registers it.
3. After the yes, run it for real. Report the `plan:`, `write:`, `skip(modified):` and
   `skip(plan):` lines as they are. `skip(plan):` means the project's plan does not include that
   agent — the server did not send it; the user upgrades on the web and reruns. If the run stops with
   `workspace cap reached on the <plan> plan`, nothing was written: `harness.json` names more
   workspaces than the plan allows — drop some or upgrade, then rerun.
   **Keep the `server:` line from the output** — it is the resolved base URL and step 4 needs it.
   Only the generator knows it: the source order (`--server` → `HARNESS_SERVER` → the saved
   connection → an existing `.mcp.json` → the default) and the tail normalization both live there.
   If the run also prints `note: that entry was also this repository's only record of the server
   URL`, the generator just removed the last per-repo copy of the address, and this device has no
   saved connection. Tell the user, and with their yes connect this device to that server as above,
   passing its URL with `--server` to `--check` and `--start`; the saved connection then keeps it
   for the next run. If that address was this repository's own server, follow the end of step 4.
   If identity, registration, or templates is refused with 401/403/409, stop at the reported
   error. Do not fall back to manual registration or another project; only the documented
   missing-route 404 supports legacy identity recovery. A disconnected repository requires
   explicit web reconnection; the user token remains valid. Never infer disconnection from a
   status code alone.
   Require `ready:` before steps 4 and 5. `Installation report refused`, a nonzero exit,
   modified files, or `installation remains pending` means stop and preserve the generated
   files and lock. Resolve the cause and rerun; never adopt automatically. The installation
   report and file verification must succeed under the init guard before the lock is ready.
   Use `--release <ID>` when the server requests instructions for an older pinned execution.
   Claude Code 2.1.295 or later is required for the plugin's fail-closed MCP template hook;
   update and restart the existing native client when the generator reports an older version.
4. **Register the server once per machine — you do this, do not print a command to copy.** The
   generator writes no `.mcp.json`; the server lives in the user-scope MCP config instead, so one
   registration serves every repository and **there is no per-project approval prompt**. Use the
   base URL from step 3's `server:` line.
   - Check first: `claude mcp get harness`. This is **required, not defensive** — adding a name
     that already exists fails with `already exists in user config` (exit 1) and changes nothing,
     and init is rerun routinely.
   - Its `Scope:` line says `Local config` → this repository uses its own server (end of this
     step). If its URL is `<base>/api/mcp`, change nothing in either scope; otherwise stop and ask
     which server this repository uses. Never change the user-scope entry for it.
   - Absent → add it. **Single quotes around the header**, or the shell expands the variable before
     the CLI sees it and the token is written into the config as plaintext:
     `claude mcp add --transport http --scope user harness <base>/api/mcp -H 'Authorization: Bearer ${HARNESS_TOKEN}'`
   - Present at user scope but pointing at a different URL → `claude mcp remove harness -s user`, then add.
     Re-adding alone does not update it; the old address would silently stay.
   - Register the approval server `harness_owner` on every run, with the same token. It is the
     only server with `gate_approve`. Check `claude mcp get harness_owner` first; when it exists
     at user scope, remove it, because an earlier registration may point at another address or
     another variable: `claude mcp remove --scope user harness_owner`. Then add it:
     `claude mcp add --transport http --scope user harness_owner <base>/api/mcp/owner -H 'Authorization: Bearer ${HARNESS_TOKEN}'`
   - Do not add `mcp__harness_owner` or `gate_approve` to any permission allow list: every
     approval goes through Claude Code's permission prompt. Call `gate_approve` only when the user
     asked in this conversation to approve, and pass `project` from `harness.json`'s
     `project.slug`.

   Then tell the user to **restart Claude Code**. Read `harness.json.project.slug` and
   confirm the connection with `mcp__harness__project_get({ project: slug })`. A
   configuration without a slug must complete slug recovery first. Check that the returned
   project matches the configured owner/repo before continuing. Confirm the approval server's
   connection and tool availability without opening a gate.
   Skipping these checks can leave generation complete while MCP access still fails.
   Restarting does not end the device connection; every new terminal or window on this device reads
   it again.
   A repository that must talk to a *different* server than the rest of this machine uses a
   local-scope registration instead, which only this repository sees:
   `claude mcp add --transport http --scope local harness <base>/api/mcp -H 'Authorization: Bearer ${HARNESS_TOKEN}'`
   (and `harness_owner` at `<base>/api/mcp/owner` the same way). Local scope
   outranks user scope and is stored in the user's Claude Code configuration, not in the
   repository, so rerunning init leaves it in place. A `harness` entry in `.mcp.json` does not
   work for this: the generator removes `harness` and `harness_owner` from that file on every
   run. Pass that server to `harness-connect`, init and `/harness:watch` with `--server`. A
   device keeps one saved connection, so connecting it to that server replaces the connection to any
   other.
5. Read the current `harness.json` and call `mcp__harness__project_sync` with
   `{ project: slug, workspaces, language }`, using `project.slug`, `workspaces`, and
   `language` (default `en`) from that file. Never issue an unscoped call.
   This creates the roster on the web board, and the language determines the steps
   served by `agent_next`. Confirm the sync succeeds before declaring init complete.
6. Knowledge docs are **optional** — say so, then offer. The workspace's dev agent is told to read
   one before it writes a plan, and doc-auditor audits it right after the backlog; without one,
   every plan says the workspace has no knowledge doc instead of following conventions the user
   already has. That is a real cost, not a failure: generation succeeds either way (the template
   renders a "no knowledge doc" line). Offer to draft one now (structure, commands, pitfalls) or
   to leave it for the first plan — do not require it to finish init. If the user wants one, add
   its path to that workspace's `knowledge` and rerun init. Open a drafted doc with one line
   naming who reads it and why — whoever finds it later should not mistake it for documentation
   written for people.
7. Show `git status` and leave the commit to the user. Suggested message: `chore: connect to Stagekeeper`.
   Include the resolved verification-skill path and the bundle version/commit (or the
   package checksum when it has no version). Initialization is complete only after the
   preflight and connection checks have passed; file generation alone is not completion.
   Commit these files on the branch you are on. They reach the default branch when this branch
   merges, and every branch cut after that has them; branches cut before it don't, as with any
   file. Do not tell the user to switch branches before committing.

The generated `.claude/agents/*.md` are **stubs**: role, tools, and the first instruction.
The step bodies stay on the server and arrive one at a time through
`mcp__harness__agent_next`. Do not try to "complete" a stub by hand.

After updating the plugin and server templates, rerun `/harness:init` to refresh the
managed runbook and stubs. The runbook must pass its configured project slug when
delegating; every stub must include that project scope in its first `agent_next` call
and subsequent MCP calls, including resume and outcome submission. Outcomes also send
the unchanged `receipt` returned by `agent_next`.

Preserve every `skip(modified):` file. Report those paths and explain that their owner
must reconcile the project-scope and receipt instructions while keeping their edits.
Do not use `--adopt` or overwrite a modified file just to force this refresh, and do not
claim skipped stubs were updated.

Not done here: creating backlog items (web, or feature-scout when the pipeline runs), gate transitions (web, or the user's own session when they ask it to approve, or the server where the Pipeline tab has no gate — never this skill), committing, printing the token value.

The CLI workspace-count check is only a preflight. `project_sync` also counts the union with the stored roster (omitted agents are retained); a resulting-roster cap refusal writes nothing. A workspace sync conflict asks for a retry.
