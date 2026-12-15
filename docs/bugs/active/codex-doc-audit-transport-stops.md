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
감사 시작 단계의 승인과 종료 보고가 남지 않았다. 통신을 중단시킨 구체적인 사건은 조사 중이다.

## Symptom

- 기대 동작은 같은 항목의 감사 역할이 보고 단계를 마치고 후속 탐색과 실행 종료로 진행하는 것이다.
- 실제로는 `resident_dispatch`가 `-32000`과 `Role transport failed`를 반환했다.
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

[App Server 경계](../../../plugin/runtime/codex-server.mjs)는 응답 처리 예외, 입력 스트림 오류,
자식 프로세스 종료와 기동 오류를 같은 `transport/error` 알림으로 보낸다.
[역할 실행](../../../plugin/runtime/codex-thread.mjs)은 그 알림을 하나의 오류로 처리한다.
개별 분기를 구분하는 종료 코드와 신호가 이 기록에 없다. 최초 원인, 도입 시점과 기존 검사의
누락 여부를 확정할 수 없다.

| ID | 가설 | 관측 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 역할 프로세스가 완료 전에 종료됐다 | 통신 중단은 기록됐으나 종료 신호는 없다 | 격리된 대역에서 종료와 입력 스트림 오류를 각각 주입해 알림의 순서를 대조한다. | unverified |
| H2 | 응답 처리나 입력 전송 중 문제가 생겼다 | 같은 알림으로 합쳐지는 경로가 있다 | 정상·잘못된 응답, 쓰기 실패, 자식 기동 실패를 별도로 대조한다. | unverified |
| H3 | 디스크 여유 부족이 영향을 줬다 | 중단 직후 약 320MiB였고 확인한 실행 기록에는 `ENOSPC`가 없다 | 여유 공간과 저장 실패 조건을 분리한 격리 시험에서 동일 상태의 재현 여부를 확인한다. | unverified |

## Fix

수정 전이다. 원문과 인증 정보를 남기지 않고 위 원인을 구분할 수 있는지 모델 없는 대조부터 수행한다.
새 진단 항목이나 복구 동작을 추가하려면 별도 제안서로 검토한다.
인수 결과를 덮어쓰거나 감사 역할을 자동으로 중복 배정하지 않는다.

## Verification

| 완료 기준 | 방법 | 현재 결과 |
| --- | --- | --- |
| 종료·응답·입력 오류 구분 | 격리 프로세스별로 한 가지 실패를 주입하고 최초 분류를 비교 | 미검증 |
| 실패와 정상 종료의 자원 처리 | 동일 소유자의 종료가 불명확하면 잠금과 증거 보존, 종료 확인 시 소유 자원만 정리 | 이번 실행에서 수동 종료만 확인 |
| 전체 완료 | 동일 실행의 감사 보고·종료, 후속 탐색, 실행기와 DB 정상 종료 확인 | 이번 실행에서 실패 |

원인 분기를 확정하지 못해 아직 제품 수정이나 회귀 시험은 추가하지 않았다.

## Resolution

미종결이다. 공식 해제와 시험 자원 종료는 완료했다. 최초 실행 실패와 감사 미완료 기록은 보존했다.
