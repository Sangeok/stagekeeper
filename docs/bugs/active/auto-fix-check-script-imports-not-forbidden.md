---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "2026-12-07"
completed-at: null
found-in: "3cd687ed"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/post-merge-auto-fix-test-scope.md"
  - "docs/ADR/0010-judge-auto-fixes-by-original-tests.md"
primary-area: "ci/post-merge-auto-fix"
observed-environments:
  - "코드 읽기 | .github/actions/post-merge-auto-fix | origin/dev 3cd687ed | 실행으로 재현하지 않음"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 자동 수정이 검사 스크립트가 불러오는 파일은 바꿀 수 있다

## Summary

자동 수정은 검사 스크립트를 바꾸지 못하게 막지만(`CHECK_SCRIPTS`), 그 스크립트가 불러오는 저장소 안
모듈은 막지 않는다. `scripts/lib/shared-module-graph.mjs`와 `scripts/lib/test-database.mjs`를 바꾸면
`verify:shared`, 플러그인 `lib` 생성, 서버 통합 테스트의 검사를 느슨하게 만들 수 있다. 코드에서 확인했고
실행으로 재현하지 않았다.

## Symptom

- Expected: 자동 수정은 검사 스크립트와 검사 설정을 바꿀 수 없다(PR #536, `fix.mjs`의 `CHECK_SCRIPTS`).
- Actual: 목록의 스크립트가 불러오는 모듈은 목록에 없어 패치에 들어갈 수 있다.
- Impact: 그 모듈을 바꾼 패치는 `check.yml`에서 바뀐 검사로 검사된다.
- Severity: medium. 실제로 바꾼 수정은 없고, 사람이 PR을 읽고 병합한다.

## Reproduction

- Preconditions: 없음.
- Steps: `scripts/lib/shared-module-graph.mjs`를 바꾼 패치를 준비된 변경으로 만들어 `forbiddenFiles`에 넣는다.
- Result: 아직 실행하지 않음. 코드상 금지되지 않는다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 금지 목록 | `.github/actions/post-merge-auto-fix/fix.mjs:9-38` | 위 두 모듈이 없다 |
| 불러오는 쪽 | `scripts/checks/verify-shared-boundaries.mjs:6`, `scripts/plugin-lib.mjs:4`, `scripts/test-server-integration.mjs:5` | 목록의 스크립트가 두 모듈을 불러온다 |

## Cause

- Cause: 금지 목록이 파일 단위로 적혀 있고, 그 파일이 불러오는 모듈을 따라가지 않는다.
- Introduced: `CHECK_SCRIPTS`가 들어온 PR #536.
- Why it was missed: 목록을 만들 때 스크립트 본문만 보고 불러오는 모듈은 보지 않았다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 검사 스크립트가 불러오는 모듈은 자동 수정이 바꿀 수 있다 | 위 Evidence | `forbiddenFiles` 단위 테스트 | likely |

## Fix

- Approach: 두 모듈을 `CHECK_SCRIPTS`에 더하고, 목록의 스크립트가 불러오는 저장소 안 비테스트 모듈이 모두
  목록에 있거나 제품 코드인지 검사하는 테스트를 더한다. `plugin/runtime/role-commands.mjs`처럼 제품 코드인
  모듈은 금지하지 않는다.
- Alternatives: 목록 대신 불러오는 모듈을 실행 때 따라가는 안. 판정 코드가 커지고 `readModuleReferences`가 필요하다.
- Affected files: `.github/actions/post-merge-auto-fix/fix.mjs`, `fix.test.mjs`
- Out of scope: 제품 코드의 수정 허용 범위
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 두 모듈을 바꾼 패치가 `refused`가 된다 | 단위 테스트 | Not run yet | 수정 전 |
| 목록 스크립트의 불러오는 모듈이 모두 분류된다 | 단위 테스트 | Not run yet | 수정 전 |

## Resolution

아직 닫지 않음.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정하지 못해 가설과 확인 방법을 남겼다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
