---
name: harness-init
description: Connect this repository to Stagekeeper from Codex, preserving its Claude Code configuration.
---

On operating systems other than Windows or macOS, do not run a helper; say
"Stagekeeper works with Codex on Windows and macOS. Other operating systems are not supported yet."
and stop. On macOS use the complete native package and its quoted absolute
`bin/harness <task> <arguments>` launcher for every helper below. It verifies the bundled
Node/npm runtime. Never substitute global Node when the package is incomplete.

Resolve this installed SKILL.md's actual absolute path. Its package root is three parents
above the skill directory. Verify `.codex-plugin/plugin.json` declares harness, version
0.5.1 or later and skills `./codex/skills/`, and verify the bin/runtime/lib files below exist.
Never assume CODEX_PLUGIN_ROOT or use an unrelated checkout as the installed package.

Use the owner's chosen native client and existing login. Do not require WSL, a VM/container,
another client login, or manual Node/verifier-skill installation to connect Stagekeeper.
On Windows, use the packaged `bin/harness.ps1 <task> <existing arguments>` through
`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <absolute helper>`.
Use task `init` for harness-init.mjs, `connect` for harness-connect.mjs, `codex` for
harness-codex.mjs and `session` for harness-session.mjs. Translate all helper invocations below
through this launcher on Windows.
This uses the verified bundled Node runtime; the policy applies only to that helper process.
The complete original verifier is bundled at `codex/skills/reconciling-proposals-with-codebase`.
If the installed package lacks either dependency, report a Stagekeeper packaging failure
and stop. Do not turn a source-only checkout into extra user setup steps or claim readiness.

Read `references/reconciliation-contract.md`. Resolve and read the complete bundled original
reconciling-proposals-with-codebase package and its referenced resources; bundle-first helper
resolution and source-development fallbacks follow that contract. Check the actual
staged Codex role loader path and checksum; incompatible or missing packages block
init. Never download or manufacture a replacement. Perform this before any generated write.

Connect this device before any project request. The owner never copies, pastes or exports a
token, and you never see one: never ask for it, print it or put it in a command, document or config.
Run installed `bin/harness-connect.mjs --check`; it prints one JSON line with a state.
- `--check` also lists `plaintextLines` when a shell profile still holds an older HARNESS_TOKEN
  line. Name each file and line number; never show a line's content. When it is `connected` with
  `source` `env`, Codex's Stagekeeper tools cannot use that connection: they read only the
  connection saved on this device. Recommend connecting this device through the browser (`--start`
  and `--wait` below) and then deleting those lines, and run `--start` only when the owner agrees.
  Otherwise keep the existing connection and tell the owner that Stagekeeper refuses Codex's tools
  until this device is connected. When `source` is `store`, ask the owner to delete those lines.
- `connected` (exit 0): keep the existing connection. `disconnected` (exit 3, `missing` or
  `revoked`): run `--start`. It opens the browser when it can. Tell the owner, in a message, the
  `url` and `code` it printed: open that page, sign in with GitHub, type the code and choose Allow.
- Then run `--wait`, giving the command at least 120 seconds. While it exits 2 (`waiting`), or
  your shell stops it sooner, run `--wait` again; the request stays open until its `expiresAt`.
  `connected` (exit 0) means the connection is saved on this device.
- Exit 4 ends the request: `denied` (the owner refused it), `expired`, `used` (an earlier `--wait`
  already received it and its result was lost), `unknown` or `not-started`. Tell the owner and
  start again from `--check` when they want to. Exit 1: show its message and stop.
- After a new connection, finish init, then tell the owner to open a new Codex session; Codex
  reads the saved connection each time a session connects, so no restart is needed.
  Name each file and line in `plaintextLines`, never its content, and ask the owner to delete
  that old HARNESS_TOKEN line; when it gives `manualLine`, ask them to add that line to their
  shell profile.
- The server comes from `--server`, then HARNESS_SERVER, then the saved connection, then
  https://stagekeeper.dev, as an HTTP(S) base URL without credentials, query or fragment. Pass the
  same `--server` to harness-connect and the generator when this repository uses its own server.
The saved connection is a Stagekeeper user token (hu_…) for every repository on this device.
For a new harness.json use the shared generator's `--client codex --register`. Confirm the
returned identity against the intended repo.
Preserve an existing harness.json, roster and verified project.slug. The connection needs the
actual registered slug. Draft missing workspaces from the repo and accept user corrections;
agent names are durable identity. Do not infer a slug from a key or silently replace identity.

Run the installed `bin/harness-init.mjs --client codex --dry-run` from the repo through
the packaged launcher.
Handle refused unowned files with the user's explicit adopt instruction, preserve modified
files, and use the host's normal approval flow for protected paths. Dry-run writes nothing.
Then run it without dry-run. Preserve `.claude/`, CLAUDE.md and .mcp.json; the generator owns
only its Codex files and common docs. `files-written` alone is not ready. Require the generator’s `ready:` output and a ready Codex entry in the version 2 installation lock before complete-init. On failure preserve pending files and retry without automatic adoption. Use `--release <ID>` to install the server-requested pinned release.

Run installed `bin/harness-codex.mjs complete-init`. It needs Codex 0.148.0 or later; on
codex-version-unsupported, show that reason, which asks the owner to update Codex and run
$harness-init again. It registers the harness MCP entry and the approval server harness_owner
(`<server>/api/mcp/owner`), both with a headers helper that reads the connection saved on this
device and sends its token only to that server, and sets harness_owner to ask before every tool
call, so Codex asks the owner before each gate approval. It replaces earlier harness and
harness_owner entries, preserves unrelated MCP entries, syncs the configured roster/language, and
verifies actual project and Codex bundle/runtime/version. If Codex would not ask before every
approval or reports a different registration, it removes harness_owner and fails. If it cannot confirm that removal, it
fails with codex-approval-server-left; show that reason, which names the command that removes
harness_owner by hand. A failed registration/sync is partial initialization; report the last successful
phase and repair it without automatic adopt. Do not copy any auth store or API key.

Read generated docs/harness/codex-runbook.md. Wiring success says `connected` with
runtimeVerificationRequired; call it ready only after this host/version's required effective
role permissions, fresh context, actual verifier loading and quiescent cancellation tests
pass. A model/sandbox denial or the C0 failure remains blocked. Do not announce automatic
Codex watch. After connecting, tell the owner they can say “Start the Stagekeeper pipeline”,
“Continue the Stagekeeper pipeline for <item key>”, or ask for an item's status. Use the
owner's language and a real key when available. End init here; wait for a work request.
