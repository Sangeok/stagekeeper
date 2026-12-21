---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 합성 인수 로컬 변경"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-local-acceptance.md", "docs/proposals/active/admin-pipeline-read.md"]
primary-area: "server/admin"
observed-environments: ["local | web and MCP | PostgreSQL 17.12 | project owner and aggregate reader"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 실제 인수 보고로 작업을 마친 뒤에도 인수 확인이 0건으로 남는다

## Summary

작업을 정상 인수했는데도 같은 시각의 집계에 인수 근거가 없는 것으로 표시됐다. 최종 보고를 서버가 수락했을 때는 실행을 알고 있었지만, 주 실행자의 정상 요청에는 선택 사항인 에이전트 참조가 없었다.

## Symptom

신규 인수 단계에서 동일 실행의 최종 보고를 확인하면 인수 대상 1건 중 1건이어야 한다. 전용 합성 환경의 최초 실험에서는 작업 종료·정상 완료·인수 대상이 각각 1건, 보드 인수 사실도 1건인데 인수 확인은 0건이었다. 서비스의 작업 자체는 완료되지만 통계·진단의 해석에 영향을 주므로 medium이다.

## Reproduction

프로젝트 소유자의 직접 실행에서 계획과 구현을 승인하고 정상 구현 보고 이후 인수 담당의 실제 `report_submit` 계약을 사용한다. 별도 AgentRun 번호를 넣지 않는다. 같은 실행의 보드, 담당자와 성공 종류, 종료와 전환 및 서명된 대시보드·파이프라인 응답을 대조한다. 외부 모델은 호출하지 않는다.

## Evidence

| 위치 | 확인한 동작 |
| --- | --- |
| `plugin/runtime/managed-main-loop.mjs:74`, `plugin/runtime/codex-main-loop-tools.mjs:284` | 성공을 제출하는 기존 주 실행자 경로에서 작업과 보고를 보내며 에이전트 수행 ID가 없다. |
| `src/server/mcp/tools.ts:201`, `src/server/pipeline/board-service.ts:596` | 선택 입력을 허용하고 보드의 현재 실행과 단계·보고를 검증한다. 인수 성공 시 보드에 시각을 기록한 뒤 단계를 전진시킨다. |
| `src/server/admin/item-run-evidence.ts:22` | 이전 판정은 같은 실행의 주 실행자 AgentRun에 연결된 성공 보고만 대상으로 삼는다. |
| `tests/server/integration/admin-pipeline-metrics.test.ts:141` | 에이전트 참조가 있는 성공 보고와 귀속을 모르는 과거 보고를 대조한다. 정상 서비스가 수락한 참조 없는 제출의 생성 시점 증명을 다루지 않았다. |
| 격리 인수 10.2, 최초 직접 실행 | 성공 인수 보고 1개·보드 인수와 같은 시각, 실행 종료 6ms 전이다. 해당 실행의 주 실행자 참조는 0개다. 인수 대시보드 0/1은 저장된 근거의 공백이다. |

## Cause

원래의 업무 API에서는 주 실행자에게 에이전트 수행 기록이 필요하지 않았다. 신규 관리자용 결과 확인은 에이전트 참조가 없는 보고를 미확인으로 처리했다. 어드민 구현은 현재 미커밋 변경이며 기존 저장 계약만으로 주 실행자 경로의 결과를 정확하게 복원할 수 없다. 개별 사례의 보드 시간으로 과거의 전체 보고를 나눌 수는 없다.

## Fix

[확인 당시 실행과 인수의 연결](../../proposals/active/admin-local-acceptance.md#인수-보고의-실제-실행-연결)로 새 인수만 보완한다. 사용자가 임의 실행을 지정하는 입력을 만들거나 완료 시각끼리 추측해 과거를 보정하지 않는다.

## Verification

| 확인 기준 | 방법 | 현재 판정 |
| --- | --- | --- |
| 실제 주 실행자 성공 | 새 보고 뒤 진단·집계·대시보드와 168시간 표본 대조 | 이전의 0/1 재현 후 같은 방식의 새 실행 1/1, 합계 1/2. 상담 결과와 168시간 경계 일치 |
| 과거·이전 실행 유지 | 다른 보드·재개·미연결·다른 단계·삭제·범위 오류 확인 | 전용 통합 통과. 합성 본인 탈퇴 후 연결 0건, 다른 회원 원장 보존 |
| 보조 기록 실패 격리 | 기존 사용자 승인과 전환이 정상인지와 원본 롤백 대조 | 관계 기록 거부 시 기존 인수 유지, 바깥 거래 실패 시 보고·완료와 함께 롤백 |

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

기존 인증과 사용자 계약을 유지한 로컬 변경을 확인했다. [ADR 0030](../../ADR/0030-acceptance-report-run-link.md)에 따라 새로 정상 종료된 최종 인수의 명확한 귀속만 기록한다. 55번째 추가형 이력에서 PostgreSQL 대상 10건과 통합 326건을 확인했다. 적용 직후 기존 60개 표의 보유 자료는 같았다. 별도 합성 제품 흐름의 새 보고는 종료 2ms 전, 직전의 미연결 보고는 6ms 전이다. 두 시간차는 검증에만 사용했고 실행 판정은 저장된 종료와 연결을 쓴다. 개발 브랜치 병합 전까지 활성 상태로 둔다.

[보조 표 잠금 회귀](acceptance-link-blocks-completion.md)에서는 16.6초의 쓰기 제한이 있어도 원래 보고가 유지되는지 별도 확인했다.

## Review Checklist

- [x] 실제 수락된 보고와 화면의 수치를 한 계정에서 확인했다.
- [x] 원문이나 인증값 없이 누락된 연결을 확인했다.
- [x] 동일한 정상 업무와 거부·삭제를 새 이력으로 검증한다.
