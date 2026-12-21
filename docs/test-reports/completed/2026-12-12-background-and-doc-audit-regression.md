---
status: 'completed'
stage: null
result: 'fail'
report-kind: 'regression'
report-size: 'standard'
test-levels: ['integration', 'end-to-end']
test-tools: ['Node.js test runner', 'GitHub Actions', 'PostgreSQL', 'pipeline-smoke']
created-at: '2026-12-12'
completed-at: '2026-12-12'
last-executed-at: '2026-12-12T19:54:54+09:00'
tested-revision: '8f6722e0447f4ce430ebbaf2640a8ccc9743ff85'
owners: []
related:
  - 'https://github.com/Sangeok/stagekeeper/pull/666'
  - 'https://github.com/Sangeok/stagekeeper/pull/667'
  - 'docs/bugs/completed/2026-12-12-windows-restart-locked-after-runner-exit.md'
  - 'docs/bugs/completed/2026-12-12-doc-audit-retry-leaves-an-open-run.md'
  - 'docs/bugs/completed/2026-12-12-windows-background-test-fails-with-parallel-copies.md'
  - 'docs/bugs/active/doc-auditor-first-agent-next-refused-as-stale.md'
primary-area: 'plugin/background-runner-tests'
observed-environments:
  - 'GitHub Actions | CLI | Windows 2022, Node 22.23.5 | 상주 실행기'
  - '로컬 | 서버 통합 시험 | macOS, Node 26.4.0, PostgreSQL 18.7 | doc-auditor'
  - 'GitHub Actions | pipeline-smoke | Windows 2022, macOS 15 | Claude Code'
  - '전용 CI | pipeline | macOS ARM64, Codex CLI 0.167.1 | qa-verifier'
test-summary: 'fail: Windows 병렬 7/200회 실패. 종료 확인 뒤 PID 재사용과 완료된 감사의 중복 실행 회귀 시험은 통과했다.'
follow-up:
  - 'https://github.com/Sangeok/stagekeeper/issues/412'
  - 'https://github.com/Sangeok/stagekeeper/issues/513'
  - 'docs/bugs/completed/2026-12-15-codex-qa-report-handoff-does-not-finish.md'
---

# PR #666 병합 후 Windows 백그라운드 실행과 문서 감사 재검증

## Summary and Decision

확인한 두 가지 결함은 수정 범위별로 닫는다. 다른 시험을 종료하는 경로는 회귀 시험을 통과했지만
Windows에서 같은 파일을 동시에 실행하면 실패가 남아 있어 #412를 계속 추적한다.
#513의 최초 거부 조건은 현재 실행의 성공 여부와 구분한다.

## Scope and Criteria

| 기준 ID | 근거 | 필수 조건 |
| --- | --- | --- |
| R1 | [#412](https://github.com/Sangeok/stagekeeper/issues/412) | 다른 시험의 프로세스가 유지되고 동시 실행에서 각 시험이 독립적으로 통과한다 |
| R2 | [재시작 시 잠금 거절](../../bugs/completed/2026-12-12-windows-restart-locked-after-runner-exit.md) | 종료를 확인한 같은 잠금만 회수하고 새 세션을 한 번만 요청한다 |
| R3 | [감사 중복 실행](../../bugs/completed/2026-12-12-doc-audit-retry-leaves-an-open-run.md) | 같은 배정의 완료 뒤 요청은 사용량과 실행 수를 늘리지 않는다 |
| R4 | [#513](https://github.com/Sangeok/stagekeeper/issues/513) | 현재 버전에서 감사가 부모 실행에 연결된 채 완료되고 첫 요청 거부가 재발하지 않는다 |

## Test Target

- Windows 반복 시험은 숨은 재시도 없이 병합 커밋을 직접 체크아웃했다. #667의 시험 추가 전 파일을 사용했다.
- 재시작 CLI 검증에는 `59d4c2a2`에서 자식 PID와 미등록 대조군을 추가했다. 제품 코드는 같다.
- 감사 경로는 플러그인 0.6.34, 템플릿 R8(`d1880dc3`), `slug` 시나리오를 기준으로 삼았다.
  원래 사건의 요청 원문과 당시 보드 복원, 운영 배포는 범위에서 제외했다.

## Preconditions and Test Data

- Windows에서 `npm ci`와 `npm run db:generate` 후 각 벌 수에 러너 8대씩 배정했다.
  러너마다 같은 파일을 1·2·3벌 중 지정한 수만큼 동시에 띄워 모두 종료한 뒤 다음 회차로 넘어갔다.
  러너당 5회차다. 각 시험은 고유한 임시 저장소와 로컬 서버, 모의 클라이언트를 사용했다.
- CLI 재시작 대조군에서는 권한 확인 전후의 PID 생존 조회 응답만 바꿨다.
  서버 통합 시험은 새 로컬 DB에 마이그레이션을 적용하고 합성 템플릿으로 실행했다.
  실제 모델 시험은 각 러너에 격리한 DB와 시험용 프로젝트를 사용했다.

## Test Matrix

| ID | 기준 ID | Gate | 방법 | 기대 결과 | 실제 결과 및 근거 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 오래된 PID에 다른 세션을 배정하고 차례로 정리 | 두 동료가 계속 응답 | IPC 응답과 세션·PID·후속 생존 보고 보존, E1 | PASS |
| T2 | R1 | required | 1벌 | 실패 0회 | 40회 중 1회 실패, E2 | FAIL |
| T3 | R1 | required | 2벌 | 실패 0회 | 80회 중 3회 실패, E2 | FAIL |
| T4 | R1 | required | 3벌 | 실패 0회 | 120회 중 4회 실패, E2 | FAIL |
| T5 | R2 | required | poller·자식의 종료 후 PID 재사용과 잠금 변경 | 유효한 경우에만 시작 1회 | 등록된 두 경우 각각 1회, 주인·중지·조회 불명·미등록 중 재사용 시 0회, 미등록이고 계속 종료 상태면 1회, E1 | PASS |
| T6 | R3 | required | 두 연결에서 동시 조회·제출 후 같은 배정 재조회 | 사용량 1, 열린 감사 0, 완료 이벤트 1 | 모두 일치. 독립 실행과 다음 슬롯도 분리됨, E4 | PASS |
| T7 | R4 | required | Windows·macOS에서 실제 Claude로 배정부터 완료까지 진행 | 연결된 감사 1건, 승인된 마지막 결과와 완료 이벤트 1건, 거부 0건 | 양쪽 모두 일치, E5 | PASS |
| T8 | R4 | informational | Codex macOS 신규 설치로 같은 목표 확인 | 감사 단계 도달과 연결된 결과 | 앞선 QA 인계 실패로 미도달, E6 | BLOCKED |

## Commands and Static Checks

| ID | 연결 | Gate | 명령 | 성공 기준 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | T2~T4 | required | `node --test --test-reporter=tap plugin/bin/harness-background.test.mjs` | 240회 모두 51개 발견, 실패·취소·누락 0 | 8회 실패, E2 | FAIL |
| C2 | T6 | required | `npm run test:server:integration` | 전체 통과 | 211개 통과, 생략 0, E4 | PASS |

## Evidence Registry

| ID | 종류 | 보존할 결과와 위치 |
| --- | --- | --- |
| E1 | CLI | [Windows 재시작 시험](https://github.com/Sangeok/stagekeeper/actions/runs/48963192581/job/150596942282)에서 정리 격리와 재시작·잠금 대조군이 통과했다. macOS CLI 재시작 7건도 통과했다. |
| E2 | 반복 | [병합본](https://github.com/Sangeok/stagekeeper/actions/runs/48961740403)의 벌 수·러너·회차·동시 실행 번호를 대조했다. [과거 병렬 실행](https://github.com/Sangeok/stagekeeper/actions/runs/44882810826)은 2벌 7/80, 3벌 29/120 실패였다. |
| E3 | 추가 진단 | [별도 실행](https://github.com/Sangeok/stagekeeper/actions/runs/48963192473)에서 오류 코드와 예외 위치를 수집했다. 세 시험을 골라 세 벌씩 실행한 126회 중 로그인 시작 5건이 정리 훅의 `ENOTEMPTY`로 실패했다. 별도 전체 파일 36회는 모두 통과했다. |
| E4 | 로컬 DB | `tests/server/integration/doc-audit-dispatch.test.ts` 3건을 포함한 211건 통과. 변경 전 같은 배정에 사용량 2회, 수정 뒤 1회. |
| E5 | 모델 | [pipeline-smoke](https://github.com/Sangeok/stagekeeper/actions/runs/48963094587)와 [게이트 기록](https://github.com/Sangeok/stagekeeper/issues/319). 두 OS에서 `item-done`, `roles-ran`, `runner-stop`, `secret-scan` 통과. Claude Code 2.1.346, 하네스 오류·단계 거부·권한 거부 모두 0건. |
| E6 | 전용 CI | [Codex QA 인계 기록](../../bugs/completed/2026-12-15-codex-qa-report-handoff-does-not-finish.md). 보고서 커밋 후 제출이 실패해 5분이 지났다. QA 실행은 열려 있었고 감사 실행은 없었다. |

## Findings and Follow-up

| ID | 심각도 | 발견 사항 | 근거와 추적 | 다음 확인 |
| --- | --- | --- | --- | --- |
| F1 | low | 로그인 시 시작 3건, 첫 자격 증명 거절 2건, 중단된 작업·변경 대기·실행 중 해제 거절 각 1건이 실패했다 | E2, E3 · [#412](https://github.com/Sangeok/stagekeeper/issues/412) | 시험 종료 순서를 바꾼 뒤 1·2·3벌을 다시 측정한다 |
| F2 | medium | 최초 감사 요청이 거부된 당시의 서버 분기를 확인할 수 없다 | E5 · [#513](https://github.com/Sangeok/stagekeeper/issues/513) | 재발 시 서버 거부 조건, 부모·배정 연결과 마지막 승인 기록을 함께 확인한다 |
| F3 | high | Codex가 QA 보고서 인계를 끝내지 못했다 | E6 · [QA 제출 실패](../../bugs/completed/2026-12-15-codex-qa-report-handoff-does-not-finish.md) | 제출 전 검사와 서버 응답을 나눠 관찰한다 |

E2에서 파일 실행 한 번마다 51건이 발견됐고 Windows에서 건너뛴 시험은 3건씩이었다.
실패한 파일 8개에는 각각 실패한 시험이 한 건씩 있었다. 자격 증명 시험 두 건에는
`ERR_ASSERTION`이 남았고 나머지 여섯 건의 오류 코드는 수집 목록에 없었다.
추가 실험은 같은 시험에서 가능한 실패 원인을 보여 준다. 과거 각 실패의 원인을 소급해 확정하지 않는다.

## Test Data and Cleanup

로컬 시험 DB를 종료했다. 공개 CI는 일회용 러너에서 실행했다. 전용 CI의 실행기 등록은 0개로 복귀했다. 전용 환경의 로컬 진단 기록은 보존한다.
보고서에는 집계와 재현 조건만 보관한다. 인증 정보, 대화 원문, 원본 로그는 포함하지 않았다.
운영 DB와 배포 상태는 바꾸지 않았다.

## Conclusion

C1에서 실패한 파일 실행이 있어 전체 결과는 `fail`이다. 다른 커밋·다른 시점의 실험이라
실패율 차이만으로 특정 수정의 효과를 확정하지 않는다. 남은 실패 유형별로 원인을 확인한 뒤
[정리 순서 수정본](./2026-12-12-windows-background-cleanup-regression.md)을 별도로 검증한다.

## Review Checklist

- [x] 시험 대상과 추가 회귀 시험의 차이를 기록했다.
- [x] 파일 실행과 개별 시험을 구분하고 실패한 회차를 포함했다.
- [x] 근거와 후속 이슈를 연결하고 민감정보와 시험 데이터 정리 상태를 확인했다.
