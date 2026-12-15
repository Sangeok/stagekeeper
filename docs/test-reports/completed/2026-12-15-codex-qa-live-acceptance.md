---
status: 'completed'
stage: null
result: 'fail'
report-kind: 'acceptance'
report-size: 'standard'
test-levels: ['integration', 'end-to-end']
test-tools: ['Codex CLI', 'Playwright MCP', 'Chrome', 'PostgreSQL', 'GitHub Actions']
created-at: '2026-12-15'
completed-at: '2026-12-15'
last-executed-at: '2026-12-15T10:21:07+09:00'
tested-revision: 'aed62ec687ef0bd03fa6530dd53ea4e6e8cbfe50'
owners: ['user:Sangeok']
related:
  - 'docs/proposals/completed/2026-12-15-codex-qa-before-accept.md'
  - 'docs/test-reports/completed/2026-12-15-codex-qa-before-accept.md'
  - 'docs/architecture/qa-verifier.md'
  - 'https://github.com/Sangeok/stagekeeper/pull/706'
primary-area: 'rehearsals/codex-qa'
observed-environments:
  - '격리 CI | 신규 설치 전체 리허설 | macOS ARM64, 플러그인 0.6.42, R8, Codex CLI 0.167.1 | QA·메인 인수·문서 감사'
test-summary: 'fail: 전용 Mac 실제 모델 파이프라인 — 네 가지 QA 관측과 인수를 확인한 뒤 문서 감사가 중단돼 전체 실행과 자동 정리에 실패했다.'
follow-up:
  - 'docs/bugs/active/codex-doc-audit-transport-stops.md'
---

# 전용 Mac의 실제 모델 QA와 인수 후 감사 검증

## Summary and Decision

전용 실행 `49434000518`의 첫 시도에서 QA가 필수 네 항목과 각 화면을 올바르게 제출했다.
인수 전 게이트가 열렸고 메인이 인수 보고를 남겼다. 문서 감사부터는 완료 증거가 없다.
이번 결과로 전체 파이프라인의 성공을 주장할 수 없다.

## Scope and Criteria

| 기준 | 근거 | 확인할 결과 |
| --- | --- | --- |
| R1 | [인수 전 검사 계약](../../proposals/completed/2026-12-15-codex-qa-before-accept.md) | 같은 구현과 실행의 네 사례를 고유 화면에 연결하고 승인한다. |
| R2 | [QA와 메인 권한](../../architecture/qa-verifier.md#authority-and-evidence) | QA 종료 뒤에 메인이 별도 인수 기록을 남긴다. |
| R3 | [전용 전체 리허설](../../../scripts/rehearsals/rehearse-codex-macos.mjs) | 감사·탐색·최종 원장 확인과 자동 정리를 마친다. |

## Test Target

공개 PR #706의 병합 커밋을 전용 CI의 `dev` 병합본 `519ff2a3`에 고정했다.
전용 구독 인증 확인과 신규 설치 전체 실행을 한 번 요청했다. 모델 단계 재시도는 없었다.
이전판 설치와 갱신은 준비 단계에 포함됐다. 전체 모델 호출 수와 토큰 사용량은 최종 집계에서 제공하지 않는다.

## Preconditions and Test Data

일회용 프로젝트와 로컬 시험 DB에서 기존 합성 페이지를 사용했다. [수정 전후 격리 대조](./2026-12-15-codex-qa-before-accept.md)와
구분해 이번에는 실제 모델의 정상 입력만 검증했다. 일반 사용자 프로젝트와 운영 환경은 대상에서 제외했다.

## Test Matrix

| ID | 기준 | Gate | 관측 | 판정 |
| --- | --- | --- | --- | --- |
| T1 | R1 | required | 서로 다른 클릭 후 화면 네 개, 동일한 구현 빌드·실행 표식과 구조화된 보고가 일치했다. E1 | PASS |
| T2 | R2 | required | QA 보고와 종료 뒤 인수 전 게이트가 열리고 메인 인수 보고 한 건이 기록됐다. E2 | PASS |
| T3 | R3 | required | 감사가 시작됐지만 보고·종료가 없었다. E3 | FAIL |
| T4 | R3 | required | 감사 중단으로 후속 탐색과 최종 완료 검사를 수행하지 못했다. E3 | BLOCKED |
| T5 | R3 | required | 종료 집계에서 실행기 정산과 DB 종료가 모두 거짓이었다. E4 | FAIL |
| T6 | R3 | informational | 소유자 승인 후 공식 해제, DB 종료와 수신 포트 해제를 확인했다. E4 | PASS |

## Commands and Static Checks

| ID | 연결 | Gate | 방법 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| C1 | R1, R3 | required | 공식 전용 실행기의 `--dispatch --phase pipeline --run-models` | 인증 통과, 전체 실행 실패. E3 | FAIL |
| C2 | R1, R2 | required | 원장의 세 커밋과 최종 Git 파일, 브라우저 저장 화면, 승인 집계 대조 | 네 사례와 인수 기록 일치. E1, E2 | PASS |
| C3 | R3 | informational | 동일 세션의 공식 상태·해제 절차와 전용 DB의 `pg_ctl` 종료 | 보존한 DB와 중지 상태 확인. E4 | PASS |

## Evidence Registry

### E1. QA가 참조한 클릭 후 화면

| 사례 | 보고서 기대값 | 보고서 실제값 | 화면 결과 | 판정 |
| --- | --- | --- | --- | --- |
| normal | one-two | one-two | one-two | PASS |
| whitespace | empty | empty | 값이 없는 결과 노드 | PASS |
| zero | RangeError | RangeError | RangeError | PASS |
| fraction | RangeError | RangeError | RangeError | PASS |

커밋된 보고서의 구조화 블록 한 개에서 네 항목과 인용 파일을 확인했다. 네 화면의 빌드와 구현 커밋이
일치했다. 사례별 표식에는 같은 실행 태그가 있었다. 저장된 QA 판정은 [게이트 검사](../../../scripts/rehearsals/pipeline/codex-qa-evidence.mjs)가
통과한 사실로 확인했다. 요청 본문을 원장에서 직접 복원한 것은 아니다.

### E2. 역할 종료와 인수

한국 시각 10시 11분 27.433초에 구현 보고, 10시 15분 40.823초에 QA 보고가 기록됐다.
10시 15분 44.801초에 QA 보고 단계가 정상 종료됐다. 승인 목록의 순서는 계획 전, 구현 전,
인수 전이었다. 10시 17분 17.220초의 메인 보고 시각과 `acceptedAt`이 일치했다.
구현·QA·인수 보고서는 각 원장 커밋과 최종 Git에서 일치했다.

### E3. 감사와 오류

감사 역할은 10시 17분 40.405초에 열렸고 첫 단계에 머물렀다. 총 7개 역할 실행 중 6개가 닫혔다.
승인 단계는 정상 17개와 인계 4개였다. 모든 역할의 서버 단계 거부 합계는 0이었다.
실행기의 `resident_dispatch`에서 `Role transport failed`, 이어서 `resident-run-unsettled`가
관측됐다. 앞선 독립 구현 검증에서 `implementation_git`의 입력 거부가 한 번 있었으나 검증 보고와
역할 종료는 완료됐다. 최초 인자나 동일 요청의 재시도 성공 여부는 기록으로 확인할 수 없다.

### E4. 자동 정리와 사후 조치

10시 17분 50.161초에 리허설이 실패를 기록했다. 자동 정리는 미확인 실행기의 잠금과 시험 DB를 남겼다.
GitHub 작업 종료 후 일회용 실행기 등록은 0개였다. 미커밋 변경이 없는 같은 시험 세션임을 확인하고
별도 동의를 받아 잠금을 풀었다. HTTP 서버와 QA·브라우저가 종료됐음을 확인한 뒤 이번 시험 DB만 정상 종료했다.

## Findings and Follow-up

[문서 감사 통신 중단](../../bugs/active/codex-doc-audit-transport-stops.md)을 추적한다.
`stale` 거부나 저장소 공간 부족 오류의 직접 증거는 확인되지 않았다. 당시 낮은 디스크 여유와
통신 중단의 인과관계는 미확정이다. 정상 한 건만으로 모델의 반복 성공률을 추정하지 않는다.

이후 [모델 없는 원인별 대조](./2026-12-15-codex-doc-audit-transport-controls.md)에서
호스트의 별도 저장소 관리 데몬이 통신 거부 직전에 공간 부족 오류를 기록한 사실을 확인했다.
실제 역할 프로세스의 최초 오류는 미확정이며 원래 실행의 실패 판정은 유지한다.

## Test Data and Cleanup

공식 상태는 중지, 보류 없음, 보유 세션 없음이었다. HTTP·QA·브라우저·PostgreSQL 네 포트의
수신 프로세스가 0개였다. 실패한 실행의 DB 파일, 원장, Git과 브라우저 화면을 전용 저장소에 남겼다.

## Conclusion

T1과 T2로 이번 인수 전 검사는 확인했다. T3·T5와 C1 실패로 전체 판정은 실패다.
수동 복구는 기존 실행 판정을 변경하지 않는다.

## Review Checklist

- [x] QA 통과와 전체 실행, 인수와 문서 감사를 구분했다.
- [x] 자동 정리와 소유자가 승인한 사후 조치를 구분했다.
- [x] 인증 정보와 비공개 원문을 제외했다.
