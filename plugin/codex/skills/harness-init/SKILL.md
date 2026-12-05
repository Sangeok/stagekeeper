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
Use task `init` for harness-init.mjs, `codex` for harness-codex.mjs and `session` for
harness-session.mjs. Translate all helper invocations below through this launcher on Windows.
This uses the verified bundled Node runtime; the policy applies only to that helper process.
The complete original verifier is bundled at `codex/skills/reconciling-proposals-with-codebase`.
If the installed package lacks either dependency, report a Stagekeeper packaging failure
and stop. Do not turn a source-only checkout into extra user setup steps or claim readiness.

Read `references/reconciliation-contract.md`. Resolve and read the complete bundled original
reconciling-proposals-with-codebase package and its referenced resources; bundle-first helper
resolution and source-development fallbacks follow that contract. Check the actual
staged Codex role loader path and checksum; incompatible or missing packages block
init. Never download or manufacture a replacement. Perform this before any generated write.

Use HARNESS_TOKEN from this shell; never print it or put it in a command, document or config.
HARNESS_TOKEN must be a Stagekeeper user token (hu_…).
HARNESS_SERVER must be an HTTP(S) base URL without credentials, query or fragment.
For a new harness.json use the shared generator's `--client codex --register`. Confirm the
returned identity against the intended repo.
Preserve an existing harness.json, roster and verified project.slug. The token needs the
actual registered slug. Draft missing workspaces from the repo and accept user corrections;
agent names are durable identity. Do not infer a slug from a key or silently replace identity.

Run the installed `bin/harness-init.mjs --client codex --dry-run` from the repo through
the packaged launcher.
Handle refused unowned files with the user's explicit adopt instruction, preserve modified
files, and use the host's normal approval flow for protected paths. Dry-run writes nothing.
Then run it without dry-run. Preserve `.claude/`, CLAUDE.md and .mcp.json; the generator owns
only its Codex files and common docs. `files-written` alone is not ready. Require the generator’s `ready:` output and a ready Codex entry in the version 2 installation lock before complete-init. On failure preserve pending files and retry without automatic adoption. Use `--release <ID>` to install the server-requested pinned release.

Run installed `bin/harness-codex.mjs complete-init`. It registers the harness MCP entry and
the approval server harness_owner (`<server>/api/mcp/owner`), both with bearer token env var
HARNESS_TOKEN, and sets harness_owner to ask before every tool call, so Codex asks the owner
before each gate approval. It replaces an earlier harness_owner entry, preserves unrelated MCP
entries, syncs the configured roster/language, and verifies actual project and Codex
bundle/runtime/version. If Codex would not ask before every approval or reports a different
harness_owner registration, it removes harness_owner and fails. If it cannot confirm that removal, it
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
