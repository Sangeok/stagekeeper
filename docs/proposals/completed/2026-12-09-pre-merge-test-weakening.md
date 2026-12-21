---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-09"
approved-by: "user:Sangeok"
approved-at: "2026-12-09"
approval-scope: "구현 착수(Proposal 1~8절, 1~3단계). 단계별 PR 병합, 3단계 평가자의 사전 평가와 구독 토큰 사용은 따로 승인"
completed-at: "2026-12-09"
verification-summary: "1단계(#617)는 저장소 테스트 파일 378개에서 문제 0으로 check/weakening을 켰다. 2단계(#622)는 연습 PR #624에서 이유 없는 삭제가 failure, 본문 수정 후 같은 커밋 success였다. 3단계(#631)는 평가지 40개를 매회 맞혔고, 임시 base 연습 PR #632에서 느슨해진 단언이 failure, 이유를 쓰자 재사용으로 success, 평가 중 본문 수정은 앞선 실행을 기다린 뒤 success였다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/handbook/ci/check-required/test-weakening-plan.html"
  - "docs/ADR/0010-judge-auto-fixes-by-original-tests.md"
  - "docs/ADR/0013-check-screen-evidence-with-a-commit-status.md"
  - "docs/proposals/completed/2026-12-08-post-merge-auto-fix-test-scope.md"
  - "docs/architecture/testing/writing.md"
  - "docs/ADR/0014-list-weakened-tests-with-a-commit-status.md"
  - "docs/ADR/0015-keep-evals-in-a-root-evals-folder.md"
  - "docs/ADR/0016-judge-loosened-test-lines-with-a-model.md"
---

# 병합 전 PR의 테스트 약화를 막고 드러낸다

## Summary

병합 전 PR이 테스트를 약하게 만드는 길을 두 종류로 나눠 다룬다. 판정 기준이 있는 약화(단언 0개, 조건 없는
skip·todo, PR에서 돌지 않는 테스트 파일과 거르기 옵션)는 `check.yml`의 필수 검사로 막는다. 기준이 없는 약화
(테스트 삭제·이름 변경, 단언 일부 삭제, 같은 줄 완화, 기한·반복 증가)는 목록과 LLM 평가로 드러내고, PR 본문의
"## 테스트 변경" 절에 파일별 이유가 없으면 커밋 상태 `test-changes`를 실패로 쓴다. 판정 코드는
`.github/actions/test-weakening/` 한 곳에 두고 자동 수정과 함께 쓰며, PR이 아니라 dev 쪽 사본으로 실행한다.
결정 1-1~1-8은 2026-12-08 사용자와 하나씩 정했고 [핸드북](../../handbook/ci/check-required/test-weakening-plan.html)에
기록했다. 1-4의 결과 방식은 2026-12-09 [ADR 0013](../../ADR/0013-check-screen-evidence-with-a-commit-status.md)에 맞춰
job 실패에서 커밋 상태로 바꿨다.

## Goal

- 단언을 모두 지우거나, 조건 없이 skip하거나, 테스트를 실행에서 빼는 PR이 병합되지 않게 한다.
- 기존 테스트를 지우거나 약하게 만든 PR은 무엇이 약해졌는지와 파일별 이유가 병합 전에 보이게 한다.
- 에이전트가 `npm run pr -- complete`로 병합하기 전에 사용자가 그 목록을 보게 한다.
- 규칙은 [테스트 작성 규칙 7절](../../architecture/testing/writing.md#7-테스트를-약하게-만들지-않는다) 한 곳, 판정 코드는 공유 모듈 한 곳에서 관리한다.
- 작업 유형: CI 검사 추가, 규칙 문서, 자동 수정 판정 코드 이동

## Proposal Size

`proposal-size`: standard

- `check.yml`, 새 workflow, 공유 모듈, `fix.mjs`, PR 템플릿, `AGENTS.md`, 규칙 문서, CI 표까지 5개 이상 파일이 바뀐다.
- PR의 병합 조건(필수 검사)이 바뀐다.

## Current State

- `check (required)`는 테스트가 통과하는지만 본다. 테스트를 지우거나 skip하거나 실행 경로에서 빼도 통과한다.
- 자동 수정은 원래 테스트로 판정하고(ADR 0010), 단언 0개(`assertionCounts`, `fix.mjs:280`)와 테스트 누락
  (`droppedTests`, `fix.mjs:734`)을 막는다. 이 판정 코드는 `fix.mjs` 안에만 있다.
- `test-writing.md` 6절에 "skip에는 환경 조건과 이유", "새 파일이 실행 명령의 검색 패턴에 포함되는지 확인"이
  문장으로만 있다.
- `pr-screens.yml`(ADR 0013, 2026-12-09)이 PR 본문을 API로 읽어 커밋 상태 `screens`를 쓴다. `pr -- complete`는
  `mergeStateStatus`가 `CLEAN`일 때만 병합하므로(`scripts/pr/github-merge.mjs:121`) 필수가 아닌 상태가 실패하거나
  판정 중이면 에이전트 병합이 멈춘다.

측정(최근 dev 병합 PR 200개, 2026-12-08):

| 항목 | 결과 |
| --- | --- |
| 단언이 있던 테스트가 0개가 된 경우 | 0 (1-2 오탐 0) |
| 조건 없는 skip·todo | 0. 추가된 skip 약 56개는 모두 조건이 있음 |
| 테스트를 지운 PR | 25개, 테스트 265개 |
| 단언이 줄어든 테스트가 있는 PR | 6개. 1-4 목록에 더해지는 것은 PR 1개, 이유 8줄 |
| 기존 테스트 코드를 바꾼 PR | 107개 (1-6 평가 대상) |
| `check.yml`을 바꾼 PR | 10개 |
| 테스트 파일 372개 중 `check.yml` 명령에 잡히지 않는 파일 | 2개. 타입 전용 1, 릴리스 전용 1 (1-8 오탐 0) |

## Scope

포함:

- 1-1 `test-writing.md` 7절과 PR 본문 "## 테스트 변경" 절
- 1-2, 1-3, 1-8: `check.yml`의 필수 검사
- 1-4, 1-5, 1-6: 새 workflow `test-changes.yml`과 커밋 상태 `test-changes`
- 1-7: 공유 모듈 `.github/actions/test-weakening/`, `fix.mjs`의 전환, dev 사본 실행, 변조 표시
- `AGENTS.md` 병합 보고 규칙, PR 템플릿, CI 표, ADR

제외:

- 저장소 규칙(ruleset)의 필수 검사에 `test-changes`를 넣는 것. ADR 0013과 같이 사람의 GitHub 화면 병합은 막지 않는다.
- `pull_request_target`으로 `check.yml` 자체의 변경까지 막는 것
- 변이 테스트(Stryker 등) 도입
- 테스트 명령을 자동 탐색 하나로 합치는 것(실행 환경이 달라 불가)

## Proposal

### 1. 규칙 (1-1)

`docs/architecture/test-writing.md`에 7절 "테스트를 약하게 만들지 않는다"를 만든다. 약화 모양마다 병합 전 PR과
자동 수정 PR의 처리, 판정 위치, 한계를 표 하나로 적는다. 6절의 skip·재시도 문장은 7절로 옮긴다. ADR 0010과
핸드북은 7절을 가리킨다. 각 행은 그 검사가 들어가는 단계의 PR에서 함께 넣는다.

### 2. 단언 0개 (1-2)

수정 전 단언이 있던 테스트가 PR 뒤 단언 0개가 되면 `check.yml`이 실패한다. 세는 방법은 자동 수정과 같다
(`assertionCounts`). 리터럴뿐인 단언은 세지 않는다. 단언을 모두 객체 메서드 보조 함수(예: `f.waitFor`) 안에서
하면 0개로 셀 수 있다는 한계는 7절에 적는다.

### 3. 조건 없는 skip·todo (1-3)

저장소의 모든 테스트 파일을 TypeScript AST로 읽어 다음을 막는다.

- `it`·`test`·`describe`·`suite`의 `.skip`·`.todo` 호출
- 옵션 `{ skip }`·`{ todo }`의 값이 리터럴이나 상수식(`true`, `"이유"`, `!0` 등)
- `if` 밖의 `t.skip()`·`t.todo()`, 하위 테스트 포함

환경 조건이나 변수로 정한 skip은 통과한다. 이 한계를 7절에 적는다.

### 4. PR에서 돌지 않는 테스트 (1-8)

모든 `*.test.*` 파일이 아래 중 하나에 잡혀야 한다. 아니면 실패하고 넣어야 할 명령을 알려 준다.

1. `check.yml`이 실행하는 npm 스크립트의 경로. 스크립트가 다른 스크립트를 부르면 따라간다.
2. `check.yml`의 직접 `node --test` 경로
3. `scripts/test-server-integration.mjs`의 `integrationCommands()` 경로. 실행하지 않고 AST로 읽는다.
4. 테스트 호출이 없는 타입 전용 파일은 `tsconfig.json`의 `include` 범위(`check`가 `tsc --noEmit`을 실행)
5. 릴리스 전용 예외 목록. 지금은 `tests/templates/` 하나

`--test-skip-pattern`, `--test-name-pattern`, `--test-only`, `--test-shard`가 `check.yml`(`env:` 포함), 실행되는
npm 스크립트, 통합 스크립트, `.npmrc`(`node-options`)에 있으면 실패한다. 근거는 elastic/kibana의
`check_jest_configs`(`orphanedTestFiles`가 있으면 CI 실패)다.

### 5. 테스트 변경 목록과 이유 (1-4, 1-5)

새 workflow `.github/workflows/test-changes.yml`이 `pull_request`의 `opened`, `edited`, `synchronize`, `reopened`,
`ready_for_review`에서 돈다. draft, 봇, fork의 PR은 건너뛴다(ADR 0013과 같음).

- 목록: PR의 merge 커밋을 첫 부모와 비교해 다음을 모은다.
  - 사라지거나 이름이 바뀐 테스트, 삭제된 테스트 파일
  - 기존 테스트에 새로 붙은 skip·todo
  - 단언 수가 줄어든 테스트
  - 변조 표시: `check.yml`, `.github/actions/test-weakening/`, `scripts/test-server-integration.mjs`,
    `check.yml` 명령이 `--import`로 불러오는 저장소 파일을 바꿈
- 본문: 실행할 때의 본문을 API로 읽는다. 목록에 테스트 파일이 있으면 그 파일마다 "## 테스트 변경" 절에
  `- <경로>: <이유>` 한 줄이 있어야 한다. 변조 표시는 이유를 요구하지 않고 보고만 한다.
- 결과: 커밋 상태 `test-changes`를 success나 failure로 쓰고, 돌리지 못하면 error로 쓴다. 목록 전체는 job 요약에
  남긴다. 상태 설명에는 빠진 파일 수를 적는다.
- 사람이 연 PR은 사람이 이유를 쓴다. 봇이 연 PR(자동 수정)은 ADR 0013처럼 건너뛴다. 자동 수정은 원래 테스트로
  판정하고 사람이 병합하므로, 처음 계획한 "`fix.mjs`가 revert PR에 절을 쓴다"는 2단계 구현에서 뺐다(2026-12-09).
- 이유는 PR을 연 쪽이 쓰므로 기록이지 방어가 아니다. 방어는 7절의 병합 보고 규칙이다.

### 6. LLM 평가자 (1-6)

같은 workflow 안에서, 기존 테스트 코드를 바꾼 PR이면 커밋이 올라올 때(`opened`, `synchronize`, `reopened`) 평가자를
돌린다.

- 입력: 바뀐 테스트 코드의 hunk. PR 코드는 실행하지 않고 diff를 데이터로만 넘긴다.
- 판단: hunk마다 엄격, 같음, 느슨, 기한·반복 증가
- 실패 조건: 느슨이나 증가인데 그 파일이 "## 테스트 변경" 절에 없음
- 평가하지 못한 hunk는 "평가 못함"으로 보고하고 실패시키지 않는다. 모델 호출 자체가 실패하면(인증, 연결, 한도)
  다른 이유로 실패하지 않는 한 상태를 error로 두어 평가자가 꺼진 것이 보이게 한다.
- 결과는 artifact(`test-evaluation-<PR head>-<base>`)로 저장한다. 본문만 고친 실행(`edited`)은 같은 커밋의
  artifact를 받아 본문만 다시 판정한다. 실행은 시작하자마자 상태를 pending으로 쓴다. 같은 커밋을 앞선 실행이 아직 평가 중이면
  그 실행이 끝나기를 기다렸다가 그 artifact와 최신 본문으로 판정한다.
- 모델은 `claude-sonnet-5-5`다. 판정 지시문은 `.github/actions/test-weakening/evaluator-prompt.md`에 두고
  `--system-prompt-file`로 넘긴다. PR의 `CLAUDE.md`를 읽지 않도록 빈 임시 폴더에서 실행한다.
- 토큰은 `E2E_CLAUDE_OAUTH_TOKEN` 구독을 쓴다. 이 step에만 넘기고 권한은 최소로 둔다. `agent-eval`,
  `pipeline-smoke`, 자동 수정과 같은 구독이며, 한도에 걸린 실행은 다시 돌린다.
- 평가지: 정답 사례 40개를 `evals/test-weakening/`에 두고(ADR 0015) `npm run evals -- test-weakening`으로 2회 돌린다.
  매회 모든 사례의 판정(느슨·기한 여부)이 맞아야 지시문이나 모델 변경을 받아들이고, 받아들일 때만 `baseline.json`을
  갱신한다. 평가지의 감시 경로(`evaluate.mjs`, `evaluator-prompt.md`, `evals/test-weakening/`)를 바꾼 PR은
  `test-changes` 요약에 돌릴 평가지가 적힌다. 알림만 하고 막지 않는다.
- 켜기 전 사전 평가: 과거 PR 107개와 일부러 약하게 만든 변경으로 오탐과 놓침을 잰다. 켤지는 결과를 보고 정한다.
- 근거: anthropics/claude-code-security-review(diff만 보고 오탐을 거름), claude-code-action 보안 안내(최소 권한,
  프롬프트 주입 대비)

### 7. 관리 위치와 변조 방지 (1-7)

- 판정 코드: `.github/actions/test-weakening/`. 단언 세기, 테스트 이름 추출, skip 찾기, 목록, 실행 경로 판정,
  본문 판정, 평가자 스크립트와 지시문. 자동 수정은 `.github/actions`만 내려받고(`post-merge-auto-fix.yml`의
  sparse checkout), `.github/`는 자동 수정의 수정 금지 경로(`fix.mjs:11`)이므로 이 위치를 쓴다.
- `fix.mjs`는 `assertionCounts`, `lostAssertions`, `droppedTests`가 쓰는 이름 추출을 공유 모듈에서 불러온다.
- 실행: `check.yml`의 약화 job과 `test-changes.yml`은 base(dev) 커밋의 판정 코드를 따로 checkout해 실행하고,
  PR에서는 테스트 코드와 설정 파일만 읽는다. dev에 판정 코드가 없으면(도입 PR) 건너뛰고 요약에 남긴다.
- 병합 보고: `AGENTS.md` 병합 절차에 "병합 허락을 구하기 전에 `test-changes`의 목록, 이유, 평가 결과,
  변조 표시를 사용자에게 보여 준다" 한 줄을 둔다.
- `prompt.md`는 언어와 정책이 다르므로 문장 일치 시험을 두지 않고, 7절 표에 위치를 적는다.

### 8. 권한

| workflow | 권한 |
| --- | --- |
| `check.yml` 약화 job | `contents: read` |
| `test-changes.yml` | `contents: read`, `pull-requests: read`, `statuses: write`, `actions: read`(평가 결과 artifact) |

## Affected Files

| 파일 | 단계 | 변경 |
| --- | --- | --- |
| `.github/actions/test-weakening/*.mjs`, `*.test.mjs` | 1~3 | 새 판정 모듈과 시험 |
| `.github/actions/post-merge-auto-fix/fix.mjs`, `fix.test.mjs` | 1 | 공유 모듈 사용 |
| `.github/workflows/check.yml` | 1 | 약화 job, `required`의 `needs` |
| `.github/workflows/test-changes.yml` | 2, 3 | 새 workflow |
| `.github/pull_request_template.md` | 2 | "## 테스트 변경" 칸 |
| `package.json` | 1 | `test:architecture`, `test:scripts`에 새 시험 경로 |
| `docs/architecture/test-writing.md` | 1, 2, 3 | 7절 |
| `docs/architecture/verification.md` | 1, 2 | CI 표 행 |
| `AGENTS.md` | 2 | 병합 보고 규칙 |
| `docs/ADR/` | 2 | 커밋 상태 `test-changes`의 결정 기록 |
| `docs/handbook/ci/check-required/` | 각 단계 | 동작 설명 페이지, plan 페이지 갱신 |
| `.github/actions/test-weakening/evaluate.mjs`, `evaluator-prompt.md` | 3 | 평가자와 판정 지시문 |
| `evals/`, `docs/ADR/0015-*`, `docs/ADR/0016-*`, `docs/architecture/README.md` 규칙 6 | 3 | 평가지 폴더와 그 결정, 평가자 결정 |
| `docs/handbook/evals/`, `docs/handbook/index.html` | 3 | 평가지 설명 페이지 |

## Safety Analysis

- 1-2, 1-3, 1-8은 최근 PR 200개와 현재 저장소에서 오탐 0이다. 단계 1 PR에서 최신 dev로 다시 잰다.
- 1-4~1-6은 필수 검사가 아니므로 사람의 GitHub 화면 병합은 막히지 않는다. 판정 오류가 나도 사람이 넘을 수 있다.
- 판정 코드는 dev 사본으로 돌고 PR 코드를 실행하지 않는다. `statuses: write` 토큰은 상태를 쓰는 step에만 넘긴다.
- 평가자는 사전 평가 전에는 켜지 않는다. 평가 못함은 실패가 아니다.
- `fix.mjs` 전환은 동작을 바꾸지 않는다. 기존 `fix.test.mjs`가 그대로 통과해야 한다.

## Approval

- 승인 범위는 제안서 전체의 구현 착수다. 단계별 PR 병합은 각각 사용자의 명시적 허락을 받는다.
- 3단계의 평가자 사전 평가와 구독 토큰 사용은 따로 승인받는다. 2026-12-09 사용자가 승인했고(모델 `claude-sonnet-5-5`),
  평가지는 루트 `evals/`에 두기로 정했다(ADR 0015).

## Execution Plan

1. 1단계: 공유 모듈, `fix.mjs` 전환, 1-2·1-3·1-8 job(`check.yml`), 7절의 해당 행, CI 표, `package.json` 경로
2. 2단계: `test-changes.yml`의 목록과 본문 판정(1-4·1-5), PR 템플릿, `AGENTS.md` 병합 보고, ADR 0014,
   7절의 해당 행, CI 표
3. 3단계: 평가자(1-6). 사전 평가 → 결과 보고 → 켜기 승인 → 7절의 해당 행
4. 단계마다 핸드북 동작 설명 페이지를 갱신하고, 끝나면 plan 페이지의 "구현 전" 표시를 고친다.

## Verification Plan

- 단위 시험: 공유 모듈의 각 판정(통과·실패 사례), `fix.test.mjs` 전체
- 저장소 전체에 1-2·1-3·1-8을 실행해 실패 0 확인
- 과거 PR 재생: 최근 PR 200개에 1-4·1-5 목록을 다시 만들어 측정값(25개, 6개)과 대조
- 일부러 약하게 만든 연습 PR(skip 추가, 단언 삭제, 경로 밖 이동, 거르기 옵션)로 각 검사가 걸리는지 확인 후 닫음
- `npm run check`, `npm run test:architecture`, `npm run verify:ci-coverage`, `npm run verify:fsd`,
  `npm run verify:server`, `npm run verify:shared`

## Verification Results

- 1단계(PR #617, 2026-12-09): 공유 모듈과 `check/weakening`을 켰다. 저장소 테스트 파일 378개에서 단언 0개, 조건 없는
  skip, PR에서 돌지 않는 테스트가 0건이었고 `fix.test.mjs`가 그대로 통과했다.
- 2단계(PR #622, ADR 0014는 #627에서 accepted): 연습 PR #624에서 이유 없이 테스트 하나를 지우자 `test-changes`가
  failure였고, 본문에 이유를 쓰자 같은 커밋에서 success로 바뀌었다.

3단계 사전 평가(2026-12-09, 승인 범위 안에서 구독 토큰 사용):

- 정답 사례 40개(느슨 19, 기한 7, 엄격 7, 같음 7): `claude-sonnet-5-5`와 `claude-haiku-5-5` 모두 40/40. 정리용 `rm`
  재시도를 기한 증가로 본 첫 판정을 보고 지시문에 "임시 파일 정리용 재시도와 제한 시간은 같음" 한 줄을 더했다.
- 과거 PR: dev의 최근 병합 200개 중 기존 테스트 파일에 지우거나 바꾼 줄이 있는 77개, hunk 553개, 호출 87회. 평가 못함
  53개(대부분 hunk 163개인 #558). sonnet이 1-4·1-5 목록 밖에서 새로 잡은 PR은 3개(#403 제한 시간 증가, #493
  `equal`→`includes`, #529 skip 제거와 좁아진 비교)이고 두 번 돌려도 같았다. 두 실행 사이에 판정이 바뀐 hunk 6개는 모두
  1-4·1-5가 이미 목록에 올린 파일이었다. haiku는 5개 PR을 잡았다. sonnet 한 바퀴는 약 2분, 정가 환산 약 $0.6이었다.
- 지시문을 `evaluator-prompt.md`로 옮긴 뒤 `npm run evals -- test-weakening`을 2회씩 두 번 돌렸다. 판정은 4회 모두 40/40,
  네 판정의 정확한 일치는 39/40(case-39 제한 시간 추가를 엄격이 아니라 같음으로 봄), 40/40, 40/40, 40/40이었다.
  결과가 갈리는 판정만 통과 기준으로 삼고 정확한 일치는 보고한다.
- 임시 base 시험(PR #632, base `harness/test-weakening-trial-base`, 2026-12-09): `assert.equal(..., null)`을
  `assert.ok(!...)`로 바꾸자 평가자가 looser로 판정해 `test-changes`가 failure였고, 본문에 이유를 쓰자 같은 커밋에서
  모델을 다시 부르지 않고 success가 됐다. 새 커밋을 올린 직후 본문을 고친 실행은 앞선 실행의 평가(조각 216개, 약 70초)가
  끝날 때까지 기다렸다가 그 artifact와 최신 본문으로 success를 썼다. 같은 의미로만 바꾼 조각 216개(파일 118개)에서 잘못
  잡은 것은 없었다. 실행마다 시작할 때 pending이 먼저 기록됐다.

## Risks and Rollback

- 오탐으로 PR이 막힘: 1-2·1-3·1-8은 job을 `needs`에서 빼는 revert로 되돌린다. `test-changes`는 필수 검사가 아니다.
- 평가자 오탐·비용: 평가 step만 끄면 목록과 본문 판정은 남는다.
- `check.yml`에서 약화 job을 지우는 PR은 막지 못하고 변조 표시로만 보인다.
- 실행 코드로 `node:test`를 바꿔치기하는 것은 막지 못하고, 미리 불러오는 파일의 변경만 보고한다.
- 본문을 읽고 상태를 쓰는 사이의 다른 편집은 ADR 0013과 같이 마지막 판정이 예전 값일 수 있다. 다시 고치거나 job을
  다시 돌리면 덮어쓴다.

## Completion or Closure Notes

완료 기록:

- completed-at: 2026-12-09
- verification-summary: 위 Verification Results와 front matter의 요약.
- implementation PR/commit: 핸드북 결정 페이지 [PR #610](https://github.com/Sangeok/stagekeeper/pull/610), 제안서
  [PR #613](https://github.com/Sangeok/stagekeeper/pull/613), 1단계 [PR #617](https://github.com/Sangeok/stagekeeper/pull/617)
  (병합 `028549b0`), 2단계 [PR #622](https://github.com/Sangeok/stagekeeper/pull/622)(병합 `86cd5902`)와
  [PR #627](https://github.com/Sangeok/stagekeeper/pull/627), 3단계 [PR #631](https://github.com/Sangeok/stagekeeper/pull/631)
  (병합 `396b88e8`).
- 계획과 달라진 것: 평가지는 루트 `evals/`에 두기로 했다(ADR 0015). 평가지의 통과 기준은 네 판정의 정확한 일치가 아니라
  결과가 갈리는 판정(느슨·기한 여부)이다. 같은 커밋을 앞선 실행이 평가 중이면 pending을 쓰지 않고 그 실행을 기다린다.
- 남은 일: `plugin/evals/`를 `evals/plugin/`으로 옮기는 일(ADR 0015, `agent-eval` 실행으로 확인)과 평가지 실행 결과를
  작업 폴더 밖에 쓰는 일은 별도 PR로 한다. 평가자의 실제 PR 판정은 처음 몇 개 PR에서 오탐과 error를 지켜본다.

## Review Checklist

- [x] 결정 1-1~1-8과 핸드북 plan 페이지가 일치한다.
- [x] 1-4의 결과 방식이 ADR 0013과 같다.
- [x] 판정 코드가 dev 사본으로 돌고 PR 코드를 실행하지 않는다.
- [x] 단계마다 7절, CI 표, `needs`, `package.json` 경로가 함께 바뀐다.
