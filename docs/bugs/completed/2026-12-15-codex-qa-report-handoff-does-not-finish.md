---
status: "completed"
stage: null
resolution: "fixed"
severity: "high"
created-at: "2026-12-12"
completed-at: "2026-12-15"
found-in: "8f6722e0, plugin 0.6.34"
owners: []
related:
  - "https://github.com/Sangeok/stagekeeper/pull/668"
  - "https://github.com/Sangeok/stagekeeper/pull/680"
  - "docs/proposals/completed/2026-12-15-codex-qa-handoff-binding.md"
  - "docs/proposals/completed/2026-12-15-qa-agent-next-contract.md"
  - "docs/proposals/completed/2026-12-13-codex-qa-handoff-recovery.md"
  - "docs/proposals/completed/2026-12-13-codex-qa-report-rehearsal.md"
  - "docs/architecture/pipeline-execution.md"
  - "docs/bugs/active/doc-auditor-first-agent-next-refused-as-stale.md"
  - "docs/bugs/completed/2026-12-15-codex-qa-observation-disagrees-with-snapshot.md"
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | 실제 파이프라인 | macOS ARM64, Codex CLI 0.167.1 | qa-verifier"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/668"
  - "https://github.com/Sangeok/stagekeeper/pull/676"
  - "https://github.com/Sangeok/stagekeeper/pull/683"
conclusion-summary: "확인된 QA 인계에서 보고서 제출과 동일 실행 종료를 검증했고 전체 파이프라인의 인수와 문서 감사 완료를 확인했다."
follow-up: []
---

# Codex가 QA 보고서를 커밋한 뒤 인계를 마치지 못한다

## Summary

전용 macOS CI에서 QA 검증과 보고서 커밋까지 진행했으나 `report_submit`이 실패했다.
제출 실패의 진단값은 `unclassified`였다. 보드에 QA 보고서가 등록되지 않아 수락과 문서 감사로
진행하지 못했다. [감사 요청 거부](../active/doc-auditor-first-agent-next-refused-as-stale.md)와 별도로 추적한다.

## Symptom

- 기대 동작은 소유자가 커밋한 보고서로 기존 QA 실행을 재개하고 검증 결과를 제출해 수락 단계로 진행하는 것이다.
- `scripts/rehearsals/rehearse-codex-macos.mjs`가 `The report handoff did not finish within five minutes`로 종료했다.
- 실제 모델 한 번에서 관찰했다. 필수 QA가 있는 파이프라인의 진행을 막아 심각도를 high로 두었다.

## Reproduction

1. 플러그인과 템플릿 R8을 새 사용자 환경에 설치하고 macOS 전용 리허설의 `pipeline` 단계를 실행한다.
2. 구현 검증을 마치고 QA가 검증 결과와 보고서를 작성하면 인계 경로로 커밋한다.
3. 확정된 경로와 커밋을 사용해 QA를 재개한다. 제출 성공과 동일 실행 종료, 다음 단계로의 전진을 확인한다.

원래 호출의 입력을 보관하지 않아 같은 요청으로 재현하지 못했다. 아래 대조는 제출 전 검사와 진단 분류에 한정했다.

## Evidence

2026-12-12 전용 CI 실행 `48963087928`의 단계별 집계다. 시각은 UTC이다.
비공개 모델 출력, 템플릿, 계정 정보와 보고서 본문은 제외했다.

| 시각 | 근거 | 관찰 |
| --- | --- | --- |
| 10:48:26~10:48:48 | 최종 실행 이력 | QA의 verify가 ok로, report가 handoff로 승인됐다 |
| 10:48:52 | 시험 저장소·역할 배정 기록 | QA 보고서를 커밋하고 commit-handoff 모드로 다시 배정했다 |
| 10:49:11 | 역할 도구 진단 | `qa-verifier`의 `report_submit` 실패 한 건이 `unclassified`로 남았다 |
| 10:53:58 | 최종 실행·보드 이력과 실행 요약 | QA 미종료, QA 보고서 등록 0건, 수락 없음, 문서 감사 실행 0건. 실행기는 중지됐다 |

## Cause

제출 실패 뒤 인계 상태가 유지돼 시간 한도에 도달했다. 제출이 실패한 최초 조건과 도입 시점은 아직 확정 전이다.
`plugin/runtime/commit-handoff.mjs`의 인계 대조는 `c7c5f977`부터 있다.
`role-tool-diagnostics.mjs`가 아래 실패들을 같은 값으로 분류하므로 도구 이름과 진단값만으로 구별할 수 없다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 제출한 보고서 경로·커밋·실행 중 하나가 확정된 인계와 달랐다 | 합성 입력에서 각각 같은 진단값이 나온다 | 제출 직전 각 비교의 통과 여부만 기록한다 | unverified |
| H2 | 인계 재검증이나 이후 도구 처리에서 분류되지 않은 오류가 발생했다 | 현재 진단은 요청을 서버에 보냈는지도 알려 주지 않는다 | 확인·전송·응답 단계별 오류를 구분한다 | unverified |

보관된 시험 저장소의 보고서와 커밋에 합성 실행을 연결해 `boundArguments`와
`assertHandoffSubmission`을 호출했다. 상대 경로와 전체 보고서 커밋을 주면 통과했다.
절대 경로, 구현 커밋, 축약 커밋, 다른 실행의 receipt를 각각 주면 모두 `unclassified`였다.
명시적인 runId만 바꾸면 `binding`으로 구분됐다. 서버에 요청을 보내거나 결과를 등록하지 않았다.

추가 조사에서 전용 CI 클라이언트에 남은 `report_submit` 실패 한 건은 브리지 일반 오류
`-32000`이었다. 도구 인자는 남지 않았다. 이 응답은 명시적인 입력 형식 오류나 서버의
업무 규칙 거부와 구별된다. 이것만으로 서버 요청이 전송됐는지는 판단할 수 없다.

## Fix

- [PR #668](https://github.com/Sangeok/stagekeeper/pull/668)에서 확인된 인계라면 역할에 QA 결과만
  요청하도록 바꿨다. 기존 형식이 명시한 값은 인계와 대조하고 불일치하면 전송하지 않는다.
  경로, 커밋, 실행, 파일 내용의 불일치와 실패 단계를 구분한다. 원문이나 실제 식별자는 남기지 않는다.
- 제출 검사를 유지했다. 대기 시간 연장만으로는 거부된 제출이 복구되지 않는다.
- [QA 제출 인자 고정 제안](../../proposals/completed/2026-12-15-codex-qa-handoff-binding.md)에서 처리 범위를 정했다.
  감사 실행과 운영 데이터 변경은 범위에서 제외한다.
- [QA 단계 조회·종료 계약](../../proposals/completed/2026-12-15-qa-agent-next-contract.md)에 따라 보고 전용 역할은
  `agent_next({})`로 기존 보고 단계를 읽고, 보고가 저장된 뒤 같은 receipt와 `outcome: "ok"`로
  종료한다. 선택적 `note`의 기존 길이 한도와 일치하는 이전 형식을 유지한다. 도우미는 현재
  설치와 실행을 확인해 연결하고, 다른 값을 보내면 거부한다. 리허설은 조회·종료의 거부 지점과
  원장 건수만 남긴다.

## Verification

| 완료 기준 | 방법 | 결과 |
| --- | --- | --- |
| 잘못된 인계의 거부 위치를 구분하고 잘못된 결과를 기록하지 않는다 | 경로·커밋·실행별 대조와 전송 횟수 확인 | 로컬 HTTP 브리지 대조 통과. `plugin/runtime/commit-handoff.test.mjs`에서 잘못된 식별자·파일 변경·이전 단계의 결과 전송 0건 |
| 현재 보고 단계의 조회와 종료가 같은 QA 실행에 고정된다 | 빈 조회, 이전 형식, 입력 불일치 및 전송·응답 오류를 대조한다 | [#683](https://github.com/Sangeok/stagekeeper/pull/683)에서 수정. [복구 시험](../../../plugin/runtime/qa-handoff-recovery.test.mjs)을 포함한 브리지 시험 82건과 리허설 시험 56건 통과 |
| 실제 모델이 준비된 QA 보고를 제출하고 종료한다 | 단독 리허설에서 동일 배정·실행의 제출과 승인을 대조한다 | `49076344689` 실패 후 0.6.37의 `49178845214`에서 보고서·보고 이벤트·승인된 종료 각각 1건. 추가 실행과 사용량 증가 0, 다음 단계는 인수 |
| 전체 파이프라인이 인수와 연결된 문서 감사를 완료한다 | 전체 실행의 QA 보고서와 종료, 인수, 연결된 감사를 확인한다 | `49180280067`, `49220413529`, `49305225462`에서 각각 QA 보고 1건, 인수 1건, 연결된 감사 1건을 확인했다 |

### 격리 통합 대조

`8291dac1`의 별도 복사본에서 `tests/server/integration/qa-verifier.test.ts`의 세 판정별
시험 데이터와 격리된 PostgreSQL 18.7을 사용했다. 실제 Git 저장소에 시험 보고서를 커밋하고
`confirmCommitHandoff`로 확인했다. HTTP 역할 브리지의 세션 소유와 단계 조회는 대역을 사용하고,
제출은 `createBoardService`의 `submitReport`로 연결했다.

- 통과·실패·차단 각각에 대해 단계 조회 전, 잘못된 커밋·항목·역할·실행·경로, 판정 누락,
  파일 변조까지 8건씩 총 24건이 제출 전에 거부됐다.
- 정상 판정만 전달한 경우 각각 정확한 보고서 커밋과 기존 실행으로 한 건씩 등록됐다.
  시험에서 역할을 종료한 뒤 통과만 인수로 전진했다. DB를 종료했다.
- 실제 모델과 브라우저의 QA 작업은 이 대조 범위에 포함하지 않았다.

[QA 보고 인계 단독 검증 제안](../../proposals/completed/2026-12-13-codex-qa-report-rehearsal.md)에 따라
[macOS 리허설](../../architecture/verification.md#qa-보고-인계-단독-리허설)에서 통과·실패·차단 보고를 독립적으로
검증할 수 있다. 앞선 역할은 합성 상태로 준비하고 동일 QA 실행에서 보고 제출과 종료를 대조한다.
macOS ARM64, Codex CLI 0.167.1, R8의 모델 없는 실행에서 세 판정이 각각 보고서 한 건과 종료 한 건을 남겼다.
통과 뒤 인수 안내가 나왔고 실패·차단은 QA 대기 상태였다. 실행기, 시험 사용자와 PostgreSQL을 정리했다.
이 단계에서는 최초 실제 제출 거부의 원인과 실제 모델 인수를 확인하지 못했다.

### 수정 전후의 실패 이력

PR #668이 dev에 병합됐다. 전용 CI의 대상 커밋을 `8291dac1`로 갱신했다.
실행 `48979407009`의 첫 계획 검증이 역할 시간 한도를 넘겼다. 이 시점까지 QA에 도달하지 못했다.
인계의 통합 대조와 실제 모델의 인수를 구분하고, QA에 도달하지 못한 시도를 문서 감사의 통과나 재발 근거로 사용하지 않는다.

전용 실행 `48989346891`에서는 QA 검증과 인계가 수락됐다. 60분인 상위 실행의 잔여 시간이
약 107초였고 120초 제한의 보고 전용 턴보다 먼저 끝나 보고 역할이 중단됐다. 보고 등록·종료·
인수는 확인되지 않았다. 이 시간 제한 사례는 최초 제출 거부 조건과 별도로 다룬다.
[상주 QA 인계 복구 제안](../../proposals/completed/2026-12-13-codex-qa-handoff-recovery.md)

이 실행은 [감사 첫 요청 거부 #513](../active/doc-auditor-first-agent-next-refused-as-stale.md)을
확인할 단계에 도달하지 못했다.

### 보고 전용 역할 검증과 입력 경계

[PR #680](https://github.com/Sangeok/stagekeeper/pull/680)의 병합본 `59ae0e4d`를 사용한
모델 없는 전용 실행 `49075426203`에서
통과·실패·차단 세 판정 모두 같은 QA 실행의 보고서 한 건과 정상 종료 한 건을 남겼다. 통과는
인수 대기, 실패와 차단은 QA 대기에 머물렀다.

이어 같은 플러그인 0.6.36, macOS ARM64, Codex CLI 0.167.1, R8로 수행한
실제 모델 단독 실행 `49076344689`는
QA 보고 턴을 시작한 뒤 `agent_next`에서 `-32000` 한 건을 기록했다. `report_submit`과 정상 턴
완료 표식이 없었고, 격리 DB의 누적 집계에도 QA 보고서나 승인된 종료가 추가됐다는 증거가
없었다. 성공 호출의 기록이 완전한지 알 수 없어 오류가 난 호출의 순번과 원래 인자는 미상이다.
이 단독 리허설은 준비된 보고의 제출과 종료를 검증했다. 문서 감사는 별도로 추적한다.
[#513](https://github.com/Sangeok/stagekeeper/issues/513)

`050bcf45`에서 보고 전용 복구기에 별도 `agent_next` 허용 목록이 생겼다. 역할이 보는 일반 입력
정의와 설치 안내는 `installation`을 포함했고, 복구기는 그 입력을 거부했다. 같은 코드의 로컬 브리지에
신뢰한 설치 정보나 조회용 receipt를 명시하면 전송 전에 `-32000`이 반환됐다. 서버 통신을
시도한 뒤 응답을 검증할 때도 같은 오류가 발생할 수 있었다. 입력 정의의 불일치는 재현했으며
실제 모델 호출을 막은 최초 조건은 확정하지 못했다.

### 수정 후 실제 모델 대조

[PR #676](https://github.com/Sangeok/stagekeeper/pull/676)의 동일 세션 인계 복구와
[PR #683](https://github.com/Sangeok/stagekeeper/pull/683)의 입력 계약 보완 후 `23a02f89`의
단독 검증과 전체 파이프라인을 구분해 확인했다. 단독 실행은 인수 안내까지 진행했다.
같은 버전 전체 실행은 인수와 감사까지 끝났으나 다른 도구 오류가 남았다.
0.6.40 전체 실행은 메인 목록 거부 한 건이 남았다. 0.6.41의 `49233736295`는
계획 검증에서 멈췄으므로 QA 판정에서 제외했다.

0.6.42 `93b5b873`의 전체 실행에서는 QA 보고 단계가 같은 실행에서 종료됐다.
한국 시각 2026년 12월 14일 23시 28분 10초에 QA가 끝나고 23시 29분 05초에 인수됐으며
23시 29분 40초에 문서 감사가 종료됐다. 도구 거부와 서버 단계 거부, 추가 역할 시작은 모두 0건이었다.

## Resolution

인계 인자 고정, 시간 부족 시 같은 세션의 보고 재개, 조회와 종료의 입력 계약 보완을
`dev`에 반영했고 위 네 가지 기준을 충족했다. 최초 제출 거부의 구체적인 인자는 복원되지 않았다.
별도로 제기됐던 공백 사례는 원본 대조에서 보고와 화면이 일치해 종결했다.
[관측 불일치 의심 기록과 정정](./2026-12-15-codex-qa-observation-disagrees-with-snapshot.md)

## Review Checklist

- [x] 실제 관찰과 합성 입력의 결과를 구분했다.
- [x] 실행 조건과 완료 기준을 적고 민감정보를 제외했다.
- [x] 원인 확정에 필요한 증거와 후속 확인 방법을 기록했다.
