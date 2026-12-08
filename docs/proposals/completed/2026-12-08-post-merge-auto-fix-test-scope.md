---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-07"
approved-by: "user:Sangeok"
approved-at: "2026-12-07"
approval-scope: "구현 착수(Proposal 1~10절). 실제 모델 연습과 구현 PR 병합은 따로 승인"
completed-at: "2026-12-08"
verification-summary: "보완1~4를 PR #584·#587·#590·#591·#592·#595·#596으로 구현했고, 단위 시험과 #430의 연습 실행 4건(모델 없음 3, opus 1)으로 확인했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/investigations/completed/2026-12-08-post-merge-auto-fix-test-weakening-investigation.md"
  - "docs/bugs/completed/2026-12-08-auto-fix-revert-refused-as-tests-dropped.md"
  - "docs/bugs/completed/2026-12-08-auto-fix-check-script-imports-not-forbidden.md"
  - "docs/ADR/0010-judge-auto-fixes-by-original-tests.md"
  - "docs/proposals/active/post-merge-auto-fix-trust.md"
  - "docs/proposals/active/post-merge-auto-fix.md"
---

# 자동 수정을 원래 테스트로 판정한다

## Summary

병합 후 실패를 고치는 자동 수정에서, 측정 범위 밖의 테스트 파일과 테스트 보조 코드의 변경을
원래 상태로 되돌리고 원래 테스트로 판정한다. 같은 실패 로그에 나온 테스트 파일은 범위 안에
두고 측정 파일과 같은 이름 대조를 한다. 되돌린 테스트가 수정 때문에 더 자주 실패하면 같은
에이전트 대화로 돌려보내고, 끝까지 남으면 증거를 붙여 PR 없이 기록한다. 제품 코드까지 바꾼
수정은 측정 파일을 원래 버전으로 한 번 더 측정하고, 바뀐 제품 파일을 쓰는 원래 테스트도 수정
전후로 돌린다. 단언이 있던 테스트가 단언 0개가 되면 같은 대화로 돌려보낸다. 테스트 보조 코드도 테스트 코드로
세고, 테스트 코드 변경이 남은 PR에는 모두 리뷰어 안내를 붙인다. 결정의 근거는
`docs/investigations/completed/2026-12-08-post-merge-auto-fix-test-weakening-investigation.md`의 보완1~4에 있다.

## Goal

- 측정하지 않은 테스트 코드를 약하게 만든 수정이 자동 수정 PR로 열리지 않게 한다.
- 필요했던 변경인지를 사람이나 기계가 추측하지 않고, 원래 테스트의 실행 결과로 정한다.
- 같은 실패 로그에 나온 파일을 함께 고치는 정당한 수정은 지금처럼 허용한다.
- 제품 코드를 바꾼 수정이 측정 파일을 느슨하게 만들어 통과하거나, 다른 테스트에 새 간헐 실패를
  만든 채 PR로 열리지 않게 한다.
- 테스트 본문의 단언을 모두 지운 수정이 PR로 열리지 않게 한다.
- 테스트 코드 변경이 남은 PR은 모두 리뷰어에게 약화를 확인하라는 안내를 받는다.
- 작업 유형: 동작 변경(측정 범위, 에이전트 루프, 판정, 지시문, 기록)

## Proposal Size

`proposal-size`: standard

선택 근거:

- `fix.mjs`, `fix.test.mjs`, `prompt.md`, 워크플로, 아키텍처 테스트, 문서까지 5개 이상 파일이
  바뀐다.
- 자동 수정의 판정(PR을 열지 말지)이 바뀐다.

## Current State

근거와 위치는 조사 문서의 Known Facts에 있다. 요약:

- 측정과 이름 대조는 실패 로그에서 가장 많이 실패한 테스트 파일 하나에만 한다
  (`fix.mjs:299-318`, `fix.mjs:439`, `fix.mjs:565`).
- 다른 테스트 파일이 바뀌면 PR 본문에 이름만 적고 PR을 연다(`fix.mjs:694`, `fix.mjs:1375`).
- 테스트 보조 코드는 제품 코드로 분류된다(`fix.mjs:96`, `fix.mjs:122`).
- 에이전트 루프는 측정 파일 하나의 결과만 돌려보낸다(`fix.mjs:448-485`).
- 지시문은 측정 파일 하나만 알리고 같은 로그의 다른 파일 목록은 비운다(`fix.mjs:1264`).
- 수정 후 측정은 측정 파일 수정까지 포함한 패치 전체를 적용한 상태에서 돈다(`fix.mjs:935`).
- PR 전 전체 검사는 실패한 워크플로 하나뿐이고(`post-merge-auto-fix.yml:666-680`), PR의
  `check.yml`은 각 테스트를 한 번만 돌린다.

## Scope

포함 범위:

- `.github/actions/post-merge-auto-fix/`의 범위 계산, 되돌리기, 측정, 루프, 판정, PR 본문, 기록
- 에이전트 지시문 `prompt.md`
- 테스트 코드 판정(`isTestSource`)의 사용과 그 판정을 지키는 아키텍처 테스트
- revert 예외(`docs/bugs/completed/2026-12-08-auto-fix-revert-refused-as-tests-dropped.md`)
- 제품 코드를 바꾼 수정의 원래 측정 파일 재측정과 관련 원래 테스트 실행(보완4)
- 단언이 있던 테스트가 단언 0개가 되는 수정의 차단(보완2)
- 테스트 코드 정의의 통일과 리뷰어 안내 조건(보완3)

제외 범위:

- 사람이 만드는 PR과 사용자 세션의 PR
- 단언 일부 삭제, 같은 줄 완화, 재는 구간 변경의 탐지(보완2에서 넓히지 않기로 했다)
- 기한과 반복 횟수 증가의 표시(보완3에서 만들지 않기로 했다)

## Proposal

### 1. 범위

| 대상 | 처리 |
| --- | --- |
| 정식 측정 파일 | 지금 그대로. 수정 전후 측정, 이름 대조 |
| 같은 실패 로그에 나온 다른 테스트 파일(`otherFiles`) | 수정 허용. 이름 대조, 실패 비율이 늘지 않아야 함 |
| 위 파일들이 import하는 테스트 보조 코드 | 수정 허용. 그 보조 코드를 쓰는 다른 테스트 파일은 이름 대조 |
| 그 밖의 테스트 파일과 테스트 보조 코드 | 원래 상태로 되돌림. 새로 추가한 테스트 파일도 버림 |

- PR을 열지 말지는 지금처럼 정식 측정 파일의 판정으로 정한다. 위 표의 검사는 막는 조건만 더한다.
- 테스트 코드는 저장소의 공통 판정 `isTestSource`(`scripts/lib/shared-module-graph.mjs:13`)로 정한다.
  `.test.` 파일, `tests/`, 경로 안의 `testing/`·`__tests__/`·`fixtures/`, rehearse 스크립트가 여기에 든다.
  `verify:shared`, `plugin-lib`, rehearsal 경계 테스트가 이미 이 판정을 쓴다. 처음 계획한 명시 목록
  (`tests/`, `scripts/lib/testing/`, `scripts/pr/testing/`, `scripts/pr/process-usage/testing/`)은 모두 여기에
  들고, 목록이 빠뜨린 `src/fsd/shared/lib/testing/`(테스트 파일만 import한다)도 든다. rehearse 스크립트도
  테스트 코드가 되어 범위 밖이면 되돌린다. 게이트에 쓰는 것 일부는 이미 수정 금지 경로이고, 금지 판정이
  먼저다. rehearse 스크립트만 바꾼 수정은 `testOnly`가 되어 제품 코드 라벨이 붙지 않는다. 게이트
  하네스는 제품 동작을 바꾸지 않으므로 맞는 분류로 본다.
- 한 방향을 지킨다. `isTestSource`인 파일은 테스트 코드에서만 import된다. 이 검사는 이미 `verify:shared`의
  `production/test-import` 규칙이 `src`, `packages`, `plugin/bin`, `plugin/runtime`, `scripts`, `tests`에 대해 한다
  (`scripts/checks/verify-shared-boundaries.mjs`, 시험은 `verify-shared-boundaries.test.mjs`). 새 아키텍처 테스트는 더하지 않는다.
- 반대 방향("테스트 코드에서만 import되는 비테스트 파일은 모두 `isTestSource`")은 검사하지 않는다. 지금
  코드에서 `scripts/rehearsals/support/`, `scripts/rehearsals/client-init/`, `scripts/rehearsals/shared-foreground-*.mjs`,
  `scripts/rehearsals/client-ci-contract.mjs` 등이 여기에 걸려 예외 목록이 커진다. 이런 파일은 자동 수정에서
  제품 코드로 세어 라벨과 4-A·4-B가 붙는 쪽으로 틀린다. 이 파일을 고쳐 테스트를 느슨하게 하는 길은 남고,
  조사 문서에 남긴다.
- 삭제됐거나 이름이 바뀐 테스트 코드는 원래 경로에 원래 내용으로 복원한다.

### 2. 되돌린 테스트의 판정

되돌린 테스트 파일을 수정 전과 후에 돌린다. 수정 전 결과는 한 번만 재고 회차마다 재사용한다.

| 수정 전 → 수정 후 | 판정 | 처리 |
| --- | --- | --- |
| 둘 다 통과 | 버린 변경은 필요 없었음 | 에이전트에게 알림 |
| 실패 비율이 늘지 않음 | 원래부터 있던 무관한 실패 | 막지 않음. PR 본문과 이슈에 기록 |
| 실패 비율이 분명히 늘어남 | 수정이 동작을 바꿈 | 루프로 돌려보냄 |
| skip되거나 실행되지 않음 | 판정 불가 | "실행되지 않음"으로 기록 |

"분명히 늘어남"은 측정 파일의 판정(`judge`, `CLEARLY_FEWER`)과 같은 기준을 반대 방향으로 쓴다.

### 3. 에이전트 루프

- 확인 단계(`checkChange`)에서 범위 밖 테스트 코드를 되돌린 뒤 측정 파일, 같은 로그의 다른
  파일, 되돌린 테스트, 바뀐 공유 보조 코드를 쓰는 테스트를 돌린다.
- 메시지(`feedbackText`)에 되돌린 파일, 되돌린 이유(측정 범위 밖 테스트 코드), 판정 결과를
  적는다. 실패 비율이 늘었으면 "이 테스트를 바꾸지 않고 고쳐라"를 붙인다.
- 다음 회차 조건(`needsAnotherRound`)에 범위 밖 판정의 "실패 비율이 늘어남"과 이름 대조
  실패를 더한다. 최대 회차는 3 그대로다.
- 마지막 회차 뒤에도 실패 비율이 늘어난 테스트가 있으면 새 판정으로 PR을 열지 않는다. 이슈
  기록에 "이 수정이 `<테스트>`의 기대 동작을 바꾼다"와 수정 전후 횟수, 실패 출력을 남긴다.
- `change` 단계에서 최종 패치를 한 번 더 걸러 범위 밖 변경이 PR에 들어가지 않게 한다.

### 4. 지시문과 기록

- `prompt.md`에 수정해도 되는 테스트 파일과 보조 코드, 그리고 "그 밖의 테스트 코드
  변경은 측정 전에 버려진다"를 적는다. 루프 메시지에도 같은 목록을 적는다.
- 버린 파일 목록을 PR 본문, 이슈 기록, 루프 메시지에 남긴다.

### 5. revert 예외

패치가 첫 실패 커밋의 revert 결과(병합 커밋은 `first^1` 기준)와 같으면 되돌리기와
`tests-dropped`를 적용하지 않는다. 비교 방법(문서처럼 테스트와 무관한 파일이 섞인 경우)은
구현에서 정하고 버그 문서에 남긴다.

### 6. 측정 파일을 원래 버전으로 재측정 (보완4의 4-A)

제품 코드까지 바꾼 수정에만 적용한다.

- 수정 후 측정에 더해, 패치의 테스트 코드 변경(측정 파일, 같은 로그의 테스트 파일, 보조 코드)을 모두
  원래 상태로 되돌리고 제품 코드 수정만 둔 채 측정 파일과 같은 로그의 테스트 파일을 1절과 같은 방식으로
  측정한다. 측정 파일만 되돌리면 에이전트가 고친 보조 코드 위에서 판정하게 되기 때문이다.
- 측정 파일이 판정 기준을 통과하고, 같은 로그의 테스트 파일마다 실패 비율이 패치 전체를 적용했을 때보다
  높지 않으면 테스트 코드 수정을 버리고 제품 코드 수정만 PR에 올린다. 측정 파일 하나로만 정하면 같은 로그
  파일에 필요했던 수정을 버려 병합 뒤 같은 잡이 다시 실패할 수 있다(조사 문서 H2).
  버린 사실은 4절의 기록에 남긴다.
- 원래 테스트 코드로는 통과하지 못하면 PR 본문에 "테스트 수정이 판정을 바꿨다"와 원래 측정 파일의
  결과를 적는다. PR은 막지 않는다.
- 테스트 코드 수정에 테스트 자체의 불안정을 고친 정당한 부분이 섞였는데 원래 테스트 코드가 우연히
  기준을 통과하는 경우를 구현 전에 따진다.

### 7. 바뀐 제품 코드를 쓰는 원래 테스트 (보완4의 4-B)

제품 코드까지 바꾼 수정에만 적용한다.

- 바뀐 제품 파일을 import하는 테스트 파일을 찾는다. `scripts/lib/shared-module-graph.mjs`의
  `readModuleReferences`로 정적 import, 문자열 경로의 동적 `import()`, `require`를 읽어 거꾸로
  따라간다. 간접 import까지 따라갈지는 측정 시간 예산을 보고 정한다.
- 1절의 범위 안 파일과 되돌린 테스트는 이미 돌리므로 빼고, 나머지를 원래 상태 그대로 수정
  전후에 돌린다. 실행 횟수는 "나빠지지 않음"을 볼 만큼만 잡는다.
- 판정과 루프는 2절과 3절을 그대로 쓴다. 실패 비율이 늘면 같은 대화로 돌려보내고, 마지막 회차
  뒤에도 남으면 PR을 열지 않고 증거를 기록한다.
- 측정 실행기(`node --test`)로 돌릴 수 없는 테스트와 시간 예산을 넘는 테스트는 "실행되지 않음"으로
  기록하고 PR의 `check.yml`에 맡긴다.

### 8. 단언이 있던 테스트가 단언 0개가 되면 막음 (보완2)

모든 수정에 적용한다.

- 범위 안에서 바뀐 테스트 파일을 수정 전후로 TypeScript 파서로 읽고, 이름이 같은 테스트의 단언 수를
  비교한다. 수정 전 1개 이상이던 테스트가 수정 후 0개면 걸린다.
- 단언은 `assert`·`assert.*`·`t.assert.*`·`expect(...)` 호출과, 같은 파일에 정의되어 그런 호출을
  포함하는 함수의 호출이다. 인자가 모두 리터럴인 단언은 세지 않는다.
- 걸리면 3절의 루프로 같은 대화에 "`<테스트>`의 단언이 모두 사라졌다. 이 테스트가 검사하던 것을
  유지한 채 고쳐라"를 돌려보낸다. 마지막 회차 뒤에도 남으면 PR을 열지 않고 이슈에 테스트 이름과 회차별
  수정을 남긴다. 다음 시도 결정은 지금의 `testsDropped`와 같이 사람에게 넘긴다.
- 단언 일부 삭제, 같은 줄 완화, 재는 구간 변경은 판정하지도 표시하지도 않는다. 이유는 조사 문서
  보완2의 "넓히지 않기로 한 것"에 있다.

### 9. 테스트 코드의 정의와 리뷰어 안내 (보완3)

- 1절의 `isTestSource`를 테스트 코드의 정의로 아래에 모두 쓴다.
  - `changeStats`의 `productFiles`와 `testOnly`, 그리고 이를 따르는 `auto-fix:product-code` 라벨
  - 6절과 7절의 "제품 코드까지 바꾼 수정" 조건
  - `judge`의 재현을 건너뛴 실행 판정(`kind === "skipped" && testOnly`). 보조 코드만 바꾼 수정도 PR을
    열 수 있게 되는 동작 변경이다.
- PR 본문의 리뷰어 안내("emptied test bodies, weaker assertions and longer deadlines")는 최종 패치에 테스트
  코드 변경이 남아 있으면 붙인다. 지금은 `testOnly`일 때만 붙는다. 문구는 테스트만 바꿨다는 전제를
  빼고 맞춘다.
- `isSafeTestPath`는 바꾸지 않는다.
- 기한·반복 횟수 증가를 찾아 표시하는 장치는 만들지 않는다. 이유는 조사 문서 보완3에 있다.

### 10. 판정 코드의 출처

- 판정에 쓰는 코드는 에이전트의 패치가 바꿀 수 있는 작업 트리에서 불러오지 않는다. `fix.mjs`는 Node 내장
  모듈만 쓰고, 잡마다 워크플로를 실행한 ref의 `.github/actions` 일부만 sparse checkout해서 실행된다(도구
  checkout에는 `ref`가 없다). 패치는 기준 커밋 위에 적용되므로 도구와 작업 트리는 다른 커밋일 수 있다. `.auto-fix-tools`에서
  도는 잡은 reproduce, fix, measure, branch이고(`post-merge-auto-fix.yml:191-196`, `:545`, `:617`), 나머지 잡은
  루트에 `.github/actions/post-merge-auto-fix`만 받는다(`:105`, `:251`, `:485`, `:701`, `:798`).
  `npm ci`는 reproduce, fix, measure에만 있다(`:213`, `:318`, `:560`).
- 그래서 테스트 코드 판정은 `isTestSource`를 불러오지 않고 같은 규칙을 `fix.mjs`에 둔다. 단위 테스트가
  저장소의 추적 파일 전부에 대해 두 판정이 같은 답을 내는지 검사한다. 이렇게 하면 `decide`(branch 잡),
  `change` 단계의 거르기(change 잡), PR 본문과 라벨(pull-request 잡)이 추가 파일 없이 같은 정의를 쓴다.
- TypeScript 파서가 필요한 분석(8절의 단언 수, 7절의 관련 테스트 찾기)은 `npm ci`가 있는 잡에서만 한다.
  `scripts/lib/shared-module-graph.mjs`를 `.auto-fix-tools` sparse checkout에 더해 그 사본을 불러오고,
  `typescript`는 기준 커밋의 lockfile로 설치한 `node_modules`에서 찾는다. 패치는 `package.json`과
  `package-lock.json`을 바꿀 수 없다(수정 금지 경로). 도구 사본과 `typescript`의 커밋이 다를 수 있으므로,
  파서가 실패하면 그 분석은 "실행되지 않음"으로 기록하고 통과로 보지 않는다. fix 잡의 결과는 루프 피드백에만 쓰고, PR을 열지에
  쓰는 결과는 measure 잡이 측정 결과와 함께 남긴다.
- PR을 열지는 에이전트가 없는 branch 잡의 `decide`(`post-merge-auto-fix.yml:638`, `fix.mjs:1351-1356`)가
  measure 잡의 결과로 정한다. 에이전트는 `Bash`로 러너의 파일을 바꿀 수 있으므로 fix 잡의 `check` 단계
  결과를 판정으로 쓰지 않는다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `.github/actions/post-merge-auto-fix/fix.mjs` | update | 테스트 코드 정의 통일, 리뷰어 안내 조건, 단언 0개 비교, 범위 계산, 되돌리기, 여러 파일 측정, 판정, 루프 메시지, PR 본문, 기록 | medium: 판정이 바뀌므로 PR이 열리는 경우가 줄 수 있다 |
| `.github/actions/post-merge-auto-fix/fix.test.mjs` | update | 위 동작의 단위 테스트 | low |
| `.github/actions/post-merge-auto-fix/prompt.md` | update | 범위 목록과 버려짐 안내 | low |
| `.github/workflows/post-merge-auto-fix.yml` | update | 범위와 측정 대상 전달, `change` 단계 거르기 | medium: 수정 금지 경로라 자동 수정은 못 바꾸고 사람의 PR로만 바뀐다 |
| `.github/workflows/post-merge-auto-fix.yml`의 도구 checkout | update | fix·measure 잡의 `.auto-fix-tools` sparse checkout에 `scripts/lib/shared-module-graph.mjs` 추가, measure 결과에 단언 수와 관련 테스트 판정 추가 | low |
| `scripts/lib/shared-module-graph.mjs` | update 또는 keep | 관련 테스트 찾기에 `readModuleReferences`를 쓴다. 범위를 넓히는 함수가 필요하면 더한다 | low: 지금 쓰는 곳은 `packages/shared` 경계 검사 |
| `scripts/checks/` 아래 아키텍처 테스트 | add | `isTestSource` 양방향 검사 | low |
| `docs/architecture/verification.md` | update | 자동 수정 동작 설명이 있으면 갱신 | low |
| `docs/handbook/ci/post-merge-auto-fix/` | update | 테스트 약화 페이지 | low |

## Safety Analysis

- 판정은 막는 쪽으로만 바뀐다. 범위 밖 변경을 버리면 정당한 수정이 실패할 수는 있어도 약화된
  수정이 새로 통과하지는 않는다.
- 같은 로그의 다른 파일을 범위 안에 두므로, 지금 열리는 정당한 다중 파일 수정은 계속 열린다.
- 측정 시간이 늘어난다. 추가 파일은 "나빠지지 않음"만 확인하므로 실행 횟수를 적게 잡고, 기존
  측정 시간 예산 안에서 정한다.
- 6절과 7절은 제품 코드를 바꾼 수정에만 돈다. 관찰된 에이전트 수정은 모두 테스트만 바꿨다.

확인한 항목:

- [x] 테스트와 스크립트 참조(처음 계획한 네 경로 기준): 그 경로의 파일을 참조하는 비테스트 파일 0건,
  보조 코드끼리의 import 0건(조사 문서)
- [x] 수정 금지 경로와의 관계: `package.json`, `.github/` 등은 이미 막혀 있다
- [ ] 런타임 side effect: 되돌리기가 작업 트리를 바꾸므로 에이전트가 같은 파일을 반복해서 고치는지
  연습 실행으로 확인한다

## Approval

승인 메모:

- 2026-12-07 대화에서 설계(이 문서의 Proposal 1~5절, 이어서 6~10절)를 확정했다. 구현 착수, 실제 모델 연습, 구현 PR
  병합은 각각 따로 승인받는다.
- 2026-12-07 구현 착수를 승인받았다. 구현은 PR 여러 개로 나눈다. 1단계는 9절(테스트 코드 정의와 리뷰어 안내)이다.
- 2단계는 1절의 범위와 되돌리기, 4절의 지시문과 기록이다. 범위의 보조 코드는 TypeScript 파서 없이 상대 경로
  import 문자열로 찾는다(`fix.mjs`는 `npm ci` 없는 `change` 잡에서도 돌기 때문이다). 찾지 못한 보조 코드는 되돌려지는
  쪽으로 틀린다. 2절의 되돌린 테스트 판정과 그 결과를 쓰는 3절의 회차 조건은 3단계에서 한다.
- 3단계에서 정한 값과 달라진 점:
  - 수정 전후 비교는 측정 잡에서만 한다. 다른 시험 파일은 부하 없이 10번씩 번갈아 돌리고, 12개까지만 돈다.
    판정 기준은 측정 파일의 `CLEARLY_FEWER`(5%)를 반대 방향으로 쓴다.
  - fix 잡의 확인은 수정 전 결과를 재지 않는다. 작업 트리를 기준 상태로 바꿨다 되돌리는 일이 에이전트의 작업 트리를
    건드리기 때문이다. 대신 고친 코드로 3번씩 돌려 매번 실패한 파일만 돌려보낸다. 원래부터 가끔 실패하는 파일 때문에
    회차를 쓰지 않게 하려는 것이고, 판정은 측정 잡이 한다.
  - 같은 로그의 다른 파일과 바뀐 보조 코드를 쓰는 파일의 이름 대조도 같은 실행으로 한다(1절 표).
  - 마지막 판정 `breaks-other-tests`는 새 종료 상태 `breaksOtherTests`로 기록되고, 실패 기록 쪽의 다음 시도 결정은
    지금의 `testsDropped`처럼 사람에게 넘어간다(`record.mjs`의 `fixDecision`은 `stillFailing`만 이어 간다).
- 5단계(8절)에서 정한 값:
  - 단언 수는 측정 잡이 패치를 적용하기 전에 저장소의 `typescript`를 불러 센다. fix 잡의 확인도 같은 방법으로 세지만
    에이전트가 `node_modules`를 바꿀 수 있으므로 돌려보내는 데만 쓰고, 판정은 측정 잡의 결과로 한다.
  - 테스트 이름은 `describe`/`suite` 이름을 ` > `로 이은 것이고, 같은 이름이 또 나오면 ` #2`처럼 번호를 붙인다.
    이름이 문자열 리터럴이 아닌 테스트와 파싱되지 않는 파일은 세지 않는다.
  - 단언은 `assert`로 시작하거나 두 번째가 `assert`인 호출(`t.assert.ok`)과 `expect(...)`이고, 같은 파일의 함수는
    이름으로 불리는 경우만 따라간다. revert 예외(5절)에 든 파일은 세지 않는다.
  - 마지막 판정은 `assertions-removed`, 종료 상태는 `assertionsRemoved`이며 다음 시도는 사람에게 넘어간다.
    `not-measured`와 `tests-dropped`가 먼저다.
- 6단계(7절, 4-B)에서 정한 값:
  - import는 `readModuleReferences` 대신 1절의 정규식 읽기를 `tsconfig.json`의 경로 별칭(`@/` 등)까지 넓혀 읽는다.
    같은 문자열 경로의 정적 import, 동적 `import()`, `require`를 잡고, 대상 파일을 고르는 측정 잡에서 TypeScript 없이
    돈다. 간접 import는 따라가지 않는다.
  - 찾은 파일은 2절의 다른 시험 파일 목록 끝(같은 로그 파일, 되돌린 테스트, 보조 코드를 쓰는 테스트 다음)에 붙고,
    같은 12개 한도와 판정·루프를 쓴다. 한도를 넘는 파일은 "not run"으로 PR 본문과 기록에 남기고 `check.yml`에 맡긴다.
- 7단계(6절, 4-A)에서 정한 값:
  - 측정 잡은 측정 파일, 다른 시험 파일 다음 마지막 순서로, 패치에서 테스트 코드 파일(revert 예외 파일과 금지 경로
    제외)을 뺀 패치만 적용해 측정 파일과 같은 로그의 테스트 파일을 다시 돈다. 측정 파일은 수정 뒤 측정과 같은 횟수,
    같은 로그 파일은 10번씩이다. 시간은 측정 파일 60%, 다른 시험 파일 85%까지, 나머지를 이 단계가 쓴다.
  - 테스트 수정을 버리는 조건: 수정 전 결과와 비교한 판정이 패치 전체의 판정보다 낮지 않고(`verified` > `under-verified`
    > `failures-remain`), 같은 로그 파일마다 실패 비율이 패치 전체보다 높지 않을 때. 그러면 `decide`가 테스트 코드를
    뺀 패치를 `pushed.patch`로 쓰고 브랜치는 그것을 올린다.
  - 구현 전에 따지기로 한 경우(정당한 불안정 수정이 섞였는데 원래 테스트가 우연히 통과): 제품 코드만으로도 측정 파일과
    같은 기준(5%)을 넘어야 하므로 우연히 통과할 확률은 그 기준 안이다. 버려진 테스트 수정이 실제로 필요했다면 그 테스트가
    병합 뒤 다시 실패해 새 실패 기록이 생기고, 다음 시도가 그 사실을 본다. 버린 파일과 결과는 PR 본문과 기록에 남는다.
  - 원래 테스트 코드로 통과하지 못하거나 같은 로그 파일이 더 자주 실패하면 PR 본문에 "The edits to test code changed the
    verdict"와 결과를 적고, PR은 막지 않는다.

## Execution Plan

1. revert 예외부터 테스트로 재현한다(버그 문서의 확인 항목).
2. 범위 계산, `fix.mjs`의 테스트 코드 판정과 `isTestSource` 일치 테스트, 아키텍처 테스트를 추가한다.
3. 되돌리기(삭제·이름 변경 포함)와 여러 파일 측정, 판정을 추가한다.
4. 루프 메시지, 다음 회차 조건, 마지막 판정, 지시문, PR 본문과 기록을 바꾼다.
5. 원래 측정 파일 재측정(6절)과 관련 원래 테스트 실행(7절)을 추가한다.
6. 단언 0개 비교(8절)를 추가한다. 테스트 코드 정의와 리뷰어 안내 조건(9절)은 2단계의 테스트 코드 판정과
   함께 바꾼다.
7. 준비된 변경(`prepared/`)으로 범위 밖 테스트를 바꾼 수정과 제품 코드를 바꾼 수정을 만들어
   연습 실행한다.
8. 핸드북과 `docs/architecture/verification.md`를 갱신한다.

## Verification Plan

실행할 검증:

```bash
node --test .github/actions/post-merge-auto-fix/fix.test.mjs
npm run test:architecture
npm run lint
npm run verify:fsd
npm run verify:server
npm run verify:shared
```

검증 기준:

- 단위 테스트가 다음을 다룬다: 범위 표의 네 경우, 삭제와 이름 변경 복원, 판정 표의 네 경우,
  루프 메시지 내용, 마지막 판정, revert 예외, 새로 추가한 테스트 파일 버림, 원래 측정 파일
  재측정의 두 결과(통과하면 측정 파일 수정을 버림, 실패하면 표시), 관련 테스트 찾기(정적·동적
  import, `require`), 관련 테스트의 실패 비율 증가 시 돌려보냄, 단언 0개 판정(직접 단언, 같은 파일 보조 함수,
  리터럴 인자 단언, 원래부터 단언 없는 테스트는 제외)과 돌려보냄, 보조 코드만 바꾼 수정의
  `testOnly`·라벨·4-A·4-B 조건·재현을 건너뛴 실행 판정, 제품 코드와 테스트를 함께 바꾼 수정과 보조
  코드만 바꾼 수정에 붙는 리뷰어 안내.
- `fix.mjs`의 테스트 코드 판정이 추적 파일 전부에서 `isTestSource`와 같다.
- 아키텍처 테스트가 `isTestSource` 파일을 테스트 코드가 아닌 파일이 import한 경우에 실패한다.
- 연습 실행에서 범위 밖 테스트 변경이 버려지고 기록에 남는다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (9절) | 1단계 PR #584: 테스트 코드 정의 통일, 리뷰어 안내 조건 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (1절, 3절 되돌리기, 4절) | 2단계 PR #587: 범위 계산, 범위 밖 테스트 코드 되돌리기, 지시문·피드백·PR 본문·기록 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (1절 이름 대조, 2절, 3절 회차 조건) | 3단계 PR #590: 다른 시험 파일의 수정 전후 판정, 회차 조건, 마지막 판정 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (5절) | 4단계 PR #591: revert 예외. 비교 방법은 버그 문서 `auto-fix-revert-refused-as-tests-dropped.md`의 Fix에 적었다 |
| 연습 실행 47959705934 (`pr-path`, ubuntu) | Passed | 3/3 → 0/3 verified, 테스트만 바꾼 변경이라 4-A 재측정 없음 |
| 연습 실행 47962220932 (`product-path`, ubuntu, 기준 `ff66268d`) | Passed | 3/3 → 0/3 verified. 4-B 다른 파일 0/10 → 0/10, 4-A 테스트 수정을 빼도 0/3이라 PR에서 뺌 |
| 연습 실행 47961438167 (`harness-watch-final`, macos-15-intel, 기준 `d3ea655b`) | Passed(동작) | 14/60 → 2/60 still-failing, 이름 대조 43개. 최신 dev에는 이 변경이 적용되지 않아(47959689495) 적용되는 마지막 커밋에서 돌림 |
| 연습 실행 47965467738 (opus 에이전트, macos-15-intel, 기준 `d3ea655b`) | Passed(동작) | 24/60 → 15/60 still-failing, 0.63 USD. 보조 함수 기한만 바꿈, 단언 변경 없음, revert 안내 기록됨 |
| 준비된 변경 `product-path` | 추가 | 연습 실행용. 기준 커밋 태그 `auto-fix-practice/product-path-base`(dev 위에 실패하는 테스트를 더한 커밋, 병합하지 않음)에 `commit` 입력으로 적용해 6·7절 경로를 모델 없이 돈다 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (6절) | 7단계 PR #596: 4-A. 테스트 수정을 뺀 제품 코드만으로 다시 재고, 통과하면 테스트 수정을 PR에서 뺀다 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (7절) | 6단계 PR #595: 4-B. 바뀐 제품 파일을 import하는 테스트 파일을 다른 시험 파일 목록 끝에 더한다 |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | Passed (8절) | 5단계 PR #592: 단언 0개 차단. 저장소의 테스트 파일 372개(테스트 2426개)를 파싱 오류 없이 읽었고, 지금 단언 0개로 세는 테스트는 4개다(다른 파일의 도우미로만 검사한다) |

## Risks and Rollback

잔여 리스크:

- 파일로 읽는 테스트 데이터는 측정 파일이 쓰는 것으로 인식되지 않아 되돌려질 수 있다. 정당한
  수정이 실패하는 쪽이다. 문제가 되면 그 디렉터리를 `isTestSource`의 규칙 또는 아키텍처 테스트의 예외로 다룬다.
- 공유 보조 코드를 통한 단언 완화는 잡지 못한다(보완2·3).
- 관련 테스트는 적게 돌리므로 실패율 1%쯤의 새 간헐 실패는 놓칠 수 있다.
- `tsx`나 DB가 필요한 관련 테스트는 돌리지 못해 `check.yml`의 한 번 실행에 맡긴다.

롤백 방법:

- 구현 PR을 revert한다. 상태 저장이나 데이터 변경이 없다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-08
- verification-summary: 보완1~4를 PR #584·#587·#590·#591·#592·#595·#596으로 구현했고, 단위 시험과 #430의 연습 실행 4건(모델 없음 3, opus 1)으로 확인했다. 실행 결과는 Verification Results 표에 있다.
- implementation PR/commit: #584(863d70bd), #587(20d13655), #590(e6d78bb7), #591(81a9ef61), #592(1f790411), #595(f0f09cba), #596(1647ee60). 연습용 준비된 변경과 문서는 #598(b69d71f3), 결함 문서 마감은 #600(c592453d).
- changed files summary: `.github/actions/post-merge-auto-fix/`의 `fix.mjs`·`fix.test.mjs`·`prompt.md`·`prepared/product-path/`, `.github/workflows/post-merge-auto-fix.yml`, `docs/architecture/verification.md`, 핸드북 `docs/handbook/ci/post-merge-auto-fix/`의 테스트 약화 페이지 두 개.
- remaining follow-up: 범위 밖 테스트 되돌리기, 단언 0개 차단, 다른 테스트를 깨뜨리는 수정의 차단, 실제 모델이 고른 revert는 실제 실행에서 아직 나오지 않았다. 단위 시험으로만 확인했으므로, 실제 post-merge 실패에서 처음 나올 때 이슈 기록과 PR 본문이 이 문서대로인지 확인한다. 준비된 변경 `harness-watch-final`은 최신 dev에 적용되지 않으므로 `commit=d3ea655b`로 돌린다.

닫힘 기록(`status: "closed"`일 때 작성):

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했다.
- [x] `status`는 `completed`를 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `stage`는 pending 문서에서만 사용했다(완료 문서라 `null`).
- [x] 승인 값은 front matter에 남겼다.
- [x] `proposal-size`는 standard다.
- [x] 승인 기록은 front matter를 단일 기준으로 쓰고, 본문에는 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 필요한 항목을 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다(47959689495는 준비된 변경이 최신 dev에 적용되지 않은 것으로 기록).
- [x] 잔여 리스크를 명시했다.
- [x] 완료 문서라면 `completed-at`, `verification-summary`, Completion or Closure Notes가 갱신되어 있다.
- [ ] 닫힌 문서라면 `closed-at`, `closed-by`, `closed-reason`, Completion or Closure Notes가 일치한다.
