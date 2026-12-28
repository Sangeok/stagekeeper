---
status: "accepted"
date: "2026-12-24"
applies-to: [".github/workflows/screen-judge.yml", ".github/actions/screen-judge/", ".github/workflows/pr-screens.yml", "scripts/checks/verify-pr-screens.mjs", "scripts/pr/preflight.mjs", "scripts/verify/", ".github/pull_request_template.md", "AGENTS.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: ["0019"]
superseded-by: null
---

# 화면 판정은 PR 본문의 화면 체크리스트만 채점한다

## Context and Problem Statement

[ADR-0019](0019-judge-captured-screens-against-the-pr-summary.md)의 판정은 PR의 Summary, bug 기록의 Expected, proposal의 Goal과
Verification Plan에서 화면 문장을 모델이 뽑아 바뀐 화면마다 견주었다. 이 글들은 채점하려고 쓴 것이 아니다. 저장 방식, 다른 단계의
일, 일부 화면에만 맞는 말이 섞여 있어서, 화면이 맞는데도 멈춘 PR이 나왔다. 멈춘 뒤 문장을 바르게 고쳐도 기준 글이 바뀐
것이 되어 다시 멈췄다.

맞는 화면을 채점하지 않을 문장 때문에 멈추지 않으면서, 틀린 화면은 계속 멈추려면 무엇을 채점해야 하는가?

## Scope

이 ADR이 적용되는 범위:

- 화면 판정이 채점하는 글과 그 형식, 멈추는 이유, 멈춘 뒤 고칠 수 있는 것
- 커밋 상태 `screens`의 통과 조건

이 ADR이 다루지 않는 범위:

- 촬영과 비교. [ADR-0017](0017-capture-changed-screens-in-ci.md)이 다루며, 그대로다.
- 사진 보관. [ADR-0011](0011-attach-screen-media-to-pull-requests.md)이 다루며, 그대로다.
- 앱 상태 `stagekeeper/screen-verdict`를 필수 검사로 만드는 것

## Decision Drivers

- 채점하지 않을 문장이 PR을 멈추지 않는다.
- 틀린 화면과, 말하지 않은 채 달라진 화면은 계속 멈춘다.
- 항목을 고쳐 멈춤을 통과로 바꿀 수 없다. 다만 빠진 것을 더하는 데는 승인이 필요 없다.
- 고칠 수 있는 형식 오류는 PR을 열기 전에 알린다.

## Considered Options

- 지금처럼 Summary와 연결 문서에서 문장을 뽑는다
- 뽑는 지시문을 고쳐 채점하지 않을 문장을 모델이 거르게 한다
- 작성자가 화면마다 적은 체크리스트만 채점한다

## Decision Outcome

Chosen option: "작성자가 화면마다 적은 체크리스트만 채점한다", because 무엇을 채점할지를 모델이 짐작하지 않고, 어느 화면에서
확인할지도 정해지는 유일한 안이기 때문이다.

1. `## Screen checks`만 채점한다. Summary, bug 기록, proposal은 채점하지 않는다.
2. 화면 파일을 바꾼 PR은 체크리스트나 `No screen change:`·`Not captured:` 이유가 있어야 한다. 첨부만으로는 `screens`가 통과하지 않는다.
3. 달라진 화면이 체크리스트에 없으면 이유가 있어도 멈춘다. 한 제목에 화면 여러 개를 적을 수 있고, 모두 정확한 이름으로 적는다.
4. 멈춘 뒤 항목을 더하는 데는 승인이 필요 없고, 댓글에 표시된다. 항목을 빼거나 고치거나 폭을 붙이면 소유자가 승인해야 통과한다.
5. 없는 화면, 빈 항목, 중복 같은 형식 오류는 PR을 열기 전에 막는다. 항목은 화면의 글을 네 비교(`is exactly`, `starts with`, `contains`,
   `does not contain`) 가운데 하나로 견주는 문장이거나, 글로 옮길 수 없는 모양을 `[look]`으로 적은 문장이어야 하고, 아니면 같은 때 막는다.
   단추와 라벨은 이름 전체를 적는다. 형식은 맞지만 보이지 않거나 모호한 항목은 경고한다.
6. Summary와 bug 기록에만 있는 화면 문장은 경고로 적는다. proposal은 채점하지 않는다는 한 줄만 적는다.
7. 항목은 375px와 1280px 둘 다에서 확인하고, `[375]`나 `[1280]`으로 한 폭만 고를 수 있다.
8. PR을 열기 전에 모델로 미리 판정하는 기능은 만들지 않는다. 다음 화면 PR 10개 가운데 2개 이상이 항목과 화면의 내용이 달라 멈추면 만든다.

모델에는 항목마다 사진에서 본 것을 먼저 쓰고 그다음 판정하게 한다. 화면마다 두 번 묻고, 한 항목의 두 답이 다르면
멈추는 쪽을 쓰고 댓글에 두 답이 갈렸다고 적는다. 놓친 결함은 드러나지 않지만 잘못 멈춘 것은 사람이 보고 넘길 수 있기 때문이다. 형식의 전체 규칙은
[verification.md](../architecture/verification.md#화면-체크리스트)에 있다.

### 기존 결정과의 관계

- ADR-0019에서 채점하는 글, 멈추는 이유, 화면 표시를 이 ADR이 대신한다. 판정이 `dev`에서 도는 것, 장면, `complete`가 실행 결론을
  읽는 것, 사용자가 네 이유로 넘기는 것, 모델과 인증은 그대로 이어받는다.
- [ADR-0013](0013-check-screen-evidence-with-a-commit-status.md)의 통과 조건 가운데 첨부를 체크리스트로 바꾼다. 대상, 실행 시점,
  커밋 상태로 남기는 방법은 그대로다.

### Acceptance

maintainer가 2026-12-24까지 Claude Code 대화에서 규칙을 하나씩 정했고, 아래 실험을 조건으로 구현을 승인했다.

### Consequences

Positive:

- 화면이 맞는 PR이 설명의 다른 문장 때문에 멈추지 않는다.
- 말하지 않은 채 달라진 화면이 드러난다. 앞의 판정은 이런 화면을 Not checked로 통과시켰다.
- 무엇을 확인했는지가 PR 본문에 남는다.

Negative / trade-offs:

- 화면 PR마다 작성자가 항목을 적어야 한다. 넓은 변경은 적을 화면이 많다.
- 작성자가 항목에 적지 않은 결함은 잡지 못한다. 경고가 일부만 알려 준다.
- 모델은 여전히 틀린다. 아래 시험에서 맞는 항목의 답 1,602개 가운데 14개를 틀렸다고 했다. 좁은 폭에서 잘린 글, 단추처럼 보이지 않는 단추,
  눈으로 재기 어려운 크기 비교에서 나왔다.
- 항목은 적은 글만 확인한다. "오류 글이 없다"처럼 넓은 말은 글 비교로 옮기면 좁아진다. `contains`는 더 긴 글도 맞다고 하므로,
  라벨이 "Resume implementation instead"여도 카드에 "Resume implementation"이 있다는 항목은 통과한다.
- 화면마다 두 번 물어 호출이 두 배가 된다.

### Confirmation

- 판정 도구, `verify-pr-screens.mjs`, `preflight.mjs`, 화면 이름의 시험이 `test:scripts`와 `test:architecture`로 돈다.
- 2026-12-29에 예전 PR의 사진으로 판정 전체를 세 번씩 돌렸다. 항목은 원래 작성자가 아니라, 사진과 예상 결과를 보지 않은 에이전트가 예전 항목과
  그때의 소스를 보고 새 형식으로 옮겼고, 예상 결과를 먼저 고정했다.
  - 멈춰야 한다고 정한 사례 12개는 36번 가운데 33번 멈췄다. 멈추지 않은 세 번은 모두 #785다. 이 PR의 화면은 맞았고, 예전에는 "no error text"라는
    말이 회색 안내문과 달라서 멈췄다. 옮긴 항목 "The form has no red error line."은 사진과 맞으므로, 예전 결과를 그대로 옮긴 예상이 틀렸다.
    예상을 바꾸지 않고 적는다. 사진과 다른 항목은 폭과 실행마다 센 48번 모두 찾았다. 앞의 형식에서 놓치던 #754의 배너 항목도 들어 있다.
  - 통과해야 할 사례 15개는 45번 가운데 43번 통과했다. 잘못 멈춘 두 번은 #694로, 375px에서 표의 끝 칸이 잘려 글 전체가 보이지 않았다.
  - 결과를 미리 정하지 않은 #783은 세 번 모두 통과했고, #792는 상자 크기를 견주는 `[look]` 항목 때문에 세 번 모두 멈췄다.
- 일부러 만든 다른 사례 24개에서는 틀린 항목을 129번 모두 찾았고, 맞는 사례는 36번 모두 통과했다.
- 항목의 형식을 정하지 않았던 앞의 안은 같은 사진에서 맞는 예전 사례를 42번 가운데 39번, 만든 사례를 36번 가운데 32번 통과시켰고,
  #754의 배너 항목을 여섯 번 가운데 세 번 놓쳤다. 지시문을 엄하게 바꾼 안은 맞는 화면을 더 멈췄고, 세 번 물어 다수를 쓰는 안은 #754를 더 놓쳤다.
- GitHub의 실제 PR에서는 아직 돌리지 않았다. 판정은 `dev`의 코드로 돌아서 병합한 뒤에만 확인할 수 있다.
- 병합 뒤 다음 화면 PR 10개에서 멈춘 이유를 센다. 규칙 8의 기준을 넘으면 미리 판정하는 기능을 만든다.

## Pros and Cons of the Options

### 지금처럼 Summary와 연결 문서에서 문장을 뽑는다

- Good, because 작성자가 더 적을 것이 없다.
- Bad, because 채점하려고 쓰지 않은 문장이 맞는 화면을 멈춘다.

### 뽑는 지시문을 고쳐 채점하지 않을 문장을 모델이 거르게 한다

- Good, because PR 작성 방법이 그대로다.
- Bad, because 어떤 문장을 채점했는지가 실행마다 달라질 수 있고, 걸러진 문장은 드러나지 않는다.
- Bad, because 문장이 어느 화면의 이야기인지는 여전히 모델이 짐작한다.

### 작성자가 화면마다 적은 체크리스트만 채점한다

- Good, because 채점할 말과 화면이 정해져 있고, 항목이 빠진 화면을 코드가 찾는다.
- Neutral, because 적은 만큼만 확인한다.
- Bad, because 작성자의 일이 늘고, 항목을 틀리게 옮기면 맞는 화면이 멈춘다.

## More Information

- 재검토 시점: 다음 화면 PR 10개의 결과가 모였을 때
- 이전 결정: [ADR-0019](0019-judge-captured-screens-against-the-pr-summary.md)
