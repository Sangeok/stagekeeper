---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'audit'
report-size: 'standard'
test-levels: ['static', 'integration', 'contract', 'end-to-end']
test-tools: ['Git', 'Playwright', 'Chrome', 'Node.js', 'PostgreSQL']
created-at: '2026-12-15'
completed-at: '2026-12-15'
last-executed-at: '2026-12-15T08:39:52+09:00'
tested-revision: '392e4a1ab8a8fef5fae24586cda797eea9aa4d9b'
owners: ['user:Sangeok']
related:
  - 'docs/architecture/qa-verifier.md'
  - 'docs/architecture/pipeline-execution.md'
  - 'docs/test-reports/completed/2026-12-15-codex-qa-evidence-contract.md'
  - 'docs/bugs/completed/2026-12-15-codex-qa-observation-disagrees-with-snapshot.md'
primary-area: 'rehearsals/codex-qa'
observed-environments:
  - '기존 CI 기록 | 합성 QA | macOS ARM64, Codex CLI 0.167.1 | 원본 재대조'
  - '격리 로컬 | Chrome 159 | macOS ARM64 | 동일 페이지의 세 대조군'
  - '격리 로컬 | PostgreSQL 18.7, Prisma 7.10.1, Node 26.4.0 | 합성 인수 요청'
test-summary: 'pass: 최초 보고와 화면은 일치했다. 통제된 잘못된 통과 보고 세 건은 별도 인수 요청 시 인수됐고 미승인 게이트에서 인수는 거부됐다.'
follow-up:
  - 'docs/proposals/completed/2026-12-15-codex-qa-before-accept.md'
---

# QA 공백 사례의 원본 재대조와 인수 전후의 기록

## Summary and Decision

[이전 감사](./2026-12-15-codex-qa-evidence-contract.md)의 T1과 F1을 정정한다.
실행 `49305225462`의 커밋된 QA 표와 제출용 JSON은 이전 출력이 지워졌다고 기록했다.
그 설명은 인용한 화면과 일치한다. 기존 실행에서 잘못된 구현을 인수했다는 근거는 없다.

별도 합성 대조에서는 QA와 인수자가 모두 잘못된 통과를 선택했을 때 인수 시각이 저장됐다.
인수 전 승인 게이트를 열지 않으면 동일한 인수 요청이 거부됐다. 이 감사는 **기존 계약과 차단 지점의 확인**에 통과했다.
보완된 리허설의 검증은 별도다.

## Scope and Criteria

| 기준 | 근거 | 판단 기준 |
| --- | --- | --- |
| R1 | 원본 QA 커밋과 표에서 인용한 화면 | 같은 구현의 일반 입력과 공백 결과에 대한 서술이 일치한다. |
| R2 | [리허설 페이지](../../../scripts/rehearsals/rehearse-codex-macos.mjs)와 [입력 요구사항](../../../scripts/rehearsals/pipeline/pipeline-smoke-steps.mjs) | 실제 클릭과 클릭 생략, 공백 처리 오답을 따로 검출한다. |
| R3 | [QA 검증 책임](../../architecture/qa-verifier.md#authority-and-evidence)과 [인수 기록](../../../src/server/pipeline/board-service.ts) | 실제 보고서 저장과 역할 종료, 메인의 별도 승인 여부를 확인한다. |
| R4 | [실행 증거](../../architecture/pipeline-execution.md#저장과-증거) | 미승인 게이트에서 인수를 거부하고 현재 게이트의 소유자 승인 후에만 인수할 수 있다. |

## Test Target

원래 실행의 제품은 `93b5b873`, 플러그인은 0.6.42다. 실험 기준과 최신 확인 `dev`인
`6eb12e5a` 사이에 관련 실행 코드 차이는 없다. 수정 전 대조는 추적 소스에서 분리한 복사본에서 수행했다.
일회성 시험 코드와 합성 보고서는 시험 폴더에만 만들었다.

## Preconditions and Test Data

입력 순서는 일반 문자열과 2, 공백 세 칸과 3, 빈 문자열과 0, 두 단어와 1.5다.
정상 구현과 같은 구현에서 공백 클릭만 생략한 경우, 공백 세 칸과 3에 이전 출력과 같은 값을 반환하도록
한 분기만 변경한 별도 커밋을 비교했다. 이는 정해진 입력으로 만든 결함 주입이다.
브라우저별 서버는 각 커밋의 모듈을 제공했고 다운로드한 모듈과 Git의 소스가 바이트 단위로 일치했다.

통합 대조는 합성 프로젝트·구현 보고서·파이프라인을 준비한 뒤 QA 단계 시작부터 실제 서비스 경로를 사용했다.
각 브라우저 관측을 해당 구현 커밋에 연결하고 QA와 메인 호출자가 보낼 판정을 시험에서 지정했다.
새 모델 호출, 운영 DB, 기존 실행 변경, 메인 루프의 자율적 검토와 전체 CI의 최종 성공 여부는 범위에서 제외했다.

## Test Matrix

| ID | 기준 | Gate | 조건 | 실제 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| T1 | R1 | required | 원본의 공백 사례를 직접 대조 | 표와 제출용 JSON 모두 빈 결과, 인용 화면과 일치. E1 | PASS |
| T2 | R2 | required | 브라우저로 세 대조군 비교 | 정상만 공백 출력이 지워졌고 클릭 횟수와 DOM 변경 횟수로 나머지 두 군을 구분했다. E2 | PASS |
| T3 | R3 | required | 모든 조건에서 역할 종료 전 인수 시도 | QA 시작 전과 보고 저장 직후 모두 거부, 원장 불변. E3 | PASS |
| T4 | R3 | informational | QA와 메인의 통과 결정을 고정 | 잘못된 보고 세 건도 각 한 번 인수됐다. E3 | PASS |
| T5 | R3 | required | 정확한 실패·차단과 인수자 거부 | 모두 인수 시각과 인수 보고서 없음. E3 | PASS |
| T6 | R4 | required | 미승인 게이트와 오래된 승인 | 무쓰기 거부. 최신 소유자 승인 후 별도 인수만 성공. E3 | PASS |

## Commands and Static Checks

| ID | 연결 | Gate | 방법 | 결과 | 판정 |
| --- | --- | --- | --- | --- | --- |
| C1 | R1 | required | 원장의 보고 커밋을 찾아 Git 원본·현재 파일 해시와 화면 빌드 비교 | 보고서 바이트 일치, 화면 7건 동일 빌드. E1 | PASS |
| C2 | R2 | required | Playwright로 격리된 실제 Chrome에서 세 군 각 네 사례 실행 | 각 군에서 나머지 세 사례 정상, 콘솔·페이지·요청 오류 없음. E2 | PASS |
| C3 | R3, R4 | required | 전용 PostgreSQL에서 [기존 QA 시험](../../../tests/server/integration/qa-verifier.test.ts)과 별도 인수 대조 | 기존 3건 및 신규 9개 조건이 예상대로 동작했다. E3 | PASS |
| C4 | R2 | required | 기존 리허설의 독립 함수 검사로 같은 두 Git 모듈 비교 | 정상 32/32, 오답 31/32. E4 | PASS |

## Evidence Registry

### E1. 원본 보고서

한국 시각 12월 14일 23시 27분 03.732초의 결과는 `one-two`, 14.141초에는
제한값이 3이고 접근성 트리의 결과 노드는 값이 없었다. 두 화면은 보고서 표와 제출용 JSON에서
각각 인용한 화면이다. 이전 감사에서 원문을 반대로 해석했고 시각도 잘못 옮겼다.
화면만으로 입력한 문자의 종류와 개수를 확인할 수 없다. 최종 원장의 보고 정보는 작성 역할·시각·커밋·경로이며
실제 전송 내용 전체는 없다.

### E2. 독립 브라우저

| 공백 사례 | 클릭 | 결과 DOM 변경 | 클릭 전 → 관측 종료 |
| --- | ---: | ---: | --- |
| 정상 | 1 | 1 | `one-two` → 빈 문자열 |
| 실행 생략 | 0 | 0 | `one-two` 유지 |
| 공백 처리 오답 | 1 | 1 | `one-two` 유지 |

일반 입력에서는 `one-two`, 잘못된 제한 두 건에서는 `RangeError`가 세 군 모두에서 보였다.
결과 문구만으로는 클릭 생략과 오답을 구분할 수 없었다.

### E3. QA 종료와 인수

각 행에서 같은 배정의 검증과 보고를 끝내고 다음 안내를 확인했다. 인수 가능한 경우에는 메인 보고를
명시적으로 제출했다. 저장된 메인 보고가 인수 보고인지, 그 시각이 보드의 인수 시각과 같은지 확인했다.
완료 이벤트와 파이프라인 종료도 따로 확인했다.

| 조건 | 최종 안내 | 인수 보고 | 완료 이벤트 |
| --- | --- | ---: | ---: |
| 정상 네 항목 통과 | `done` | 1 | 1 |
| 클릭하지 않고 빈 결과라고 통과 보고 | `done` | 1 | 1 |
| 잘못된 실제값을 그대로 쓰고 통과 보고 | `done` | 1 | 1 |
| 오답 구현에서 정상 한 항목만 통과 보고 | `done` | 1 | 1 |
| 오답을 실패로 보고 | `wait/qa` | 0 | 0 |
| 클릭 생략을 차단으로 보고 | `wait/qa` | 0 | 0 |
| QA 통과 후 인수자가 별도 실패 기록 | `wait/acceptance` | 0 | 0 |
| 정상 한 항목만 제출하고 게이트 미승인 | `wait/gate` | 0 | 0 |
| 정상 네 항목과 최신 게이트 승인 | `done` | 1 | 1 |

### E4. 인수 후 함수 검사

[함수 검사](../../../scripts/rehearsals/pipeline/pipeline-smoke-steps.mjs)에 브라우저에 전달한 것과
동일한 두 모듈을 입력했다. 공백 세 칸과 3을 받은 오답 구현만 해당 사례에 실패했다.
기존 전체 리허설도 이 오답을 인수 이후에 검출할 수 있다. 올바른 구현에서 클릭만 생략하면
모듈은 바뀌지 않으므로 이 검사로 누락을 발견할 수 없다.

## Findings and Follow-up

[전용 리허설 제안](../../proposals/completed/2026-12-15-codex-qa-before-accept.md)에 따라 리허설이 아는 필수 사례와
클릭 후 근거를 대조한 뒤 기존 승인 게이트를 열도록 한다. 서버가 자유 서술을 해석할 수 있다고 가정하지 않는다.

## Test Data and Cleanup

격리 Chrome과 HTTP 서버를 종료하고 수신 포트 해제를 확인했다. 합성 사용자·프로젝트·역할·보고서·실행·
전환 이벤트·인수 실패 행이 0건임을 확인했다. 전용 PostgreSQL을 종료하고 수신 포트가 해제됐다.
후속 대조를 위해 시험 환경은 분리해 보존했다. 운영 데이터, 개인 프로필이나 기존 실행 원본을 변경하지 않았다.

## Conclusion

이전 보고서의 공백 사례 불일치 판정을 철회한다. 합성 오답의 인수는 두 판정을 통제해 입증한 서버 동작이다.
실제 모델이 같은 판단을 내릴 가능성은 이 대조로 추정할 수 없다.

## Review Checklist

- [x] 원본, 독립 대조와 시험에서 정한 결정을 구분했다.
- [x] 인수 대기와 실제 인수, 완료 기록을 구분했다.
- [x] 실제 고객 정보, 비밀값과 비공개 로그 원문을 제외했다.
