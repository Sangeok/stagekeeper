---
status: "active"
stage: "investigating"
resolution: null
severity: "high"
created-at: "2026-12-15"
completed-at: null
found-in: "aed62ec6, plugin 0.6.42"
owners: []
related:
  - "docs/architecture/pipeline-execution.md"
  - "docs/bugs/active/doc-auditor-first-agent-next-refused-as-stale.md"
  - "docs/test-reports/completed/2026-12-15-codex-qa-live-acceptance.md"
  - "docs/test-reports/completed/2026-12-15-codex-doc-audit-transport-controls.md"
  - "docs/proposals/completed/2026-12-15-codex-role-transport-diagnostics.md"
  - "docs/test-reports/completed/2026-12-15-codex-role-transport-diagnostics.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "격리 CI | 신규 설치 전체 리허설 | macOS ARM64, Codex CLI 0.167.1 | doc-auditor"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 인수 후 문서 감사가 시작 단계에서 통신 오류로 멈춘다

## Summary

전용 실행 `49434000518`에서 메인 루프가 인수를 기록한 뒤 문서 감사 실행을 한 번 열었다.
감사 시작 단계의 승인과 종료 보고가 남지 않았다. 역할 통신 오류 뒤 상주 실행의 종료를 확인할 수 없게
되는 경로를 격리 시험에서 재현했다. 실제 실행의 통신을 처음 끊은 사건은 미확정이다.

## Symptom

- 기대 동작은 같은 항목의 감사 역할이 보고 단계를 마치고 후속 탐색과 실행 종료로 진행하는 것이다.
- 실제로는 `resident_dispatch`가 거부됐다. 메인 브리지의 `tool-refused` 진단에
  `rpcCode=-32000`과 `reason=Role transport failed`가 기록됐다. 브리지가 RPC 응답에 사용하는
  문구는 일반적인 거부 안내다.
  이어서 `resident-run-unsettled`가 기록됐고 전체 리허설이 실패했다.
- 한 번의 실행에서 관찰했다. 최종 인수는 이미 저장됐고 그 뒤의 감사가 끝나지 않았다.
  소유자가 직접 잠금을 해제하고 시험 DB를 종료해야 했으므로 영향을 높게 분류했다.

## Reproduction

[전용 검증 기록](../../test-reports/completed/2026-12-15-codex-qa-live-acceptance.md)의
동일 구현·설치 조건으로 새 사용자 전체 리허설을 한 번 실행했다. QA 인수 전 승인과 메인 인수 뒤
감사 역할의 시작 시각, 승인 단계, 통신 오류와 실행기 상태를 차례로 비교했다.
같은 실패를 원하는 시점에 다시 일으키는 조건은 아직 찾지 못했다.

## Evidence

한국 시각 2026년 12월 15일 10시 17분 17.220초에 인수한 뒤 40.405초에 감사가 열렸다.
최종 원장에 감사 실행 한 건이 `start` 상태로 남았다. 감사 단계 승인·거부와 종료 보고는 모두 0건이다.
[기존 #513의 증상](./doc-auditor-first-agent-next-refused-as-stale.md)인 첫 요청의
`stale` 거부는 관찰되지 않았다. 원인이 같다고 판단할 근거가 없다.

역할의 이전 단계에서 별도로 발생한 `implementation_git` 입력 오류 한 건은 구현 검증 보고와
QA 이전에 발생했다. 감사의 통신 오류와 인과관계는 확인되지 않았다.

## Cause

[모델 없는 대조](../../test-reports/completed/2026-12-15-codex-doc-audit-transport-controls.md)에서
오류가 합쳐지는 지점과 종료 보류 경로를 확인했다.

1. [App Server](../../../plugin/runtime/codex-server.mjs)는 처리 중인 요청을 원래 오류로 거부하지만
   수신자에게는 원인 없는 `transport/error`만 보낸다. 표준 오류는 별도 보존하지 않는다.
   [역할 실행](../../../plugin/runtime/codex-thread.mjs)의 완료 대기가 이 알림으로 실패하면
   메인 브리지에 `Role transport failed`가 기록된다.
2. 역할 실행은 같은 턴의 종료 알림까지 확인해야 시작한 자식의 등록을 해제한다.
   자식 프로세스가 코드 0으로 끝나도 이 알림이 없으면 등록이 남는다.
   [메인 루프](../../../plugin/runtime/codex-main-loop.mjs)가 남은 등록을 확인하고
   [상주 실행](../../../plugin/runtime/background.mjs)이 종료 미확인으로 전환한다.
   [백그라운드 도우미](../../../plugin/bin/harness-background.mjs)는 이때 잠금을 보존한다.
3. 역할의 소유권 확인은 앞선 확인이 끝난 뒤 약 1초 간격으로 반복된다.
   이때 [상주 소유권 확인](../../../plugin/runtime/codex-main-loop.mjs)의 잠금 갱신에서 예외가 나면
   역할 감시 코드가 연결을 중단하고 살아 있는 자식에 종료 신호를 보낸다. 이 예외는 호출자에게
   별도 기록되지 않는다. 일시적 쓰기 실패 한 번으로도 1·2의 결과가 나타났다.

감사 실행이 열린 뒤 통신 오류보다 0.955~0.972초 앞서 macOS 저장소 관리 데몬에서
`No space left on device`가 기록됐다. 네 행은 같은 활동이다. 앞선 역할 여섯 개에서는
같은 데몬의 동일 문구가 없었다. 당시 호스트의 저장 실패는 확인했지만, 이 작업의 잠금 파일 또는
Codex 자식이 해당 오류를 받았는지는 알 수 없다. 시간 근접성만으로 어느 확인 주기였는지도 알 수 없다.

통신 오류 처리와 소유권 확인 중 종료는 `771fd416`부터 확인된다. 이번 현상의 도입 커밋은
미확정이다. 이전 검증 대상 `93b5b873`과 이번 대상에서 해당 런타임 코드는 동일하다.

| ID | 가설 | 관측 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 독립적인 자식 조기 종료 | 정상·비정상 종료와 신호 모두 같은 관측을 만들었다. | 자식 종료와 부모의 종료 요청 중 무엇이 먼저였는지 확인한다. | inconclusive |
| H2 | 응답 처리 예외 또는 입력 파이프 단절 뒤 빠른 종료 | 잘못된 응답과 실제 `EPIPE` 모두 재현됐다. | 최초 오류 종류와 종료 알림 도착 순서를 구분한다. | inconclusive |
| H3 | 일시적 저장 실패의 직접 또는 간접 영향 | OS 동시 오류와 잠금 갱신 실패 재현이 있다. 다른 종류의 오류도 같은 결과를 만든다. | 소유권 확인의 실패 지점과 시스템 오류, 자식 측 종료 원인을 분리한다. | inconclusive |
| H4 | 자식이 계속 살아 있어 20초 이상 대기를 소진했다 | 역할 안내부터 거부까지 14.036초였다. | 같은 코드로 대기 한도를 유지한 대조에서 20초 또는 40초 이상 걸렸다. | ruled-out |
| H5 | 진단에서 원인을 잃는다 | 요청 거부와 달리 완료 수신자의 오류에는 원인 값이 없다. | 13가지 상주 대조 조건에서 동일한 외부 오류와 보류 상태를 확인했다. | confirmed |

## Fix

[승인한 진단과 공간 확인](../../proposals/completed/2026-12-15-codex-role-transport-diagnostics.md)의 범위는
처음 관측한 오류와 이후의 종료 상태를 구분하고, 전용 시험의 실행 전 가용량을 확인하는 것이다.
원문·입력값·경로·인증 정보는 추가하지 않는다. 기존 실행의 원인 복원과 새로운 실패의 관측을 구분한다.
소유권 확인 실패 뒤 작업을 계속하는 동작은 이번에 도입하지 않는다.
인수 결과를 덮어쓰거나 감사 역할을 자동으로 중복 배정하지 않는다.

## Verification

| 완료 기준 | 방법 | 현재 결과 |
| --- | --- | --- |
| 종료·응답·입력 오류 구분 | 격리 프로세스별로 한 가지 실패를 주입하고 최초 분류를 비교 | 0.6.43 로컬 후보에서 처음 관측한 원인과 종료 정보를 구분했다. 이전 실행에는 이 행이 없다. |
| 실패와 정상 종료의 자원 처리 | 동일 소유자의 종료가 불명확하면 잠금과 증거 보존, 종료 확인 시 소유 자원만 정리 | 이번 실행에서 수동 종료만 확인 |
| 전체 완료 | 동일 실행의 감사 보고·종료, 후속 탐색, 실행기와 DB 정상 종료 확인 | 이번 실행에서 실패 |

[수정 전 대조](../../test-reports/completed/2026-12-15-codex-doc-audit-transport-controls.md)와
[로컬 회귀 시험](../../test-reports/completed/2026-12-15-codex-role-transport-diagnostics.md)에서
진단 이외의 응답과 정산 상태가 같았다. 통신 조건 35개와 상주 실행기 조건 26개를 비교했다.
잠금 갱신 오류로 사용자 작업을 잃지 않도록 자동 복구·자동 해제는 추가하지 않았다.

## Resolution

미종결이다. 공식 해제와 시험 자원 종료는 완료했다. 최초 실행 실패와 감사 미완료 기록은 보존했다.
