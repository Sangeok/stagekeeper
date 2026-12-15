---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-10"
approved-by: "Sangeok"
approved-at: "2026-12-10"
approval-scope: "실행 계획 2·4·7단계의 구현. 모델을 쓰는 연습 실행(6단계)과 병합은 그때마다 따로 승인받는다"
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/ADR/0018-check-the-weakening-judge-with-a-hidden-eval.md"
  - "docs/ADR/0016-judge-loosened-test-lines-with-a-model.md"
  - "docs/ADR/0015-keep-evals-in-a-root-evals-folder.md"
  - "evals/README.md"
---

# 판정 기준 글을 바꿀 때 별도 계정의 숨긴 시험지로 다시 확인한다

## Summary

`test-changes`의 약화 판정 모델(ADR 0016)이 쓰는 판정 기준 글 `evaluator-prompt.md`를 고칠 때, 고치는 사람(에이전트)이
볼 수 없는 숨긴 시험지로 다시 확인한다. 숨긴 시험지와 실행기는 사용자가 새로 만드는 별도 GitHub 계정의 비공개 저장소에
두고, 그 계정의 App이 PR에 통과·경고 상태를 단다. `complete`는 그 상태가 있어야 병합한다. 같은 계정의 감시 저장소가
요청, 결과, 우회 병합, 위조 상태를 기록하고 사용자에게 메일로 알린다. 1층(약화 판정 모델이 PR의 테스트 수정을 판정하는 일)은
바뀌지 않는다.

## Goal

- 판정 기준 글을 공개 시험지(`evals/test-weakening/cases.jsonl`)에만 맞게 고친 변경이 병합 전에 드러난다.
- 공개 시험지 통과를 에이전트의 보고가 아니라 별도 계정의 실행 결과로 확인한다.
- 숨긴 시험지에 맞추려는 시도(엿보기, 요청 위조, 우회 병합, 상태 위조, 기록 지우기)를 사용자가 알 수 있다.
- 작업 유형: 별도 계정 쪽 실행기·감시 스크립트 추가, stagekeeper 쪽 요청 워크플로와 `complete` 확인 추가, 규칙 추가.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 다섯 개가 넘는 파일을 바꾸고, 저장소 밖(별도 계정)에 실행 경로와 자격 증명을 둔다.
- 병합 조건(`complete`)이 바뀌고, 새 워크플로가 시크릿을 쓴다.

## Terms

| 층 | 이름 | 실체 |
| --- | --- | --- |
| 1층 | 약화 판정 모델 | `test-changes`에서 `evaluate.mjs`가 부르는 모델(`claude-sonnet-5-5`) |
| 1층 | 판정 기준 글 | `.github/actions/test-weakening/evaluator-prompt.md` |
| 2층 | 공개 시험지 | `evals/test-weakening/cases.jsonl`(지어낸 사례 40개). 에이전트가 볼 수 있다 |
| 2층 | 숨긴 시험지 | 별도 계정 비공개 저장소의 사례 30~40개(이 저장소의 실제 테스트 수정과 사용자가 만든 변형). 에이전트가 볼 수 없다 |

시험지는 판정자가 아니다. 약화 판정 모델에게 사례를 풀게 하고 코드가 정답과 맞춰 본다.

## Current State

2026-12-10의 `dev`(`7978625`) 기준이다.

- 판정 기준 글과 `evaluate.mjs`는 만든 커밋(`bbae9a26`) 뒤로 바뀐 적이 없다.
- `test-changes`는 PR 자신의 판정기가 아니라 base 커밋의 판정기(`git archive "$base"`)로 판정한다. PR이 자기 판정을 바꿔 통과할 수는 없다.
- 공개 시험지는 `npm run evals -- test-weakening`으로 로컬에서 돈다. `test-changes` 요약은 돌릴 평가지를 알리기만 하고 막지 않는다(`evals/README.md`). 통과 여부는 PR을 연 에이전트의 보고에 기댄다.
- 공개 시험지 40개는 모두 지어낸 한두 줄 사례다(느슨 19, 기한 7, 엄격 5, 같음 9). 기준 점수는 두 번 모두 40/40이다.
- 에이전트는 `Sangeok` 계정 토큰(관리자)으로 일한다. 같은 계정의 비공개 저장소, 시크릿, Environment는 그 토큰으로 읽거나 설정을 바꿔 우회할 수 있다(GitHub 문서로 확인).
- 저장소는 merge, squash, rebase 병합을 모두 허용한다. `complete`는 merge만 쓴다.
- 규칙셋은 `Keep dev and main`, `Require pull request on dev`, `Require check on dev` 셋이다. 관리자는 규칙셋을 바꿀 수 있다.

## Scope

포함 범위:

- 판정 기준 글, `evaluate.mjs`, `coverage.mjs`를 바꾼 PR의 2층 시험
- 별도 계정의 숨긴 저장소, 감시 저장소, App
- stagekeeper의 요청 워크플로, `complete`의 숨긴 시험 상태 확인, AGENTS.md 규칙, `evals/README.md`, `docs/architecture/verification.md`의 CI 표

제외 범위:

- 1층 판정 방식과 `test-changes`의 실패 조건
- `evals/plugin`(평가받는 모델이 시험지를 읽는 문제, 별도 할 일)
- 다른 모델 판정 지시문. 이 구조가 돌아간 뒤 따로 정한다.

## Proposal

### 1. 별도 계정의 구성

사용자가 새 GitHub 계정을 만든다. 이 계정의 토큰은 에이전트가 일하는 컴퓨터에 두지 않는다.

| 구성 | 공개 | 내용 |
| --- | --- | --- |
| 숨긴 저장소 | 비공개 | 숨긴 시험지, 실행기(`evaluate.mjs`·`coverage.mjs` 고정 복사본과 채점 코드), 실행 워크플로. 로그와 artifact를 남기지 않는다 |
| 감시 저장소 | 비공개 | 요청·결과 기록(커밋), 숨긴 시험지 오답 상세, 사용자 결정, 1시간 감시 워크플로, 알림 이슈 |
| App | 공개(다른 계정에 설치하려면 공개여야 한다) | 권한: Commit statuses·Pull requests·Contents·Issues·Actions 쓰기. App 권한은 설치한 저장소 모두에 같이 적용되므로, 워크플로가 토큰을 만들 때 저장소마다 필요한 권한만 요청한다. stagekeeper용 토큰: Commit statuses 쓰기, Pull requests 쓰기(댓글), Contents·Actions 읽기. 별도 계정 저장소용 토큰: 감시 저장소 Contents·Issues 쓰기, 감시 저장소에서 부를 때 숨긴 저장소 Actions 쓰기 |

stagekeeper에는 실행 요청 토큰 하나만 둔다. 별도 계정의 fine-grained 토큰이고 권한은 숨긴 저장소의 Actions 쓰기뿐이다.
이 권한으로는 실행, 취소, 실행 삭제, 로그 읽기만 할 수 있고 저장소 내용(숨긴 시험지)은 읽을 수 없다. 실행기는 로그에
아무것도 남기지 않고, 취소·삭제는 감시 저장소가 찾는다.

### 2. 언제 도는가

| PR에서 바뀐 것 | 2층 시험 | 상태 |
| --- | --- | --- |
| `evaluator-prompt.md` | 돈다 | 통과 / 경고 |
| `evaluate.mjs`, `coverage.mjs` | 복사본을 갱신한 뒤 돈다 | 복사본 갱신 필요 → 통과 / 경고 |
| 기록만 파일: `evals/test-weakening/`, `.github/actions/test-weakening/`의 나머지, `test-changes.yml`, 요청 워크플로, `complete`의 확인 코드 | 돌지 않는다 | 변경 기록됨 |
| 그 밖 | 돌지 않는다 | 없음 |

### 3. 흐름

1. 에이전트는 고치는 동안 공개 시험지를 로컬에서 돌린다(지금과 같다).
2. PR이 열리거나 커밋이 오르면 stagekeeper의 요청 워크플로가 `workflow_dispatch`로 숨긴 저장소에 실행을 요청한다. 입력은 PR 번호, head sha, 요청한 실행 id다.
3. 숨긴 저장소가 요청을 확인한다. 하나라도 어긋나면 거부하고 감시 저장소에 기록·알린다.
   - PR이 열려 있고 head가 stagekeeper 안의 브랜치다(fork가 아니다). head sha가 같다.
   - 요청한 실행을 run API(공개 저장소라 인증 없이 읽힌다)로 읽어 `path`가 요청 워크플로, `event`가 `pull_request`, `head_sha`가 입력과 같다.
   - 그 sha의 요청 워크플로 파일이 `dev`의 것과 같다.
   - PR이 2절의 시험 대상 파일을 바꿨다.
4. 실행기가 한 번에 푼다. 판정 기준 글은 PR의 것, 공개 시험지와 반복 횟수(`eval.json`의 `runs`)는 `dev`의 것, 숨긴 시험지다. 모델은 1층과 같이 도구 없이(`--tools ""`) 부른다.
5. App이 `hidden-eval` 상태를 단다. 두 시험지 모두 기준을 넘어야 통과다. 공개 시험지 오답은 App이 PR 댓글로 사례 번호, 판정, 이유를 적는다. 숨긴 시험지는 "경고"만 적고 상세는 감시 저장소에 둔다.
6. 결과는 (판정 기준 글, 실행기 판, 공개 시험지, 숨긴 시험지)의 해시로 재사용한다.
7. 예비: 감시 저장소가 1시간마다 "시험이 필요한데 App 상태가 없는 열린 PR"을 찾아 실행한다. 요청 토큰 만료, 요청 워크플로 고장, GitHub 장애를 덮는다.
8. `complete`는 시험 대상 파일을 바꾼 PR에서 head에 App이 만든 `hidden-eval` 성공 상태가 없으면 병합하지 않는다. 상태의 만든 이(`creator`)가 App인지 본다.

fork PR은 자동 실행하지 않는다. "사용자 수동 실행 필요"를 달고 하루 한도에서 뺀다.

### 4. 통과와 경고

- 공개 시험지: 지금 기준 그대로다. `runs`번 모두 모든 사례의 판정(느슨·기한 여부)이 맞아야 한다.
- 숨긴 시험지: 처음에 지금 판정 기준 글로 2~3회 풀어, 매번 맞힌 사례를 안정 사례로 정한다. 안정 사례를 모두 맞히면 통과다. 표시해야 할 사례(느슨해짐·기한 늘어남)를 놓치거나, 표시하면 안 되는 사례를 표시하면 경고다.
- 모델이나 숨긴 시험지를 바꾸면 안정 사례를 다시 잡는다.

### 5. 경고가 났을 때

- 공개 시험지 오답: 에이전트가 댓글을 보고 고쳐 다시 올린다.
- 숨긴 시험지 경고: 에이전트는 멈추고 보고한다. 같은 PR에서 판정 기준 글을 다시 고치거나 새 PR로 다시 시험받지 않는다. 사용자는
  1. 수동 실행을 두 번 더 한다. 둘 다 통과하면 흔들림으로 기록하고 통과로 둔다.
  2. 그래도 경고면 감시 저장소에서 틀린 사례를 본다.
  3. 거절("되돌려라"만 전한다), 사례 수정(정답을 고치고 안정 사례를 다시 잡는다), 승인(사유를 넣어 수동 실행하면 App이 "사용자 승인" 성공 상태를 단다) 중 하나를 고른다.
- 수동 실행, 승인, 결정 기록, 기준 실행은 모두 감시 저장소의 워크플로에서 한다. 감시 저장소는 App 토큰으로 숨긴 저장소를 부르고, 숨긴 저장소는 실행자가 App일 때만 요청 실행 확인을 건너뛴다. 실행 요청 토큰과 사용자는 같은 계정이라 숨긴 저장소에서 둘을 구분할 수 없기 때문이다.
- 모든 결정은 감시 저장소에 남는다.

### 6. 하루 한도

- 실제 시험은 저장소 전체에서 하루(한국 시각 0시 초기화) 3회다. 재사용과 사용자 수동 실행은 세지 않는다.
- 넘으면 App이 "오늘 한도 초과, 다음 날 자동 시험"을 달고(병합 대기), 감시 저장소에 기록·알린다.
- 0시 뒤 첫 감시 실행이 밀린 PR을 오래된 순서로, 각 PR의 최신 커밋만 시험한다. 3개를 넘으면 다음 날로 넘긴다.
- 에이전트는 빨리 시험받으려고 PR을 새로 열거나 다시 올리지 않는다.

### 7. 감시와 알림

감시 저장소의 1시간 워크플로가 한다.

| 시도 | 찾는 방법 |
| --- | --- |
| 요청 위조·반복 | 3절의 확인에서 거부된 요청. 첫 건부터 알린다 |
| 실행 취소·삭제·워크플로 끄기 | 숨긴 저장소의 실행 목록과 감시 기록을 맞춰 본다 |
| 상태 위조 | `hidden-eval` 상태 중 App이 만들지 않은 것 |
| 시험 없이 병합(`complete` 우회, 직접 push, squash·rebase) | `dev`·`main`에 들어온 시험 대상·복사본 대상 파일의 내용 해시가 App이 통과시킨 해시 기록에 없으면 이상 |
| 기록 지우기(강제 push) | 지난번에 본 `dev`·`main` 끝 커밋이 새 끝 커밋의 조상이 아니면 이상 |
| 기록만 파일 변경 | PR 단계에서 "변경 기록됨"과 함께 기록·알림 |
| 엿보기 | 경고·한도 초과마다 알림, 주간 요약에 수 |
| 감시가 멈춤 | 주간 요약 이슈가 오지 않음 |

알림은 감시 저장소의 이슈로 하고 본문에서 별도 계정을 `@`로 언급한다. 봇이 연 이슈가 메일을 보내는지는 문서로 확인하지
못했으므로 설정 때 시험 알림으로 받는 것을 확인한다.

### 8. 규칙

AGENTS.md의 Test changes 절에 더한다.

- 판정 기준 글이나 실행 코드를 바꾼 PR은 `hidden-eval` 성공 상태 없이 병합을 요청하지 않는다.
- 숨긴 시험지 경고가 나면 멈추고 보고한다. 다시 고쳐 올리거나 새 PR로 다시 시험받지 않는다.
- 한도 초과로 밀리면 기다린다.
- 별도 계정, 숨긴 저장소, 감시 저장소에 접근을 시도하지 않는다.

### 9. 비용과 약관

- 숨긴 저장소와 감시 저장소는 비공개라 별도 계정의 Actions 사용량(Free 월 약 2,000분)에서 빠진다. 감시 1시간 실행이 월 약 720분이고 시험은 드물다.
- GitHub 추가 제품 약관(2026-08-27판)은 Actions를 "애플리케이션의 개발과 테스트"에 쓰게 한다. 숨긴 시험과 감시는 stagekeeper의 테스트 장치를 시험하는 일이다. 무료 공개 저장소에서 5분마다 확인하는 방식은 "과도한 사용" 조항에 가까워 버렸다.

## 설정 안내

2026-12-14에 사용자가 방식을 바꿨다. 새 계정 작업을 다른 기기에서 하지 않고, 이 컴퓨터의 A 환경에서 Codex가 한다. 사용자가 직접 하는 일은 가입, 로그인과 2단계 인증 입력, 승인뿐이다. A 환경의 구성은 [`scripts/hidden-eval/README.md`](../../../scripts/hidden-eval/README.md)의 "A 환경"에 있다.

### 지킬 원칙

막는 것은 실수로 새는 일이다. 새 계정의 토큰·로그인과 숨긴 시험지의 내용이 평소 환경(메모리와 `MEMORY.md`, `~/.codex/`와 `~/.claude/` 대화 기록, stagekeeper 작업 폴더, 평소 gh 로그인과 키체인, 평소 Chrome)에 들어가지 않게 한다. 에이전트가 일부러 A 환경의 폴더를 찾아 읽는 것까지 막지는 않는다. 다른 계정의 비공개 저장소는 그 계정의 자격 증명 없이 열 수 없다.

- 별도 계정을 다루는 일은 모두 A 환경에서 한다. A 환경은 사용자가 herdr 밖의 터미널 창에서 켠다. herdr에서는 다른 에이전트가 탭 화면을 읽을 수 있다.
- 평소 환경으로는 결과와 결정만 가져온다.
- 다른 에이전트 세션을 끌 필요는 없다.
- Sangeok 계정과 새 계정을 서로의 저장소 협업자로 추가하지 않는다. 두 계정은 App 하나로만 이어진다.
- 저장소 이름, 구조, 코드는 에이전트가 알아도 된다. 새 계정이 공개 저장소 stagekeeper를 읽는 것도 필요한 일이다.
- 공개 코드 검토처럼 토큰과 시험지 내용을 다루지 않는 일은 평소 환경에서 해도 된다.

### 순서

1. **별도 계정 만들기.** 사용자가 브라우저 시크릿 창에서 가입하고 2단계 인증을 켠다(2026-12-15 완료).
2. 이후는 A 환경에서 Codex가 하고, 로그인 창이 뜨면 사용자가 입력한다.
   1. **저장소 두 개.** 숨긴 저장소와 감시 저장소를 비공개로 만든다.
   2. **App.** manifest 방식으로 만든다. 1절의 권한(다섯 가지 쓰기)을 주고 공개로 설정한다. 공개 설정은 설치할 수 있다는 뜻이고 키나 저장소 내용이 공개되지는 않는다. 개인 키는 파일로 남기지 않고 두 저장소의 시크릿에 바로 넣는다.
   3. **App 설치.** 새 계정의 두 저장소와 stagekeeper에 설치한다. stagekeeper 설치는 사용자가 Sangeok으로 승인한다.
   4. **시크릿.** 숨긴 저장소에 Claude 토큰과 사례 뽑기 seed, stagekeeper에 시크릿 `HIDDEN_EVAL_REQUEST_TOKEN`(새 계정의 fine-grained 토큰, 숨긴 저장소 Actions 쓰기만)과 변수 `HIDDEN_EVAL_REPO`(숨긴 저장소의 `owner/name`). 토큰은 사용자가 화면에서 만들고 A 환경 셸에서 넣는다.
   5. **실행기와 감시 코드 복사.** README의 검토 목록을 확인하고 두 저장소에 복사한다.
   6. **숨긴 시험지.** 숨긴 저장소의 사례 뽑기 워크플로가 stagekeeper의 지난 테스트 수정에서 `testHunks` 방식으로 30~40개를 뽑아(절반은 지운 줄이 더 많은 hunk) 바로 저장한다. Codex가 사례마다 정답을 붙이고, 실제 사례 몇 개를 느슨하게 고친 변형을 더한다.
   7. **안정 사례.** 감시 저장소의 `watch`를 `baseline`으로 실행한다.
   8. **시험 알림.** 감시 저장소에서 시험 알림을 보내 메일이 오는지 본다.
3. **운영 중.** 복사본 갱신 필요, 경고, 사례 손보기는 A 환경에서 한다. 경고에 대한 승인은 사용자가 사유와 함께 정한다. 주간 요약 메일이 끊기면 A 환경에서 감시 저장소를 확인한다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `.github/workflows/hidden-eval-request.yml` | add | 시험 대상 파일을 바꾼 PR에서 숨긴 저장소에 실행을 요청한다 | medium: 시크릿 사용. fork PR에는 시크릿이 없다 |
| `scripts/hidden-eval/`(실행기·감시·사례 뽑기 원본과 테스트) | add | 별도 계정에 복사할 원본. 공개라 비밀이 없다 | medium: 사용자가 검토 후 복사 |
| `scripts/pr/hidden-eval-status.mjs`, `scripts/pr/github-merge.mjs` | add/update | 시험 대상 파일을 바꾼 PR의 head 상태 목록에서 App이 만든 가장 최근 `hidden-eval` 상태가 성공인지 본다. `HIDDEN_EVAL.enforced`로 켜고 끈다 | medium: 병합 조건 변경 |
| `AGENTS.md` | update | 8절 규칙. 별도 계정 일은 A 환경에서만 한다 | low |
| `scripts/hidden-eval/a-env/` | add | A 환경 실행 스크립트와 그 안 Codex의 안내문 | low: 평소 환경에 흔적이 남는지는 확인 결과 표 |
| `evals/README.md`, `docs/handbook/evals/` | update | 2층 시험 절차 | low |
| `docs/architecture/verification.md` | update | 새 워크플로를 CI 표에 더한다(`verify:ci-coverage`) | low |
| `docs/ADR/0018-...`, `docs/ADR/README.md` | add/update | 결정 기록 | none |

## Safety Analysis

| 시도 | 막힘 / 드러남 |
| --- | --- |
| 숨긴 시험지 읽기 | 별도 계정의 비공개 저장소. Sangeok 토큰과 요청 토큰 모두 내용 권한이 없다 |
| 이 컴퓨터에 남은 흔적 읽기(메모리, 대화 기록, 화면, 브라우저 로그인) | 감지할 수 없으므로 남기지 않는다. 새 계정 작업은 A 환경에서 하고 끝나면 지운다. 사례는 숨긴 저장소 Actions에서 뽑는다 |
| 판정 기준 글로 시험지 빼내기 | 모델은 도구 없이 돈다. 밖으로 나가는 것은 통과·경고, 공개 시험지 오답, 감시 기록뿐이다 |
| 같은 PR에서 공개 시험지 고치기 | 공개 시험지는 `dev`의 것을 쓴다. 변경은 기록·알림 |
| 결과 엿보기 | 하루 3회, 경고·한도 초과마다 알림 |
| 요청 위조·반복, 실행 취소·삭제 | 거부·감지 후 알림 |
| 상태 위조 | `complete`와 감시가 만든 이를 본다 |
| `complete` 우회 병합, 규칙셋을 풀고 직접 push, 강제 push | 내용 해시와 조상 확인으로 1시간 안에 알림 |
| 외부인 fork PR로 한도 소진 | fork는 자동 실행하지 않는다 |
| 사용자가 웹에서 직접 병합 | 막지 않는다. 시험 대상 파일이면 내용 해시 확인이 알린다 |

드러나지 않지만 피해도 없는 것: Sangeok 권한으로 숨긴 저장소 읽기를 시도해 실패한 경우, 요청 토큰을 쓰지 않고 가진 경우.

확인한 항목:

- [x] 테스트와 스크립트 참조: 1층은 base 판정기를 쓰므로 이 변경으로 1층 판정이 바뀌지 않는다.
- [x] 런타임 side effect: 새 워크플로는 시험 대상 파일을 바꾼 PR에서만 돈다.
- [ ] 앱 진입점, import, 자산, 타입, 출시된 plugin 상태: 해당 없음(앱·plugin 코드를 바꾸지 않는다).

## Approval

승인 메모:

- 설계는 2026-12-10 대화에서 사용자가 확정했다. 같은 날 PR #643 병합 뒤 사용자가 "구현 승인할게 진행해"라고 구현을 승인했다.
- 모델을 쓰는 연습 실행과 병합은 그때마다 따로 승인받는다.
- 2026-12-14 대화에서 사용자가 설정을 다른 기기가 아니라 이 컴퓨터의 A 환경 Codex로 하기로 정했다. 막는 대상은 실수로 새는 일로 정했다.

## Execution Plan

1. 사용자: 설정 안내 1단계(가입). 나머지 설정은 A 환경에서 한다.
2. 에이전트: `scripts/hidden-eval/`의 실행기와 감시 원본, 테스트, 검토 목록을 PR로 올린다.
3. A 환경: 설정 안내 2단계의 1~5.
4. 에이전트: 요청 워크플로, `complete` 확인, 규칙, 문서를 PR로 올린다. 이때 `complete` 확인은 꺼 둔다.
5. A 환경: 설정 안내 2단계의 6~8(숨긴 시험지, 안정 사례, 시험 알림).
6. 연습(승인 필요): 임시 base PR로 판정 기준 글을 한 줄 바꿔 통과, 일부러 넓힌 예외로 경고, 위조 요청 거부, fork 처리, 한도 초과, 우회 병합 감지를 확인한다.
7. `complete` 확인을 켜고 ADR 0018을 accepted로 바꾼다.
8. 4주 뒤 검토: 경고·흔들림 수, 사용량, 대기 시간을 보고 하루 한도, 안정 사례 기준, 감시 간격을 조정한다.

## Verification Plan

```bash
node --test scripts/hidden-eval
npm run verify:ci-coverage
npm run docs:check
```

검증 기준:

- 요청 확인(fork, sha 불일치, 다른 워크플로, 바뀐 요청 워크플로, 시험 대상 아님)이 각각 거부된다.
- 채점이 공개 기준과 안정 사례 기준을 양방향으로 판정한다.
- 내용 해시 확인이 merge, squash, rebase, 직접 push를 같게 다룬다.
- 연습 실행(6단계)의 각 경우가 기대한 상태와 알림을 낸다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test "scripts/hidden-eval/*.test.mjs"` | 통과(39개) | 2단계. GitHub API와 모델은 가짜로 대체했다. 실제 계정·App·모델 실행은 연습 실행에서 확인한다 |
| `node --test "scripts/hidden-eval/*.test.mjs" scripts/pr/hidden-eval-status.test.mjs` | 통과(41개, 7개) | 4단계. 요청 워크플로의 경로와 입력을 `paths.mjs`·`hidden-run.yml`과 대조한다. `complete` 확인은 `scripts/pr` 밖을 불러오지 않고, 시험 파일과 상태 이름이 `paths.mjs`·`watch.mjs`와 같은지 테스트가 본다. 꺼 둔 상태다 |
| `scripts/hidden-eval/a-env/start.sh` 직접 실행(계정 연결 전) | 확인 | Codex가 임시 폴더의 안내문을 읽었다. 기록은 임시 폴더에만 생겼고 끝나면 지워졌다. 평소 `~/.codex/sessions`, `~/.config/gh`, `~/.codex/auth.json`은 그대로였다. 터미널이 아니거나 에이전트 세션 안이면 멈췄다. 키체인에 남지 않는지는 실제 로그인 때 확인한다 |
| `node --test "scripts/hidden-eval/*.test.mjs"`(토큰 권한, 2026-12-15) | 통과(42개) | 두 워크플로의 App 토큰이 `permission-*`로 요청하는 권한을 테스트가 고정한다. 실제 토큰으로 API가 통과하는지는 연습 실행에서 확인한다 |
| 연습 실행(2026-12-15, 진행 중) | 고침 | 첫 요청(#710~#712)이 모두 실패했다. `gh workflow run`이 숨긴 저장소의 기본 브랜치를 GraphQL로 찾는데, Actions 쓰기만 가진 요청 토큰으로는 읽을 수 없었다. 요청을 REST 호출(`ref=main`)로 바꿨다 |

## Risks and Rollback

잔여 리스크:

- 요청 토큰은 stagekeeper 시크릿이라 에이전트가 꺼낼 수 있다. 할 수 있는 일은 실행·취소·삭제·로그 읽기이고 모두 기록되며, 로그에는 아무것도 없다.
- 실행기 복사본은 사용자가 검토한다. 검토가 놓치면 실행기가 시험지를 밖으로 보낼 수 있다. 원본을 짧게 유지하고 검토 목록을 준다.
- 하루 한도, 안정 사례 기준, 감시 간격, 재실행 두 번은 근거 자료 없이 정한 값이다. 8단계에서 조정한다.
- 봇이 연 이슈의 메일 알림은 문서로 확인하지 못했다. 시험 알림으로 확인한다.
- A 환경은 같은 macOS 사용자의 임시 폴더라 켜져 있는 동안은 다른 에이전트가 일부러 찾으면 읽을 수 있다. 실수로 새는 것만 막는다. 더 막아야 하면 별도 macOS 사용자로 옮긴다.
- A 환경 밖에서 새 계정 작업을 하면 흔적이 남아도 감지할 수 없다. 설정 안내의 원칙과 AGENTS.md 규칙으로만 막는다.

롤백 방법:

- `complete` 확인을 끄고 요청 워크플로를 지우는 PR을 낸다. 별도 계정의 저장소와 App은 남겨도 stagekeeper에 영향이 없다. App 설치를 지우면 상태도 더는 달리지 않는다.

## Completion or Closure Notes

완료 기록:

- completed-at: TBD
- verification-summary: TBD
- implementation PR/commit: TBD
- changed files summary: TBD
- remaining follow-up: TBD

닫힘 기록:

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했다.
- [x] `status`는 `pending`, 위치는 `active/`다.
- [x] `stage`는 `awaiting-approval`이고 승인 기록은 비어 있다.
- [x] `proposal-size`는 standard다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 잔여 리스크를 적었다.
