---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'regression'
report-size: 'standard'
test-levels: ['contract', 'integration', 'end-to-end']
test-tools: ['Node.js', 'Playwright MCP', 'Chrome', 'PostgreSQL']
created-at: '2026-12-15'
completed-at: '2026-12-15'
last-executed-at: '2026-12-15T08:50:27+09:00'
tested-revision: '392e4a1a + local rehearsal changes (E3)'
owners: ['user:Sangeok']
related:
  - 'docs/architecture/verification.md'
  - 'docs/test-reports/completed/2026-12-15-codex-qa-acceptance-controls.md'
  - 'docs/proposals/completed/2026-12-15-codex-qa-before-accept.md'
primary-area: 'rehearsals/codex-qa'
observed-environments:
  - '로컬 시험 | macOS ARM64, Chrome 159, Playwright MCP 0.0.83, Node 22.23.3 | 합성 브라우저'
  - '격리 DB | PostgreSQL 18.7, Prisma 7.10.1 | 시험용 서비스 호출'
test-summary: 'pass: 전용 리허설 인수 전 검사 17개 대조에서 정상 1건만 승인과 인수에 성공했고 나머지 16건에는 인수 기록이 없었다.'
follow-up: []
---

# 전용 Codex 리허설의 인수 전 관측 검사

## Summary and Decision

[수정 전 대조](./2026-12-15-codex-qa-acceptance-controls.md)에서 잘못된 보고가 인수되는 조건을 찾았다.
이번에는 실제 시험 페이지와 전용 브라우저의 저장 파일을 새 승인 검사에 연결했다.
정상 결과를 확인하고 나서도 최종 인수에는 메인의 별도 보고가 필요하다.

## Scope and Criteria

| 기준 | 근거 | 확인 대상 |
| --- | --- | --- |
| R1 | [시험 페이지](../../../scripts/rehearsals/pipeline/codex-qa-page.mjs) | 입력 조합, 클릭, 반환값과 실제 예외를 구별하는가 |
| R2 | [증거 검사](../../../scripts/rehearsals/pipeline/codex-qa-evidence.mjs) | 입력별 표식, 결과 노드, 실행과 빌드를 대조하고 모호한 자료를 거부하는가 |
| R3 | [승인과 인수](../../../src/server/pipeline/board-service.ts) | 확인한 보드의 현재 게이트만 열리며 게이트를 닫아 두면 인수가 불가능한가 |
| R4 | [전용 리허설](../../../scripts/rehearsals/rehearse-codex-macos.mjs) | 전체 파이프라인에만 연결하고 승인 단계를 건너뛴 성공을 거부하는가 |

## Test Target

기준 커밋 위에 전용 리허설과 관련 시험, 기록 정정과 검증 문서를 변경한 로컬 작업본이다.
일반 서버와 플러그인은 기존 코드를 사용했다. 실제 모델 호출과 전용 CI 실행은 제외했다.
테스트에서 메인 루프와 QA의 결정을 지정했고, 브라우저와 DB를 분리해 같은 증거 파일로 연결했다.
실제 브라우저에서는 임시 로컬 포트를 사용했고, 정상 경로에서는 같은 시험 주소를 보고서와 승인 검사에 사용했다.

## Preconditions and Test Data

전용 CI와 같은 버전의 Playwright MCP로 로컬 Chrome을 구동했다. 정상과 공백 클릭을 생략한 경우는
같은 구현을 사용했다. 공백에서 이전 값과 같은 문자열을 반환하는 경우는 의도적으로 분기 하나를 바꾼 별도 구현을 사용했다.
Git에 저장한 두 모듈을 사용하고 합성 프로젝트와 보고서로 실제 서비스의 역할 단계를 실행했다.

## Test Matrix

| ID | 기준 | Gate | 조건 | 실제 결과와 근거 | 판정 |
| --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 정상 네 사례와 클릭 누락·공백 오답 | 정상 네 표식과 상태 일치. 클릭 누락과 오답은 공백 표식이 없다. E1 | PASS |
| T2 | R1 | required | 빈 입력과 공백만 있는 입력, 실제 예외와 이름만 같은 값 | 정상인 경우에만 해당 표식이 있었다. E1 | PASS |
| T3 | R2 | required | 증거 변조·누락과 부분 통과 | 불일치 시 인수 보고가 없다. E2 | PASS |
| T4 | R3 | required | 정상·낡은 승인·실패·차단의 기록 비교 | 정상만 소유자 승인 뒤 메인이 인수했다. E2 | PASS |
| T5 | R4 | required | 리허설 분기와 동일 실행 확인 | 다른 게이트는 원래 흐름을 유지했다. 인수 전 검사를 생략한 성공은 거부했다. E3 | PASS |

## Commands and Static Checks

| ID | 연결 | Gate | 방법 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| C1 | R1 | required | 실제 Chrome과 Playwright MCP로 Preview 실행 | 세 군의 화면 12건을 입력으로 고정했다. E1 | PASS |
| C2 | R2, R3 | required | 격리 PostgreSQL과 실제 승인 코드로 교차 확인 | 정상 1건 인수, 나머지 16건 인수 없음. E2 | PASS |
| C3 | R1–R4 | required | Node 시험 실행기로 전용 검사와 리허설 회귀 시험 실행 | 집중 시험 133건 모두 통과. E3 | PASS |

## Evidence Registry

### E1. 클릭과 노드

`browser_click`이 반환한 저장 파일 링크로 해당 화면을 확인했다. 별도의 `browser_snapshot` 응답에는
화면 내용만 인라인으로 반환됐다. 공백 입력의 정상 파일에는 값이 없는 결과 노드와 이번 실행의 공백 표식이
함께 있었다. 클릭을 생략한 경우에는 입력을 바꾼 뒤의 화면을 사용했다. 클릭 누락과 결함 구현은 모두 이전
값이 남았고 공백 표식이 없었다. 추가 대조에서 빈 입력에 3을 적용하면 출력은 비었지만 공백 표식은 없었다.
잘못된 제한에서 문자열 반환, 다른 오류와 이름만 같은 객체를 던진 경우도 예외 통과 표식을 얻지 못했다.

### E2. 실제 저장과 인수

| 조건 | 건수 | 게이트 승인 | 최종 인수 |
| --- | ---: | ---: | ---: |
| 정상 네 ID, 고유한 증거와 최신 승인 | 1 | 1 | 1 |
| 미클릭, 오답을 통과로 보고, 정상값으로 바꾼 주장, 표식과 결과 충돌, 일부만 제출 | 5 | 0 | 0 |
| 다른 실행, 같은 화면 재사용, 잘못된 빌드·주소, 빈 결과 노드 누락, 참조 누락·폴더 이탈 | 7 | 0 | 0 |
| 중복 ID, 정확한 실패와 차단 | 3 | 0 | 0 |
| 오래된 보드 시각으로 승인 | 1 | 0 | 0 |

중복 ID는 기존 서버의 제출 검사에서 거부했다. 정확한 실패·차단은 QA에 머물렀다.
나머지 이상 사례는 인수 전 게이트에서 멈췄다. 오래된 보드 시각 대조는 소유자 승인 요청까지 전달됐고
서비스가 거부했다. 인수를 거부할 때 보드 상태와 원장이 바뀌지 않았는지 별도로 비교했다.
정상 한 건은 승인 뒤 메인 인수 보고서와 인수 시각이 일치했고 완료 이벤트가 한 건이었다.

### E3. 회귀 경계

일반 게이트, 게이트 생략, 다른 실행의 승인, 클릭 표식의 무효화, 불완전한 보고와 파일, 표시와 결과의
모순을 대조했다. 결과 문단에 빈 상태와 별도의 텍스트가 같이 있을 때도 거부했다.
DB 쓰기의 실제 동작은 E2가 검증하며 단위 시험은 오류별 거부 지점을 확인한다.

시험 대상 세 모듈의 SHA-256 앞 16자리는 다음과 같다.

| 역할 | 파일 | 지문 |
| --- | --- | --- |
| 페이지와 안내 | `codex-qa-page.mjs` | `c7f452e11b42a6f4` |
| 승인 검사 | `codex-qa-evidence.mjs` | `e2a8d315c35cc64a` |
| 호출과 최종 원장 확인 | `rehearse-codex-macos.mjs` | `5c81c1d580881e6b` |

게이트와 페이지는 위 소스로 실제 관측 대조를 마쳤다. 이후 호출부에서 보드·실행 재확인을 보완하고
세 모듈이 포함된 집중 시험을 다시 실행했다. 서비스 대조는 게이트 함수를 직접 호출했으며
구독 인증을 거치는 전체 명령은 실행하지 않았다.

## Findings and Follow-up

[승인 범위](../../proposals/completed/2026-12-15-codex-qa-before-accept.md)는 전용 macOS 합성 리허설이다.
실제 모델이 정해진 ID, 값과 파일 인용 형식을 지키는지는 이후 별도 검증 대상이다.
자유 문장의 의미나 악의적 코드가 화면 자체를 위조하는 경우까지 판정하지 않는다.

## Test Data and Cleanup

실제 고객 데이터나 운영 환경을 사용하지 않았다. 격리 브라우저와 서버, PostgreSQL을 종료했고
수신 포트 해제와 합성 업무 원장 정리를 확인했다. 원본 화면, 사용자 식별자와 로컬 절대 경로는 싣지 않았다.

## Conclusion

전용 인수 전 검사의 모델 없는 대조 범위에서 정상 흐름과 잘못된 통과의 차단을 확인했다.
일반 프로젝트의 QA 판정과 메인 인수 정책은 바뀌지 않는다.

## Review Checklist

- [x] 원래 실행과 이번 실험에서 지정한 합성 결정을 구분했다.
- [x] 승인 호출, 승인 성공과 최종 인수의 근거를 각각 확인했다.
- [x] 시험 환경과 증거의 범위를 적고 비밀값 및 원문 노출을 점검했다.
