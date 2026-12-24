---
status: "superseded"
date: "2026-12-13"
applies-to: [".github/workflows/screen-judge.yml", ".github/actions/screen-judge/", ".github/workflows/screen-capture.yml", "scripts/verify/screens.mjs", "tests/screens/", "scripts/pr/", "AGENTS.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: "0035"
---

# 화면 파일을 바꾼 PR은 모델이 CI 사진을 PR 설명과 맞춰 보고, 어긋나면 complete가 병합을 멈춘다

## Context and Problem Statement

[ADR-0017](0017-capture-changed-screens-in-ci.md)의 CI 촬영은 바뀐 화면 목록과 사진을 남긴다.
[ADR-0013](0013-check-screen-evidence-with-a-commit-status.md)의 `screens`는 사진을 붙였는지만 본다.
사진이 PR이 말한 대로 나왔는지는 아무도 보지 않는다. 에이전트와 사용자가 같은 계정을 쓰고, 사용자는 사진을 보지 않고
"병합해"를 말한다.

또 촬영은 데모 데이터로 처음 연 페이지만 찍는다. 그래서 PR의 주된 변경이 사진에 없을 때가 많다.
#656의 행 확인 패널은 클릭해야 열려서 어떤 사진에도 없었다. 최근 화면 PR 13개 가운데 10개의 설명은
주소, SQL, 클릭, 입력으로만 닿는 상태를 말한다.

사람이 보지 않는 채로, 사진이 의도와 어긋난 화면을 병합 전에 멈추려면 어떻게 해야 하는가?
판정이 틀렸을 때 사용자가 넘길 길은 남겨야 한다.

## Scope

이 ADR이 적용되는 범위:

- 화면 파일을 바꾼 PR에서 모델이 CI 사진을 PR 설명과 맞춰 보는 판정
- 클릭이나 입력 뒤의 상태를 찍는 장면 파일
- 판정 결과를 `npm run pr -- complete`가 병합 조건으로 읽는 방법과, 사용자가 멈춤을 넘기는 방법

이 ADR이 다루지 않는 범위:

- 촬영의 고정 상태, 비교, artifact. ADR-0017이 다룬다.
- `screens`. ADR-0013이 다루며, 그대로다.
- 사진 보관. [ADR-0011](0011-attach-screen-media-to-pull-requests.md)이 다루며, 그대로다.
- 어두운 테마, 데모 데이터 추가, `design.md`와 `product-copy.md`를 판정 기준으로 쓰는 것
- 화면 파일을 바꾸지 않은 PR, draft, 봇, fork의 PR

## Decision Drivers

- 사람이 사진을 보지 않는 지금, 어긋난 화면을 병합 전에 멈춘다. 참고만 하는 판정은 아무도 읽지 않는다.
- 판정은 PR이 바꿀 수 없는 코드로 돈다.
- 헛 멈춤이 PR을 영원히 막으면 안 된다. ruleset에는 우회할 사람이 없다.
- `complete`는 병합 상태가 `CLEAN`일 때만 병합한다. 실패한 커밋 상태는 PR을 `UNSTABLE`로 만든다.
- 설명에 고칠 수 있는 글(Summary)이 들어간다. 설명을 고쳐 멈춤을 통과로 바꿀 수 없어야 한다.
- 모델은 화면이 아니라 코드를 보고 맞다고 하면 안 된다.
- 클릭 뒤의 상태를 말하는 설명은 그 상태를 찍은 사진으로 판정해야 한다.

## Considered Options

- 지금처럼 판정 없이 둔다
- 모델 판정을 댓글에만 남기고 병합은 막지 않는다
- 모델 판정을 ruleset 필수 검사로 둔다
- 모델 판정을 커밋 상태로 남긴다(필수 아님)
- dev에서 도는 판정 실행의 결론을 `complete`가 읽고, 멈춤은 사용자의 말과 정해진 이유로만 넘긴다

## Decision Outcome

Chosen option: "dev에서 도는 판정 실행의 결론을 `complete`가 읽고, 멈춤은 사용자의 말과 정해진 이유로만 넘긴다",
because 어긋난 화면을 병합 전에 멈추면서도, 판정이 틀렸을 때 넘길 길이 있는 유일한 안이기 때문이다.

- 장면: `tests/screens/<name>.json`에 주소, 로그인 여부, 준비·되돌림 SQL, 클릭과 입력 단계, 찍을 범위를 적는다.
  촬영은 각 쪽 checkout의 장면을 페이지와 같은 규칙으로 찍는다. 장면 하나가 끝날 때마다 데모 데이터를 SQL로
  처음 상태로 되돌린다. 장면 파일은 화면 파일로 센다.
- 판정 시작: 촬영 댓글 job이 `workflow_dispatch --ref dev`로 판정 workflow를 시작한다. 판정 코드는 dev의 것이다.
  판정은 API로 PR, head, 촬영 실행을 확인하고, PR 코드는 실행하지 않는다.
- 기준 글: PR의 Summary다. `## Related`에 연결된 bug의 `- Expected:`, proposal의 Goal과 Verification Plan을 더한다.
  코드와 diff는 주지 않는다.
- 판정: 도구 없는 호출 한 번이 화면이 보여 주는 것을 말하는 문장을 기준 글에서 그대로 옮긴다. 코드가 그 문장을
  기준 글에서 찾고 번호를 매긴다. 바뀐 화면마다 `claude-sonnet-5-5`를 사진 읽기만 허용해 한 번 부르고, 번호마다
  맞음, 맞지 않음, 이 화면에 없음을 받는다. 긴 사진은 약 2,000px 조각으로 자른다.
- 결과는 코드가 정한다.

  | 판정 | 뜻 | 병합 | 표시 |
  | --- | --- | --- | --- |
  | 안 맞음 | 맞지 않는 번호가 있다 | 멈춤 | 🔴 Mismatch |
  | 장면 없음 | Summary의 "새로 또는 다르게 보인다" 문장에 어떤 사진도 답하지 않았다 | 멈춤 | 🟠 No scene |
  | 기준 글 바뀜 | 같은 PR의 앞선 판정이 멈췄는데, 기준 글이 바뀌고 이번에 통과했다 | 멈춤 | 요약 줄의 🔴 |
  | 판정 실패 | 판정 자체가 실패했다. 한 번 다시 돌린 뒤에도 실패했다 | 멈춤 | 요약 줄의 🔴 |
  | 판단 불가 | 확인한 번호가 없다. 불안정하거나 찍지 못한 화면도 여기에 든다 | 통과 | 🟣 Not checked |
  | 맞음 | 맞는 번호가 있고, 맞지 않는 번호는 없다 | 통과 | 🟢 Match |

- 기록: 판정은 PR 댓글 하나에 결과를 쓰고, 기준 글과 판정을 artifact에 남긴다. 멈춤이 있으면 0이 아닌 값으로
  끝난다. 커밋 상태는 쓰지 않는다.
- 병합: `complete`는 화면 파일을 바꾼 PR에서 판정 실행 하나를 읽는다. 그 head의 최신 dev 판정 실행이다.
  결론이 성공이 아니면 멈춘다. 사용자가 그 PR에 대해 명시적으로 말하면 네 가지 이유 가운데 하나로 넘긴다.
  - 판정이 틀렸다
  - 화면이 틀렸지만 지금 병합한다. 이때는 bug 기록을 더한다.
  - 의도가 바뀌었다
  - CI가 이 상태를 보일 수 없다
  강제는 처음에 꺼 두고, 연습 PR로 확인한 뒤 켠다.
- 모델과 인증: `claude-sonnet-5-5`, effort `medium`, 공유 구독 토큰 `E2E_CLAUDE_OAUTH_TOKEN`.
- CI 표에서는 "공통"이다. 판정은 OS에 따라 달라지지 않는다.

### 기존 결정과의 관계

`accepted` ADR의 본문은 고쳐 쓰지 않는다([ADR README](README.md)). 관계는 여기에 적는다.

- ADR-0017의 결정은 그대로다. 촬영의 두 job은 결과와 관계없이 성공한다. 판정은 PR 커밋이 아니라 dev에서 도는 별도
  실행이고, `complete`가 그 실행을 읽는다. 이 ADR이 더하는 것은 두 가지다.
  - 촬영이 장면을 찍는다. ADR-0017의 제외 범위 가운데 "상호작용 상태"는, 장면으로 적을 수 있는 만큼 CI가 맡는다.
  - 촬영 proposal의 제외 범위 "비교 결과로 병합을 막는 것"은 바꾸지 않는다. 병합을 멈추는 것은 비교 결과가 아니라
    판정이다.
- ADR-0013은 그대로다. 판정은 `screens`를 쓰지도 읽지도 않는다. 사진을 붙이거나 이유를 적는 일도 그대로 남는다.
- ADR-0011은 그대로다. 판정은 촬영 artifact를 읽기만 하고, 판정 artifact에는 사진을 넣지 않는다.
- [ADR-0016](0016-judge-loosened-test-lines-with-a-model.md)의 모델 호출 형식과 공유 토큰을 따른다. 다른 점은 셋이다.
  - 사진을 읽으려고 Read 도구를 준다.
  - 판정이 PR의 base 커밋이 아니라 dev에서 돈다.
  - 결과가 커밋 상태가 아니라 `complete`가 읽는 실행 결론이다.

### 다른 도구에서 가져온 것과 다르게 한 것

| 결정 | 다른 도구와의 관계 | 근거 또는 이유 |
| --- | --- | --- |
| 사진을 의도와 맞춰 보는 모델 판정 | 다르게 함 | Percy와 Argos는 AI 판정을 참고로만 쓴다. 이 저장소에서는 병합 전에 아무도 사진을 보지 않아서, 참고만으로는 막지 못한다 |
| 사람의 승인을 정확한 변경에 묶는다 | 가져옴 | react-native는 사람의 승인을 정확한 diff에 묶는다. 여기서는 사용자의 말이 그 PR과 head에만 쓰이고, 멈춘 뒤의 새 push에는 새 말이 필요하다 |
| ruleset 대신 `complete`가 읽는다 | 저장소 자체 방식 | ruleset에는 우회할 사람이 없다. 숨긴 시험(ADR-0018)과 같은 자리에서 읽는다 |

### Acceptance

maintainer가 2026-12-11~13 Claude Code 대화에서 설계를 확인하고 시작을 결정했다. 모델 실험과 보완 아홉 가지도 그때 검토했다.
구현은 [proposal](../proposals/completed/2026-12-14-ci-screen-judge.md)을 따른다. 연습 PR #687과 #689, 첫 실제 화면 PR
#694로 흐름을 확인했다. #694에서 드러난 결함과 그 뒤 찾은 빈틈 둘을 고친 뒤, maintainer가 2026-12-14 연습 PR #702의 결과를 보고
`accepted` 전환을 승인했다.

### Consequences

Positive:

- 설명과 어긋난 화면이 사람의 확인 없이 병합되지 않는다.
- 설명이 말한 상태를 어떤 사진도 보이지 않으면 드러난다. #656 같은 PR이 장면 없이 병합되지 않는다.
- 클릭과 입력 뒤의 상태를 저장소의 장면으로 찍는다. 묶음 작업처럼 저장소 밖 스크립트에 기대지 않는다.
- 판정이 틀렸을 때 사용자가 넘길 수 있고, 넘긴 이유가 PR에 남는다.

Negative / trade-offs:

- 모델은 틀린다. 헛 멈춤은 사용자가 풀어야 하고, 헛 통과는 드러나지 않는다.
- 화면 PR마다 모델 호출이 약 10번 더해진다(정가로 약 $0.24). 공유 구독 토큰의 한도를 agent-eval, pipeline-smoke,
  자동 수정과 같이 쓴다.
- 에이전트는 판정이 끝나기를 기다려야 병합할 수 있다.
- PR 글이 모델을 속여 판정을 바꿀 수 있다. 같은 저장소의 PR만 돌고 그 작성자는 이미 쓸 수 있으므로 받아들인다.
- 판정 workflow는 main에 있어야 시작할 수 있어서, 처음 한 번 승격이 필요하다.
- 판정 실행은 dev의 최신 커밋에 붙는다. 멈춘 판정이 그 커밋의 실행 목록에 실패로 보인다.
- 장면만 바꾼 PR도 `screens`의 증거가 필요해진다.

### Confirmation

- 판정 도구, `screen-judge-status.mjs`, 장면 촬영의 시험이 `test:scripts`와 `test:architecture`로 돈다.
- `npm run verify:ci-coverage`가 `screen-judge`의 job과 [verification.md](../architecture/verification.md)의 CI 표를 맞춘다.
- 연습 PR에서 다음을 확인한다.
  - 맞는 화면은 통과한다.
  - 작은 결함은 안 맞음으로 멈춘다.
  - 장면 없는 클릭 상태는 장면 없음으로 멈추고, 장면을 더하면 풀린다.
  - 긴 페이지를 판정한다.
  - Summary만 고치면 기준 글 바뀜으로 멈춘다.
- 리뷰어는 넘긴 PR에 이유가 남았는지 본다.
- 확인한 결과(2026-12-14):
  - 연습 PR #687과 #689(병합하지 않고 닫음)에서 위 다섯 기준이 모두 맞았다.
  - 첫 실제 화면 PR #694에서 판정이 Summary의 바뀌기 전 문장으로 잘못 멈췄다. 사용자가 `judge-wrong`을 말했고, 그 이유를 PR
    댓글에 남긴 뒤 병합했다. 그 결함은 #695가 고쳤다.
  - 옅은 색 바꿈을 같음으로 보는 촬영(#697)과 장면 이름으로 상태를 짐작하는 판정(#698)을 고친 뒤, 연습 PR #702에서 옅은 배경
    바꿈이 바뀜으로 나왔다. 단계를 받은 장면과 바뀌기 전 문장도 맞게 판정됐다.

## Pros and Cons of the Options

### 지금처럼 판정 없이 둔다

- Good, because 새 workflow, 모델 호출, 병합 조건이 없다.
- Bad, because 사진이 설명과 어긋나도 아무도 모른 채 병합된다.

### 모델 판정을 댓글에만 남기고 병합은 막지 않는다

- Good, because 헛 멈춤이 없고, 만들기도 쉽다.
- Bad, because 병합 전에 아무도 댓글을 읽지 않는다. 에이전트가 읽어도 무시할 수 있다.

### 모델 판정을 ruleset 필수 검사로 둔다

- Good, because GitHub가 병합을 막으므로 `complete` 밖의 병합도 막는다.
- Bad, because ruleset에 우회할 사람이 없어, 헛 멈춤이 그 PR을 영원히 막는다.

### 모델 판정을 커밋 상태로 남긴다(필수 아님)

- Good, because PR 화면에서 결과가 바로 보인다.
- Bad, because 실패한 상태가 PR을 `UNSTABLE`로 만든다. 사용자가 넘기려 해도 `complete`가 멈춘다.
- Bad, because 같은 저장소의 workflow도 같은 이름의 상태를 쓸 수 있다.

### dev에서 도는 판정 실행의 결론을 `complete`가 읽고, 멈춤은 사용자의 말과 정해진 이유로만 넘긴다

- Good, because 판정 코드를 PR이 바꿀 수 없고, 판정 수정은 dev 병합만으로 들어간다.
- Good, because 멈춤을 사용자의 말로 넘길 수 있고, 넘긴 이유가 남는다.
- Bad, because `complete`를 거치지 않는 병합은 막지 않는다. GitHub 화면의 병합 단추가 그런 예다.
- Bad, because workflow 파일이 main에 있어야 시작되고, 실행이 dev의 커밋에 붙는다.

## More Information

- 설계와 근거, 실험 결과: [proposal](../proposals/completed/2026-12-14-ci-screen-judge.md)
- 재검토 조건:
  - 공유 토큰의 한도로 판정이 되풀이해 실패하면 API 키로 바꾼다. 바뀌는 것은 인증뿐이다.
  - 작은 결함을 놓친 판정이 생기면 effort를 `high`로 올린다.
  - 넘기기가 잦은 이유가 있으면 그 이유를 판정 기준이나 장면으로 옮긴다.

## Review Checklist

- [x] 모든 `{placeholder}`를 실제 내용으로 바꿨다.
- [x] 선택한 option과 선택하지 않은 option의 trade-off가 드러난다.
- [x] `status`, `date`, `applies-to`, 승인 기록이 현재 상태와 맞다.
- [x] 이 ADR이 적용되는 범위와 다루지 않는 범위가 명확하다.
- [x] 결정 준수 여부를 확인하는 방법이 적혀 있다.
- [x] `supersedes`, `superseded-by` 값은 파일명이 아니라 ADR 번호만 사용한다.
