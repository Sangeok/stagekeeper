---
status: "active"
created-at: "2026-12-07"
completed-at: null
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/post-merge-auto-fix-trust.md"
  - "docs/proposals/active/post-merge-auto-fix-test-scope.md"
  - "docs/bugs/active/auto-fix-revert-refused-as-tests-dropped.md"
  - "docs/test-reports/active/auto-fix-model-practice-report.md"
  - "https://www.swebench.com/SWE-bench/api/harness"
  - "https://arxiv.org/abs/2503.15223"
  - "https://arxiv.org/abs/2510.20270"
primary-area: "CI 자동 수정: post-merge-auto-fix의 테스트 약화 대응"
observed-environments:
  - "origin/dev 3cd687ed의 .github/actions/post-merge-auto-fix, .github/workflows/post-merge-auto-fix.yml, .github/actions/post-merge-failure-record"
  - "실제 모델 연습 실행 45754119274, 45757859106의 auto-fix-change 아티팩트(2026-11-26)"
  - "공개 자료: SWE-bench 채점 harness, arXiv 2503.15223, arXiv 2510.20270(ImpossibleBench), Apache TVM CI, Testomatio check-tests, eslint-plugin-jest, StrykerJS"
conclusion-summary: null
follow-up:
  - "docs/proposals/active/post-merge-auto-fix-test-scope.md"
---

# 병합 후 자동 수정의 테스트 약화 대응 검토

## Summary

병합 후 실패를 고치는 자동 수정(`post-merge-auto-fix`)은 테스트 약화를 지시, 기록, 멈춤의
세 겹으로 다룬다. PR을 실제로 막는 것은 측정한 테스트 파일 하나의 이름 대조뿐이다. 이 문서는
보완 후보를 하나씩 검토하고, 각 결정이 어떤 근거로 내려졌는지 남긴다. 보완1(측정 범위 밖
테스트 코드)은 결정을 마쳤고 제안서로 옮겼다. 보완2~4는 아직 검토 전이다.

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
- 비교 대상은 수정 전 모든 실행에서 돈 테스트뿐이다(`fix.mjs:588`). 불안정한 파일에서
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
  (`fix.mjs:10-39`). 테스트 glob이나 CI 설정을 바꿔 테스트를 빼는 길은 막혀 있다.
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
  않았다(`docs/bugs/active/auto-fix-revert-refused-as-tests-dropped.md`).

## Hypotheses

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 측정 범위 밖 테스트 코드를 바꾼 약화가 PR로 열릴 수 있다 | `fix.mjs:694`, `fix.mjs:1375`, `fix.mjs:736`, `fix.mjs:122` | 코드 경로 확인 | confirmed |
| H2 | 보완1을 그대로(범위 밖 전부 되돌림) 적용하면 같은 실패 로그의 다른 파일을 고친 정당한 수정이 버려진다 | `fix.mjs:299-318`, `record.mjs:41`, `record.mjs:300` | 코드 경로 확인 | confirmed |
| H3 | 테스트를 두고 단언만 지운 약화가 실제로 나온다 | ImpossibleBench는 삭제가 아니라 수정을 보고 | 연습 변경 2건의 단언 줄 비교 | ruled-out(연습 데이터 범위) |

## Verification

| 확인 항목 | 관련 가설 | 방법 또는 데이터 | 판단 기준 | 결과 | 해석 |
| --- | --- | --- | --- | --- | --- |
| 측정 밖 테스트 파일 처리 | H1 | `fix.mjs` 판정과 PR 본문 코드 | PR이 열리는 경로가 있으면 지지 | 경로 있음 | H1 confirmed |
| 실패 로그의 다른 파일 처리 | H2 | `fingerprint`, 이슈 단위, 중단 한도 | 같은 이슈에 묶이면 지지 | 같은 이슈 | H2 confirmed |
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
   자체가 검사 대상인 파일이 섞인다.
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

확정한 내용은 `docs/proposals/active/post-merge-auto-fix-test-scope.md`에 있다.

남는 한계:

- 공유 보조 코드를 통한 단언 완화는 잡지 못한다(보완2·3의 범위).
- import가 아니라 파일로 읽는 테스트 데이터는 측정 파일이 쓰는 것으로 인식되지 않아 되돌려질
  수 있다. 정당한 수정이 실패하는 쪽이라 약화가 통과하지는 않는다.
- 에이전트가 건드리지 않았지만 바뀐 제품 코드와 관련된 테스트를 돌릴지는 보완4에서 정한다.

### 보완2. 단언이 있던 테스트가 단언 0개가 됨 (검토 전)

후보 근거: eslint-plugin-jest `expect-expect`. 테스트별 단언 호출 횟수를 수정 전후로 비교하는
안은 레퍼런스가 없고, 연습 변경 2건에서 단언 개수가 줄지 않아(H3) 제외했다.

### 보완3. 테스트 기한·반복 횟수 증가 표시 (검토 전)

후보 근거: 연습 보고서 F1. 막지 않고 표시만 한다. 정답으로 삼은 사람의 수정도 기한을 늘렸으므로
지시문으로 금지하지 않는다.

### 보완4. 제품 코드도 바꾼 수정을 원래 테스트로 측정 (검토 전)

후보 근거: SWE-bench의 PASS_TO_PASS. 보완1의 루프와 연결된다. 다른 테스트를 깨뜨린 PR이 열린
뒤에야 `check.yml`에서 드러나는 문제도 여기서 정한다.

### 검토하지 않기로 한 것

| 후보 | 이유 |
| --- | --- |
| 뮤테이션 비교(StrykerJS) | 대상이 주로 불안정한 테스트라 결과가 흔들린다. 관찰된 약화 의심(재는 구간 변경)을 잡지 못한다. node:test 전용 실행기가 없어 command runner로 돌려야 하고 느리다 |
| "테스트 기한을 늘리지 말라"는 지시 | 정답 수정까지 막는다(F1) |

## Conclusion

- Current conclusion: 보완1은 결정했다. 보완2~4는 검토 전이다.
- Remaining uncertainty: 실제 실패에서 범위 밖 테스트 코드 변경이 얼마나 나오는지, revert가
  실제로 막히는지.

## Follow-up Actions

- `docs/proposals/active/post-merge-auto-fix-test-scope.md`: 보완1 실행 명세
- `docs/bugs/active/auto-fix-revert-refused-as-tests-dropped.md`: revert가 막히는 결함
- 보완4까지 결정한 뒤 "자동 수정은 에이전트가 고친 테스트를 판정 기준으로 삼지 않는다"는
  원칙을 ADR로 남긴다.
- 핸드북 `docs/handbook/ci/post-merge-auto-fix/test-weakening.html`은 구현 PR에서 갱신한다.

## Review Checklist

- [x] 모든 `TODO`를 처리했고, 빈 값은 "없음" 또는 "아직 불명확"처럼 이유가 드러나게 남겼다.
- [x] `status`는 `active` 또는 `completed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `owners`, `related`, `primary-area`, `observed-environments`를 채웠다.
- [x] 증상, 사용자 영향, 발생 빈도, 심각도, 재현 조건, 환경 메모가 구분되어 있다.
- [x] 코드로 확인된 사실과 런타임에서 확인해야 하는 사실이 분리되어 있다.
- [x] 주요 가설마다 ID, 근거, 확인 방법이 있고, 현재 판단은 README의 가설 판단값을 사용했다.
- [x] Verification 표에 관련 가설 ID, 확인 방법, 판단 기준, 결과, 해석을 기록했다.
- [x] 후속 조치를 proposal, 버그 문서, ADR 예정으로 연결했다.
- [ ] 완료 문서라면 `completed-at`, `conclusion-summary`, `follow-up`이 실제 조사 결과와 일치한다.
