---
status: "active"
stage: "investigating"
resolution: null
severity: "high"
created-at: "2026-12-12"
completed-at: null
found-in: "8f6722e0, plugin 0.6.34"
owners: []
related:
  - "docs/proposals/active/codex-qa-handoff-binding.md"
  - "docs/architecture/pipeline-execution.md"
  - "docs/bugs/active/doc-auditor-first-agent-next-refused-as-stale.md"
  - "docs/test-reports/completed/2026-12-12-background-and-doc-audit-regression.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | 실제 파이프라인 | macOS ARM64, Codex CLI 0.167.1 | qa-verifier"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Codex가 QA 보고서를 커밋한 뒤 인계를 마치지 못한다

## Summary

전용 macOS CI에서 QA 검증과 보고서 커밋까지 진행했으나 `report_submit`이 실패했다.
제출 실패의 진단값은 `unclassified`였다. 보드에 QA 보고서가 등록되지 않아 수락과 문서 감사로
진행하지 못했다. [감사 요청 거부](./doc-auditor-first-agent-next-refused-as-stale.md)와 별도로 추적한다.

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

- `plugin/runtime/commit-handoff.mjs`와 `plugin/runtime/role-tool-diagnostics.mjs`에서 경로, 커밋,
  실행, 파일 내용의 불일치와 전송 단계를 구분하는 진단을 검토한다. 원문이나 실제 식별자는 남기지 않는다.
- 해결 조건이 밝혀질 때까지 제출 검사를 유지한다. 대기 시간 연장만으로는 거부된 제출이 복구되지 않는다.
- [QA 제출 인자 고정 제안](../../proposals/active/codex-qa-handoff-binding.md)에서 처리 범위를 정한다.
  감사 실행과 운영 데이터 변경은 범위에서 제외한다.

## Verification

| 완료 기준 | 방법 | 결과 |
| --- | --- | --- |
| 잘못된 인계의 거부 위치를 구분하고 잘못된 결과를 기록하지 않는다 | 경로·커밋·실행별 대조와 전송 횟수 확인 | 로컬 HTTP 브리지 대조 통과. `plugin/runtime/commit-handoff.test.mjs`에서 잘못된 식별자·파일 변경·이전 단계의 결과 전송 0건 |
| 실제 QA 인계가 완료된다 | 동일 실행의 QA 보고서 한 건과 종료, 수락 및 연결된 감사 완료 확인 | Not verified yet |

## Resolution

조사 중이다. 이번 실행은 Codex 문서 감사의 통과나 재발 근거로 사용하지 않는다.

## Review Checklist

- [x] 실제 관찰과 합성 입력의 결과를 구분했다.
- [x] 실행 조건과 완료 기준을 적고 민감정보를 제외했다.
- [x] 원인 확정에 필요한 증거와 후속 확인 방법을 기록했다.
