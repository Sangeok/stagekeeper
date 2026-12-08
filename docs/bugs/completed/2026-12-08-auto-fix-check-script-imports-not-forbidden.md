---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "3cd687ed"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md"
  - "docs/ADR/0010-judge-auto-fixes-by-original-tests.md"
primary-area: "ci/post-merge-auto-fix"
observed-environments:
  - "코드 읽기 | .github/actions/post-merge-auto-fix | origin/dev b4efdf0b | 실행으로 재현하지 않음"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/583"
conclusion-summary: "check.yml의 검사를 떠받치는 두 모듈을 금지 경로에 더하고, 검사 스크립트가 import로 닿는 파일을 확인하는 시험을 PR #583에서 더했다."
follow-up: []
---

# 자동 수정이 검사 스크립트가 불러오는 파일은 바꿀 수 있다

## Summary

자동 수정은 검사 스크립트를 바꾸지 못하게 막지만(`CHECK_SCRIPTS`), 그 스크립트가 불러오는 저장소 안
모듈은 막지 않는다. PR #536은 이를 일부러 막지 않았다. 막으면 자동 수정이 고칠 수 있는 범위가 크게
줄기 때문이다. 그러나 그 가운데 `scripts/lib/shared-module-graph.mjs`와 `scripts/lib/test-database.mjs`는
모든 pull request를 판정하는 `check.yml`의 검사를 떠받친다. 이 둘을 바꾼 수정은 자기 PR을 판정할 검사를
느슨하게 만들 수 있다. 코드에서 확인했고 실행으로 재현하지 않았다.

## Symptom

- Expected: 자동 수정은 자기 PR을 판정하는 검사를 바꿀 수 없다(PR #536, `fix.mjs`의 `CHECK_SCRIPTS`).
- Actual: `check.yml`이 실행하는 검사 스크립트가 불러오는 두 모듈은 목록에 없어 패치에 들어갈 수 있다.
- Impact: `shared-module-graph.mjs`는 `npm run check`의 `plugin-lib --check`와 `verify:shared`가 쓰고,
  `test-database.mjs`는 `test:server:integration`이 쓰는 시험 DB 안전장치다. 그 모듈을 바꾼 패치는
  바뀐 검사로 검사된다.
- Severity: medium. 실제로 바꾼 수정은 없고(자동 수정 PR 32개 가운데 0개), 사람이 PR을 읽고 병합한다.

## Reproduction

- Preconditions: 없음.
- Steps: `forbiddenFiles(["scripts/lib/shared-module-graph.mjs"])`를 부른다.
- Result: 수정 전에는 빈 목록이 나온다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 금지 목록 | `.github/actions/post-merge-auto-fix/fix.mjs:12-38` | 위 두 모듈이 없다 |
| 불러오는 쪽 | `scripts/checks/verify-shared-boundaries.mjs`, `scripts/plugin-lib.mjs`, `scripts/test-server-integration.mjs` | 목록의 스크립트가 두 모듈을 불러온다 |
| 의도한 범위 | PR #536 본문, `docs/architecture/verification.md`의 `post-merge-auto-fix` 행 | 검사 스크립트가 import하는 보조 코드와 제품 코드는 고칠 수 있는 범위를 지키려고 막지 않았다 |
| 막지 않는 나머지 | 검사 스크립트가 import하는 비테스트·비제품 파일 20개 | 두 모듈을 뺀 18개는 승격 게이트(client-init-smoke, pipeline-smoke, shared-distribution, agent-eval, template-release)에서만 쓰이고, 13개는 `check.yml`의 스크립트 시험이 검사한다 |

## Cause

- Cause: 금지 목록이 파일 단위로 적혀 있고, `check.yml`을 떠받치는 모듈과 그렇지 않은 모듈을 가르지 않았다.
- Introduced: `CHECK_SCRIPTS`가 들어온 PR #536.
- Why it was missed: 불러오는 모듈을 한꺼번에 막지 않기로 정하면서, 자기 PR을 판정하는 검사의 모듈까지 함께
  열어 두었다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | `check.yml`의 검사 스크립트가 불러오는 두 모듈은 자동 수정이 바꿀 수 있다 | 위 Evidence | `forbiddenFiles` 단위 시험 | confirmed |

## Fix

- Approach: 두 모듈을 `CHECK_SCRIPT_IMPORTS`로 금지 경로에 더한다. `CHECK_SCRIPTS`는 workflow가 직접
  실행하는 파일과 같아야 한다는 시험이 있어 따로 둔다. `check.yml`이 실행하는 검사 스크립트에서 import를
  따라가 닿는 `scripts/`·`tests/` 파일이 테스트 코드(`isTestSource`)이거나 금지 경로인지 보는 시험을 더한다.
- Alternatives:
  - 검사 스크립트가 불러오는 파일 20개를 모두 막는 안. 나머지 18개는 자동 수정 PR을 판정하지 않고,
    13개는 `check.yml`의 스크립트 시험이 검사하며 일부는 프로세스와 시간을 다뤄 간헐 실패를 고칠 때 바꿔야
    할 수 있다. 막으면 PR #536이 지키려던 범위가 준다. 그런 변경에는 `auto-fix:product-code` 라벨이 붙는다.
  - 고치지 않는 안. 두 모듈은 입력이 같으면 결과가 같아 간헐 실패를 고칠 때 바꿀 일이 없으므로, 막아도
    고칠 수 있는 범위가 줄지 않는다.
- Affected files: `.github/actions/post-merge-auto-fix/fix.mjs`, `fix.test.mjs`, `docs/architecture/verification.md`
- Out of scope: 승격 게이트만 쓰는 모듈, 제품 코드의 수정 허용 범위
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 두 모듈이 금지 경로다 | `fix.test.mjs` 단위 시험 | Passed | 로컬 `node --test` |
| `check.yml`의 검사 스크립트가 import로 닿는 파일이 모두 테스트 코드이거나 금지 경로다 | `fix.test.mjs` 단위 시험 | Passed | 로컬 `node --test`. 목록에서 `test-database.mjs`를 빼면 실패함을 확인 |
| `check.yml` | pull request의 `check` | Passed | PR #583 병합(5824e968) |

## Resolution

fixed. PR #583이 dev에 병합됐고 위 완료 기준을 확인했다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확인했다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
