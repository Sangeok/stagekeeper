<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Repository architecture

Before changing application code, read `docs/architecture/README.md` and the linked
document for the area being changed. `docs/architecture/` is the source of truth for
the current repository structure; proposals describe future work and do not override
accepted architecture unless they explicitly update it.

Record a defect, meaning behavior that differs from what is documented or intended, in
`docs/bugs/` as described in `docs/bugs/README.md`. When the fix has to define new
behavior or structure, also write a proposal in `docs/proposals/` and link the two.

For frontend code, follow `docs/architecture/fsd.md`:

- Keep Next.js route entrypoints and framework composition in `src/app` after the
  approved source-layout migration.
- Keep app-owned fonts, licenses, provenance, and the image font loader together in
  `src/app/_fonts/`. The underscore marks a Next.js private folder excluded from routing.
- Put product frontend code in `src/fsd` and preserve the dependency direction
  `pages -> widgets -> features -> entities -> shared`.
- Import another slice only through its public API. Keep same-layer slices isolated.
- Before changing screens, read `docs/conventions/design.md` (tokens, type scale, widths)
  and `docs/conventions/product-copy.md` (screen copy); `npm run verify:design` checks sizes.
- Keep backend application services in `src/server`, app-owned pure policy in
  `packages/app-core`, plugin-shipped shared contracts in `packages/shared`, and
  plugin-only code in `plugin/runtime`. Follow `docs/architecture/shared-modules.md`
  for public entries, runtime boundaries, and generated `plugin/lib` distribution.
- Do not create both root `app/` and `src/app/`; Next.js ignores `src/app/` in that
  state. Until the existing root `app/` is migrated as one operation, do not create a
  parallel `src/app/`.

Start with the [common testing criteria](docs/architecture/testing/README.md).
Before adding, modifying, or moving tests, read and follow the
[writing criteria](docs/architecture/testing/writing.md) and
[placement rules](docs/architecture/testing/organization.md). Use
[verification](docs/architecture/verification.md) for execution commands and CI integration.

For test placement:

- Do not put test files or test-only code directly in `src/` (alongside `app/`) or
  directly in `src/app/` (alongside `page.tsx`). Examples of forbidden paths include
  `src/proxy.test.ts`, `src/app/page.test.ts`, `src/app/robots.test.ts`, and
  `src/app/sitemap.test.ts`.
- Do not create test-only directories such as `tests/`, `__tests__/`, or `testing/`
  directly under either directory. This restriction takes precedence over the
  default rule of colocating tests with their target.
- Put product tests beside their owner in `src/fsd` or `src/server`. Put tests of
  framework entrypoints in a responsibility-specific directory under root `tests/`
  and ensure the test command discovers them.

When adding, removing or moving a CI job or a gate leg, update the CI coverage table
in `docs/architecture/verification.md` in the same change. Classify the check as
common (the result does not depend on the OS), per-OS (it can, so it runs on Windows
and macOS) or single-OS (with a reason). Add the job for the other supported OS in
that change, or name the missing OS in the table's unmet cell and leave a follow-up.
`npm run verify:ci-coverage`, part of `npm run check`, compares the workflows with
the table.

Run `npm run verify:fsd`, `npm run verify:server`, `npm run verify:shared`, `npm run test:architecture`, and the relevant lint, type,
test, and build commands before completing a code change. Do not suppress an
architecture error without documenting and approving the exception in
`docs/architecture/verification.md`.

## Pipeline step authoring

For new pipeline step contracts or reviewed adaptations of external skills, follow the
[pipeline step authoring guide](docs/conventions/pipeline-step-authoring.md).
- For composing, copying, and upgrading project or shared pipelines, use [pipeline recipe authoring](docs/conventions/pipeline-recipe-authoring.md).

## Code comments

- Do not add explanatory code comments, prose-only JSDoc, or test narration unless
  the user explicitly requests comments. Express intent through names, types, and
  code structure.
- Preserve functional metadata such as required JSDoc type annotations, compiler
  and tool directives, shebangs, generated markers, and license notices. Add such
  metadata only when required by the code or an existing repository contract.
- Keep removal of existing comments within the user's requested task scope.

## Language of pull requests and issues

Write pull request and issue titles and bodies, comments on both, and commit messages in
English, whatever language the user speaks with you. Documents under `docs/` keep their own
language, and you keep talking with the user in the user's language.

- Quote Korean only when the exact words matter, such as a document heading. Put it in
  backticks or a code block and say in English what it means.
- Before opening or editing a pull request or an issue, or posting a comment, run
  `node scripts/checks/verify-written-language.mjs --title="<title>" --body <body file>`.
  Leave out the option you do not need. It prints the lines that hold Korean outside code.
- The `pr-language` workflow runs the same check on the title and body of a pull request and
  sets the commit status `language`; while that status is not successful,
  `npm run pr -- complete` does not merge. Editing the title or body runs the check again.
- The `issue-language` workflow checks issues and the comments on issues and pull requests that
  the repository owner's account wrote. It adds the label `language:needs-english` while one of
  them holds Korean and removes it after the text is fixed. Nothing stops on that label, so
  look for it after you write there, and fix your own text when it appears. The job summary of
  the run names the place. GitHub runs this workflow from `main`.
- Both checks skip text written before `ENGLISH_SINCE` in that script. Do not translate older
  pull requests, issues or comments unless the user asks.
- When you ask the user to allow a merge, say in the user's language what changed, what it can
  affect and what you did not verify. Do not only point to the English pull request.
- Why: `docs/ADR/0020-write-pull-requests-and-issues-in-english.md`.

## Checking screen changes

To see a screen change working in the real app, follow the `verify-stagekeeper` skill in
`.claude/skills/verify-stagekeeper/`; Codex reads the pointer in `.agents/skills/verify-stagekeeper/`.
It launches the app with demo data (`npm run app:verify`), drives it and keeps the evidence outside
the repository. Why it is shaped this way: `docs/ADR/0012-verify-screen-changes-with-a-project-skill.md`.

- Write corrections to these steps only in `.claude/skills/verify-stagekeeper/`. This instruction
  takes precedence over any default that writes them to `.claude/skills/verify/` or to a
  subdirectory's `.claude/skills/`; do not create those.
- Keep skill folders directly in `.claude/skills/` and `.agents/skills/` at the repository root.
  `npm run verify:skills`, part of `npm run check`, fails on any other location.

## Screenshots and recordings

Write a pull request body by `.github/pull_request_template.md`. When a change alters
what a screen shows or how it behaves, put before and after screenshots, or a short
recording, in its Screens section. Write `![before](./before.png)` there in the body
file and pass the same file with `gh pr create --attach` or `gh pr edit --attach`
(gh 2.99.0 or later): gh puts the upload where the reference is and appends an
unreferenced attachment to the end of the body. In the browser, drag the files into the
body. A test report links its images the same way, by the attachment URL in its
Evidence Registry.

- Never commit images or videos. `npm run verify:media`, part of `npm run check`,
  fails on one outside `public/` and the Next.js metadata images in `src/app/`.
- Keep captures outside the repository. Capture fixture data only, never a real
  account, token or personal data.
- When a screen cannot be captured, write `Not captured: <reason>` in the Screens
  section. When nothing on screen changes, write `No screen change: <reason>`.
- A pull request that changes a non-test file in `src/fsd` or in `src/app` outside
  `src/app/api`, or a scene file in `tests/screens/`, needs a `## Screen checks` section or one of those two lines in its body. An attachment alone does not pass. The
  `pr-screens` workflow checks it, refuses a section it cannot read and sets the commit status `screens`; while that
  status is not successful, `npm run pr -- complete` does not merge. Editing the body
  runs the check again. To check a body before opening the pull request, run
  `node scripts/checks/verify-pr-screens.mjs --body <body file> --files <file of changed paths>`.
- For a pull request that changes those files, the `screen-capture` workflow launches the base and the
  merge result, captures every page and every scene at 375px and 1280px and lists the screens that differ in one pull
  request comment. Download the pictures with `gh run download <run id> --name screen-capture-<head sha>-attempt-<attempt>`,
  look at them and attach the ones that show the change; fix or explain any other screen in the list.
  It captures the demo data in the light theme only. To capture a state reached by clicking, typing or
  changing the demo data, add a scene, `tests/screens/<name>.json` (format in `docs/architecture/verification.md`).
  Capture the dark theme and states a scene cannot reach yourself with the verify-stagekeeper skill. It does not set `screens`; the Screen checks or the reason line does.
- After its comment, the capture starts the `screen-judge` workflow on `dev` for the same head (run name
  `screen judge #<number> <head sha>`). It asks `claude-sonnet-5-5` whether each screen shows what the items of the body's
  `## Screen checks` say about it, and nothing else: the Summary, bug records and proposals are not graded. One comment marks
  each screen 🔴 Mismatch, 🟠 Not listed, 🟠 Not shown, 🟣 Not checked or 🟢 Match. The run fails on a mismatch, on a changed
  screen no item names at that width, on an item its picture does not answer, on a pull request with screen files and neither
  items nor a reason line, on an item removed or edited after a stop, and when the judge fails.
  Why: `docs/ADR/0035-grade-only-the-screen-checklist.md`.
- Before opening the pull request, write `## Screen checks`: `### <address or scene:<name>>` headings, each with one-line items
  ([format](docs/architecture/verification.md#화면-체크리스트)). Name every screen the change can alter; for a state after a
  click, add a scene. Look at your own capture while you write. End each item with one comparison of the text on the
  screen: `is exactly "…"`, `starts with "…"`, `contains "…"` or `does not contain "…"`. Use `is exactly` with the whole
  label for a button, link, tab or other label. Start an item with `[look]` only for what no text can show, such as a color or
  a position. Preflight and `screens` refuse any other sentence. Put what the picture cannot show in the Summary. `npm run pr:preflight` prints the Goal and Verification Plan of
  the linked proposals; copy what the screens must show into items.
- `npm run pr -- complete` merges such a pull request only after the latest judge run of its head succeeded
  (`screen-judge-missing`, `screen-judge-running`, `screen-judge-stopped`) and the body still has the items that run graded
  (`screen-judge-checks-changed`: judge again). `SCREEN_JUDGE.enforced` in
  `scripts/pr/screen-judge-status.mjs` turns this check off. A `## Screen checks` section counts like a screen file. A pull
  request that no longer has either still waits for its latest judgment of any head: a stop stays a stop.
  - Before asking the user to allow the merge, run `npm run pr -- inspect --task <id> --remote --pr <number>`. When
    `remote.screenJudge.devChanges` is not null, tell the user which screen files changed in `dev` after the capture, or that they
    could not be read. This does not stop the merge.
  - While the head has no judgment, hold the user's merge approval for that head and wait.
  - After a stop, fix the screen and push. For a screen that is not listed, add items for it to the body and start the judge again: added
    items need no approval and are marked in the comment. Do not remove or edit an existing item, its screen or its width to
    pass; that stops the next judgment until the user confirms the new intent. Merging a push made after a stop
    needs a new merge approval; without a stop, one approval per pull request still holds.
  - When you think the judge is wrong, show the user the table and the four reasons below. Pass a stop only after the
    user names the reason for that pull request: write it in a pull request comment, then add
    `--screen-judge-override <reason>` to `complete`, which reports it as `screenJudgeOverride`.
    `judge-wrong`: the judgment is wrong. `screen-wrong`: the screen is wrong but merges now; the pull request adds a
    bug record in `docs/bugs/active/`. `intent-changed`: the intent changed; fix Screen checks, judge again and have the user
    confirm the new intent. It passes only when the latest judgment stopped on the changed items alone
    (`screen-judge-intent-unproven` otherwise). `not-capturable`: CI cannot show that state.
  - The app status `stagekeeper/screen-verdict` does not read that flag. It accepts one comment of the repository owner on
    the pull request, for one judgment: `/stagekeeper judge-wrong <fingerprint> <reason>` for a mismatch, or
    `/stagekeeper intent-changed <fingerprint> <reason>` when only the changed basis stopped it and every screen matches.
    The `screen-verdict-shadow` run log prints the command. Show the user that command and what changed in the basis; the
    user writes the comment. Do not post it yourself: GitHub cannot tell your comment from the user's.
  - Rerun a failed judge once. When the head has no judge run, or a fixed basis needs a new judgment, start it:
    `gh workflow run screen-judge.yml --ref dev -f pr=<number> -f head=<head sha> -f capture_run=<screen-capture run id>`.
    The capture does not run when only the body changes, so editing Screen checks does not judge again by itself. A screen that did not change needs
    a new capture when no item named it before.
- The evidence behind these rules is in
  `docs/ADR/0011-attach-screen-media-to-pull-requests.md` and
  `docs/ADR/0013-check-screen-evidence-with-a-commit-status.md`.

## Test changes

When evaluating, combining, or removing existing tests, use the
[maintenance criteria](docs/architecture/testing/maintenance.md) to review the evidence for the decision.
Run `npm run verify:test-writing` after adding or changing tests. It compares the working
files, including staged edits and non-ignored untracked files, with `HEAD`. Use
`npm run verify:test-writing -- --base <ref>` to compare against another commit, or
`npm run verify:test-writing -- --all` to review every candidate file. Fix the errors
and review the warnings. A warnings-only result passes. See the
[automated writing rules](docs/architecture/testing/writing.md#작성-자동-검사).

Do not weaken a test to make a change pass.
[Section 7 of the writing criteria](docs/architecture/testing/writing.md#7-테스트를-약하게-만들지-않는다)
lists what `check` blocks and what `test-changes` records in its separate commit status.

- A pull request that removes or renames an existing test, deletes a test file, newly skips
  an existing test or removes some of its assertions needs one line per such test file in
  the `## Test changes` section of its body: `- <path>: <reason>`. The `test-changes`
  workflow lists those files and sets the commit status `test-changes`; while a listed file
  has no line, `npm run pr -- complete` does not merge. Editing the body runs the check
  again. To check a body before opening the pull request, run
  `node .github/actions/test-weakening/changes.mjs --base "$(git merge-base origin/dev HEAD)" --body <body file>`.
- The same check sends each changed hunk of an existing test file to a model. A file with a
  hunk it calls looser or longer (an assertion that accepts more, a timeout or retry raised)
  needs the same line. To see that verdict before opening the pull request, run
  `node .github/actions/test-weakening/evaluate.mjs --base "$(git merge-base origin/dev HEAD)" --out <file>`
  and pass `--evaluation <file>` to `changes.mjs`. When the evaluator could not run, the status
  is an error; re-run the job.
- Before asking the user to allow a merge, read the `test-changes` job summary of the pull
  request and show the user its table of removed, newly skipped and weakened tests with
  their reasons, the evaluator's looser or longer hunks and the hunks it could not evaluate,
  the checker settings it says changed and the evals it says to run. Do this even when the
  status is successful; the reasons are written by whoever opened the pull request.
- The decisions are in `docs/ADR/0014-list-weakened-tests-with-a-commit-status.md` and
  `docs/ADR/0016-judge-loosened-test-lines-with-a-model.md`. Evals live in `evals/`
  (`docs/ADR/0015-keep-evals-in-a-root-evals-folder.md`); run `npm run evals -- <name>`
  when the summary lists one.
- A second set of cases for the judge prompt is hidden in another account
  (`docs/ADR/0018-check-the-weakening-judge-with-a-hidden-eval.md`). The
  `hidden-eval-request` workflow asks for that run, and an app sets the commit status
  `hidden-eval`. Do not ask the user to allow a merge of a pull request that changes
  `.github/actions/test-weakening/evaluator-prompt.md`, `evaluate.mjs` or `coverage.mjs`
  while its head has no successful `hidden-eval` status from that app.
- When `hidden-eval` reports a warning from the hidden cases, stop and report it. Do not
  change the judge prompt again in that pull request or open another pull request to be
  tested again; the user decides as the proposal
  `docs/proposals/active/hidden-weakening-eval.md` section 5 describes. Fix only the public
  cases the app lists in its comment.
- When the status says the daily limit is reached, wait for the next day's run. Do not
  push again or open another pull request to be tested sooner, and do not re-run the
  `hidden-eval-request` job.
- Work that touches the other account (its repositories, the app, the hidden cases,
  warning decisions, copies into its repositories) happens only in the A environment
  that the user starts with `scripts/hidden-eval/a-env/start.sh` in a terminal window
  outside herdr, as [the hidden eval README](scripts/hidden-eval/README.md) describes.
  Do not start that script yourself, do not log in to the other account with `gh` or
  git here, and do not try to read or reach the other account, its hidden or watch
  repository, the A environment's folder or the `HIDDEN_EVAL_REQUEST_TOKEN` secret.
  Ask the user only for its results and decisions.

## Branching and pull requests

`dev` is the integration branch; `main` is the release branch and holds only
commits that were already green on `dev`.

- **Highest priority: never delete local or remote `main` or `dev`.** This overrides
  every cleanup rule. Do not disable or bypass their deletion protection, and never
  include either branch in a deletion command, batch, or wildcard.
- At task start and completion, inspect `npm run pr -- status` from a retained
  control checkout. `complete`, `cleanup` and `retire` act on one registered task.
  `create` for a new task and `npm run pr -- sweep` also examine every registered
  task, as described below. Nothing is removed by age, and unregistered worktrees
  are never examined.
  If activation is absent, use status/inspect/migrate preview only. Actual repository
  migration requires the ADOPT handoff; do not silently activate or invoke retired tools.
- At the start of each independent task, also list the open pull requests
  (`gh pr list --state open`) and read the proposals in `docs/proposals/active/` and
  the bug records in `docs/bugs/active/`.
  Another session or machine may be changing the same files, or may own the decision
  you are about to make.
- At the start of each independent task, also list the open issues labeled
  `post-merge:rerun-failed` (`gh issue list --label post-merge:rerun-failed`) and tell
  the user about each one together with the latest run result in its status block.
  The label says that the latest recorded failure failed again when rerun, not that
  the job still fails. Do not start fixing one unless the user asks.
- At the start of each independent task, also list the open issues labeled
  `auto-fix:needs-person` (`gh issue list --label auto-fix:needs-person`) and the open
  pull requests whose branch starts with `harness/auto-fix-`, and tell the user about
  each one. The automatic fix of post-merge failures opens those pull requests as the
  app `stagekeeper-auto-fix` and stops with that label when a person has to look. Its
  checks run by themselves; a person reads the pull request and merges or closes it.
  Do not merge or close one unless the user asks. A pull request labeled
  `auto-fix:product-code` changes a file other than a test.
- At the start of each independent task, also list the open issues and pull requests labeled
  `language:needs-english` (`gh issue list --label language:needs-english` and
  `gh pr list --label language:needs-english`) and tell the user about each one. Do not
  rewrite another task's text unless the user asks.
- Do not close a `[post-merge]` issue whose status block says an automatic fix try is
  running: the same failure then opens a new issue and a second try starts beside the
  first. An issue that stopped as `unfinished` starts again only after the comment with
  its start mark is deleted; before deleting it, confirm in the run list that the fix
  run has ended. Do not record a practice run (`commit` input) on a `[post-merge]`
  issue; use the practice issue #430.
- The repository variable `AUTO_FIX_MODE` (`off`, `report`, `on`) decides whether the
  `post-merge-failure-record` workflow starts that fix. Change it only when the user
  says so, and write the new value and the time in
  `docs/proposals/active/post-merge-auto-fix-automatic.md`: a repository variable keeps
  no history.
- Before choosing a branch or worktree, state whether the request is read-only,
  a continuation of the current task, or an independent change. Read-only inspection,
  explanation and review do not need a new branch or worktree. Continue the same
  unmerged task's fixes, tests and review responses in its existing branch and
  worktree; a new message alone does not start a new task. Follow the merged-PR rule
  below when the previous task branch has already merged.
- Preserve dirty worktrees and additional commits. Do not stash, discard, force
  checkout, or remove another task's worktree to make cleanup pass. Use an isolated
  worktree for a new task when existing work must be preserved. An owner may release
  its own worktree only through the normal task-end procedure below.
- Before starting an independent change, prepare a retained control checkout with
  the current `origin/dev` tools and rules as described in `docs/architecture/verification.md`.
  Fetching remote refs does not update the executing source. Once activation has been
  explicitly completed, use `npm run pr -- create --owner <owner> --branch harness/<topic>
  --path <absolute-new-path>` there and retain the task ID, instance ID and state OID.
  Existing unregistered worktrees remain unmanaged; never infer ownership from age.
- Keep a managed worktree assigned to its recorded task and branch. Do not switch
  it to another task's branch for reuse; `resume` only continues the same task.
  When moving to a new task after the previous one's use has ended, complete its
  normal closeout procedure first. If preservation or usage checks block closeout,
  retain that worktree and report the reason before isolating the next change.
- Verify that remote `main` and `dev` exist and fetch the latest `dev` before
  creating a new `harness/<topic>` branch. If either protected remote branch is
  missing or cannot be verified, stop branch maintenance and report it.
- Branch from the latest `dev`, named `harness/<topic>`. Never reuse a merged task
  branch for an independent task. After pushing, use
  `npm run pr:preflight -- create --head harness/<topic> --title "<title>" --body-file <file> --publish`
  to open a pull request against `dev`. Use
  `npm run pr:preflight -- edit --pr <number> --body-file <file> --publish` for body-only edits.
  Omit `--publish` to check without writing. If the remote commits are missing locally, fetch
  those branches with `git fetch origin dev harness/<topic>` before trying again.
  The preflight checks language, screen evidence and the base's static test changes; it does
  not run a model or replace the hosted checks. For local image/video uploads only, use the
  existing `gh --attach` or browser procedure above, then check the final hosted body.
  A local attachment path is not hosted screen evidence.
- Before pushing a follow-up commit to a task branch, confirm with a separate command
  that its pull request is still open (`gh pr view <number> --json state`). When it
  is already merged, start a new branch from the latest `dev` instead: the merged
  branch is deleted, and a push would recreate it outside any pull request.
- A pull request into `dev` merges only when the `check` workflow is green. The
  active ruleset `Require check on dev` enforces it. The job `check (required)` runs
  on every pull request and fails unless every other job of `check.yml` passed. When
  adding a job to `check.yml`, add it to the `needs` of `required`; a test in
  `scripts/checks/verify-ci-coverage.test.mjs` fails otherwise. Do not rename
  `check (required)` without changing the ruleset in the same step, or every pull
  request stays blocked.
- Promote `dev` to `main` by fast-forward only, and name the commit. After
  `git fetch origin`, run `git push origin <sha>:refs/heads/main`, where `<sha>` is the
  full `origin/dev` commit the gates ran on. Git refuses that push unless it is a
  fast-forward. Do not promote through a local `dev` or `main` branch: on another
  machine it can be behind or ahead of the commit that was checked.
  Do not merge `dev` into `main` through the GitHub UI: that merge commit lands on
  `main` alone, and every release after it needs a back-merge to repair the split.
- Before promoting, run `npm run verify:plugin-version` and stop if it fails. When
  shipped `plugin/` files differ between `origin/main` and `origin/dev`, both plugin
  manifests must carry the same, higher version; otherwise the server deploys while
  installed plugins never update. When the commit being promoted is not the tip of
  `origin/dev`, check that commit with `npm run verify:plugin-version -- --head <sha>`.
- Before dispatching a promotion gate (`client-init-smoke`, `agent-eval`,
  `pipeline-smoke`), look up what already ran. `gh run list --commit <sha>` lists the
  runs of the `dev` commit being promoted, and `gh run list --workflow <gate>.yml`
  shows each gate's unfinished runs (any status other than `completed`). Reuse a
  finished green run of that commit instead of dispatching again, but only when its
  inputs match: the run's row in the gate record shows the `templatesCommit` and
  `scenario` it used. While a run of the same gate is unfinished, on any commit, wait
  for it, because a new dispatch on the same branch cancels a running
  `client-init-smoke` or `agent-eval`. `agent-eval` and `pipeline-smoke` use the same
  subscription, so also wait for either one before dispatching the other. When a gate
  job has been running for more than 30 minutes, tell the user and then cancel that
  run. Dispatch a gate only when the commit has no finished run of it with those
  inputs, or that run is not green.
- `client-init-smoke` and `pipeline-smoke` install the plugin from the commit they
  run on, so merging into `dev` while they run does not change what they install.
- Every gate run on `dev` or `main` that was dispatched by hand or by schedule adds a
  row to the gate record (https://github.com/Sangeok/stagekeeper/issues/319). It also
  opens a `[gate] <workflow> <commit>` issue when the gate failed, a summary is
  missing, or a summary shows a nonzero `harnessErrors` or `stepRefusals`. Before
  promoting, read the rows of the commit being promoted. Stop while a `[gate]` issue
  for that commit is open: write the cause and the decision in it and close it first.
  Read the other open `[gate]` issues too, and stop when one concerns a change in this
  promotion. When only the `record` job of a gate run failed, re-run that job; it
  reuses the gate job's outputs and starts no model.
  When `abandoned` or `cancelled` is the only problem in a manual `client-init-smoke`
  installation, the record keeps valid receipts and opens no issue. Promotion stays blocked.
- A post-merge run on `dev` or `main` that fails is rerun once by the
  `post-merge-failure-record` workflow, and the failure and the rerun result are
  recorded in a `[post-merge] <workflow>/<job>: <step>` issue. Triage that issue.
  When the merged change caused the failure (it changed the failing test or the code
  that test uses, and the rerun failed too), revert it first through a pull request
  and fix it afterwards. When an unrelated test failed and the rerun passed, or the
  issue collects different commits, fix the test; the count in the issue sets the
  order. Leave that issue open while the test is unfixed: closing it restarts the
  count. When the failure is outside the tests, such as a runner that did not start,
  confirm that the rerun passed. Write the cause and what was done in the issue, then
  close it. The workflow closes only an issue whose job did not start or failed in a
  setup step (`SETUP_STEPS` in `.github/actions/post-merge-failure-record/record.mjs`),
  once that job passes in the rerun or in a later run. Each issue starts with a status
  block the workflow rewrites when the state changes, and carries the label
  `post-merge:rerun-failed` or `post-merge:rerun-passed` for its latest recorded
  failure; neither label is set while a rerun is pending or when the rerun gave no
  result for that job.
- Before promoting, read the open `[post-merge]` issues. Stop while one concerns the
  commit being promoted or a change in this promotion: write the cause and the
  decision in it first. Then close it when its label is `post-merge:rerun-failed`, and
  leave it open when its label is `post-merge:rerun-passed`. After `git fetch origin`,
  `npm run find:green-dev` prints the newest `origin/dev` commit whose post-merge
  workflows all passed and the newer commits it leaves out.
- Before promoting, run the `client-init-smoke` workflow on the `dev` commit being
  promoted (`gh workflow run client-init-smoke.yml --ref dev`), and also `agent-eval`
  when shipped `plugin/` files changed. Stop unless every job is green, and promote
  only the commit their summaries name. Both check plugin installation and init
  only; neither runs the pipeline.
  If a native installation job in a manual `client-init-smoke` run fails or never
  gets a runner, dispatch the full workflow again for the same commit with the same
  inputs. The installation gate requires all four receipts to match the current run
  ID, attempt and commit. `gh run rerun --failed` starts a new attempt and can reuse
  receipts from successful jobs in the earlier attempt. The gate rejects those receipts
  even when the run ID and commit match. If only `record` failed, use the exception above.
- Before promoting, confirm a green `shared-distribution-acceptance` run on the `dev`
  commit being promoted (`gh run list --workflow shared-distribution-acceptance.yml
  --commit <sha>`). It installs and updates the real Codex bundle on Windows and macOS
  without a model. When that commit has no green run, dispatch it
  (`gh workflow run shared-distribution-acceptance.yml --ref dev`) and promote only the
  commit the run checked. Stop unless every leg is green; rerun once only when a leg
  failed for a cause outside the change, such as a runner that did not start. This
  workflow has no `record` job, so its result is not in the gate record.
- Codex model CI does not block promotion yet. When the gate record has no Codex
  `eval` or `pipeline` row for the commit being promoted, say in the promotion report
  that Codex model behavior is unverified at that commit. Do not add such a note to
  the gate record; it holds one row per run.
- Before promoting, also run the `pipeline-smoke` workflow on that `dev` commit
  (`gh workflow run pipeline-smoke.yml --ref dev`) when
  `git diff --name-only origin/main origin/dev -- src/server/pipeline src/server/agents src/server/mcp packages/app-core/pipeline packages/shared/templates src/server/templates/release-preparation.ts src/server/templates/release-preparation.test.ts src/server/templates/runbook-query.ts tests/server/runbook-stale.test.ts plugin/skills/watch plugin/skills/background plugin/bin/harness-watch.mjs plugin/bin/harness-session.mjs plugin/bin/harness-background.mjs plugin/bin/harness-commit-guard.mjs plugin/hooks plugin/runtime plugin/lib/execution scripts/rehearsals/rehearse-client-init-smoke.ts scripts/rehearsals/support scripts/rehearsals/client-init scripts/rehearsals/pipeline scripts/rehearsals/agent-eval scripts/rehearsals/agent-eval-summary.mjs scripts/rehearsals/rehearsal-compatibility.test.mjs scripts/checks/rehearsal-boundaries.test.mjs scripts/rehearsals/rehearse-pipeline-smoke.ts scripts/rehearsals/pipeline-smoke-steps.mjs scripts/rehearsals/smoke-server.mjs scripts/rehearsals/smoke-server-listener.cjs scripts/rehearsals/rehearse-codex-macos.mjs scripts/rehearsals/codex-init-eval.mjs scripts/rehearsals/client-ci-contract.mjs scripts/rehearsals/client-init-smoke-steps.mjs scripts/rehearsals/gate-environment.mjs scripts/rehearsals/gate-record.mjs scripts/windows/package-windows-plugin.mjs scripts/macos/package-plugin.mjs .github/actions/gate-record .github/workflows/pipeline-smoke.yml .github/actions/smoke-database`
  prints a file. Run it with `--field templates-ref=<templates branch>` before seeding
  a role-template change to production. When `agent-eval` is also needed, dispatch
  `pipeline-smoke` after it finishes, because both use the same subscription. It runs
  one backlog item from assignment to acceptance with a real model and the background
  runner. Stop unless it is green; rerun it once only when its summary shows a cause
  outside the change, such as a model API error or a runner that did not start.
  When a green summary shows a nonzero `harnessErrors` or `stepRefusals`, run
  `git diff --name-only origin/main <sha> -- src/server packages plugin src/app/api src/proxy.ts prisma package.json package-lock.json next.config.mjs vercel.json`.
  When it prints nothing and the run seeded no templates branch, the promotion changed
  neither what the model reads nor how the server answers, so it did not cause the
  refusal: write that in the `[gate]` issue, close it and go on. The sealed transcripts
  are then opened only to investigate the cause. Otherwise open them before promoting,
  and fix the contract, hint or template wording first when it caused the refusal.
- Before promoting, check the production database's migrations; `npm run build`
  only generates the Prisma client. The local `.env` `DATABASE_URL` must point at a
  development database, never production, because `npm run db:migrate` changes its
  schema immediately. Pass the production connection string explicitly, for example
  `node --env-file=<production env file> node_modules/prisma/build/index.js migrate status`,
  and keep that file outside the repository. Apply pending migrations with
  `migrate deploy` before the `main` push. When a pending migration is not
  backward-compatible with the deployed `main` (it drops or renames objects or
  rewrites existing rows), run `migrate deploy` and the `main` push back to back.
- After the `main` push, confirm that production serves that commit. Wait until
  `gh api repos/Sangeok/stagekeeper/commits/<sha>/status --jq '.statuses[] | select(.context == "Vercel") | [.state, .target_url] | @tsv'`
  reports `success`. The deployment id is the last path segment of that `target_url`,
  and `curl -s https://stagekeeper.dev | grep -o 'dpl_[A-Za-z0-9]*' | sort -u` must
  print `dpl_` followed by the same id. A different id means production still serves
  an older deployment.
- **Neither `main` nor `dev` may be the head of a pull request.** Release promotion
  remains fast-forward only. The active GitHub ruleset `Keep dev and main` forbids
  deletion and force pushes of both protected refs. The active ruleset
  `Require pull request on dev` accepts a change to `dev` only through a pull
  request, so a direct push to `dev` is refused. The active ruleset
  `Require check on dev` merges a pull request only after its required status check
  passed. No ruleset has bypass actors; retain that protection.
- Feature branches are deleted automatically when their pull request merges
  (`deleteBranchOnMerge` is on). That is intended — it keeps `harness/<topic>` branches
  from piling up — and `gh pr merge` needs no `--delete-branch`.
- A task completes after its exact PR head is merged into `dev` and the merge commit
  is verified in fresh dev history. Merge only within the user's authorized scope;
  never merge merely to enable cleanup. `complete` checks the latest exact-head
  `check.yml` run, required checks and GitHub readiness before its one merge request.
  Remote feature-branch deletion remains GitHub's responsibility.
- At task end, finish processes and shared use, preserve ignored user data, and move
  outside the target to a trusted control checkout. Read `pr -- inspect --task <id>`.
  An authorized merge uses `npm run pr -- complete --task <id> --owner <owner>
  --expected-state <oid> --expected-head <sha> --expected-instance <uuid>
  --request-id <uuid> --pr <number> --usage-ended`. Owner strings are not authentication.
  Unknown ownership, dirty files, locks, foreign filesystems or external links preserve
  the worktree. Ignored build caches are allowed only within the documented boundary.
  The two Next build directory links for pg and @prisma/client described in
  verification.md do not block the merge handoff when both ends are ignored,
  untracked, in this worktree and on its filesystem. Automatic removal unlinks exactly
  those two links right before it removes the worktree, on every host. Other directory
  links and junctions block the handoff. Do not pre-delete caches or links yourself. On Windows,
  run the manager with Node v22.23.4 or later. A Node that reports device 0 for
  ordinary directories runs only status and inspect (`device-identity-unavailable`).
- Automatic worktree removal checks usage when it removes. On macOS a non-root
  observation must find its own canary process and report the worktree clear. On
  Windows the manager first moves the worktree aside with `git worktree move`, and
  Windows refuses that move while a process uses the folder or holds a file in it.
  Busy, unknown, a failed self-check and other operating systems retain both the
  worktree and branch as `cleanup-pending`; a later `cleanup`, `create` or `sweep`
  tries again. A merged PR can therefore remain locally pending. A caller flag or
  test result never qualifies a host.
- A person may merge a task's pull request on GitHub without running `complete`.
  The next `create` for a new task, or `npm run pr -- sweep`, removes such a task's
  worktree and local branch only when all of this is confirmed in that call: the
  pull request is merged into `dev` after the task started, the local branch and
  worktree are at the merged head, the removal file check passes, the usage check
  above passes, and the remote branch was not reused. It sends
  no merge request and takes no owner or usage declaration. A task that fails a
  check keeps its ledger unchanged and is listed with its path and reason in
  `sweep.results`; report the removed and the held tasks after `create`. A task
  whose worktree is already gone is left to `inspect` and `cleanup`. A held task
  does not stop the new task from being created.
- `cleanup` takes task/owner/expected-state/head/instance/request-id and continues only
  existing merged or retire authority. `recover` records observed effects without
  another merge or deletion. A transport-unknown merge request is never retried from
  OPEN alone. `resume` can cancel only an intact seal before any merge request.
- If the user explicitly reports external removal, `acknowledge-removal` takes the
  same task effect inputs and `--external-removal-confirmed`. It verifies full
  path/admin/registry absence and records a receipt only. A later `cleanup` may remove
  the remaining branch after fresh checks, including on Windows. Never infer that
  report from a generic instruction to proceed, and never turn unknown usage into clear.
  A manual removal unlinks the two build links first and never deletes recursively
  through a link or junction.
- `retire` is explicit closeout for no PR or a closed unmerged PR. It proceeds only
  when the task head is preserved: either it is an ancestor of fresh dev, or the
  remote branch of the same name, read in that call, is at the same commit. Otherwise
  it refuses with `head-not-preserved`. Open/dependent PRs, reused remote refs and
  additional commits preserve the branch. Already merged work remains on the merged
  path. `retire` does not push and never deletes the remote branch; `create` and
  `sweep` never retire a task.
- When a task ends without a merge (the user stops it, its pull request is closed
  unmerged, or other work replaces it), ask the user whether to close it with
  `retire`, and say so when its commits must first be pushed to the remote branch.
  Push and run `retire` only after the user approves it for that task; a generic
  instruction to proceed is not that approval. Without approval, retain the worktree
  and branch and report the path and reason. Ask the same about an unmerged task that
  `create` or `sweep` reports as held.
- `recover-guard --guard common|task|migration` is read-only unless a known dead owner,
  its exact nonce and `--confirmed-quiescent` are supplied. Task scope also requires
  `--task`. Live, unknown and foreign-host guards are preserved. The legacy migration
  fence is never a recover-guard target. Do not kill processes by name or force removal.
- State is held in local `refs/stagekeeper/pr-closeout/` Git commits, with first-parent
  CAS history and source/merge pins. Do not push, edit or prune those refs manually.
  Existing task effects require the current state OID; identical request replay uses
  its saved original inputs. `main` and `dev` can never be deletion inputs.
- Do not use retired managers, `git branch -D`, ad hoc ref deletion, age, a missing
  remote branch or `git branch --merged` as a cleanup fallback. Inactive metadata,
  failed evidence, partial removal and reappearing paths preserve data for inspection.
- Report merge preservation, worktree outcome and branch outcome separately, including
  the retained path and reason. A continuing task keeps its worktree; do not declare
  usage ended while follow-up work, processes or other users still need it.
- Do not commit directly to `dev` or `main`.
