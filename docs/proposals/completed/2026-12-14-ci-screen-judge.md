---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-13"
approved-by: "user:Sangeok"
approved-at: "2026-12-13"
approval-scope: "설계 확정(2026-12-11~13 대화). Proposal 1~14절의 구현 착수. 각 PR 병합, 연습 PR, main 승격과 그 게이트, 판정 강제 켜기, ADR-0019의 accepted 전환은 따로 승인"
completed-at: "2026-12-14"
verification-summary: "장면 연습 PR #682와 판정 연습 PR #687, #689에서 연습 기준을 모두 확인했다. 강제를 켠 뒤 첫 실제 화면 PR #694는 판정이 멈추고 사용자가 이유를 말해 넘긴 뒤 병합됐다. #694에서 드러난 바뀌기 전 문장 멈춤(#695)과 그 뒤 찾은 옅은 색 놓침(#697), 장면 상태 짐작(#698)을 고친 뒤 연습 PR #702에서 셋을 CI로 확인했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md"
  - "docs/ADR/0017-capture-changed-screens-in-ci.md"
  - "docs/ADR/0013-check-screen-evidence-with-a-commit-status.md"
  - "docs/ADR/0016-judge-loosened-test-lines-with-a-model.md"
  - "docs/ADR/0011-attach-screen-media-to-pull-requests.md"
  - "docs/proposals/completed/2026-12-10-ci-screen-capture.md"
  - "docs/architecture/verification.md"
---

# 화면 파일을 바꾼 PR은 모델이 CI 사진을 PR 설명과 맞춰 보고, 어긋나면 병합을 멈춘다

## Summary

화면 파일을 바꾼 PR마다 CI 촬영([ADR-0017](../../ADR/0017-capture-changed-screens-in-ci.md))이 끝나면,
dev에서 도는 판정 workflow가 바뀐 화면의 사진을 PR 설명과 맞춰 본다. 모델은 설명과 사진만 본다.
화면마다 맞음, 안 맞음, 판단 불가 가운데 하나를 받는다. 설명이 말하는 화면 상태를 어떤 사진도 보여 주지 않으면
그 문장은 장면 없음이다. 판정은 PR 댓글 하나에 색 표시와 함께 적힌다.
안 맞음, 장면 없음, 판정 실패가 나오면 `npm run pr -- complete`가 병합을 멈춘다. 멈춘 PR은 사용자의 명시적인 말과
네 가지 이유 가운데 하나가 있어야 병합된다.
클릭이나 입력을 해야 보이는 상태도 찍을 수 있게 장면(scene) 파일을 먼저 더한다.
결정과 이유는 [ADR-0019](../../ADR/0019-judge-captured-screens-against-the-pr-summary.md)에 있다.

## Goal

- 사진이 PR 설명과 어긋난 화면을 병합 전에 멈춘다. 지금은 사람이 사진을 보지 않고 "병합해"를 말한다.
- 클릭, 입력, 주소, 데이터 조작으로만 닿는 상태도 CI가 찍는다.
- 판정이 틀렸을 때 사용자가 넘길 길을 남긴다.
- 작업 유형: 장면 촬영 추가, 새 판정 workflow와 판정 도구 추가, `complete`의 병합 조건 추가, 안내 문서 수정.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 새 workflow가 공유 구독 토큰을 쓰고 PR에 댓글을 쓴다. 권한과 비밀 값의 경계를 따져야 한다.
- `complete`의 병합 조건을 더한다.
- 다섯 개가 넘는 파일을 바꾸고, 판정 workflow를 main에 한 번 올려야 한다.

## Current State

- CI 촬영은 바뀐 화면 목록과 사진을 남긴다(ADR-0017). 에이전트가 사진을 골라 붙이고, `screens`는 붙였는지만 본다
  ([ADR-0013](../../ADR/0013-check-screen-evidence-with-a-commit-status.md)). 사진이 PR이 말한 대로 나왔는지 보는
  단계는 없다. 에이전트와 사용자가 같은 Sangeok 계정을 쓰고, 사용자는 사진을 보지 않고 "병합해"를 말한다.
- 촬영은 데모 데이터로 처음 연 페이지만 찍는다. 그래서 PR의 주된 변경이 사진에 없을 때가 많다.
  - #656: 클릭하면 행 안에 열리는 확인 패널이 주된 변경이었다. 촬영에서는 `/p/demo/backlog`만 바뀌었고,
    `/p/demo/pipeline`은 같았다.
  - #660: 로그인 오류 줄, 자체 404, 오류 화면 머리글을 바꿨다. 촬영에서는 문서 페이지 두 개만 375px에서 바뀌었다.
  - #662: 행 편집과 빠른 추가를 바꿨다. 촬영에서는 Backlog의 처음 화면만 바뀌었다.
  - 최근 화면 PR 13개(#645~#669) 가운데 10개의 Summary가 주소, SQL, 클릭, 입력으로만 닿는 상태를 말한다.
  - UI 묶음 작업은 저장소 밖의 임시 클릭 스크립트로 그런 상태를 찍었다.
- `complete`는 병합 상태가 `CLEAN`일 때만 병합한다(`scripts/pr/github-merge.mjs`의 `preflight`).
  GitHub의 `UNSTABLE`은 "Mergeable with non-passing commit status"다(GraphQL `MergeStateStatus`, 2026-12-13 조회).
  그래서 필수가 아닌 상태 표시라도 실패하면 `complete`가 멈춘다. 같은 함수가 숨긴 시험 상태도 읽는다.
  `scripts/pr/hidden-eval-status.mjs`가 그 예이고, 지금은 꺼져 있다(`enforced: false`).
- 같은 저장소의 모델 판정 선례는 test-changes다(ADR-0016). base 커밋의 판정 코드로 `claude --print`를 부르고,
  공유 구독 토큰 `E2E_CLAUDE_OAUTH_TOKEN`을 쓴다(`.github/workflows/test-changes.yml`,
  `.github/actions/test-weakening/evaluate.mjs`).

2026-12-12 모델 실험. 로컬에서만 돌렸고 저장소는 바꾸지 않았다.

- 재료: #658, #659, #661, #662, #663, #664의 CI artifact로 만든 정답 사례 18개다.
  - 실제 화면 9개. 정답은 맞음이다.
  - base와 head를 바꾼 7개. 정답은 안 맞음이다.
  - 새 화면의 설명 한 문장을 바꾼 2개. 정답은 안 맞음이다.
- 방법: 사례마다 모델별로 두 번 판정했다. 화면 하나에 호출 한 번, `--tools Read`, `--effort medium`, JSON schema를 썼다.

| 모델 | 정답 | 두 번의 판정 | 화면당 비용(정가) | 중앙값 시간 |
| --- | --- | --- | --- | --- |
| `claude-sonnet-5-5` | 36/36 | 모든 사례에서 같음. 인용은 모두 설명 그대로 | 약 $0.023 | 7.3초 |
| `claude-haiku-5-5` | 33/36 | 3개 사례에서 달라짐 | 약 $0.0015 | 7.1초 |

Haiku는 세 번 틀렸다.

- 375px Backlog head를 base에만 있는 네 칸 입력으로 읽었다(헛 안 맞음).
- "Paging ... keep their arrows only"를 원래 없던 화살표를 요구하는 말로 읽었다(헛 안 맞음).
- 한 번은 9턴 뒤 답 없이 끝났다.

실험이 다루지 않은 것은 장면 없음, 실제의 작은 결함, 긴 화면이다. 실험에서 가장 긴 사진은 1280×2216이었다.

긴 사진 조사(2026-12-13):

- 8개 artifact의 실제 사진 220장 가운데 70장이 2,576px보다 길다. 2,576px는 Sonnet 5.5가 받는 긴 변의 한도다.
- 대부분 공개 페이지(홈, 문서, 개인정보, 약관, 가격)다. 375px가 많고, 1280px도 일부 있다.
- 375×5344 사진은 180×2576으로 줄어든다. 줄인 사진을 직접 보니 제목은 읽혔지만 본문은 겨우 읽혔다.
  작은 글자("Example: adding a gate on Pro or Max.")는 거의 읽을 수 없었다.

공유 구독 토큰의 사용 한도 기록(2026-12-13 조사):

- 약 6주 동안 한도에 걸린 것은 한 번이다. 2026-11-21 pipeline-smoke의 Windows 다리였고, 그날 agent-eval이 두 번
  돈 뒤였다(#416). 한도가 풀린 뒤 다시 돌려 통과했다.
- 실패한 agent-eval, pipeline-smoke, 자동 수정 실행 30개 가운데 다른 것은 한도 때문이 아니었다.
- test-changes는 115번 돌아 한 번도 실패하지 않았다.

## Scope

포함 범위:

- 장면 파일과 그 촬영(1절)
- 판정 workflow, 판정 도구, 판정 댓글(2~9절)
- `complete`의 판정 확인과 넘기기(10절)
- 에이전트 규칙, CI 표, 자동 수정 금지 목록, 안내 문서(11~14절)

제외 범위:

- 모델에 코드나 diff를 주는 것. 4절의 이유로 넣지 않는다.
- ruleset 필수 검사로 두는 것. ruleset에는 우회할 사람이 없어서, 헛 멈춤이 PR을 영원히 막는다.
- 판정이 커밋 상태를 쓰는 것. 10절의 이유로 쓰지 않는다.
- API 키. 15절의 조건이 생기면 다시 본다.
- 어두운 테마, 빈 목록 같은 데모 데이터 추가, 판정 기준으로서의 `design.md`와 `product-copy.md`.
  실제 PR이 필요로 할 때 따로 다룬다.
- 촬영 대상 넓히기. `src/fsd`, `src/app`, 장면 파일 밖은 찍지 않는다. 최근 PR 400개 가운데 화면 PR 42개가
  모두 이 범위로 찍혔다.
- draft, 봇, fork의 PR. 촬영과 같이 건너뛴다.
- Windows와 macOS에서 판정하는 것. 판정은 OS에 따라 달라지지 않는다.

## Proposal

### 1. 장면(scene) 파일

- 장면은 데이터 파일이다. `tests/screens/<name>.json`에 둔다.
  - `scripts/verify/` 밖에 두는 이유가 있다. 그 폴더가 바뀌면 판정 댓글이 "촬영 도구가 바뀜"을 표시하는데(4절),
    장면을 더하는 PR마다 그 표시가 뜨지 않게 하려는 것이다.
  - [테스트 배치 규칙](../../architecture/testing/organization.md)의 표에 `tests/screens/` 행을 더한다.
- 장면 하나에 담는 것:

  | 항목 | 내용 | 필요한 예 |
  | --- | --- | --- |
  | 주소 | 아무 주소와 query | #660은 로그인 오류와 404에 주소만으로 닿았다 |
  | 로그인 여부 | 데모 계정 로그인 또는 로그아웃 | #660의 로그인 화면 |
  | 준비 SQL, 되돌림 SQL | `stagekeeper_test_` DB에 실행하는 SQL. 둘 다 고를 수 있다 | 묶음 작업 4는 `"Subscription"` 이름을 바꿔 오류 화면을 띄웠다 |
  | 단계 | 클릭, 입력, 키 누르기, 올려 두기, 기다리기. 대상은 역할과 이름, 라벨, 글자로 고른다 | #656의 Remove 클릭 |
  | 찍을 범위 | 전체 페이지 또는 요소 하나 | 행 안의 확인 패널 |

  장면 파일은 JavaScript를 담지 않는다. 촬영 도구가 단계를 해석한다.
- 각 쪽은 자기 checkout의 장면을 읽는다. 지금 `src/app`의 경로를 쪽마다 읽는 것과 같다.
  - head에만 있는 장면은 새 화면이고, base에만 있는 장면은 없어진 화면이다.
  - head의 단계는 base 코드에서 돌지 않는다.
- 장면은 페이지와 같은 규칙으로 찍고 비교한다. 두 폭으로 찍고, 각 쪽에서 두 번 찍어 불안정을 표시한다.
  결과 표와 artifact에는 `scene:<name>`으로 나온다.
- 단계가 실패하면 그 쪽은 "찍지 못함(이유)"이다.
- 장면 한 번의 순서: 준비 SQL → 단계 → 촬영 → 되돌림 SQL → 데이터 복원.
- 데이터 복원:
  - launch가 데모 데이터를 넣은 직후, 촬영 도구가 그 상태를 같은 DB 안에 SQL로 떠 둔다.
    DB가 `@prisma/dev`라서 `pg_dump`가 없기 때문이다.
  - 장면을 한 번 돌릴 때마다 그 상태로 되돌린다.
  - "장면은 데이터를 찾은 그대로 둔다"는 약속으로는 부족하다. 이유는 두 가지다.
    - 촬영은 모든 화면을 두 번 찍는다. 첫 번째 장면이 바꾼 데이터를 두 번째가 본다.
    - base에서는 같은 클릭이 옛 동작을 할 수 있다. #656 이전에는 Remove와 Disconnect가 확인 없이 바로 실행됐다.
  - 되돌림이 바로 보이는 근거가 있다. 스키마의 id는 모두 cuid나 uuid라서 되돌릴 sequence가 없다.
    `src`에는 `"use cache"`, `unstable_cache`, `cacheTag`가 없다.
  - 앱이 떠 있는 동안 SQL로 데이터를 바꿀 수 있다는 것은 묶음 작업 4가 보였다.
- `scripts/checks/verify-pr-screens.mjs`의 `screenFiles()`가 `tests/screens/`를 화면 파일로 센다.
  - 그래야 장면만 더하거나 지운 PR도 촬영되고 판정된다.
  - 그런 PR도 `screens`의 증거가 필요하다. 사진을 붙이거나 "No screen change:" 줄을 쓴다.
- 시간: 지금 한쪽 촬영은 launch를 포함해 약 2분 30초다. 촬영 명령의 제한은 360초다. 장면이 늘어 제한을 넘으면
  그 PR에서 제한을 올린다.

### 2. 판정 실행 시작

- 촬영 workflow의 댓글 job이 현재 head의 댓글을 쓴 뒤 판정을 시작한다.

  ```bash
  gh workflow run screen-judge.yml --ref dev -f pr=<번호> -f head=<head SHA> -f capture_run=<촬영 실행 id>
  ```

  - 댓글 job에 `actions: write`를 더한다.
  - head가 옮겨져 댓글을 쓰지 않은 실행과, 화면 파일이 없어 건너뛴 실행은 판정을 시작하지 않는다.
- 판정 workflow는 dev에서 돈다. 다른 방식은 다음 이유로 쓰지 않는다.
  - `pull_request`는 PR의 workflow 파일을 쓴다. PR이 자기 판정을 바꿀 수 있다.
  - `workflow_run`과 `pull_request_target`은 기본 브랜치(main)의 파일을 쓴다. 판정 수정이 main 승격을 기다려야 한다.
- GitHub에서 `GITHUB_TOKEN`이 만든 이벤트는 새 실행을 시작하지 않는다. `workflow_dispatch`와 `repository_dispatch`만
  예외다. 그리고 `workflow_dispatch`로 시작하려면 workflow 파일이 기본 브랜치에 있어야 한다.
  그래서 판정 workflow를 main에 한 번 올린다(Execution Plan 5).
- 실행 이름은 `screen judge #<번호> <head SHA>`다.
- 판정을 시작하지 못해도 촬영 job은 성공한다(`continue-on-error`). 그 head에 판정 실행이 없으면 `complete`가 멈추고,
  에이전트가 같은 명령으로 직접 시작한다(11절).

### 3. 입력 확인

- 판정은 API로 입력을 확인한다.
  - PR: 열려 있고, base가 `dev`이며, 같은 저장소의 PR이다. 지금 head가 입력의 head가 아니면 아래 head 이동과 같이 다룬다.
  - 촬영 실행: workflow 경로가 `.github/workflows/screen-capture.yml`, 이벤트가 `pull_request`, `head_sha`가
    입력의 head다. artifact `screen-capture-<head SHA>`를 갖고 있다.
  - 하나라도 어긋나면 판정 실패다.
- 판정을 시작할 때나 판정하는 동안 head가 옮겨지면 아무것도 쓰지 않고 성공으로 끝난다. 댓글은 PR마다 하나라서, 옛 head의
  결과가 새 head의 댓글을 덮으면 안 된다. 그 실행 이름은 옛 head를 말하므로
  `complete`가 읽지 않는다.
- 판정은 PR 코드를 checkout하거나 실행하지 않는다. 연결 문서는 contents API로 정한 커밋에서 읽는다.

### 4. 판정 기준 글

- PR 본문의 `## Summary` 절. 판정하는 때의 본문을 읽는다.
- `## Related`에 연결된 문서:
  - bug 기록이면 `- Expected:` 줄이다.
  - proposal이면 `## Goal`과 `## Verification Plan` 절이다.
  - base 커밋에서 읽는다. PR이 그 문서를 더하거나 바꿨으면 head에서 읽고, 댓글에 "기준 글이 이 PR에서 쓰였다"고
    표시한다.
- 댓글은 촬영 도구(`.github/workflows/screen-capture.yml`, `scripts/verify/`)를 바꾼 PR도 표시한다.
  사진은 head 쪽 촬영 도구가 찍기 때문이다.
- 코드와 diff는 모델에 주지 않는다. 근거:
  - #656은 코드에 `ConfirmPanel`을 더했지만, 어떤 사진에도 나오지 않았다.
  - #665의 Get Pro, Get Max 버튼은 `POLAR_` 설정이 있어야 보인다.
  - #659의 문구는 `billing-note.ts`에 있다.
  - 코드를 받은 모델은 화면이 아니라 코드가 하는 일을 보고 맞음이라고 할 수 있다. 위 세 PR이 그런 예다.
  - diff는 PR이 정하는 글을 더 읽히는 것이기도 하다.
  - 코드가 맞는지는 시험과 test-changes가 맡는다.

### 5. 문장에 번호 매기기

- 판정마다 도구 없는 모델 호출을 한 번 한다. 이 호출은 기준 글에서 화면이 보여 주는 것을 말하는 문장을
  그대로 옮겨 적는다. 클릭 뒤의 상태도 포함하고, 각 문장이 "이 PR이 화면을 새로 또는 다르게 보이게 한다"는
  말인지 표시한다. Summary에서 바뀌기 전 화면을 설명한 문장(이유)도 옮기고 "바뀌기 전"으로 표시한다. 연결 문서는
  화면이 어때야 하는지를 말하므로 코드가 그 문장에는 표시를 붙이지 않는다. 화면별 판정은 "바뀌기 전" 문장을 base
  사진과, 나머지 문장을 head 사진과 맞춘다. 그런 문장을 빼지 않는 이유는, 빼면 바뀐 뒤를 말하는 문장을 모델이
  잘못 분류했을 때 그 문장이 검사 없이 지나가기 때문이다([결함 기록](../../bugs/completed/2026-12-14-screen-judge-stops-on-before-change-sentences.md)).
- 코드는 각 문장을 기준 글에서 찾는다. markdown 표시를 지우고 공백을 하나로 합친 뒤 찾는다. 저장소 문서는 줄이
  나뉘어 있고 `**굵게**`를 쓰기 때문이다.
  - 찾지 못한 문장은 버리고 댓글에 적는다.
  - 남은 문장에 번호를 매기고, Summary에 있는 문장인지 기록한다.
- 화면별 호출은 이 번호로 답한다. 문장을 다시 인용하게 하지 않는 이유가 있다. 12-12 실험에서 Sonnet은 같은
  문장을 회마다 다른 길이로 인용했다. #661 history 화면에서 한 번은 문장 전체, 한 번은 "A key the banner sentence
  names is a link"였다. 글자로 맞추면 확인된 문장이 장면 없음으로 잘못 남는다.

### 6. 화면별 판정

- 대상: 바뀐 화면, 새 화면, 없어진 화면이다. 페이지와 장면을 폭마다 판정한다.
  - 불안정과 찍지 못함은 모델을 부르지 않고 판단 불가로 둔다.
  - 촬영 결과가 비교 없이 오류만 담고 있으면 판정 실패다. 화면이 모두 같은 PR은 이 경우가 아니다.
    화면별 호출은 없지만 5절의 문장 번호는 매기므로, 장면 없음이 나올 수 있다.
- 호출은 화면 하나에 한 번이다. test-weakening의 호출 형식(`evaluate.mjs`)을 따른다.

  ```bash
  claude --print --model claude-sonnet-5-5 --effort medium --strict-mcp-config --setting-sources "" \
    --no-session-persistence --system-prompt-file <prompt> --output-format json --json-schema <schema> \
    --tools Read --permission-mode dontAsk
  ```

  - test-weakening과 다른 점은 둘이다. 사진을 읽어야 해서 `--tools Read`를 주고, 실험한 수준인 `--effort medium`을 쓴다.
  - 작업 폴더는 그 화면의 사진 폴더이고, Read를 허용하는 규칙은 두지 않는다.
- 모델에 주는 것: 경로나 장면 이름, 폭, 결과 종류, 번호 매긴 문장, base, head, 차이 사진이다.
  - 장면이면 그 쪽이 연 주소와 사진을 찍기 전에 거친 단계를 글로 더 준다. 장면 이름만으로는 모델이 무엇을 눌렀는지 짐작해야 했다
    ([결함 기록](../../bugs/completed/2026-12-14-screen-judge-guesses-scene-state-from-its-name.md)).
  - 두 쪽의 주소와 단계가 같으면 한 번 적고, 다르면 base와 head를 따로 적는다. 없어진 장면은 base의 것만, 새 장면은 head의 것만 있다.
  - 단계 글은 PR의 장면 파일에서 오므로, 문장과 화면 이름처럼 지시가 아니라 확인할 데이터라고 지시문에 적는다. 길이는 따로 줄이지
    않는다. 장면은 단계 20개까지이고, 같은 PR이 쓰는 Summary도 길이를 줄이지 않는다.
  - 준비 SQL은 주지 않는다. 장면 이름과 사진으로 판정이 틀린 사례를 아직 보지 못했다.
- 긴 사진은 자른다.
  - 약 2,000px 이하의 조각으로 자르고, 조각끼리 조금 겹친다. 2,000px는 실험한 2,216px 안쪽이다.
  - base, head, 차이 사진을 같은 자리에서 자르고, 모든 조각을 한 호출에 넣는다.
- 모델은 번호마다 셋 가운데 하나로 답한다. 맞음, 맞지 않음, 이 화면에 없음이다. 맞지 않으면 사진에 실제로 보이는
  것과 그 자리를 적는다. 코드는 번호가 실제로 있는지 확인한다.
- 화면의 판정은 코드가 정한다.
  - 맞지 않는 번호가 있으면 안 맞음이다.
  - 그렇지 않고 맞는 번호가 있으면 맞음이다.
  - 둘 다 없으면 판단 불가다. 설명이 말하지 않은 화면이 바뀐 경우도 여기에 든다.
- 장면 없음도 코드가 정한다.
  - 대상은 Summary의 "새로 또는 다르게 보이게 한다" 문장이다.
  - 어느 화면도 그 번호에 맞음이나 맞지 않음으로 답하지 않았으면 장면 없음이다.
- 연결 문서의 문장은 안 맞음 판정에만 쓰고, 장면 없음이 되지 않는다. 연결 proposal은 PR 여러 개에 걸치기 때문이다.
  - #665와 #669는 둘 다 polar-checkout proposal을 연결한다. 그 Verification Plan은 어두운 테마와 sandbox 사례 여덟 개를
    말하지만, 어떤 사진에도 없다. 이 문장들을 장면 없음 대상으로 삼으면 redirect만 고친 #669가 잘못 멈춘다.
  - #659도 4단계 권한 proposal(프로젝트 잠금)을 연결한다.

### 7. 멈춤과 통과

| 판정 | 병합 | 표시 |
| --- | --- | --- |
| 안 맞음 | 멈춤 | 🔴 Mismatch |
| 장면 없음 | 멈춤 | 🟠 No scene |
| 기준 글 바뀜(8절) | 멈춤 | 요약 줄의 🔴 |
| 판정 실패 | 멈춤 | 요약 줄의 🔴 |
| 판단 불가 | 통과 | 🟣 Not checked |
| 맞음 | 통과 | 🟢 Match |

- 판정은 멈춤이 하나라도 있거나 스스로 실패하면 0이 아닌 값으로 끝난다. 그래서 `complete`는 실행 결과만 읽으면
  되고, artifact를 받지 않는다.
- 판정 실패는 한 번 다시 돌린다(`gh run rerun <id>`). 다시 실패하면 안 맞음처럼 다룬다.
- 사용 한도에 걸린 것도 판정 실패다. 한도가 풀린 뒤 직접 다시 시작한다.

### 8. 판정 기록과 기준 글 바꾸기

- 판정은 문장, 기준 글, 화면별 판정을 artifact `screen-judge-<번호>-<head SHA>`에 30일 둔다.
- 판정은 결과를 정하기 전에 같은 PR의 앞선 dev 판정 실행을 찾아 그 artifact를 읽는다. 실행 이름이
  `screen judge #<번호> `로 시작하는 실행이다.
- 이번 판정이 통과인데 앞선 판정이 안 맞음이나 장면 없음으로 멈췄고, 기준 글이 다르면 "기준 글 바뀜"으로 멈춘다.
  - 연결 문서가 없으면 기준 글은 고칠 수 있는 Summary뿐이다. Summary를 고쳐 멈춤을 통과로 바꿀 수 있으면
    판정의 의미가 없다.
  - 의도가 정말 바뀌었으면 사용자가 확인하고 넘긴다(10절의 intent-changed).

### 9. 판정 댓글

- PR마다 댓글 하나다. 표시 `<!-- screen-judge -->`로 찾아 고쳐 쓴다. 촬영 댓글처럼 영어로 쓴다.
- 맨 위의 요약 줄은 병합 결과를 따른다.
  - 🔴 Stop과 이유(안 맞음, 장면 없음, 기준 글 바뀜, 판정 실패)
  - 🟣 Pass와 확인하지 못한 화면 수
  - 🟢 Pass
- 표는 판정한 화면마다 한 줄이다. 색 표시와 이름, 화면, 폭, 기준 문장, 사진에 보이는 것이나 이유를 적는다.
- 장면 없음은 화면이 아니라 문장의 판정이므로 표 아래 따로 목록으로 적는다. 🟠 No scene: "<문장>".
- 표시 줄: 기준 글이 이 PR에서 쓰였다, 촬영 도구가 바뀌었다.
- 색은 코드가 판정에 따라 붙인다. 모델의 출력에는 색이 없다. 표시 옆에는 늘 이름을 쓴다.
- 판단 불가를 보라로 정한 과정(사용자 결정, 2026-12-13):
  - 노랑은 주황과 헷갈렸다. 통과 색이 멈춤 색 옆에 있는 셈이었다.
  - 파랑은 초록 옆에서 통과의 한 종류로 읽혔다.
  - 보라는 멈춤과 통과의 순서 밖에 있다. "아무도 확인하지 않음"이라는 뜻과 맞는다. 빨강·초록을 구별하기 어려운
    사람에게는 파랑으로 보이므로 그때도 다른 색과 구별된다.
- 모델이 쓴 글은 표 칸에 넣기 전에 markdown과 HTML을 이스케이프한다.

### 10. `complete`의 판정 확인

- 새 모듈 `scripts/pr/screen-judge-status.mjs`를 `github-merge.mjs`의 `preflight`가 숨긴 시험 확인 다음에 부른다.
- PR 파일 목록(API)에 `screenFiles()`가 고르는 파일이 없으면 확인하지 않는다.
- 있으면 `.github/workflows/screen-judge.yml`의 실행 가운데 최신 실행 하나를 읽는다. 고르는 조건은 이벤트
  `workflow_dispatch`, `head_branch` `dev`, 실행 이름 `screen judge #<번호> <head SHA>`다. 그 실행의 상태와
  결론만 본다.
  - 실행이 없으면 `screen-judge-missing`이다.
  - 끝나지 않았으면 `screen-judge-running`이다.
  - 성공이 아니면 `screen-judge-stopped`다.
  - API 응답을 읽지 못하면 `screen-judge-unverified`다.
- `head_branch`를 보는 이유가 있다. `actions: write`를 가진 PR의 workflow가 자기 브랜치에서 판정을 시작할 수 있다.
- 판정은 커밋 상태를 쓰지 않는다. 실패한 상태가 있으면 PR이 `UNSTABLE`이 되어, 사용자가 넘겨도 `complete`가 멈춘다.
- `screens` 상태와 판정 댓글은 읽지 않는다. `pr-screens`는 본문을 고칠 때마다(`edited`) `screens`를 다시 쓰고,
  마지막에 쓴 값이 남는다.
- 넘기기: `--screen-judge-override <이유>`. `screen-judge-stopped`만 넘기고, 사용자가 그 PR에 대해 명시적으로 말한
  뒤에만 쓴다. 에이전트는 `complete` 전에 이유를 PR 댓글에 적는다. `complete`의 결과에 고른 이유가 남는다.

  | 이유 | 뜻 | 더 필요한 것 |
  | --- | --- | --- |
  | `judge-wrong` | 판정이 틀렸다 | PR 댓글의 이유 |
  | `screen-wrong` | 화면이 틀렸지만 지금 병합한다 | PR이 `docs/bugs/active/`에 기록을 더한다. `complete`가 파일 목록에서 확인한다 |
  | `intent-changed` | 의도가 바뀌었다 | 에이전트가 기준 글을 고치고 다시 판정한다. 사용자가 새 의도를 확인한다 |
  | `not-capturable` | CI가 이 상태를 보일 수 없다 | PR 댓글의 이유. #665의 Get Pro, Get Max는 `POLAR_` 설정이 있어야 보이고, #651의 영상은 Vercel Blob에서 오는데 촬영은 외부 접속을 막는다 |

- `SCREEN_JUDGE.enforced`를 두고 처음에는 끈다. `HIDDEN_EVAL`과 같은 방식이다. 판정 PR이 dev에 병합된 뒤에도
  main 승격 전에는 판정을 시작할 수 없다. 그 사이에 다른 화면 PR이 `screen-judge-missing`으로 멈추지 않게 하려는 것이다.
  연습 PR로 확인한 뒤 켠다(Execution Plan 7).

### 11. 에이전트 규칙(AGENTS.md)

- 화면 파일을 바꾼 PR에만 적용한다.
- 그 head의 판정이 아직 없으면, 사용자의 "병합해"를 그 head에 대해 들고 기다린다.
- 멈추면 화면을 고쳐 push하거나, 장면 없음이면 장면을 더한다.
  - 판정이 틀렸다고 보면 사용자에게 표와 넘기기 이유 네 가지를 보인다.
  - 멈춘 뒤의 새 push는 새 "병합해"가 있어야 병합한다. 멈춤이 없었으면 지금처럼 PR마다 한 번의 말로 된다.
- 판정 실패는 한 번 다시 돌린다.
- 그 head에 판정 실행이 없거나 기준 글을 고쳐 다시 판정해야 하면, 2절의 명령으로 직접 시작한다.
  촬영 workflow는 본문 수정(`edited`)에서 돌지 않으므로 Summary를 고쳐도 다시 판정하지 않는다.
- PR Summary에는 각 화면이 무엇을 보이는지 적는다. 클릭한 뒤의 상태를 말하면 장면을 더한다.

### 12. 권한과 비밀 값

- 판정 job의 권한은 `contents: read`, `actions: read`, `pull-requests: write`다.
  - `actions: read`는 촬영 artifact와 앞선 판정 artifact를 받는 데 쓴다.
  - `pull-requests: write`는 댓글에 쓴다.
- 비밀 값은 `E2E_CLAUDE_OAUTH_TOKEN`이다. test-changes처럼 `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`을 준다.
- 판정은 dev의 코드만 실행한다.
- 모델은 PR이 정한 글과 사진을 읽는다. 그래서 다음으로 막는다.
  - 도구는 사진 폴더 안의 Read뿐이다.
  - 출력은 schema로 확인하고, 문장은 기준 글에서 찾는다.
  - PR 글이 모델을 속여 판정을 바꿀 수는 있다. 같은 저장소의 PR만 돌고, 그 작성자는 이미 저장소에 쓸 수 있다.
    이것은 잔여 리스크로 남긴다.

### 13. 모델과 비용

- 모델은 `claude-sonnet-5-5`다. Current State의 실험에서 Haiku는 헛 안 맞음 두 번과 답 없음 한 번을 냈다.
- 인증은 공유 구독 토큰이고, CLI는 그대로다.
  - 정가로 계산하면 판정 한 번에 약 $0.24다. 8개 artifact PR의 실행마다 판정 대상 사진이 평균 10장이었다.
  - 한 달이면 약 $6~27이다. agent-eval이나 pipeline-smoke 한 번은 약 $4~5다.
  - 한도에 걸리면 판정 실패로 다룬다(7절).
- effort는 `medium`이다. 실험한 수준이 이것 하나다. 작은 결함을 놓치는 일이 실제로 생기면 `high`로 올린다.

### 14. CI 표, 자동 수정 금지 목록, 문서

- [verification.md](../../architecture/verification.md)의 CI 표에 `screen-judge/judge`를 "공통"으로 더한다.
  판정은 OS에 따라 달라지지 않는다.
- 판정 workflow가 실행하는 `.github` 밖 파일을 `.github/actions/post-merge-auto-fix/fix.mjs`의 `CHECK_SCRIPTS`에
  넣는다. `fix.test.mjs`가 요구하는 목록을 그대로 따른다.
- 판정 도구는 `.github/actions/screen-judge/`에 둔다. 시험은 그 옆에 두고, `test:scripts`와 `test:architecture`의
  목록에 더한다.
- 문서:
  - AGENTS.md의 화면 절에 11절의 규칙을 적는다.
  - PR 템플릿의 Summary와 Screens 안내.
  - verification.md의 PR 검사 설명과 명령 표.
  - 핸드북 `docs/handbook/ci/screen-capture/`.
  - verify-stagekeeper 스킬의 Evidence 절. 장면으로 찍을 수 있는 상태는 스킬로 따로 찍지 않는다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `docs/proposals/completed/2026-12-14-ci-screen-judge.md` | add, move | 이 문서. 완료 뒤 `completed/`로 옮겼다 | none |
| `docs/ADR/0019-judge-captured-screens-against-the-pr-summary.md`, `docs/ADR/README.md` | add, update | 결정과 기존 ADR과의 관계 | none |
| `tests/screens/` | add | 1절의 장면 파일. 첫 장면은 #656의 행 확인 패널 | low |
| `scripts/verify/screens.mjs`와 시험 | update | 1절의 장면 읽기, 단계, SQL, 데이터 복원 | medium: 복원이 틀리면 다음 촬영이 거짓 차이를 낸다 |
| `scripts/checks/verify-pr-screens.mjs`와 시험 | update | `screenFiles()`가 `tests/screens/`를 센다 | low: 장면만 바꾼 PR도 `screens`의 증거가 필요해진다 |
| `.github/workflows/screen-capture.yml` | update | 2절의 판정 시작, 댓글 job의 `actions: write` | low |
| `.github/workflows/screen-judge.yml` | add | 2~9절 | medium: 공유 토큰과 PR 글을 함께 다룬다 |
| `.github/actions/screen-judge/` | add | 판정 도구, 프롬프트, schema, 시험 | medium |
| `scripts/pr/screen-judge-status.mjs`, `scripts/pr/github-merge.mjs`, `complete`의 인자, 시험 | add, update | 10절 | medium: 병합 조건이 바뀐다. 처음에는 꺼 둔다 |
| `package.json` | update | 판정 시험을 `test:scripts`, `test:architecture`에 더한다 | low |
| `.github/actions/post-merge-auto-fix/fix.mjs` | update | 14절의 `CHECK_SCRIPTS` | low |
| `docs/architecture/verification.md`, `docs/architecture/test-organization.md` | update | CI 표, 명령 표, `tests/screens/` 행 | low: `verify:ci-coverage`가 표와 workflow를 맞춘다 |
| `AGENTS.md`, `.github/pull_request_template.md`, `.claude/skills/verify-stagekeeper/SKILL.md`, `docs/handbook/ci/screen-capture/` | update | 11절, 14절 | low |

## Safety Analysis

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 앱 코드는 바꾸지 않는다. 장면은 촬영 중에만 앱을 조작한다.
- [x] 테스트와 스크립트 참조: 장면은 `tests/screens/`, 판정 도구는 `.github/actions/screen-judge/`에 두고, 시험은
  `test:scripts`와 `test:architecture`로 돈다. workflow가 실행하는 `.github` 밖 파일은 `CHECK_SCRIPTS`에 넣는다.
- [x] 런타임 side effect: 장면의 SQL은 촬영 job이 띄운 `stagekeeper_test_` DB에만 실행한다. 판정은 앱을 띄우지 않는다.
- [x] 외부 SDK와 비밀 값: 판정 job만 `E2E_CLAUDE_OAUTH_TOKEN`을 쓰고, dev의 코드만 실행한다. 촬영 job에는 비밀 값이
  없고 외부 접속이 막혀 있다(ADR-0017).
- [x] 권한: PR 코드를 실행하는 촬영 job에는 여전히 쓰기 권한이 없다. 댓글 job은 `actions: write`가 늘지만 PR 코드를
  실행하지 않는다.
- [x] 병합 경로: `complete`가 판정 실행의 결론을 읽는다. 커밋 상태와 ruleset은 바꾸지 않는다. `screens`와
  test-changes도 그대로다. 강제는 꺼진 채로 들어간다.
- [x] dev 기록: 판정 실행은 `workflow_dispatch`라서 dev의 최신 커밋에 붙는다. `post-merge-failure-record`는 check,
  windows-role-runtime, macos-runtime-contracts만 보고, `find:green-dev`는 `push` 이벤트만 본다. 그래서 멈춘 판정이
  [post-merge] issue나 자동 수정을 만들지 않고, 승격할 커밋을 고르는 데도 끼지 않는다. `gh run list --commit <dev SHA>`에는
  판정 실행이 보인다.
- [x] 출시된 plugin과 서버: 바꾸지 않는다.
- [x] 사진 보관: 판정은 촬영 artifact를 읽기만 하고, 판정 artifact에는 사진을 넣지 않는다(ADR-0011).

## Approval

승인 메모:

- maintainer가 2026-12-11~13 대화에서 설계를 확인했다.
  - 2026-12-11: 판정의 뼈대를 다섯 번 검토했다.
  - 2026-12-12: 안 맞음이면 병합을 멈추기로 했다. 장면, 안 맞음의 상세, 기다림 규칙, 모델 실험을 확인했다.
  - 2026-12-13: 구독 토큰을 유지하기로 했다. 보완 아홉 가지를 검토했고, 그중 판정의 커밋 상태는 빼기로 했다.
    색 표시를 정하고 시작을 결정했다.
- 각 PR 병합, 연습 PR, main 승격과 그 게이트, 판정 강제 켜기, ADR-0019의 `accepted` 전환은 따로 승인받는다.

## Execution Plan

1. 이 proposal과 ADR-0019(`proposed`)를 PR로 낸다.
2. 장면 PR을 낸다. 1절과 `screenFiles()`, 첫 장면, 배치 규칙, 안내 문서를 넣는다.
3. 장면 연습 PR(병합하지 않음)로 장면 기준을 확인하고 닫은 뒤, 장면 PR을 병합한다.
4. 판정 PR을 낸다. 2~14절을 넣고, 강제는 끈다.
5. 판정 PR 병합 뒤, dev를 main에 한 번 올린다. 게이트는 AGENTS.md의 승격 절차를 따른다.
6. 판정 연습 PR(병합하지 않음)로 판정 기준을 확인하고 닫는다. 판정은 base가 `dev`인 PR만 보므로 dev를 대상으로 연다.
7. 강제를 켜는 PR을 낸다.
8. 첫 실제 화면 PR에서 흐름을 확인한다. 그 뒤 ADR-0019를 `accepted`로 바꾸고 이 문서를 `completed/`로 옮긴다.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:architecture
npm run verify:ci-coverage
npm run docs:check
npm run verify:skills
```

새 시험이 고정할 것:

- 장면: 형식 검사, 쪽마다 읽기, 새 장면과 없어진 장면, 단계 실패, 데이터 복원 뒤 같은 화면
- 판정: 기준 글 읽기(Summary, bug `- Expected:`, proposal 절, base와 head), 문장 찾기(markdown과 공백),
  번호 확인, 화면 판정과 장면 없음 계산, 연결 문서 문장의 제외, 기준 글 바뀜, 긴 사진 자르기, 댓글의 색과 이스케이프
- `complete`: 화면 파일이 없는 PR, 실행 없음, 진행 중, 멈춤, 성공, 다른 브랜치의 실행, 넘기기 이유와
  `screen-wrong`의 bug 기록 확인, 강제 꺼짐

장면 연습 PR 기준:

- 장면만 더한 PR이 촬영된다. 새 장면은 새 화면으로, 지운 장면은 없어진 화면으로 나온다.
- 양쪽에 있는 장면이 같은 코드에서 같음으로 나온다. 다시 돌려도 같다.
- 데이터를 바꾸는 장면 뒤에 찍은 페이지가 장면이 없을 때와 같다.
- 촬영 job 시간을 잰다.

판정 연습 PR 기준:

- 설명대로 바뀐 화면은 🟢 Match이고 실행이 성공한다.
- 일부러 설명과 다르게 만든 작은 결함(문구 한 단어, 빠진 요소)이 🔴 Mismatch가 되고 실행이 실패한다.
- 클릭 뒤 상태를 말하는 Summary가 장면 없이 🟠 No scene이 되고, 장면을 더하면 풀린다.
- 긴 페이지(375px 홈)의 작은 글자 변경을 잘라서 판정한다.
- 멈춘 뒤 Summary만 고쳐 다시 판정하면 기준 글 바뀜으로 멈춘다.
- 직접 시작하는 명령이 동작한다.
- `screen-judge-status.mjs`를 연습 PR에 읽기만으로 돌려, 각 경우의 거부 코드를 확인한다.
- 판정 한 번의 시간과 호출 수를 잰다.

## Verification Results

| 확인 | 결과 | 비고 |
| --- | --- | --- |
| 장면 연습 PR #682 | Pass | 장면 연습 기준 넷 모두 맞음. 새 장면은 new screen, 지운 장면은 removed screen, 양쪽 장면은 same이고 다시 돌린 촬영의 사진이 바이트 단위로 같았다. K-7을 지우는 장면 뒤의 `/p/demo/backlog`도 same. 촬영 job 약 7분(한쪽 3분 안팎) |
| 판정 연습 PR #687 | Pass | 판정 연습 기준 여덟 모두 맞음. 홈 문장 변경은 두 폭 🟢(375px·1280px 모두 세 조각), 클릭 뒤 확인 창 문장은 장면 없이 🟠이었다가 장면을 더하자 🟢, 한 단어 바꿈과 지운 문장은 네 화면 🔴, 멈춘 뒤 Summary만 고친 판정은 화면이 모두 맞아도 `basis-changed`로 멈춤. 직접 시작한 판정 두 번 정상. `screenJudgeStatus`는 `screen-judge-missing`, `screen-judge-running`, `screen-judge-stopped`, 통과, `screen-judge-bug-missing`과 넘기기 이유 넷을 실제 실행에서 냈다(`screen-judge-unverified`는 응답을 읽지 못할 때만 나와 시험으로만 확인). 판정 한 번은 실행 약 1분 30초, 모델 호출 3~5번, $0.06~$0.10 |
| 실행 이름 결함 | Fixed | #687의 첫 판정에서 실행 이름이 `screen judge`로만 붙어 `complete`와 이전 판정 찾기가 실행을 찾지 못했다. #688로 고치고 같은 연습 PR에서 확인했다([결함 기록](../../bugs/completed/2026-12-14-screen-judge-run-name-drops-pr-and-head.md)) |
| 추가 연습 PR #689 | Pass | 실험과 #687은 영어 Summary와 연결 문서 없이 돌았으므로 따로 확인했다. 한국어 Summary 세 문장과 연결한 한국어 bug 기록의 `- Expected:` 두 문장이 원문 그대로 뽑혔고 빠진 문장이 없었다. 연결한 proposal에서는 화면 문장이 나오지 않았다. 네 화면 🟢 뒤 한 단어 바꿈은 Summary 문장과 bug 기록 문장 모두 not_held로 🔴. 홈 1280px의 `seen`만 두 번 한국어로 나와, 7단계 PR에서 지시문에 영어로 쓰라고 더했다 |
| 강제 켜기(7단계 PR) | Pass | `SCREEN_JUDGE.enforced`를 켰다. `complete`가 화면 PR을 판정 없음과 멈춤에서 병합하지 않고 사용자가 말한 이유로만 넘기는 시험을 더했다. 검증 명령은 그 PR 본문에 적는다 |
| 첫 실제 화면 PR #694(병합 `ab0d8b16`, 2026-12-14) | Pass, 결함 1건 수정 | 강제를 켠 뒤 처음 나온 실제 화면 PR로, 다른 세션이 세션 승인 설명을 바꿨다. 판정(실행 49222661064)이 `/settings/devices` 두 폭을 🔴로 멈췄는데, 멈춘 문장은 Summary가 이유로 옛 화면을 설명한 문장이었다. 사용자가 `judge-wrong`을 말했고 그 이유를 PR 댓글에 남긴 뒤 병합했다. 바뀌기 전 문장은 #695가 표시해 base 사진으로 판정하게 고쳤다([결함 기록](../../bugs/completed/2026-12-14-screen-judge-stops-on-before-change-sentences.md)) |
| 옅은 색 결함 | Fixed | 촬영 비교의 threshold 0.1이 옅은 디자인 색끼리의 바꿈을 같음으로 봐서, 그 화면이 댓글 목록과 판정에서 빠졌다. #697이 0.01로 낮췄다([결함 기록](../../bugs/completed/2026-12-14-screen-capture-misses-pale-color-changes.md)) |
| 장면 상태 결함 | Fixed | 판정이 장면의 단계를 받지 못해 장면 이름으로 상태를 짐작했다. #698이 장면의 주소와 단계를 판정 메시지에 넣었다([결함 기록](../../bugs/completed/2026-12-14-screen-judge-guesses-scene-state-from-its-name.md)) |
| 연습 PR #702(병합하지 않고 닫음, 2026-12-14) | Pass | 세 수정을 CI에서 함께 확인했다. 확인 패널 배경을 `--ground`에서 `--risk-soft`로 바꾸자 촬영(실행 49304740413)이 1280px 72953 px, 375px 32263 px 바뀜으로 셌다. 같은 사진을 예전 기준 0.1로 비교하면 두 폭 모두 0 px다. 바꾸지 않은 50개는 같음이었고 불안정은 0이었다. 상태를 말하지 않는 이름의 새 장면(K-7의 Remove 뒤 Cancel)은 report에 주소와 단계가 실렸고, 판정(실행 49306512973)은 두 폭 모두 🟢로 봤다. Summary의 바뀌기 전 문장은 "(before the change)"로 표시돼 두 폭 모두 base 사진과 맞았다. 연결한 한국어 bug 기록 문장의 `seen`은 영어였다. 375px 하나가 🔴였는데, 판정이 틀린 헛 멈춤이었다. 연결 문서 문장("주변의 흰 배경과 구분된다")은 맞았다. 사진에서 패널을 바로 둘러싼 목록 카드는 `#ffffff`이고, 카드 밖 페이지만 `#fbfaf8`이다. 모델은 카드 밖 페이지를 "주변"으로 보고 not_held라 했다. 1280px도 주변을 off-white로 읽었지만 held로 답했다. Summary의 "the off-white of the page around it"이 카드를 건너뛰고 페이지를 말해 그 읽기를 부추겼을 수 있다. 모델 호출 5번, $0.10 |

## Risks and Rollback

잔여 리스크:

- 모델은 틀릴 수 있다. 헛 멈춤은 사용자의 넘기기로 풀지만, 헛 통과는 아무도 모른다. 실험은 18개 사례뿐이다.
- 같은 문장도 폭마다 판정이 갈릴 수 있다. 연습 PR #702에서 모델은 패널을 바로 둘러싼 흰 카드(`#ffffff`) 대신 카드 밖의 거의 흰
  페이지(`#fbfaf8`)를 "주변"으로 보고, 375px에서만 헛 멈춤을 냈다. 아주 옅은 색 차이와 "주변"처럼 가리키는 곳이 넓은 말에서 틀린다.
- 공유 구독 토큰을 agent-eval, pipeline-smoke, 자동 수정과 같이 쓴다. 한도에 걸리면 판정이 실패하고 멈춘다.
- PR 글이 모델을 속여 판정을 바꿀 수 있다(12절).
- 판정은 촬영 job이 남긴 사진을 믿는다. 촬영 도구는 head 쪽 것이므로, 그것을 바꾼 PR은 댓글이 표시만 한다.
- 장면은 데모 데이터와 고정 시계 위의 상태만 보인다. `POLAR_` 설정이나 외부 파일이 필요한 화면은 보이지 못한다.
- 판정 artifact가 30일 뒤 사라지면 그보다 오래된 PR은 기준 글 바뀜을 확인하지 못한다.
- 판정 실행이 dev의 최신 커밋에 붙어, 멈춘 판정이 그 커밋의 실행 목록에 실패로 보인다.

롤백 방법:

- `SCREEN_JUDGE.enforced`를 끄면 `complete`가 판정을 보지 않는다.
- `gh workflow disable screen-judge.yml`로 판정을 끄거나, 판정 PR을 되돌린다. 촬영, `screens`, 장면은 남는다.
- 장면 PR을 되돌리면 촬영은 지금처럼 처음 연 페이지만 찍는다.

## Completion or Closure Notes

완료 또는 닫힘 처리 후 `completed/`로 이동할 때 작성합니다.

완료 기록:

- completed-at: 2026-12-14
- verification-summary: 위 Verification Results와 front matter의 요약.
- implementation PR/commit: 제안서와 ADR [PR #679](https://github.com/Sangeok/stagekeeper/pull/679)(병합 `a1752f59`), 장면 [PR #681](https://github.com/Sangeok/stagekeeper/pull/681)(병합 `7ba88e66`), 장면 연습
  [PR #682](https://github.com/Sangeok/stagekeeper/pull/682)(병합하지 않고 닫음), 판정 [PR #684](https://github.com/Sangeok/stagekeeper/pull/684)(병합 `67470e1a`), 판정 연습 [PR #687](https://github.com/Sangeok/stagekeeper/pull/687)과 [PR #689](https://github.com/Sangeok/stagekeeper/pull/689)(병합하지 않고 닫음),
  실행 이름 수정 [PR #688](https://github.com/Sangeok/stagekeeper/pull/688)(병합 `a52fc5e8`), 강제 켜기 [PR #693](https://github.com/Sangeok/stagekeeper/pull/693)(병합 `12725733`), 첫 실제 화면 PR [PR #694](https://github.com/Sangeok/stagekeeper/pull/694)(병합
  `ab0d8b16`), 바뀌기 전 문장 [PR #695](https://github.com/Sangeok/stagekeeper/pull/695)(병합 `eccb51ba`), 옅은 색 [PR #697](https://github.com/Sangeok/stagekeeper/pull/697)(병합 `000b1e6d`), 장면 단계 [PR #698](https://github.com/Sangeok/stagekeeper/pull/698)(병합
  `c1c062a7`), 연습 [PR #702](https://github.com/Sangeok/stagekeeper/pull/702)(병합하지 않고 닫음). main에는 2026-12-14 `67470e1a` 승격으로 판정 PR #684까지 들어갔고, 그 뒤 PR은
  다음 승격에 들어간다.
- changed files summary: Affected Files 표의 파일. 이 문서는 `completed/`로 옮기고, 이 문서를 가리키는 ADR-0019,
  verification.md, handbook과 결함 기록의 링크를 고쳤다.
- 계획과 달라진 것: 첫 실제 화면 PR #694에서 판정이 잘못 멈춰 #695로 고쳤다. 그 뒤 찾은 빈틈 둘(옅은 색 놓침, 장면 상태 짐작)을
  #697과 #698로 고치고, 연습 PR #702로 셋을 CI에서 함께 확인한 뒤 ADR-0019를 `accepted`로 바꿨다.
- 남은 일: 없음. 잔여 리스크는 Risks and Rollback 그대로다.

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다. `active/`는 `pending`, `completed/`는 `completed` 또는 `closed`다.
- [x] `stage`는 pending 문서에서만 사용했고, `completed` 또는 `closed` 문서에서는 `stage: null`로 갱신했다.
- [x] `stage: "approved"`라면 `approved-by`, `approved-at`, `approval-scope`가 모두 채워져 있다.
- [x] `proposal-size`는 `small` 또는 `standard`만 사용했고, standard 강제 조건에 해당하는 작업을 small로 낮추지 않았다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용하고, 본문 `Approval` 섹션에는 승인 조건과 참고 메모만 적었다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 자산, 타입, 런타임 side effect를 필요한 만큼 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 검증 실패가 있다면 기존 실패와 신규 실패를 구분했다.
- [x] 잔여 리스크를 명시했다. 없으면 "없음"이라고 적었다.
- [x] 완료 문서라면 `completed-at`, `verification-summary`, Completion or Closure Notes가 실제 수행 결과로 갱신되어 있다.
- [ ] 닫힌 문서라면 `closed-at`, `closed-by`, `closed-reason`, Completion or Closure Notes가 닫힘 결정과 일치한다.
