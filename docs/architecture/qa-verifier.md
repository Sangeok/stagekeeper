# Browser QA verifier

`qa-verifier` is an independent, item-bound report agent on Pro and Max. The optional
`qa` node goes between `implement` and `accept`. Existing versions and default graphs
remain unchanged. Add **QA** in the Pipeline editor for new items; `before-qa` is optional.

Entering QA records implementation completion as `done`, without recording acceptance.
Only the main loop accepts at `accept`, after its existing five checks. Failed QA leaves
the item unaccepted. The owner can reopen implementation/planning through the existing
board action, creating fresh entries and invalidating old execution receipts. For an
environment problem with unchanged code, explicitly retry QA in the current entry.
Codex uses `harness-codex dispatch --session <session> --key <key> --retry-qa yes`.
Include `--briefing <file>` for every QA dispatch/resume. This minimal JSON contains only
`targetCommit` and `testBuildIdentity`, describing the observed test build/revision check.
The helper verifies the target against the developer's report and current tracked product
files. QA independently checks the running page identity. It receives no previous verdict.

For a fresh Codex QA turn, the helper prepares `qaInputPaths` for the role using the
repository, installation, test configuration and current board item. This internal
field is separate from the caller's two-field briefing. It can supply the absolute
paths of the configuration, runbook, scenario document, approved plan and implementation
report. Each path remains subject to the role's file permissions. The helper omits
unconfirmed paths. A path in this list does not guarantee that the file exists.

Read the supplied paths directly and follow pagination to the end of each required
file. Check a permitted directory listing before opening optional project documents.
If required material is missing or cannot be fully inspected, report the blocker.
The [local read diagnostics](./protocol.md#codex가-새-보고서와-이전-탐색-로그를-읽을-때)
record categories for these reads. An observed first page does not establish that
the role completed its review. A report-only continuation keeps its existing scope.

For resident Codex, `resident_qa_environment` first navigates the explicitly configured test
page and reads its actual snapshot. The page must expose the full implementation report commit
before unattended dispatch. Only matching observed evidence is passed to the independent QA
role; an arbitrary caller URL or claimed previous verdict is not accepted. The role still performs
all scenario, console and network checks. A failed/blocked QA remains an explicit owner retry.

## Inputs and activation

Add explicit test settings to the consuming repository's `harness.json`:

```json
{
  "qa": {
    "environment": "test",
    "baseUrl": "http://127.0.0.1:3000",
    "mcpUrl": "http://127.0.0.1:8931/mcp",
    "scenariosPath": "docs/qa/scenarios.md",
    "artifactsDir": "C:/Temp/stagekeeper-qa"
  }
}
```

The scenario file names required flows, expected results, test build/revision identity,
disposable fixtures/accounts, permitted mutations and cleanup. Start the target build
separately. Never infer QA from release settings; the parser rejects the release origin.
The main loop supplies evidence that the tested build corresponds to the implementation
report commit. Missing revision identity, configuration, tools or required checks are
blockers. Successful unit tests/code review do not replace browser observations.

Start a dedicated [Playwright MCP](https://github.com/microsoft/playwright-mcp) process.
Native Windows with Edge is rehearsed with `@playwright/mcp@0.0.83`:

```powershell
npx.cmd --yes @playwright/mcp@0.0.83 --headless --browser msedge --isolated --host 127.0.0.1 --allowed-hosts 127.0.0.1:8931 --port 8931 --output-dir C:/Temp/stagekeeper-qa
```

Keep the process dedicated to the test repository and stop it after QA.
Use an existing writable temporary directory for artifactsDir and the matching --output-dir;
on other platforms choose an absolute temporary path. Current MCP snapshots are files.
The Codex broker reads only bounded automatic snapshot files inside that explicit directory
and includes their contents in the tool response. It rejects symlinks and escaping names.
Browser setup is a prerequisite for this optional capability; ordinary roles need no browser dependency.
The owner must isolate test infrastructure and prevent production side effects. Origin
checks and allowed-origin flags are not a network security boundary: redirects/subrequests
can occur before the next observation. Use disposable accounts, never a personal profile.

After server/template rollout, rerun client init. Claude gets a managed `harness_qa_browser`
HTTP entry only when QA is configured. A differing existing entry is preserved and init
refuses the conflict. Codex never inherits global browser MCP configuration: the fresh
role helper proxies the explicit loopback endpoint. Claude follows the role's target
policy; Codex additionally checks the origin before/after actions through its broker.

## Authority and evidence

QA reads the requirement, approved plan and implementation report in a fresh context.
It writes only `docs/agents/qa-verifier/<KEY>.md` and scratch evidence. It has no shell,
owner, transition, approval, acceptance, backlog mutation or nested-agent tools. Its one
file-writing tool is `Write`, and a Claude tool list cannot scope a tool to a path: on Claude
the role rule limits it to the report, and the main loop fingerprints the working tree before
dispatch and compares it, report excluded, when QA returns (runbook *Verifier tree check*).
Codex enforces the report leaf through file ownership. The main loop arranges a real report
commit through the existing handoff procedure.

During the initial Codex report step, a first-page read of the role's own permitted output
can return `exists:false` and `hash:null`. This allows a new report to be written with
`expectedHash:null`. The scenario file, plan, implementation report and the committed QA
report required for a handoff must still be present. A missing input remains a tool error.

The browser allowlist supports navigation, snapshots, forms, waiting, screenshots,
console messages and network requests. It excludes executable code, uploads, profiles and
arbitrary file outputs. Codex requires navigation, snapshot, console and network observations
before verify/ok. This prerequisite does not prove all requirements correct; scenario
coverage/evidence remain reviewable agent claims and final acceptance is independent.

`report_submit` requires a current bound AgentRun, canonical QA report path and matching
implementation target. Only `qa-verifier` can submit the structured `qa` payload:

```json
{
  "verdict": "pass",
  "targetCommit": "0123456789abcdef0123456789abcdef01234567",
  "baseUrl": "http://127.0.0.1:3000",
  "scenarios": [
    {"id":"save-reload","status":"pass","expected":"Value persists","actual":"Value remained after reload","evidence":["snapshot and network observations in report"]}
  ]
}
```

Verdicts are pass/fail/blocked. Pass needs nonempty scenarios and all passing; fail/blocked
need an explicit failing/blocked scenario. A missing URL may be null only for blocked.
Reports must omit credentials/personal data. The QA node completes only on current-entry
verify/ok, normal report/ok closure, a bound pass report and the current implementation
commit. Failed closure, unbound audit reports and old passes cannot complete QA. They
return wait-on-QA instead of repeatedly dispatching. A failure report's terminal ok only
means evidence recording finished. It never changes the QA verdict.

## 보고서 재전송과 제출 상태

현재 열린 QA 역할의 보고서를 재전송하면 서버는 기존 검사를 통과한 요청을 프로젝트 쓰기
트랜잭션에서 저장된 보고서와 대조한다. 보드 행, 역할 실행, 경로, 보고서 커밋, 정규화된 `qa`
내용이 모두 일치하면 기존 보고서를 반환한다. 내용이 다르거나 같은 역할 실행에 보고서가
둘 이상이면 거부한다. 관리형 영수증의 재전송은 기존과 같이 같은 시도와 같은 호출에 한정한다.
클라이언트의 인계 파일·커밋·해시 검사도 그대로 적용한다.

`outcome` 없이 `agentRunId`를 지정한 QA `agent_next` 재개는 템플릿 채널에 관계없이 그 ID가
현재 열린 역할 실행과 일치할 때만 허용한다. 일치하지 않으면 단계·역할 실행·사용량을
기록하기 전에 거부한다. 명시적인 새 QA 재시도는 기존 경로를 따른다.

`board_get({project, key, qaSubmission: {agentRunId, entry: {runId, entryId, slotId: "qa"}}})`는
프로젝트, 현재 보드의 항목과 실행, QA entry와 역할 실행을 대조하고 `{qaSubmission: {state}}`만 반환한다.
`qaSubmission`을 생략하면 일반 보드 조회 응답을 반환한다.

| `state` | 의미 |
| --- | --- |
| `unsubmitted` | 현재 열린 QA 역할이 보고 단계에 있고 저장된 보고서가 없다. |
| `submitted` | 보고서가 저장됐고 해당 역할은 아직 열려 있다. |
| `closed` | 보고서가 저장됐고 해당 보고 단계가 정상적으로 끝났다. 같은 파이프라인 실행이 QA를 정상적으로 지나간 뒤에도 확인할 수 있다. |
| `conflict` | 보고서가 여러 건이거나 보고·단계·실행 증거가 서로 맞지 않는다. |
| `stale` | 실행·배정이 바뀌었거나 조회 기간 안에서 현재 증거를 확인할 수 없다. |

기존 인증·프로젝트 접근·요청 한도와 요금제의 History 조회 기간을 적용한다. 조회는 도메인
데이터를 쓰거나 단계를 전진시키지 않는다. 조회 상태만으로 로컬 파일이나 요청한 내용이 저장된
보고서와 같은지는 알 수 없다. 재전송에는 기존 제출 검사가 필요하며 최종 인수는 메인 루프가
`accept`에서 별도로 기록한다.

## 상주 Codex의 보고 인계 복구

상주 실행기가 직접 확인한 QA 보고 인계는 같은 프로세스와 세션에서 이어갈 수 있다.
부모 실행 시간과 최초 인계 확인 뒤 300초인 복구 시간에 각각 150초 이상 남았을 때 보고
전용 턴을 시작한다. 역할 준비가 끝나면 시간을 다시 확인한다. 부모의 시간이 부족하면
이전 실행을 정리한 뒤 같은 세션의 다음 실행에서 한 번 이어갈 수 있다. 실행기가 재시작되면
메모리에 보관한 인계가 사라진다.

보고 전용 턴은 `agent_next({})`로 현재 보고 단계와 receipt를 읽고, 준비한 QA 판정을 `report_submit`으로
제출한다. 제출을 확인한 뒤 같은 receipt와 `outcome: "ok"`로 `agent_next`에 종료를 보낸다.
종료에 메모가 필요하면 기존 길이 한도에서 `note`를 함께 보낸다. 도우미가 현재 역할 실행과 신뢰한
설치를 연결한다. 이전 형식으로 보낸 식별자와 설치 정보는 해당 값과 일치할 때만 허용한다.

재개는 기존 QA 실행과 보고서 커밋·해시를 대조한다. 보고 전송 뒤 응답을 잃으면 제출 상태를
조회한다. 저장된 보고서가 이번 요청의 경로·커밋·판정과 일치하고 쓰기 권한이 확인되면
기존 역할의 보고 단계를 종료한다. 부모의 시간 한도가 먼저 끝났다면 이전 실행을 정리한
뒤 같은 세션에서 소유권·권한·배정·receipt·파일·저장된 판정을 다시 대조한다. 저장은
확인됐고 종료를 보내기 전이었음이 확실할 때 복구 시간 300초 안에서 한 번 종료할 수 있다.
이미 종료를 보냈거나 전송 여부가 불명확하면 조회만 한다. 종료를 확인했으면 추가로 쓰지 않는다.

불일치, 중복과 확인할 수 없는 상태는 자동 복구를 중단한다. 실패·차단 보고의 종료는 판정
기록만 마치며, QA 재검증은 명시적 재시도를 따른다. 인수는 메인 루프의 별도 승인으로
남는다.

## Rollout and verification

Update the watcher/plugin first so it recognizes wait-on-QA without stopping other items.
Apply additive migration `20261005000000_qa_verifier` before the new server. Publish/seed
the matching private role/runbooks and refresh consuming installations. Source changes
do not deploy or seed operating databases. Never force-add private template bodies to
this public repository. On rollback leave nullable Report.qa; QA graphs require a compatible
bundle/server or an owner-selected new graph. Existing runs stay on their original version.

Run core/bridge, frontend, template and isolated database tests. Actual browser transport
rehearsal: `node tests/browser/qa-browser.rehearsal.mjs <mcp-cli-path>`. It uses temporary
local fixtures and isolated Edge, proving transport/actions/evidence rather than a live
model role run or complete product user-flow coverage.
