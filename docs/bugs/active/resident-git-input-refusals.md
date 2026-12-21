---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-16"
completed-at: null
found-in: "ce4e0ac0, plugin 0.6.43"
owners: []
related:
  - "docs/architecture/protocol.md"
  - "docs/proposals/completed/2026-12-16-resident-git-input.md"
  - "docs/test-reports/completed/2026-12-16-resident-git-input.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | 신규 설치 전체 리허설 | macOS arm64, Codex CLI 0.167.1 | 메인 루프"
  - "격리 실험 | MCP 도구 조회와 호출 | macOS arm64, Node.js 22.23.3 | 메인 루프"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Git 조회 명세에 맞는 요청도 거부되고 어떤 입력 규칙을 위반했는지 구분할 수 없다

## Summary

`resident_git`의 연산별 필드 조합을 도구 목록이 충분히 제한하지 않는다.
메인 루프가 어떤 조건으로 입력을 거부했는지도 기존 로컬 기록에서 구별되지 않는다.
실제 두 요청에서 어떤 필드를 잘못 전달했는지는 확인하지 못했다.

## Symptom

- 모델은 도구 목록에서 요청을 구성할 때 파일 수와 참조값 허용 조건을 알 수 있어야 한다.
- 예를 들어 두 파일을 지정한 `show`가 입력 스키마에는 맞지만 실행기에서
  `-32602`와 `Invalid scoped Git parameters.`로 시작하는 공통 오류를 받는다.
- 전용 실행 49489533392는 인수와 문서 감사까지 완료했지만 두 건의 거부로 검토 표시가 남았다.
  조회가 중단된 이유를 기존 기록만으로 세분할 수 없어 영향을 medium으로 판정했다.

## Reproduction

1. 0.6.43 설치본의 메인 브리지와 유효한 작업 항목을 준비한다.
2. `tools/list`에서 받은 입력 스키마로 같은 키의 `head`에 `ref`를 넣은 요청과
   `show`에 허용된 두 파일을 넣은 요청을 각각 검사한다.
3. 두 요청 모두 스키마 검사를 통과하지만 `tools/call`에서 같은 코드와 같은 메시지를 받는다.
   같은 연결에서 각 요청을 올바르게 다시 구성하면 조회할 수 있다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 신규 설치 전체 실행 | 49489533392, 메인 루프 1·2주기 | Git 조회 16회 중 2번째와 7번째가 거부됐다. 다른 14회는 정상 응답했다. |
| 변경 전 격리 대조 | 0.6.43, ce4e0ac0 | 합성 Git과 로컬 HTTP에서 61조건을 두 번 대조했다. 같은 거부를 낸 20조건 중 7조건이 스키마에 맞았다. |
| 입력 정의와 판정 | [도구 목록](../../../plugin/runtime/codex-main-loop-tools.mjs), [Git 조회](../../../plugin/runtime/role-git.mjs) | 연산별 필수 필드, 경로 수와 참조 제한의 차이를 확인했다. |

## Cause

`ae6e7d6c`부터 메인 조회의 공통 스키마는 키와 연산을 필수로 두고 나머지 제약을 실행 단계에서 판정했다.
기존 시험은 잘못된 요청의 거부와 후속 호출 허용을 확인했지만 도구 목록이 같은 요청을 사전에 구별하는지와
거부 기록이 원래 판정 조건을 보여 주는지를 함께 확인하지 않았다.

확인된 결함은 명세와 실행기 사이의 차이 및 원인 구분의 부재다. 당시 인자는 남지 않아
이 차이가 두 요청을 유발했는지는 확인할 수 없다. 해당 메시지는 파일 선택과 Git 실행 전에 발생한다.

## Fix

[수정 명세](../../proposals/completed/2026-12-16-resident-git-input.md)에 따라 메인 도구의 연산별 제약을 명시하고
기존 [메인 브리지](../../../plugin/runtime/codex-main-loop.mjs) 거부에 최초 입력 오류만 분류한다.
권한 확대, 자동 교정, 요청 원문 수집과 검토 표시 제거는 제외한다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 잘못된 일곱 조합의 사전 차단 | 도구 목록의 JSON Schema 검증 | 일곱 조합 모두 제외 | [T1](../../test-reports/completed/2026-12-16-resident-git-input.md#test-matrix) |
| 실행 동작과 개인정보 보호 | 61조건에서 코드·후속 호출·기록 비교 | 기존 판정 유지, 해당 20건만 분류 | [T2–T4](../../test-reports/completed/2026-12-16-resident-git-input.md#test-matrix) |
| 실제 모델의 호출 결과 | 전용 Mac 전체 리허설 | 미실행 | 다음 승인된 검증 |

## Resolution

아직 닫지 않음. 최초 거부 조건이 기록되지 않은 과거 실행의 원래 인자는 복원할 수 없다.

## Review Checklist

- [x] 기대 동작과 관측 결과를 구분했다.
- [x] 재현한 명세 차이와 실제 두 요청의 불확실성을 분리했다.
- [x] 사용자 정보와 비공개 모델 원문을 제외했다.
- [x] 변경 후 로컬 검증과 남은 실제 모델 검증을 구분했다.
