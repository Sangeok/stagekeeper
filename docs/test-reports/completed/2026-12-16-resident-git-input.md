---
status: 'completed'
stage: null
result: 'pass'
report-kind: 'regression'
report-size: 'compact'
test-levels: ['contract', 'integration']
test-tools: ['Node.js', 'Git', 'Ajv', 'Codex CLI']
created-at: '2026-12-16'
completed-at: '2026-12-16'
last-executed-at: '2026-12-16T08:30:27+09:00'
tested-revision: '31699296d788f3559920d9cb51f60634700d2558'
owners: ['user:Sangeok']
related:
  - 'docs/bugs/active/resident-git-input-refusals.md'
  - 'docs/architecture/protocol.md'
  - 'docs/proposals/completed/2026-12-16-resident-git-input.md'
primary-area: 'plugin/codex-runtime'
observed-environments:
  - '로컬 | MCP HTTP 브리지 | macOS arm64, Node.js 22.23.3 | 상주 메인'
test-summary: 'pass: 상주 메인의 Git 입력 검사 — 잘못된 일곱 조합을 명세에서 배제하고 기존 61개 조건의 실행 판정을 유지했다.'
follow-up:
  - 'docs/bugs/active/resident-git-input-refusals.md'
---

# 메인 루프 Git 조회의 입력 명세와 로컬 진단 검증

## Summary and Decision

실행 49489533392에서 같은 오류로 기록된 요청들의 원래 인자는 남지 않았다.
이번 검증은 도구가 설명하는 조건과 향후 거부 기록으로 판별할 수 있는 범위를 확인한다.
기존 요청의 응답, 다음 조회 가능 여부와 검토 집계를 보존해야 한다.

## Scope and Criteria

- R1. [메인 도구](../../../plugin/runtime/codex-main-loop-tools.mjs)의 명세가 각 연산의 경로 수와 참조 조건을 구분한다.
- R2. [Git 검사](../../../plugin/runtime/role-git.mjs)의 기존 허용 범위와 응답을 유지한다.
- R3. [메인 브리지](../../../plugin/runtime/codex-main-loop.mjs)가 신뢰할 수 있는 최초 오류만 기록한다.

## Test Target and Preconditions

기존 0.6.43과 후보 0.6.44를 macOS에서 패키징했다. 임시 Git 저장소의 계획, 보고와 현재 커밋을
서로 다르게 만들고 보드 응답과 소유권 상태를 모의했다. 로컬 HTTP에서 실제 브리지에 요청하고
같은 연결에서 정상 후속 조회를 시도했다. 도구 목록의 스키마는 Ajv로 검사했다.

## Test Matrix

| ID | 기준 | 확인 방법 | 관측 |
| --- | --- | --- | --- |
| T1 | R1 | 두 버전의 `tools/list`에서 같은 요청을 검증 | `head`의 경로·참조, `show`의 경로 생략·두 파일, `diff`의 경로 생략, `status`의 경로 생략·참조를 모두 구별했다. |
| T2 | R2 | 61개 조건을 직접 전송한 뒤 응답과 후속 호출을 대조 | 정상 13건, 입력 거부 21건, 정책 등으로 주기 중단 26건, 허용 커밋 내 파일 부재 1건을 유지했다. |
| T3 | R3 | `tool-refused` 행과 검토 집계 비교 | 기본 입력 거부 20건에서만 새 필드가 생겼다. 관리형 참조 교정 1건은 같은 오류 코드여도 이를 기록하지 않았다. |
| T4 | R1–R3 | 다중 위반, 사유 위조, 임의 값, 개수 경계 등 추가 12조건 | 오류 분류가 원래 검사 순서를 따랐다. 원문 표식과 위조 사유가 새 필드에 실리지 않았다. |

## Evidence Registry

입력 거부 20건은 지원하지 않는 연산값 2건, 경로 목록 형식 2건, 파일 수 위반 12건,
금지된 참조 제공 4건이었다. 파일 수 위반은 `head` 1건, `show` 4건, `diff` 4건, `status` 3건이다.
변경 전후 거부 집계를 유지했고 원본 Git HEAD, 인덱스와 작업 파일도 보존됐다.
[회귀 시험](../../../plugin/runtime/codex-main-loop-tools.test.mjs)은 목록과 실제 호출을 따로 확인한다.

스키마를 충족한 원래 조건은 32개에서 25개로 줄었다. 두 패키지의 응답 비교에서는 임시 경로와
별도로 확인한 시험 인덱스 해시를 정규화했다. Git을 실행하는 동안의 주기적 소유권 확인 횟수는
실행 시간에 따라 달랐다. 기본 입력 거부 20건은 모두 Git 실행 전에 발생했다.

첫 오프라인 도구 탐색은 모의 보드 도구에 입력 스키마가 빠져 실패했다. 모의 도구에 필수 정보를
채운 뒤 Codex CLI 0.167.1과 0.177.4에서 격리된 홈으로 `initialize`와 `mcpServerStatus/list`를 호출했다.
두 클라이언트가 19개 도구를 확인했고, 메인 Git 도구의 입력 스키마와 설명을 그대로 반환했다.

## Findings and Follow-up

도구 목록을 무시하는 클라이언트는 여전히 잘못된 요청을 보낼 수 있다.
실제 모델에서의 발생 여부는 [결함 기록](../../bugs/active/resident-git-input-refusals.md)에서 따로 추적한다.

## Test Data and Cleanup

실험에 합성 자료와 격리된 홈을 사용했다. 모델 호출과 운영 데이터 접근 없이 시험했다.

## Conclusion

연산별 안내를 보완했고 실제 거부의 원인을 구분할 수 있다. 과거 두 호출이 어느 규칙에 해당했는지는 미확정이다.
