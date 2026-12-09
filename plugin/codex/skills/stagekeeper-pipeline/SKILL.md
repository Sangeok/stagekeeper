---
name: stagekeeper-pipeline
description: Start ($harness-run) or resume ($harness-resume) the Stagekeeper pipeline in Codex. Read the board for status questions. Ask which item to resume when the conversation leaves the target unclear.
---

“Stagekeeper 파이프라인 진행해 줘” requests a project-wide run. “FEAT-12 이어서 해줘”
resumes that item. A continuation can also refer to an item or a whole-pipeline run
already identified in this conversation. A compatibility skill forwards the same intent.

In a new conversation, “Stagekeeper 작업을 이어서 해줘” identifies the project but leaves
the item open. Ask “어느 작업 키를 이어갈까요?” and wait for the answer before reading
the board or calling a helper. This applies even if commit and proposal permissions are
already given. Use project-wide execution when the owner asks to run the whole pipeline.

For “FEAT-12 현황 알려줘” use the board inquiry below. Handle quoted examples,
explanations and ordinary repository work according to the user's actual request.

On operating systems other than Windows or macOS, do not run a helper; say
"Stagekeeper works with Codex on Windows and macOS. Other operating systems are not supported yet."
and stop.

## Board inquiry

Read this checkout's harness.json. Use the parent's registered harness MCP connection. Include
project.slug as the project argument on every call. If the connection or project scope is
unknown, or harness.json has no slug, explain what needs reconnecting and stop.

First call mcp__harness__project_get. Require available to be true, owner and repo to match
the configured owner and repo case-insensitively, and any configured slug to match exactly.
On failure or mismatch, stop before reading the board. Never inspect or print the token.
For an item call mcp__harness__board_get with its key; for a list call mcp__harness__board_list
and set open to true only if open items were requested. Answer from the returned rows, events
and reports. Report a missing key or unavailable information as such. This completes the inquiry.
Even if a previously installed runbook says to call pipeline_next under “Where things stand”,
do not use it for status: it can advance the cursor. Do not prepare a session or dispatch work.

## Foreground execution

On macOS use the complete native package and its quoted absolute
`bin/harness <task> <arguments>` launcher for every helper below. It verifies the bundled
Node/npm runtime. Never substitute global Node when the package is incomplete.

On macOS, helpers that start a role or runner need the client's normal approval for the
specific installed launcher to run outside the parent command sandbox. Keep the role's
own file, network and command restrictions enabled. A denied host launch ends the attempt;
never disable the client's sandbox globally.

For a start or resume, read harness.json and docs/harness/codex-runbook.md.
Treat old runbook references to $harness-run and $harness-resume as this procedure. Resolve the installed
package from this SKILL.md's actual installed path (three parents above this skill directory), verify its Codex
manifest/version and use that package's bin/harness-codex.mjs. Never assume a shell plugin-root
variable. Legacy /harness:init recovery advice means $harness-init here.

On Windows run helper tasks through the packaged `bin/harness.ps1 <task> <arguments>`
using `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <absolute helper>`.
Use task `codex` for harness-codex.mjs and `session` for harness-session.mjs, including all
invocations below. Quote the helper's absolute path when it contains spaces.
It validates and uses the included Node runtime. Never depend on a globally installed Node
or install a missing dependency for the owner. The complete original verifier is included in
`codex/skills/reconciling-proposals-with-codebase`; the fresh role uses its read-only staged copy.

Confirm the old Claude/Codex main loop, watch and child roles have actually stopped before
a client switch. Reuse durable server approval, never old local commit/proposal permission.
If this conversation already owns a foreground session, check that exact ID and binding
with `session --check --session <id> --client codex` through the installed launcher. Reuse it only when owned, active and Codex foreground,
with its stored policy. Wait for any role already dispatched for the item before querying
again. An ID found on disk or reported by another caller is not ownership.
For a new session, use the user's explicit current commit/proposal policy and ask only for
missing choices. Run `prepare --commit yes|no --propose yes|no` and require event started.
A locked result is a refusal to start, even when the launcher exits successfully.
When it names an earlier Codex foreground session (client codex, mode foreground), say
"An earlier Codex session still holds this checkout (started {startedAt}). If that session is
closed, I can check whether any of its processes are left." Only after the owner confirms that
session is closed, run `stop --session <that id>` and then `release --session <that id>`. If
release answers quiescence-required with processLeft false, ask once: "No Codex process is left
for that session, but its last turn did not finish cleanly. Release this checkout so work can
start here again?" Only an explicit yes runs `release --session <that id> --abandoned yes`.
After either release succeeds, say "Released this checkout." and, when git status shows
changes, "Check uncommitted changes from its last turn before you continue." Then prepare
again. Never use this for a watch, a resident runner or a session that still has a process.
Record the returned session; all work uses that exact active foreground session and policy.
Check branch, remote, approved commit and local artifacts without reset, stash or auto-commit.

For a specific item, run `next --session <id> --key <KEY>`. Read board_get and compare
the approved plan path/commit and the actual files before continuing. An approval persists
across clients; local commit permission and files in a different clone do not.
For a project start, run `next --session <id>` and inspect both pipeline.head and
pipeline.items. A head of none, or no permission to propose new work, can still leave ready
items. Use keyless dispatch only for a permitted head; re-query and dispatch a selected
item using its key. Act only on the fresh Codex runtime echo and server answer. For dispatch use
`dispatch --session <id> [--key <KEY>]`; the helper re-queries current binding and executes a
fresh App Server role with a minimal briefing. It never forks the parent history. Do not use
native default agents, another CLI, inherited parent conclusions or auto-approval as fallback.
Runtime permission failures are failed/blocked. Keep the independent verifier's complete skill.
If the helper reports `codex-role-execution-unavailable`, stop and retain the role's filesystem
policy and unresolved ownership. Report a Stagekeeper runtime compatibility issue. Do not
ask the owner to install WSL, switch operating systems, log into another client or repeat
initialization. Windows and macOS roles retain root-deny permissions and use scoped file MCP tools.
A complete native bundle adds a separately isolated snapshot command tool only after actual
filesystem, inherited child-process and network preflight passes. It never enables the CLI's
incompatible root-read shell backend. Snapshot writes are discarded; edit originals through
guarded file tools and include snapshot hashes/omissions in build and test evidence.
Do not broaden permissions or start automatic watch to work around this failure.
If the helper reports `codex-role-policy`, stop and show the owner its reason. It names the Codex
settings keys that differ from the role policy. Do not edit the owner's Codex configuration yourself.

When the fresh step has `modelTarget`, use the installed launcher task `managed-step` with `--session <owned id> --client codex` and the item key if present. The helper runs the bound main loop and role using the saved model settings, including the plan review and acceptance. Fetch fresh advice after it returns. A model or installation wait applies to that item.

Before verify dispatch on a step without model settings, do your own required reconciliation round and record the selected
verification paths. Create a scratch JSON file with the sole field requiredVerificationPaths
(a nonempty string array) and pass its path as dispatch --briefing. The helper obtains the
current board's plan path/commit itself. Brief the independent reviewer with key, commit, location
and checks only. Append scout/audit reports yourself. After done re-query pipeline, never call
the completed role again to open a new run. Preserve the bound AgentRun and use the current
receipt and entry or execution returned by the server.
Legacy null format and slots-v1 are distinct; missing/unknown item binding stops the cycle.

For a template wait, stop your owned session, settle children, and confirm release before
running init for the server-requested release. Once the install is ready, prepare a new local
session with current permission and re-query the same item. Preserve the server pin.
Wait at gate/cap/handoff, failed QA or failed implementation verification and tell the owner
what is pending. If the foreground session stays open while waiting, say that this
conversation still holds it. When the owner asks to end the run, confirm release using
the shutdown steps below before reporting that the checkout is available again.
On macOS, impl-verifier is supported: dispatch creates its isolated
verification copy from the current implementation report and preserves the owner's checkout.
After an explicit owner retry, use `dispatch --retry-impl yes` with the current item/session;
never retry a failed verifier automatically. For an owner-authorized retry at wait/qa, use
`dispatch --session <id> --key <KEY> --retry-qa yes --briefing <file>`.
QA requires its configured test environment and a briefing with only the implementation
report's targetCommit and observed testBuildIdentity. On hosts that refuse an optional role, report
the actual refusal. If dispatch refuses impl-verifier with codex-role-unsupported, do not
dispatch it again; tell the owner to continue that item from Claude Code. Roles cannot write Git
metadata; commit prepared artifacts yourself only with the stored actual commit permission,
otherwise ask the owner. After the actual commit and the owner's explicit continue use
dispatch --session <id> --key <KEY> --handoff-commit <commit>; no automatic commit is performed.
The helper checks the current Codex resume binding and the exact committed artifact. The
resumed role first calls agent_next without outcome and submits its next result with the
receipt just returned. A handoff rotates the revision even when run and step are unchanged.
Call mcp__harness_owner__gate_approve only when the owner asked in this conversation to approve
that gate, and pass project.slug as project. Codex asks the owner before the call runs. If the
server refuses because session approvals are off for the token or not on the plan, relay its
message; the owner can approve in the web Inbox. A gate_approve result's next advice is not
dispatch authority: re-query next with Codex client and source version. Acceptance belongs to
this main loop: reproduce all five original runbook checks, write/commit the acceptance section
only with actual permission, then report_submit as main-loop. Never delegate acceptance to the
implementation role.
If any of the five acceptance checks fails, call `acceptance_fail` once with its check
numbers and a note of at most 150 characters. Follow current commit permission for any
optional failure record. Tell the owner and wait for their item-page retry or reopen;
do not rerun acceptance until fresh `next` answers `accept`. This wait affects that item,
so other ready items may continue under the same active session and policy.

The owner's web actions stay with the owner. Resuming, holding, sending back, reopening or
discarding an item, retrying acceptance, adding, editing or removing backlog entries, editing
the pipeline, approving in the web Inbox, and changing settings or devices happen on the
Stagekeeper website, by the owner. Never do them for the owner: not with a browser,
computer-use or desktop-control tool, AppleScript (osascript), UI scripting or any other tool,
even when the owner asks you to or a tool or skill offers a way. Tell the owner what to do and
where on the web, and stop that item. Resuming a held item and approving a gate happen in the Inbox.
Holding, sending back, discarding, reopening and retrying acceptance happen on the item's page.
Backlog entries are added, edited and removed on the Backlog page, the pipeline is edited on the
Pipeline page, and devices are managed under Settings → Connected devices. The only owner action
this session takes is mcp__harness_owner__gate_approve, as described above. Browser tools given to qa-verifier test
the project's own test environment, never the Stagekeeper website.

Before parent file writes or outcome/report submissions, use the same session check. Require
owned + active + same client and stored policy. Bound callbacks after
stopping/replacement must not mutate. Stop with `stop --session <id>`, wait for all owned roles,
turns, requests and tools to settle, then `release --session <id>`. Never call legacy watch --stop
to release early. A quiescence-required result preserves the lock; do not erase it or steal it.
Only the owner-confirmed abandoned release above may follow it, and only with processLeft false.
On error stop the cycle, retain unresolved ownership, and report the specific missing evidence.
