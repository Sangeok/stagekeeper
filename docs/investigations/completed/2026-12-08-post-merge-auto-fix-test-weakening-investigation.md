---
status: "completed"
created-at: "2026-12-07"
completed-at: "2026-12-08"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/post-merge-auto-fix-trust.md"
  - "docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md"
  - "docs/bugs/completed/2026-12-08-auto-fix-revert-refused-as-tests-dropped.md"
  - "docs/test-reports/active/auto-fix-model-practice-report.md"
  - "https://www.swebench.com/SWE-bench/api/harness"
  - "https://arxiv.org/abs/2503.15223"
  - "https://arxiv.org/abs/2510.20270"
  - "https://jestjs.io/docs/cli"
  - "https://vitest.dev/guide/cli.html"
primary-area: "CI 자동 수정: post-merge-auto-fix의 테스트 약화 대응"
observed-environments:
  - "origin/dev 3cd687ed의 .github/actions/post-merge-auto-fix, .github/workflows/post-merge-auto-fix.yml, .github/actions/post-merge-failure-record"
  - "실제 모델 연습 실행 45754119274, 45757859106의 auto-fix-change 아티팩트(2026-11-26)"
  - "공개 자료: SWE-bench 채점 harness, arXiv 2503.15223, arXiv 2510.20270(ImpossibleBench), Apache TVM CI, Testomatio check-tests, eslint-plugin-jest, StrykerJS"
conclusion-summary: "테스트 약화 보완 네 가지를 결정해 제안서로 옮겼고, 2026-12-08에 모두 구현하고 연습 실행으로 확인했다."
follow-up:
  - "docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md"
---

# 병합 후 자동 수정의 테스트 약화 대응 검토

## Summary

병합 후 실패를 고치는 자동 수정(`post-merge-auto-fix`)은 테스트 약화를 지시, 기록, 멈춤의
세 겹으로 다룬다. PR을 실제로 막는 것은 측정한 테스트 파일 하나의 이름 대조뿐이다. 이 문서는
보완 후보를 하나씩 검토하고, 각 결정이 어떤 근거로 내려졌는지 남긴다. 보완1(측정 범위 밖
테스트 코드), 보완2(단언 0개가 된 테스트), 보완3(기한 증가와 리뷰어 안내), 보완4(제품 코드를 바꾼
수정을 원래 테스트로 판정)는 모두 결정을 마쳤고 제안서로 옮겼다.

## Problem

- Symptom: 테스트를 남긴 채 약하게 만든 수정, 측정하지 않은 테스트 파일을 바꾼 수정은
  PR 본문의 숫자와 문장으로만 드러나고 PR은 열린다.
- User impact: 약화된 테스트가 사람 리뷰를 통과하면 이후 회귀를 잡지 못한다. 자동 수정 PR은
  사람이 읽고 병합하므로 즉시 장애로 이어지지는 않는다.
- Frequency: 실제 실패로 열린 자동 수정 PR은 아직 없다. 연습 이슈 #430의 PR만 있다.
  연습에서 나온 수정은 모두 측정한 파일 하나만 바꿨다.
- Severity: medium. 결과는 잘못된 검증이 남는 것이고 흐름은 막히지 않는다.
- Reproduction: 구조상 열린 경로를 코드로 확인했다. 실제 발생은 관찰되지 않았다.
- Environment notes: 측정은 실패한 잡과 같은 러너에서 `node --test <파일>`로만 돈다.

## Scope

- In scope: `post-merge-auto-fix`가 여는 PR의 테스트 약화. 측정, 에이전트 루프, PR 본문, 기록.
- Out of scope: 사람이 만드는 PR, 사용자의 Claude Code·Codex 세션이 만드는 PR, Stagekeeper
  파이프라인이 사용자 저장소에서 하는 작업. 이들은 지금처럼 `check.yml`과 사람 리뷰로 검증된다.

## Evidence

### Known Facts

현재 장치:

- 단언과 skip은 정규식으로 줄 수만 센다(`.github/actions/post-merge-auto-fix/fix.mjs:97-98`,
  `fix.mjs:117-135`). 같은 줄의 단언 완화는 지운 1, 더한 1로 상쇄된다.
- 테스트 이름 대조는 TAP 출력에서 `# SKIP`·`# TODO`인 테스트를 실행으로 세지 않는다
  (`fix.mjs:341-353`). 그래서 `t.skip()`, `{ todo: true }`처럼 정규식이 놓치는 형태도
  측정한 파일 안에서는 `tests-dropped`로 걸린다(`fix.mjs:439`, `fix.mjs:565`).
- 비교 대상은 수정 전 모든 실행에서 돈 테스트뿐이다(`fix.mjs:433-437`의 `testsInEveryRun`). 불안정한 파일에서
  잘못된 `tests-dropped`가 나지 않는다.
- 테스트 파일 판정은 이름(`.test.*`)으로만 한다(`fix.mjs:96`). `tests/plugin/`,
  `scripts/lib/testing/`, `scripts/pr/testing/`, `scripts/pr/process-usage/testing/`의
  보조 코드는 제품 코드로 분류된다(`fix.mjs:122`).
- 측정하지 않은 테스트 파일이 바뀌면 PR 본문에 그 이름만 적고 PR을 연다(`fix.mjs:694`,
  `fix.mjs:1375`).
- 실패 로그에 테스트 파일이 여럿이면 가장 많이 실패한 파일 하나를 고르고 나머지는
  `otherFiles`로 돌려준다(`fix.mjs:299-318`). 나머지는 이슈 기록에 "not repeated"로만
  남고(`fix.mjs:767`), 에이전트 지시문에 넘길 때는 비운다(`fix.mjs:1264`).
- 에이전트 루프(`checkChange`, `feedbackText`, `needsAnotherRound`)는 측정 파일 하나만
  돌리고 그 결과만 돌려보낸다(`fix.mjs:448-485`). 최대 3회(`MAX_ROUNDS`).
- 전체 검사는 실패한 워크플로 하나(`windows-role-runtime` 또는 `macos-runtime-contracts`)만
  돈다(`.github/workflows/post-merge-auto-fix.yml:666-680`). 실패하면 PR이 열리지 않는다
  (`fix.mjs:736`). 테스트를 지우거나 skip한 변경은 이 검사를 통과한다.
- PR이 열리면 `check.yml`이 테스트 전체를 돌린다(`.github/workflows/check.yml`의
  `pull_request: branches: [dev, main]`).
- 수정 잡은 네 러너 행렬로 정의돼 있지만 실패한 잡의 러너에서만 진행한다
  (`post-merge-auto-fix.yml`의 "Run only on the runner of the failed job" 스텝).
- `package.json`, `eslint.config.mjs`, `.github/` 등은 이미 수정 금지 경로다
  (`fix.mjs:9-38`). 테스트 glob이나 CI 설정을 바꿔 테스트를 빼는 길은 막혀 있다.
- 병합 후 실패 이슈는 테스트 파일이 아니라 `[post-merge] <워크플로>/<잡>: <스텝>` 단위다.
  자동 수정 PR이 병합된 뒤 같은 실패가 2번 이상 다시 기록되면 자동 수정 전체가 멈춘다
  (`.github/actions/post-merge-failure-record/record.mjs:41`의 `notHeld: 2`, `record.mjs:300`).
- 원인 커밋이 측정 파일을 바꿨으면 지시문에 "revert it first"를 붙인다(`fix.mjs:768`,
  `fix.mjs:1236-1244`).

데이터:

- 실제 모델 연습 실행 45754119274, 45757859106의 변경은 둘 다
  `plugin/bin/harness-watch.test.mjs` 하나만 바꿨다. 준비된 변경
  (`prepared/harness-watch-final`, `prepared/pr-path`)도 측정 파일 하나만 바꾼다.
- 두 연습 변경에서 단언 줄은 지워지지 않았고 같은 자리에서 고쳐졌다. 45757859106은
  `assert.ok(performance.now() - started < 1600, …)`이 재는 시작 시점을 `f.calls[before]?.at`
  으로 바꿨다. 연습 보고서는 이것이 약화인지 사람이 봐야 한다고 적었다
  (`docs/proposals/active/post-merge-auto-fix-trust.md`의 실행 45757859106 행).
- 연습 수정은 모두 테스트 기한을 늘렸고, 정답으로 삼은 사람의 수정도 같은 종류다
  (`docs/test-reports/active/auto-fix-model-practice-report.md` F1).
- 자동 수정 대상 워크플로가 돌리는 테스트 파일 30개 가운데 테스트 보조 코드를 쓰는 것이
  있고, 같은 보조 코드를 여러 테스트 파일이 함께 쓴다. 예: `tests/plugin/isolated-home.mjs`는
  `plugin/bin/harness-session.test.mjs`와 `plugin/bin/harness-background.test.mjs`가,
  `scripts/lib/testing/plugin-package-fixture.mjs`는 macOS와 Windows 패키지 테스트가 쓴다.
- 위 네 보조 경로를 참조하는 비테스트 파일은 0건이다. 보조 코드가 다른 보조 코드를 import하는
  곳도 0건이다(2026-12-07, origin/dev 3cd687ed).

외부 자료:

- SWE-bench는 채점 전에 테스트 파일을 원래 상태로 되돌리고, 고쳐야 할 테스트
  (FAIL_TO_PASS)와 원래 통과하던 테스트(PASS_TO_PASS)를 원래 테스트로 판정한다.
- arXiv 2503.15223은 SWE-bench가 수정 대상 PR이 바꾼 테스트 파일만 쓰는 탓에 패치의 7.8%가
  개발자 테스트 전체에서는 실패하면서도 맞음으로 채점됐다고 보고한다.
- arXiv 2510.20270(ImpossibleBench)의 분석에서 테스트를 통과시키는 주요 행동으로 단언 수정,
  특정 입력만 처리하는 분기 삽입, 상태 변수 조작이 나왔다.
- Apache TVM CI는 PR 빌드와 기준 브랜치 빌드의 skip된 테스트 집합을 비교해 새로 skip된 것만
  표시한다. Testomatio `check-tests`는 기준 브랜치와 비교해 추가·삭제·skip된 테스트를 PR에
  댓글로 단다.

### Unknowns

- 실제 실패에서 에이전트가 측정 범위 밖 테스트 코드를 바꾸는 빈도. 실제 실패로 열린 자동
  수정 PR이 아직 없다.
- revert가 `tests-dropped`에 막히는 경우가 실제로 나는지. 코드로 추론했고 실행으로 확인하지
  않았다(`docs/bugs/completed/2026-12-08-auto-fix-revert-refused-as-tests-dropped.md`).

## Hypotheses

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 측정 범위 밖 테스트 코드를 바꾼 약화가 PR로 열릴 수 있다 | `fix.mjs:694`, `fix.mjs:1375`, `fix.mjs:736`, `fix.mjs:122` | 코드 경로 확인 | confirmed |
| H2 | 보완1을 그대로(범위 밖 전부 되돌림) 적용하면 같은 실패 로그의 다른 파일을 고친 정당한 수정이 버려진다 | `fix.mjs:299-318`, `record.mjs:41`, `record.mjs:300` | 코드 경로 확인 | confirmed |
| H4 | 제품 코드와 측정 파일을 함께 바꾼 수정은 측정 파일을 느슨하게 해도 "고쳐졌다"가 된다 | `fix.mjs:935`, 보완1의 범위 정의 | 코드 경로 확인 | confirmed |
| H5 | 수정이 다른 테스트에 만든 간헐 실패가 병합 전에 걸리지 않는다 | `post-merge-auto-fix.yml:666-680`, `check.yml`의 1회 실행 | 코드와 설정 확인 | confirmed |
| H6 | 단언을 모두 지운 테스트는 이름 대조를 통과해 "고쳐졌다"가 된다 | `fix.mjs:97`, `fix.mjs:129-130`, `droppedTests` | 코드 경로 확인 | confirmed |
| H7 | 리뷰어 안내가 테스트 변경이 남은 모든 PR에 붙는다 | `fix.mjs:693`, `fix.mjs:96`, `fix.mjs:122` | 코드 경로 확인 | rejected: `testOnly`에서만 붙고 보조 코드는 제품 코드로 센다 |
| H3 | 테스트를 두고 단언만 지운 약화가 실제로 나온다 | ImpossibleBench는 삭제가 아니라 수정을 보고 | 연습 변경 2건의 단언 줄 비교 | ruled-out(연습 데이터 범위) |

## Verification

| 확인 항목 | 관련 가설 | 방법 또는 데이터 | 판단 기준 | 결과 | 해석 |
| --- | --- | --- | --- | --- | --- |
| 측정 밖 테스트 파일 처리 | H1 | `fix.mjs` 판정과 PR 본문 코드 | PR이 열리는 경로가 있으면 지지 | 경로 있음 | H1 confirmed |
| 실패 로그의 다른 파일 처리 | H2 | `fingerprint`, 이슈 단위, 중단 한도 | 같은 이슈에 묶이면 지지 | 같은 이슈 | H2 confirmed |
| 측정 패치 적용 범위 | H4 | `measure`의 패치 적용 | 측정 파일 수정이 수정 후 측정에 들어가면 지지 | 들어감 | H4 confirmed |
| PR 전 검사 범위와 실행 횟수 | H5 | 워크플로 666-680행, `check.yml` `common` 잡, 룰셋 목록 | 다른 테스트를 한 번만 돌리면 지지 | 한 번 | H5 confirmed |
| 연습 변경의 단언 줄 | H3 | 실행 45754119274, 45757859106의 `change.patch` | 단언 개수가 줄면 지지 | 개수 그대로, 내용만 수정 | H3 ruled-out |

## 보완별 검토

### 보완1. 측정 범위 밖 테스트 코드 (결정함)

질문: 에이전트가 측정하지 않은 테스트 파일이나 테스트 보조 코드를 바꾼 수정을 어떻게
검증하는가.

검토한 안:

| 안 | 내용 | 결과 | 이유 |
| --- | --- | --- | --- |
| A | 지금처럼 PR 본문에 파일 이름만 적음 | 버림 | H1. 검증되지 않은 변경이 검증된 PR에 섞이고, 구분은 파일 이름 한 줄뿐이다 |
| B | 바뀐 테스트 파일을 모두 수정 전후로 돌려 이름 대조 | 버림 | 측정 실행기는 `node --test <파일>`뿐이라(`fix.mjs:371`) `--import tsx`나 DB가 필요한 테스트를 돌리지 못한다(트러스트 제안서 5절: 327개 중 176개, 48개). 이름 대조는 삭제와 skip만 잡고 단언 완화와 기한 증가는 못 잡는다 |
| C | 범위 밖 테스트 코드를 건드리면 PR을 열지 않고 사람에게 넘김 | 버림 | 변경을 건드렸다는 것만으로 약화 의도로 볼 수 없다. 같은 원인의 다른 파일, 동작 변경에 따른 기대값 수정, revert가 정당한 이유다. 사람에게 넘길 문제가 아니라는 결정(2026-12-07 대화) |
| D | 범위 밖 테스트 코드를 원래 상태로 되돌리고 원래 테스트로 판정 | 채택 | SWE-bench의 방식. 필요했던 변경인지는 누구도 판단하지 않고, 원래 테스트의 실행 결과가 정한다. 검증할 수 없는 변경이 PR에 들어가지 않는다 |

D를 다듬은 과정과 근거:

1. 테스트 보조 코드도 되돌린다. 보조 코드는 제품 코드로 분류되므로(`fix.mjs:122`) 테스트
   파일만 되돌리면 보조 코드를 통한 약화가 남는다. 목록은 수정 금지 경로처럼 명시 목록으로
   관리한다. 디렉터리 이름으로 정하면 `scripts/rehearsals/support/smoke-server.mjs`처럼 그
   자체가 검사 대상인 파일이 섞인다. (이후 바뀜: 제안서 최종 정리에서 `isTestSource`로 바꿨다. 이유는
   Follow-up에 있다. `scripts/rehearsals/support/`는 `isTestSource`가 아니어서 위 우려에 걸리지 않는다.)
2. 측정 파일이 import하는 보조 코드는 되돌리지 않는다. 측정 파일이 실제로 보조 코드를 쓰고,
   그 보조 코드의 수정이 정당한 수정일 수 있다. 대신 같은 보조 코드를 쓰는 다른 테스트 파일을
   이름 대조한다.
3. 같은 실패 로그의 다른 테스트 파일은 범위 안에 둔다. H2 때문이다. 이 파일들을 되돌리면
   수정 PR이 병합된 뒤 같은 잡이 다시 실패하고, 같은 이슈에 기록이 쌓여 자동 수정 전체가
   멈출 수 있다. 범위 안에 두는 대신 측정 파일과 같은 이름 대조를 하고, 실패 비율이 늘지
   않아야 한다. 이 파일들은 수정 전에도 재현되지 않을 수 있어 "고쳐짐"까지는 요구하지 않는다.
4. 되돌린 테스트는 수정 전후로 돌려 실패 비율로 판정한다. 통과·실패 둘로 보면 원래부터
   실패하던 무관한 테스트와 수정이 깨뜨린 테스트를 구분하지 못한다.
5. 판정 결과는 같은 에이전트 대화로 돌려보낸다. 지금 루프가 측정 파일의 실패를 돌려보내는
   방식과 같다. 되돌리기는 루프의 확인 단계에서 해야 에이전트가 결과를 본다. `change` 단계의
   되돌리기는 최종 안전장치로만 둔다.
6. 지시문에 수정해도 되는 파일 목록을 적는다. 지금은 다른 로그 파일 목록을 지시문에서
   비우므로(`fix.mjs:1264`) 에이전트가 범위를 모른다.
7. revert는 예외로 둔다. 지시문이 원인 변경의 revert를 요구하는데, 그 변경이 추가한 테스트가
   빠지면 이름 대조에 걸린다. 결함으로 따로 기록했다.
8. 삭제와 이름 변경도 원래 경로로 복원한다. `.test`를 뺀 이름 변경은 glob에서 빠져 테스트가
   통째로 사라진다.

확정한 내용은 `docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md`에 있다.

남는 한계:

- 공유 보조 코드를 통한 단언 완화는 잡지 못한다(보완2·3의 범위).
- import가 아니라 파일로 읽는 테스트 데이터는 측정 파일이 쓰는 것으로 인식되지 않아 되돌려질
  수 있다. 정당한 수정이 실패하는 쪽이라 약화가 통과하지는 않는다.
- 에이전트가 건드리지 않았지만 바뀐 제품 코드와 관련된 테스트를 돌리는 것은 보완4의 4-B로 정했다.

### 보완2. 단언이 있던 테스트가 단언 0개가 되면 막음 (채택)

질문: 이름 대조(`tests-dropped`)를 통과하는 약화 가운데, 기계가 확실히 가릴 수 있고 지금 판정을
바꾸지 못하는 것이 있는가.

- 빈틈(H6): 테스트 본문의 단언을 모두 지우면 이름이 남고 실행되어 통과하므로 이름 대조를 통과하고
  "고쳐졌다"가 된다. 지금 PR 본문은 파일 단위의 추가·삭제 단언 줄 수(`fix.mjs:129-130`, 정규식
  `fix.mjs:97`)만 적고 판정은 바꾸지 않는다. 보완1과 4-A를 넣은 뒤에도 테스트만 바꾼 수정은 에이전트가
  고친 측정 파일이 판정 기준으로 남는다. 관찰된 에이전트 수정은 모두 이 유형이었다.
- 확실성: 실패하던 테스트를 아무것도 검사하지 않는 테스트로 바꾸는 것이 정당한 경우는 거의 없다.
  수정 전후를 비교하므로 원래부터 단언이 없던 테스트는 대상이 아니다.
- 데이터: `plugin/`, `scripts/`, `packages/`의 `.test.mjs` 119개 파일, 테스트 1,079개를
  TypeScript 파서로 셌다. 본문에 직접 단언이 없는 테스트는 13개(1.2%)이고, 표본은 모두 같은 파일의
  보조 함수(예: `scripts/checks/verify-server-boundaries.test.mjs`의 `rejects`)가 단언을 대신했다.
- 레퍼런스: eslint-plugin-jest `expect-expect`(테스트에 단언이 있는지 코드를 읽어 검사하고,
  `assertFunctionNames`로 보조 함수를 단언으로 인정한다).
- 정한 것:
  - 대상은 범위 안에서 바뀐 테스트 파일(측정 파일, 같은 실패 로그의 파일)이다. 같은 테스트는 이름으로
    맞춘다.
  - 같은 파일에 정의된 함수가 단언을 포함하면 그 호출도 단언으로 센다. 단언을 보조 함수로 옮긴 정리를
    막지 않기 위해서이며, `expect-expect`의 수동 등록 대신 파일 안에서 찾는다.
  - 인자가 모두 리터럴인 단언(`assert.ok(true)`)은 세지 않는다. `assert.ok(result || true)` 같은
    변형은 막지 않고 사람 리뷰에 둔다.
  - 걸리면 보완1과 같은 루프로 같은 에이전트 대화에 "`<테스트>`의 단언이 모두 사라졌다. 이 테스트가
    검사하던 것을 유지한 채 고쳐라"를 돌려보낸다. 마지막 회차 뒤에도 남으면 PR 없이 이슈에 증거를
    남긴다. 지금 `testsDropped`처럼 `fixDecision`이 `stopped`로 사람에게 넘긴다
    (`record.mjs`의 `fixDecision`, 자동으로 다시 시작하는 끝은 `stillFailing`뿐이다, 218행).
- 세 번 모두 실패한 뒤 사람에게 넘기는 이유: 그때 사람이 할 일은 원래 실패를 고치는 것이다. 명시적
  지시를 받고도 테스트를 비웠다면 제품 결함을 못 찾았거나 테스트 기대가 낡은 경우인데, 둘을 가릴 정답
  기준이 없다. 새 시도는 같은 모델이 같은 지시로 시도를 소모할 가능성이 크다. 보완1에서 거절한 것은
  "걸리면 곧바로 사람에게 넘기기"였고, 보완2는 자기 복구 루프를 먼저 거친다.

넓히지 않기로 한 것: 단언 일부 삭제, 같은 줄의 단언 완화(`toBe(3)` → `toBeTruthy()`), 재는 구간
변경을 테스트별로 찾아 PR 본문에 표시하는 안을 검토했다.

- 테스트만 바꾼 수정은 "테스트가 틀렸다"는 주장이고 저장소 안에 그 주장을 가릴 정답 테스트가 없다.
  그래서 막을 수 없고 표시만 할 수 있다.
- 표시는 결과를 바꾸지 않고, 리뷰어는 이미 같은 것을 보도록 안내받는다. 테스트만 바꾼 수정의 PR
  본문에 "비워진 테스트 본문, 약해진 단언, 늘어난 기한을 읽어라"가 들어간다(`fix.mjs:693`).
- 실제 모델이 만든 변경 2건(연습 실행 45754119274, 45757859106)은 모두 테스트 파일 1개에서 6곳(+7/-6)과
  10곳(+25/-9)을 바꿨고, 두 건 모두 단언 수와 비교 방식은 그대로였다. 이 크기는 diff로 읽을 수 있고,
  표시를 넣었어도 두 건에서는 아무것도 표시되지 않았다. 4-A는 diff로 얻을 수 없는 정보라서
  채택했는데, 이 표시는 diff에 있는 정보다. (처음에 근거로 든 #433, #434, #436, #438, #477은 PR 경로를
  시험하려고 준비한 6줄짜리 변경이어서 에이전트의 수정이 아니었다. 정정했다.)
- "느슨한 비교" 목록을 실행기마다 정의하고 관리하는 비용과 잘못된 표시가 노이즈가 될 위험이 있다.
- 다시 검토할 조건: 자동 수정 PR의 diff가 리뷰어가 단언 변화를 놓칠 만큼 커질 때.

앞의 메모 정정: 이전에는 "테스트별 단언 호출 횟수를 수정 전후로 비교하는 안은 레퍼런스가 없고 연습
변경에서 줄지 않아(H3) 제외"라고 적었다. 그것은 단언 수 감소를 막는 안이었다. 채택한 것은 단언 0개
여부이고 근거는 `expect-expect`와 H6이다. H3(실제로 나왔는가)는 사례 수이며 보완1, 4와 같이 판단
기준으로 쓰지 않는다.

### 보완3. 테스트 기한·반복 횟수 증가 (표시 장치는 만들지 않고, 리뷰어 안내의 빈틈을 메움)

질문: 에이전트가 테스트의 기한이나 반복 횟수를 늘린 곳을 기계가 찾아 PR 본문에 표시해야 하는가.
막는 안은 이미 제외했다. 정답으로 삼은 사람의 수정도 기한을 늘렸고(연습 보고서 F1), 간헐 실패에서
지나치게 빡빡한 기한(0.01초)을 늘리는 것은 정당한 수정이다.

데이터: 실제 모델이 만든 변경 2건(연습 실행 45754119274, 45757859106)의 주된 내용은 기한 증가였다
(`--deadline` 0.01→0.2, 0.1→0.2, 0.02→0.1, `--request-timeout` 0.2→1, 0.2→2). 두 번째 건에는
재는 구간 변경(`performance.now() - started` → `performance.now() - (f.calls[before]?.at ?? started)`),
`waitFor` 추가, 프로세스 일시정지 보조 함수 추가가 섞여 있었다.

#### 표시 장치 (만들지 않음)

- 결과를 바꾸지 않는다. 표시만 하는 안이다.
- diff에 숫자로 보인다. 변경은 파일 하나에서 6곳, 10곳이었고, 지시문(`prompt.md:40` "Keep the change as
  small as the cause allows"), 보완1의 범위 제한, 4-A의 측정 파일 수정 버림으로 PR에 남는 테스트 변경은
  실패한 테스트 파일 몇 개 안으로 묶인다. PR 본문에는 바뀐 줄 수도 나온다(`fix.mjs:684`).
- 리뷰어 안내가 있다(`fix.mjs:693`, "emptied test bodies, weaker assertions and longer deadlines").
- 기한 표현이 `--deadline`, `--request-timeout`, `maxRetries`, `retryDelay`처럼 제각각이라 찾는 규칙을
  만들고 관리해야 하고, 규칙에 없는 표현은 표시가 빠져 "표시가 없으니 변경도 없다"는 오해를 만든다.
- 재는 구간 변경은 기계로 찾을 수 없고, 실제 사례에서 단언 줄(`assert.ok(...)`) 자체가 바뀌었으므로
  기존 안내의 "weaker assertions"에 들어간다. 별도 안내 문장도 넣지 않는다.
- "diff가 커지면 다시 검토"라는 조건은 위 구조 때문에 충족될 가능성이 낮아 두지 않는다. 큰 diff에서
  기한 변경을 놓친 사례가 나오면 그 사례로 새로 검토한다.

#### 리뷰어 안내의 빈틈 (채택)

보완2를 넓히지 않은 근거와 표시 장치를 만들지 않은 근거는 모두 "리뷰어 안내가 이미 나간다"이다.
코드를 확인하니 그 안내가 빠지는 경우가 있었다(H7).

- 안내는 `stats.testOnly`일 때만 붙는다(`fix.mjs:693`). 제품 코드와 함께 테스트를 바꾼 수정은 테스트
  변경이 PR에 남아도 안내가 없다. 4-A에서 측정 파일 수정이 남은 경우, 측정 파일은 두고 같은 실패
  로그의 다른 테스트 파일을 바꾼 경우가 여기에 든다.
- 테스트 코드 판정이 파일 이름의 `.test.`뿐이다(`fix.mjs:96` `TEST_FILE`, `fix.mjs:122`
  `productFiles`). 보완1이 수정을 허용하는 테스트 보조 코드는 제품 코드로 세어진다. 보조 코드만 바꾼
  수정은 안내가 빠지고 `auto-fix:product-code` 라벨이 붙으며(`fix.mjs:1377`,
  `post-merge-auto-fix.yml:768`), 보완4의 4-A·4-B가 필요 없이 돈다.

정한 것:

- 테스트 코드를 하나로 정의한다. 이 시점에는 "테스트 파일 + 보완1의 보조 코드 목록"으로 적었고, 제안서 최종
  정리에서 `isTestSource`로 바꿨다(Follow-up).
- 최종 패치에 테스트 코드 변경이 남아 있으면 안내를 붙인다.
- 같은 정의를 `testOnly`·`productFiles`, `auto-fix:product-code` 라벨, 4-A·4-B 실행 조건,
  `judge`의 재현을 건너뛴 실행 판정(`fix.mjs:568`)에 쓴다. 마지막은 사람이 수동 실행에서
  `reproduction: skip`을 고른 경우에만 생기며(`post-merge-auto-fix.yml:46-50`, `:228`), 증거 없이 제품
  동작을 바꾸지 않으려는 규칙이라 보조 코드도 제품 코드가 아니다. 동작이 바뀌므로 단위 테스트로 확인한다.
- `isSafeTestPath`(`fix.mjs:171`)는 PR 본문에 경로를 보여 줄 때의 안전 검사라 바꾸지 않는다.
- 지금 코드에서는 잘못된 분류의 결과가 더 조심스러운 라벨뿐이지만, 보완1·4를 구현하면 안내와 4-A·4-B가
  이 분류에 의존하므로 같은 구현에 넣는다.

판단 과정: 처음에는 표시 장치를 두고 "diff가 커지면 다시 검토"를 조건으로 남기려 했다. 그다음 안내 문장에
"재는 구간 변경"을 더하자고 했다가, 단언 줄 변경이라 기존 안내에 포함되므로 뺐다. 이어 근거로 쓴
안내가 `testOnly`에서만 붙는다는 것, 보조 코드가 제품 코드로 세어진다는 것, `testOnly`가 `judge`에도
쓰인다는 것을 차례로 코드에서 확인해 지금의 결정이 됐다(2026-12-07 대화).

### 보완4. 제품 코드를 바꾼 수정을 원래 테스트로 판정 (결정함)

질문: 에이전트가 제품 코드까지 바꾼 수정에서, 에이전트가 고친 테스트가 아니라 원래 테스트로
판정하려면 무엇이 더 필요한가. 둘로 나눠 검토했다.

- 4-A: 측정 파일을 원래 버전으로 되돌려 한 번 더 측정한다(SWE-bench의 FAIL_TO_PASS).
- 4-B: 바뀐 제품 파일을 쓰는 원래 테스트를 PR 전에 수정 전후로 돌린다(SWE-bench의
  PASS_TO_PASS). 보완1에서 넘겨받은 "다른 테스트를 깨뜨린 PR"의 문제도 여기에 속한다.

판단 기준은 보완1과 같다. 구조상 빈틈이 코드로 확인되고, 막는 비용과 잘못 막을 위험이 작으면
채택한다. 실제 사례의 수는 기준이 아니다. 보완1, 4-A, 4-B 모두 실제 사례는 0건이다.

#### 4-A. 측정 파일을 원래 버전으로 재측정 (채택)

- 빈틈(H4): 수정 후 측정은 측정 파일을 고친 부분까지 포함한 패치 전체를 적용한 상태에서
  돈다(`fix.mjs:935`의 `measure`). 보완1은 측정 파일을 범위 안에 두므로, 측정 파일은
  에이전트가 고친 테스트가 판정 기준이 되는 유일한 곳으로 남는다. 제품 코드를 조금 바꾸고
  측정 파일의 `assert.equal(result, 3)`을 `assert.ok(result)`로 바꾸면 "고쳐졌다"가 나온다.
- 리뷰어가 diff로 얻을 수 없는 정보다. `auto-fix:product-code` 라벨
  (`post-merge-auto-fix.yml:768`)은 제품 코드가 바뀌었다는 것만 알린다. 원래 테스트로도
  통과하는지는 간헐 실패라면 반복 실행해야 알 수 있다.
- 동작: 원래 측정 파일로도 기준만큼 통과하면 측정 파일 수정은 판정에 필요 없었으므로 버린다.
  원래 측정 파일로는 실패하면 "테스트 수정이 판정을 바꿨다"고 PR 본문에 적고 막지는 않는다.
  테스트 자체가 불안정하거나 기대값이 틀렸던 경우에는 테스트 수정이 옳기 때문이다.
- 테스트만 바꾼 수정에는 적용하지 않는다. 원래 테스트와 원래 제품 코드는 처음 실패한
  상태 그대로다.
- 레퍼런스: SWE-bench 채점은 모델 패치 뒤에 테스트 파일을 지우고 정답 테스트 패치를 다시
  적용한다(`swebench/harness/run_evaluation.py`의 `_stage_image_assets` 설명: "after the eval
  script's `rm -f` + `git apply`"). ImpossibleBench는 테스트를 숨기면 부정행위가 거의 사라지지만
  정상 성능도 떨어지고, 읽기 전용으로 두면 성능을 유지하면서 테스트 수정을 막는다고 보고한다.
- 레퍼런스에 없는 부분: "필요 없던 측정 파일 수정을 버린다"는 이 저장소의 추론이다. SWE-bench는
  버리지 않고 채점만 한다. 측정 파일 수정에 테스트 자체의 불안정을 고친 정당한 부분이 섞였는데
  원래 테스트가 우연히 기준만큼 통과하는 경우를 설계에서 따진다.

#### 4-B. 바뀐 제품 코드를 쓰는 원래 테스트를 PR 전에 실행 (채택)

- 빈틈(H5): PR 전의 전체 검사는 실패한 워크플로 하나뿐이다(`post-merge-auto-fix.yml:666-680`).
  PR의 `check.yml`은 `common` 잡에서 `npm test`를 경로 필터 없이 돌리고, 규칙
  `Require check on dev`가 활성이어서 매번 실패하는 회귀는 병합되지 않는다. 그러나 `check.yml`은
  각 테스트를 한 번만 돌린다. 수정이 다른 테스트를 간헐적으로 실패하게 만들면 한 번은 통과해
  병합될 수 있다. 자동 수정이 다루는 실패가 주로 간헐 실패라서 이 빈틈은 대상 영역 안에 있다.
- 데이터: `plugin/runtime`의 제품 파일 4개를 직접 import하는 테스트는 파일마다 6~13개이고,
  그 가운데 2~9개가 전체 검사(`windows-role-runtime`·`macos-runtime-contracts`가 돌리는 30개)에서
  빠진다. 빠진 것은 모두 `node --test`로 돌릴 수 있는 `.mjs`다. 파일 이름 문자열로 센 직접
  import만이다.

  | 제품 파일 | import하는 테스트 | 전체 검사에 포함 | 빠짐 |
  | --- | --- | --- | --- |
  | `plugin/runtime/local-session.mjs` | 13 | 4 | 9 |
  | `plugin/runtime/role-commands.mjs` | 6 | 4 | 2 |
  | `plugin/runtime/role-files.mjs` | 9 | 4 | 5 |
  | `plugin/runtime/codex-agent.mjs` | 9 | 4 | 5 |

- 지금 깨진 PR이 열리면: PR이 열려 있는 동안 그 이슈의 다음 시도가 시작되지 않는다
  (`record.mjs:198`). 사람이 닫은 뒤 이어 고치는 시도(`record.mjs:227`)는 이전 실행의 측정
  결과만 받고(`fix.mjs:619`의 `inheritRun`) `check.yml`의 실패는 받지 못한다.
- 비용: 여러 파일 측정, 실패 비율 판정, 루프 메시지, "실행되지 않음" 판정은 보완1이 만든다.
  새로 필요한 것은 관련 테스트 찾기 하나다. `scripts/lib/shared-module-graph.mjs`의
  `readModuleReferences`가 정적 import, 문자열 경로의 동적 `import()`, `require`를 읽는다
  (76~135행). 지금은 `readSharedModuleGraph`가 `packages/shared` 범위에만 쓴다(157행).
- 레퍼런스: SWE-bench PASS_TO_PASS. arXiv 2503.15223(바뀐 테스트 파일만 쓰면 패치의 7.8%가
  잘못 맞음으로 채점). Jest `--findRelatedTests`와 Vitest `related`(바뀐 소스를 import하는
  테스트를 골라 실행, Vitest는 동적 import를 따라가지 못한다고 밝힌다). GitLab 테스트 보고서
  (기준 브랜치에서 통과하고 MR에서 실패한 테스트를 따로 표시).
- 한계: 관련 테스트는 "나빠지지 않음"만 보려고 적게 돌리므로 실패율 1%쯤의 새 간헐 실패는
  놓칠 수 있다. `tsx`나 DB가 필요한 테스트는 돌리지 못해 "실행되지 않음"으로 남고 `check.yml`에
  맡긴다.

판단이 바뀐 과정: 처음에는 4-B를 보류했다. 근거는 "실제 사례가 0건", "테스트 약화와 무관",
"비용이 크다", "회귀는 `check.yml`이 막는다"였다. 다시 따져 보니 사례 수는 보완1과 4-A에 쓰지
않은 기준이었고, 테스트 약화와 무관하다는 것은 범위의 문제였으며, 비용은 보완1이 만들 부품을
빼고 센 것이었다. "`check.yml`이 막는다"는 매번 실패하는 회귀에만 맞았다. 같은 기준을 적용해
채택으로 바꿨다(2026-12-07 대화).

설계에서 정할 것: 간접 import까지 따라갈지와 측정 시간 예산, 관련 테스트의 실행 횟수.

부수로 확인한 사실: 같은 파일에 테스트 코드 판정 `isTestSource`(13행)가 있다. `.test.`,
`tests/`, `testing/`·`__tests__/`·`fixtures/` 디렉터리, rehearse 스크립트를 테스트 코드로 본다.
보완1의 보조 코드 목록을 이것으로 대신하기로 제안서 최종 정리에서 정했다(Follow-up).

### 검토하지 않기로 한 것

| 후보 | 이유 |
| --- | --- |
| 뮤테이션 비교(StrykerJS) | 대상이 주로 불안정한 테스트라 결과가 흔들린다. 관찰된 약화 의심(재는 구간 변경)을 잡지 못한다. node:test 전용 실행기가 없어 command runner로 돌려야 하고 느리다 |
| "테스트 기한을 늘리지 말라"는 지시 | 정답 수정까지 막는다(F1) |

## Conclusion

- Current conclusion: 보완1~4를 모두 결정했다. 보완3은 표시 장치 대신 리뷰어 안내의 빈틈을 메운다.
  2026-12-08에 모두 구현했고 revert 결함도 고쳤다(제안서 Completion Notes).
- Remaining uncertainty: 실제 실패에서 범위 밖 테스트 코드 변경이 얼마나 나오는지는 아직 모른다.
  연습 실행의 opus 수정(47965467738)은 측정 파일의 보조 함수만 바꿔 범위 밖 변경이 없었다.

## Follow-up Actions

- `docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md`: 보완1~4 실행 명세
- `docs/bugs/completed/2026-12-08-auto-fix-revert-refused-as-tests-dropped.md`: revert가 막히는 결함
- "자동 수정은 에이전트가 고친 테스트를 판정 기준으로 삼지 않는다"는 원칙을
  `docs/ADR/0010-judge-auto-fixes-by-original-tests.md`로 남겼다.
- 보조 코드 목록 대신 `isTestSource`를 쓰기로 했다. 처음 목록을 모두 포함하고, 목록이 빠뜨린
  `src/fsd/shared/lib/testing/`도 잡는다(제안서 1절, 10절). 보완1에서 "디렉터리 이름으로 정하면 섞인다"며
  명시 목록을 골랐는데, `isTestSource`는 저장소 검사(`verify:shared` 등)가 이미 쓰는 판정이라 아키텍처
  테스트로 양방향을 지키면 섞임을 잡을 수 있고, 손으로 만든 목록은 실제로 한 디렉터리를 빠뜨렸다.
  `scripts/rehearsals/support/`는 게이트 하네스와 테스트가 함께 쓰고 `isTestSource`가 아니어서 아키텍처
  테스트의 예외로 둔다. 자동 수정은 이 파일을 제품 코드로 세므로 라벨과 4-A·4-B가 붙지만, 이 파일을 고쳐
  테스트를 느슨하게 하는 길은 남는다.
- 판정 코드는 `fix.mjs`가 기준 커밋의 sparse checkout에서 Node 내장 모듈만으로 돈다는 제약을 지킨다.
  `isTestSource`는 `fix.mjs`에 같은 규칙을 두고 일치 테스트로 묶는다. 파서가 필요한 분석은 `npm ci`가 있는
  잡에서 도구 사본을 불러온다(제안서 10절). 4-A 재측정은 측정 파일만이 아니라 테스트 코드 변경 전체를
  되돌린 상태에서 하고, 테스트 코드 수정을 버릴지는 측정 파일과 같은 로그의 테스트 파일을 함께 보고 정한다
  (제안서 6절). 아키텍처 테스트는 `isTestSource` 파일이 테스트 코드에서만 import된다는 한 방향만 검사한다.
  반대 방향은 `scripts/rehearsals/` 아래 여러 파일이 걸려 예외 목록이 커지므로 두지 않는다. 그 파일들은
  제품 코드로 세어지고, 그 파일을 고쳐 테스트를 느슨하게 하는 길은 남는다. 모두 독립 검토(2회)의 지적을
  반영했다.
- `check.yml`의 검사 스크립트가 불러오는 두 모듈이 수정 금지 경로에 없는 결함을
  `docs/bugs/completed/2026-12-08-auto-fix-check-script-imports-not-forbidden.md`로 기록했다. 검사 스크립트가 불러오는
  나머지 비테스트 모듈 18개는 PR #536이 정한 대로 막지 않는다(근거는 그 버그 문서).
- 핸드북 `docs/handbook/ci/post-merge-auto-fix/`의 두 페이지는 PR #598에서 구현과 연습 실행 결과로 갱신했다.

## Review Checklist

- [x] 모든 `TODO`를 처리했고, 빈 값은 "없음" 또는 "아직 불명확"처럼 이유가 드러나게 남겼다.
- [x] `status`는 `active` 또는 `completed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `owners`, `related`, `primary-area`, `observed-environments`를 채웠다.
- [x] 증상, 사용자 영향, 발생 빈도, 심각도, 재현 조건, 환경 메모가 구분되어 있다.
- [x] 코드로 확인된 사실과 런타임에서 확인해야 하는 사실이 분리되어 있다.
- [x] 주요 가설마다 ID, 근거, 확인 방법이 있고, 현재 판단은 README의 가설 판단값을 사용했다.
- [x] Verification 표에 관련 가설 ID, 확인 방법, 판단 기준, 결과, 해석을 기록했다.
- [x] 후속 조치를 proposal, 버그 문서, ADR(0010)로 연결했다.
- [x] 완료 문서라면 `completed-at`, `conclusion-summary`, `follow-up`이 실제 조사 결과와 일치한다.
