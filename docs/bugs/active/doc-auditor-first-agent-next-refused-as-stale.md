---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "2026-12-09"
completed-at: null
found-in: "dev `5faf73f`, 템플릿 `7b3370f`"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
  - "https://github.com/Sangeok/stagekeeper/issues/513"
  - "https://github.com/Sangeok/stagekeeper/issues/512"
  - "https://github.com/Sangeok/stagekeeper/pull/519"
  - "https://github.com/Sangeok/stagekeeper/pull/666"
  - "https://github.com/Sangeok/stagekeeper/pull/668"
  - "https://github.com/Sangeok/stagekeeper/actions/runs/48980103222"
  - "docs/bugs/completed/2026-12-12-doc-audit-retry-leaves-an-open-run.md"
  - "docs/proposals/active/doc-audit-bound-dispatch.md"
primary-area: "server/agent-next"
observed-environments:
  - "CI | pipeline-smoke Windows 다리 | Claude Code | 메인 루프, doc-auditor"
  - "로컬 macOS | MCP Streamable HTTP | SDK 2.3.1, PostgreSQL 18.7 | 합성 템플릿, doc-auditor"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# doc-auditor의 첫 agent_next가 방금 받은 entry로도 stale로 거부된다

## Summary

`pipeline-smoke` 실행에서 doc-auditor가 메인 루프가 몇 초 전에 `pipeline_next`로 받은 doc-audit entry로 첫
`agent_next`를 부르자 `stale`로 거부됐다. doc-auditor는 standalone으로 감사를 마쳤고 스모크도 통과했다.
당시 서버는 어떤 조건에서 거부했는지 기록하지 않았다. #519부터 거부 조건을 기록한다.

2026-12-12에 당시 버전과 최신 버전에서 정상 요청은 통과했고, 추가 인자나 실행 상태에 따라 같은
거부 문구가 나왔다. 원래 실행의 요청 인자와 상태를 대조할 자료가 없어 #513의 원인은 아직 모른다.
조사 중 재현한 [완료 직후 중복 실행](../completed/2026-12-12-doc-audit-retry-leaves-an-open-run.md)은 따로 추적한다.

## Symptom

- Expected: `pipeline_next`가 방금 준 entry로 부른 `agent_next`는 받아들여진다. doc-audit 단계는 그 entry에 묶인
  doc-auditor 실행이 끝나야만 넘어가므로(`slotComplete`) 그 사이에 entry가 바뀌지 않는다.
- Actual: `stale: call pipeline_next and agent_next without outcome; do not resubmit old work with new ids`로 거부됐다.
  `pipeline_next`와 그 `agent_next` 사이에 메인 루프가 부른 다른 도구는 없었다.
- Impact: standalone만으로는 해당 단계를 완료할 수 없다. 당시 어느 실행이 단계 완료의 근거였는지 확인하지 못했다.
  게이트 기록에서 `agent_next` 거부는 이때가 처음이었다.
- Severity: `medium`. 흐름은 끝났지만 불필요한 거부가 났고, 단계 기록이 맞는지 확인할 수 없는 상태가 남았다.

## Reproduction

- Preconditions: `pipeline-smoke`, `dev` `5faf73f`, 템플릿 `7b3370f`, Windows 다리.
- Steps: 항목을 배정부터 수락까지 진행한 뒤 doc-audit 단계에 들어간다.
- Result: 아직 재현하지 못함. 실행 `46369573185`에서 한 번 관찰됐다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 관찰된 실행 | `pipeline-smoke` `46369573185`, 게이트 이슈 #512 | Windows 다리에서 doc-auditor의 첫 `agent_next`가 `stale`로 거부됐다 |
| 거부 문구의 출처 | `src/server/agents/run-service.ts`의 `StaleCursor`, `CursorRollback` | 커서 충돌 검사가 이 문구를 돌려준다 |
| 조건 기록 | #519, `src/server/agents/run-service.ts:177` | 거부할 때 걸린 조건 이름(`check`)을 `console.warn("agent_next: stale", …)`로 남긴다. 서버 기록은 봉인된 기록에 들어간다 |
| 재발 여부 | [#319 게이트 기록](https://github.com/Sangeok/stagekeeper/issues/319), #519 병합 후 실행 `46554700770`부터 `48495656747`까지 | 실행 ID 기준 15건 중 Windows의 `roles-ran`을 통과한 14건에서 `agent_next` 오류 0건. `47025800647`은 항목 보류로 먼저 끝났다 |

### 2026-12-12 추가 조사

`5faf73f`와 `6236832e`를 각각 격리된 PostgreSQL에 연결했다. 한 단계짜리 합성 템플릿을 발행하고
스모크와 같은 `PIPELINE_STEPS`를 저장했다. `accept`에서 시작해 로컬 HTTP로 `report_submit`,
`pipeline_next`, `agent_next`를 호출했다. 실제 Windows 환경과 Claude의 요청 생성은 실험 범위 밖이다.

| 조건 | 두 버전의 결과 |
| --- | --- |
| 발급된 entry를 그대로 전달하고 항목 key와 agentRunId를 생략 | 성공. 항목별 조회와 전체 조회를 네 차례씩 섞어도 entry가 유지됐고 동시에 보낸 두 첫 요청은 receipt 하나를 공유했다 |
| 배정 응답 전체를 복사해 최상위 key까지 전달하거나 빈 문자열을 key로 전달 | 같은 `stale` 문구. 최신 서버는 `item-key-differs` 기록 |
| `entry.runId`를 첫 호출의 `agentRunId`에도 전달 | 같은 문구. 최신 서버는 `agent-run-differs` 기록 |
| 단계명 `doc-audit` 대신 역할명 `doc-auditor`를 `slotId`로 전달 | 같은 문구. 최신 서버는 `pipeline-node-moved` 기록 |
| entry와 execution을 모두 생략 | 명시적인 실행 문맥을 요구하는 별도 오류 |
| 앞선 감사가 끝난 직후 다른 클라이언트의 대기 중이던 `pipeline_next`를 먼저 처리 | 파이프라인이 닫혀 기존 entry를 받은 두 번째 역할의 첫 호출이 `stale`로 거부됐다. 최신 서버는 `pipeline-closed` 기록 |

당시 코드의 `src/server/pipeline/run-rules.ts:51,72`에서 배정 응답은 항목 key를 포함하지만
안내는 doc-auditor에 key를 보내지 말라고 한다. R4의 역할 안내에서 첫 호출 예시에는 entry가 없고
별도 지침은 첫 호출부터 이를 요구한다. 예시대로 entry만 빠뜨리면 관찰된 오류와 다른 응답이 온다.

보드의 `done`은 감사 전에도 가능했다. 별도의 DB 실험에서 standalone 실행은
`pipelineRunId`와 `pipelineEntryId`가 모두 비어 있었고 스모크는 계속 대기했다.
정상 진행에서는 해당 entry에 연결된 감사 실행이 닫힌 뒤 `pipeline_next`가 단계를 전진시켜야 한다.
당시 `src/server/pipeline/run-service.ts:239-244`는 연결과 종료 여부를 확인한다.
`scripts/rehearsals/rehearse-pipeline-smoke.ts:349-368`의 완료 조회는 `nextFor`를 호출하고,
`roles-ran`은 프로젝트에서 역할이 실행됐는지만 검사한다. 이 두 결과만으로 특정 감사의 성공을 입증할 수 없다.

### 첫 요청에서 고칠 수 있는 인자 오류

`6236832e`의 별도 복사본에서 MCP SDK 2.3.1의 HTTP 요청을 서버 진입 시점에 비교했다.
올바르게 구성한 요청은 그대로 도착했다. 배정 응답 전체를 복사하면 원본의 항목 key도 그대로 도착했다.
따라서 SDK가 정상 요청에 key를 덧붙인다는 가설은 이 조건에서 배제할 수 있다.

현재 `src/server/agents/run-service.ts:60-89`는 key를 먼저 확인하고 뒤에서 파이프라인의 종료와
단계 이동을 확인한다. 이미 닫힌 실행, 보류된 항목, 틀린 entryId에 key까지 보내면 모두
`item-key-differs`가 먼저 기록됐다. 이 조건 이름만 보고 같은 요청을 다시 보내라고 하면
오래된 단계에 재시도를 유도할 수 있다.

격리한 수정안에서는 같은 프로젝트의 최신 항목과 현재 실행을 확인하고, 단계가 유효하며
같은 entry에 아직 감사 실행이 하나도 없을 때만 첫 요청의 오류를 구체적으로 설명했다.
틀린 요청을 서버가 고쳐 실행하지는 않는다.

| 입력 | 수정안에서 거부와 함께 주는 안내 |
| --- | --- |
| 배정 응답 전체 복사, 현재 항목 key 추가, 빈 문자열 key 추가 | 해당 항목을 가리키는 key를 빼고 발급된 entry를 유지한다. |
| 첫 요청의 agentRunId에 entry.runId를 중복 전달 | 부모 실행 ID를 감사 실행 ID로 쓰지 않는다. 첫 요청에서 agentRunId를 뺀다. |
| 실제 슬롯은 `doc-audit`인데 slotId에 역할명 `doc-auditor`를 전달 | 같은 실행과 entry가 여전히 배정됐을 때만 원래 entry 전체를 다시 가져온다. |

기본 42개 요청과 아래 직접 교정 실험의 최초 오류 3개를 합쳐 원본과 수정안에서 각각 45건의 잘못된
요청을 보냈다. 모두 거부됐고, 기본 42건 중 위 다섯 경우에만 안내가 바뀌었다. 모든 거부 전후로
사용량, AgentRun과 단계, PipelineRun, 보드 항목, 전환 이벤트가 동일했다. 요청 횟수 제한 집계는
비교 대상에서 제외했다. 다른 항목의 key, 동시에 여러 필드가 틀린 요청, 이미 시작했거나 닫힌 감사,
결과 제출, 보류·만료된 단계, 다른 프로젝트와 역할에는 이 안내를 적용하지 않았다.
`doc-auditor`와 `doc-auditor#2`가 실제로 존재하는 정의에서도 각 슬롯의 원래 entry는 정상 동작했다.

별도의 새 항목 세 개에서 key, agentRunId, slotId 오류를 하나씩 일으켰다. 각각 거부된 뒤 시험 클라이언트가
잘못된 필드만 바로잡아 standalone을 거치지 않고 다시 보냈다. 원본과 수정안 모두 각 항목의
사용량 1회, 연결된 감사 실행 1건, 승인된 단계 1건, 완료 이벤트 1건으로 끝났다.
대조 실험에서 먼저 standalone으로 감사를 마치고 다시 연결된 감사를 수행하면 사용량이 2회였다.
따라서 잘못된 입력은 현행 서버에서도 바로잡아 재시도할 수 있다. 수정안이 바꾸는 부분은
첫 요청 안내와 잘못된 요청을 거부할 때의 설명이다.

이 실험은 입력별 오류 분류와 처리 결과를 검증했다. 실제 모델이 어느 인자를 보냈는지,
안내 변경으로 모델의 실수 빈도가 얼마나 줄어들지는 측정하지 않았다.

## Cause

- Cause: 아직 확정 전.
- Introduced: 아직 확인하지 못함. 원인 조건을 알아야 정할 수 있다.
- Why it was missed: 서버가 걸린 조건을 남기지 않았고, 거부가 한 번뿐이었다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 현재 실행이 교체됐다 | DB에서 교체하면 `item-run-replaced`가 재현된다. 당시 교체 증거는 없다 | 발급 당시 실행과 현재 실행을 비교한다 | inconclusive |
| H2 | 정상적인 versioned 채널에서 템플릿 판 누락이 곧바로 `template-pin-missing`을 일으켰다 | `src/server/pipeline/template-selection.ts`는 누락 때 별도 오류를 내고 legacy에서만 null을 반환한다 | `20261103130000_template_execution_guard` 마이그레이션이 역전환을 막는 것을 DB에서 확인했다 | ruled-out |
| H3 | 첫 요청에 불필요한 key나 agentRunId가 들어갔거나 entry가 바뀌었다 | 위 입력별 HTTP 실험으로 같은 거부 문구를 재현했다 | 발급·수신한 세 ID의 일치 여부 및 추가 인자 유무를 확인한다 | inconclusive |
| H4 | 먼저 끝난 감사와 다른 클라이언트의 조회가 있었다 | 요청 순서를 통제하면 재현된다. 스모크의 완료 조회만으로는 전진하지 않았다 | 같은 entry의 선행 실행과 완료 이벤트 시각을 대조한다 | inconclusive |

## Fix

[배정 고정과 재시도 처리 제안](../../proposals/active/doc-audit-bound-dispatch.md)에 두 항목을 동시에
실행하고 응답 유실을 재현한 결과를 정리했다. 원래 사건의 거부 원인은 미확정이다.

- Approach: 재발하면 #519의 `check`, 발급·수신한 runId·entryId·slotId의 일치 여부,
  key·agentRunId·outcome의 유무를 대조한다. 같은 entry에 연결된 AgentRun의 종료와 승인된 단계,
  `pipeline-completed` 이벤트를 시간순으로 확인한다. 원문과 식별자는 공개 기록에 남기지 않는다.
- Alternatives: 재현을 위해 `pipeline-smoke`를 반복하는 방법은 모델 비용이 들고 한 번 관찰된 빈도라 쓰지 않는다.
- Affected files: 첫 요청 안내는 `src/server/pipeline/run-rules.ts`와 `docs/conventions/product-copy.md`,
  유효한 요청의 범위 확인과 오류 구분은 `src/server/agents/run-service.ts`에서 실험했다.
- Out of scope: 서버가 요청의 key를 자동으로 삭제하거나 슬롯 이름을 바꾸는 동작,
  만료된 결과 수락, 독립 실행으로 자동 전환, 완료된 감사의 중복 실행 처리.
- Design change: 역할별 연결과 완료 뒤 재시도 처리는 위 제안에서 검토한다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 거부의 원인 조건을 안다 | 재발한 실행의 서버 기록 | 미확인 | 최초 요청의 입력·거부 분기 원본이 없고 같은 현상이 재발하지 않았다 |
| doc-audit 단계가 doc-auditor 실행으로 기록된다 | 현재 스모크의 보드·역할 실행·전환 이벤트 확인 | 병합 뒤 Windows 통과 | [실제 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48963094587/job/150596610702)의 `roles-ran` |

- 2026-12-12에 `tests/server/integration/doc-audit-dispatch.test.ts`에서 잘못된 첫 요청이
  실행·사용량을 바꾸지 않으며, 교정 뒤 감사가 한 번만 기록되는 것을 확인했다.
  `plugin/runtime/codex-bridge.test.mjs`와 `plugin/runtime/template-installation.test.mjs`는
  서로 다른 두 감사의 entry·receipt 혼용과 독립 실행으로의 전환을 검사한다.
- 스모크는 감사 실행 한 건의 부모 연결과 승인된 마지막 결과, 완료 이벤트 한 건을 요구한다.
  조회 중 entry를 관측했으면 ID도 대조한다. 일반 Claude 훅은 첫 호출 전의 배정 의도까지 추론할 수 없으므로
  확인 범위는 서버에 남은 실행과 완료 기록이다.
- [2026-12-12 Windows 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48942090453/job/150529230101)에서
  `43b436e9`, 템플릿 `d1880dc`, Claude Code 2.1.346과 플러그인 0.6.34로 `slug`를 실행했다.
  `item-done`과 강화된 `roles-ran`이 통과했다. `harnessErrors`는 비었고 `stepRefusals`는 0이었다.
  별도 권한 거부 집계 `denials`는 1이었다. 이 기록으로 과거 요청의 입력을 소급해 알 수는 없다.
- [병합 뒤 재검증](../../test-reports/completed/2026-12-12-background-and-doc-audit-regression.md)에서
  Windows와 macOS 모두 연결된 감사를 완료했고 하네스 오류·단계 거부·권한 거부가 없었다.
  당시 Codex는 [QA 보고서 제출](../completed/2026-12-15-codex-qa-report-handoff-does-not-finish.md)에서 멈춰 문서 감사에 도달하지 못했다.
- Codex macOS 리허설의 기존 판정은 역할 종료와 성공한 보고 단계만 확인했다. 독립 감사도 이 조건을
  통과했다. `scripts/rehearsals/rehearse-codex-macos.test.mjs`에서 감사 뒤 scout가 있는 경우에도
  현재 부모와 감사 배정, 마지막 승인과 완료 이벤트를 함께 확인한다. 다른 부모, 독립 실행과
  중복 완료의 대조군은 현재 감사의 완료로 인정하지 않는다.

### Windows에서 기록된 다른 입력 오류

2026-12-12, `8291dac1`과 R8을 사용한 [Windows 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48980103222/job/150650707012)의
`harnessErrors.agent_next`는 1이었다. 실행 통과만으로 원인을 판정하지 않았다.
소유자가 허가한 [집계](https://github.com/Sangeok/stagekeeper/actions/runs/48981707900/job/150655864850)에서는
문서 감사 역할의 같은 대화에서 문제의 호출 전후에 각각 성공한 호출이 있었다.
실패한 읽기에는 `agent`가 없었고 입력 검증 오류가 기록됐다. 서버의 `agent_next: stale` 기록과
단계 거부는 0건이었다. 항목에 연결된 감사 한 건과 승인된 최종 단계, 완료 이벤트 한 건을 확인했다.
따라서 이번 오류는 첫 호출의 커서 거부와 구분한다. 당시 최초 사건의 입력은 복원할 수 없다.
[macOS 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48980103222/job/150650706745)에서도
연결된 감사가 완료됐고 하네스 오류와 단계 거부는 0건이었다.
별도 권한 거부 집계는 Windows 1건, macOS 2건이었다. [검토 이슈 #671](https://github.com/Sangeok/stagekeeper/issues/671)에
오류 원인과 검토 결과를 기록했다.

### 2026년 12월 15일 재평가

공개 [파이프라인 검사](https://github.com/Sangeok/stagekeeper/actions/runs/49178943865)에서는 Windows와 macOS 모두
역할 완료 검사를 통과했고 하네스 오류와 단계 거부는 0건이었다. 전용 Mac의 `49305225462`는
0.6.42와 R8을 사용했다. QA와 인수 후 감사 실행 한 건이 열리고 승인된 보고 단계로 종료됐다.
서버 단계 거부와 추가 역할 시작은 0건이었다.
[연결된 감사의 완료 검사](../../../scripts/rehearsals/pipeline/audit-completion.mjs)가 통과했다.
최종 원장 요약에 연결 식별자와 완료 이벤트 원본 전체가 담기지는 않으므로 해당 조건은 실행 시점의
검사 결과를 근거로 삼는다.

## Resolution

감사 연결과 완료 기준을 충족했으나 최초 Windows 거부의 원인 조건은 여전히 미확인이다.
이슈를 열어 둔다. 재발 시 [PR #519](https://github.com/Sangeok/stagekeeper/pull/519)에서 추가한
`check`와 같은 배정의 단계 순서를 우선 대조한다. 장기 미재발에 따른 `cannot-reproduce` 종결 여부는 별도로 판단한다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
