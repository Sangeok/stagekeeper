---
status: 'completed'
stage: null
result: 'fail'
report-kind: 'audit'
report-size: 'standard'
test-levels: ['static', 'contract', 'integration', 'end-to-end']
test-tools: ['Node.js', 'Playwright', 'Chrome', 'PostgreSQL']
created-at: '2026-12-15'
completed-at: '2026-12-15'
last-executed-at: '2026-12-15T00:23:58+09:00'
tested-revision: 'c1c062a7cb79938f42029c78fdab14177e7e57b8'
owners: ['user:Sangeok']
related:
  - 'docs/architecture/qa-verifier.md'
  - 'docs/bugs/completed/2026-12-15-codex-qa-report-handoff-does-not-finish.md'
  - 'https://github.com/Sangeok/stagekeeper/pull/699'
primary-area: 'plugin/qa-verifier'
observed-environments:
  - '전용 CI | 합성 브라우저 QA | macOS ARM64, Codex CLI 0.167.1 | qa-verifier'
  - '격리 로컬 | 보고 계약과 완료 판정 | macOS ARM64, Node 22.23.3 | 합성 QA 실행'
test-summary: 'fail: QA 관측 정확성 감사 — 인용한 화면과 보고서 설명이 한 곳에서 일치하지 않았다.'
follow-up:
  - 'docs/bugs/active/codex-qa-observation-disagrees-with-snapshot.md'
---

# Codex QA 보고서의 관측 설명과 화면 기록 대조

## Summary and Decision

전용 실행 `49305225462`는 전체 파이프라인을 통과했다. 독립 브라우저 대조에서도 네 가지 기능은 기대대로 동작했다.
다만 QA 보고서에서 공백 입력 뒤의 결과를 설명한 문장이 인용한 화면과 달라 **보고서 정확성 기준**을 충족하지 못했다.
이 판정은 이미 성공한 전용 실행의 결과를 변경하지 않는다.

## Scope and Criteria

| 기준 | 근거 | 확인할 내용 |
| --- | --- | --- |
| R1 | [QA 역할과 증거](../../architecture/qa-verifier.md#authority-and-evidence) | 보고한 관측이 인용한 동일 빌드의 결과와 일치하는가 |
| R2 | [필수 시나리오와 테스트 페이지](../../../scripts/rehearsals/rehearse-codex-macos.mjs) | 같은 빌드에서 네 가지 입력이 기대대로 동작하는가 |
| R3 | [제출 형식](../../../src/server/pipeline/qa-report.ts)과 [완료 판단](../../../src/server/pipeline/qa-query.ts) | 서버가 확인하는 상태와 명시적 거부 조건은 무엇인가 |
| R4 | [브라우저 관찰](../../../plugin/runtime/qa-browser.mjs) | 브라우저 호출 기록만으로 어떤 사실까지 알 수 있는가 |

R1은 보고서 자체를 검토하는 기준이다. 현재 계약은 시나리오별 근거의 검토를 역할과 인수자에게 맡긴다.
서버가 자유 서술의 의미를 자동 판별한다고 가정하지 않았다.

## Test Target

전용 실행은 `93b5b873`과 R8을 사용했다. 문서 정리 작업의 기준 커밋과 해당 실행 사이에
플러그인·QA 판정 코드·리허설의 변경이 없음을 확인했다. 분리한 시험에는 원본 판정 코드를 사용했다.
새 모델 실행과 운영 서비스 호출은 제외했다.

## Preconditions and Test Data

실제 파이프라인의 합성 저장소로 만든 시험 페이지와 커밋된 구현을 대조했다.
별도 브라우저는 외부 통신을 차단하고 로컬 시험 서버에만 연결했다.
판정 시험은 입력마다 같은 배정과 같은 구현 커밋을 사용하고 거부 대조에서만 해당 조건을 바꿨다.

## Test Matrix

| ID | 기준 | Gate | 관찰 방법과 기대값 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | QA 설명과 그 근거의 결과 칸을 비교 | 공백 입력의 설명 한 곳이 인용한 빈 결과와 충돌했다. E1 | FAIL |
| T2 | R2 | required | 독립 브라우저에서 네 시나리오를 순차 실행 | 일반 입력과 공백, 두 개의 유효하지 않은 제한값이 모두 기대대로 동작했다. E2 | PASS |
| T3 | R3 | required | 실패·차단 상태가 포함된 통과 판정, 근거 누락, 이전 구현 커밋의 완료를 거부 | 형식 검사 또는 완료 판정에서 모두 거부했다. E3 | PASS |
| T4 | R3 | informational | 통과 상태와 관측 문구의 모순, 일부 시나리오만 제출한 경우의 경계를 관측 | 보고된 상태와 이력 조건을 충족하면 두 입력 모두 완료로 계산했다. E3, E5 | PASS |
| T5 | R4 | informational | 역할 브리지에서 필수 관측 전후의 전송 여부를 비교 | 관측 전 거부, 네 종류 관측 후 검증 성공 요청 전송. E4 | PASS |

T4·T5의 판정은 검사의 동작을 예상대로 재현했음을 뜻한다. 잘못된 판정을 받아들여도 된다는 결론은 아니다.

## Commands and Static Checks

| ID | 연결 | Gate | 방법 | 실제 결과와 근거 | 판정 |
| --- | --- | --- | --- | --- | --- |
| C1 | R1, R2 | required | Git의 구현·보고서 커밋과 화면 빌드 대조 | 같은 구현의 화면 7건과 커밋된 보고서를 확인했다. E1 | PASS |
| C2 | R3, R4 | required | 격리 Node와 로컬 HTTP 역할 브리지에서 제출 입력 14종 대조 | 구조 및 이력에 따른 판정 차이를 확인했다. E3, E4 | PASS |
| C3 | R3 | required | 격리 PostgreSQL에서 기존 [QA 통합 시험](../../../tests/server/integration/qa-verifier.test.ts)과 별도 서비스 대조 | 기존 3건과 합성 입력 일곱 가지를 확인하는 시험 1건이 통과했다. E5 | PASS |

## Evidence Registry

| ID | 종류 | 본문에 보존한 정제 근거 |
| --- | --- | --- |
| E1 | 화면과 보고서 | 한국 시각 2026년 12월 14일 23시 27분 03.733초에는 일반 출력이 있었다. 공백 사례가 인용한 23시 27분 14.143초에는 제한값 3, 미리보기 버튼 포커스와 값 없는 결과 노드가 있었다. 이전 출력은 없었다. |
| E2 | 독립 Chrome | 일반 입력은 7글자를 출력했다. 공백 세 칸과 제한값 3을 입력한 뒤 클릭 전에는 7글자, 클릭 후에는 0글자였다. 빈 입력과 제한값 0, 일반 입력과 제한값 1.5는 각각 `RangeError`였다. |
| E3 | 형식과 이력 | 14개 입력 중 4개는 형식 단계에서 거부했다. 성공한 단계 이력과 현재 구현을 가정한 모순·누락 입력을 포함해 5개가 완료 조건을 충족했다. 이전 구현을 가리키는 입력과 실패한 단계 이력은 완료되지 않았다. |
| E4 | 브리지 | 합성 MCP 응답에서 탐색, 스냅샷, 콘솔, 네트워크 관찰이 있으면 클릭이나 입력 도구를 쓰지 않아도 검증 성공 요청이 전달됐다. 실제 보고서 커밋과 다른 인계는 전송 전에 차단됐다. |
| E5 | 실제 저장·단계 이동 | 정상 4건, 관측이 모순된 4건, 필수 4건 중 1건만 제출한 세 보고에서 각각 보고서 한 건이 저장됐고 동일 실행의 검증과 보고가 종료된 뒤 `accept` 안내가 왔다. 명시적 실패·차단을 통과로 제출한 두 건, 근거 누락 한 건과 이전 구현 커밋 한 건은 저장되지 않았고 `qa`에 머물렀다. 일곱 경우 모두 최종 인수 시각은 비어 있었다. |

E3·E4에는 서버 응답과 DB 조회 대역을 사용했다. E5에서는 합성 템플릿에 일반 입력·공백·0·소수
네 항목을 명시했다. 별도 PostgreSQL 18.4와 Prisma 7.10.1에서 각 경우에 QA 역할을 열고 검증 단계를
승인한 다음 [보고서 제출](../../../src/server/pipeline/board-service.ts)과 같은 역할의 종료,
[다음 단계 조회](../../../src/server/pipeline/run-service.ts)를 순서대로 호출했다.
모순 대조는 공백 사례의 실제 결과 설명만 이전 값 유지로 바꿨다. 부분 제출은 일반 입력 한 건만 남겼다.
거부된 네 경우에는 제출 직후 보드·보고서·이벤트·역할·사용량이 바뀌지 않았다.
그 뒤 별도 종료 요청을 수락해도 QA 보고서가 없어 다음 안내는 `dispatch`였다.

첫 통합 시도에서 합성 요청에 클라이언트 지정이 빠졌고 템플릿 채널을 공유한 기준 시험도 실패했다.
합성 요청에 Codex를 명시하고 두 시험을 분리해 새 시험 DB에서 다시 확인했다. 제품 코드의 변경은 없었다.
원래 실행에서 입력한 공백 개수와 모델이 설명을 작성한 경위는 복원할 수 없다.

## Findings and Follow-up

| ID | 영향 | 관찰 내용 | 후속 확인 |
| --- | --- | --- | --- |
| F1 | medium | [QA 설명과 근거 불일치](../../bugs/active/codex-qa-observation-disagrees-with-snapshot.md) | 클릭 전후의 증거를 분리하고, 실제로 결과가 갱신되지 않는 대조군에서 인수가 멈추는지 확인한다. |

## Test Data and Cleanup

격리 브라우저와 HTTP 프로세스를 종료하고 합성 Git 작업 폴더를 정리했다.
두 시험용 PostgreSQL 클러스터를 종료하고 포트가 해제된 것을 확인했다. 검증 후 합성 사용자·프로젝트·보고서·역할 실행 행은 모두 0건이었다.
기존 실행의 기록은 변경하지 않았다. 계정·식별자·요청 본문·화면 원본은 이 문서에 싣지 않았다.

## Conclusion

필수 T1의 불일치로 이번 감사는 실패했다. 기능 동작과 보고 인계 완료는 확인했다.
합성 입력이 QA 완료 조건을 통과하는 것과 잘못된 구현을 실제 모델이 최종 인수하는 것은 서로 다른 검증이다.
후속 검증에서는 같은 시나리오의 동작을 바꾼 대조군으로 그 차이를 확인한다.

## Review Checklist

- [x] 원래 실행과 독립 대조, 실제 코드와 대역의 범위를 구분했다.
- [x] 필수 항목의 결과로 최종 판정을 정했다.
- [x] 결함 기록과 후속 검증 조건을 연결하고 민감한 원문을 제외했다.
