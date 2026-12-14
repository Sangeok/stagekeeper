# Bugs Documentation

이 폴더는 현재 동작이 의도와 다른 결함을 발견부터 수정 확인까지 한 문서로 추적한다.

버그 문서는 "무엇이 잘못 동작하는지", "누가 어떤 영향을 받는지", "근거가 무엇인지",
"원인이 무엇이고 언제부터인지", "어떻게 고치는지", "고쳐졌다고 무엇으로 판단하는지"를
기록한다. 원인이 확정되지 않았어도, 결함이 제품이나 플러그인이 아니라 시험 코드나
CI 장치에 있어도 이 폴더에 쓴다.

## What Counts as a Bug

실제 동작이 다음 중 하나와 다르면 결함이다.

- 문서화된 계약: `docs/architecture/`, 사용자 문서, 스킬·런북 안내, API 응답 형식
- 코드가 스스로 정한 기대: 테스트, 타입, 오류 메시지가 약속하는 동작
- 사용자가 안내대로 했을 때 기대할 수 있는 결과

기대 동작을 새로 정해야 하는 작업은 결함이 아니다. 새 기능, 정책 변경, 구조 개선은
`proposals/`에 쓴다.

## When to Write One

발견한 변경 안에서 바로 고치지 않는 결함은 모두 버그 문서를 만든다. 검증 실행,
리뷰, 다른 작업 중에 발견해 나중에 고칠 결함이 여기에 해당한다.

발견한 PR 안에서 바로 고치고, 그 PR의 설명과 테스트로 증상·원인·확인이 드러나는
결함은 버그 문서를 만들지 않아도 된다.

## Boundaries with Other Documents

| 문서 | 맡는 것 | 버그 문서와의 연결 |
| --- | --- | --- |
| `proposals/` | 기대 동작이나 구조를 새로 정하는 작업 | 수정에 설계 결정이 필요하면 proposal을 쓰고, 버그 문서의 Fix에서 그 proposal을 가리킨다 |
| `investigations/` | 결함이 아닌 조사: 구조·비용·운영 방식 조사, 외부 사례 비교 | 조사 중 결함이 확인되면 버그 문서를 만들고 서로 연결한다 |
| `test-reports/` | 정해진 기준으로 실행한 검증과 판정 | 보고서의 Findings와 `follow-up`이 버그 문서를 가리킨다. 수정 후 재검증을 별도 실행으로 했으면 보고서로 남기고 버그 문서에서 링크한다 |
| GitHub 이슈 | 자동화가 만드는 `[post-merge]`, `[gate]` 이슈와 알림 | 사람이 결함 이슈를 열면 본문에는 버그 문서 링크와 요약만 둔다. 내용의 기준은 버그 문서다 |

`[post-merge]`·`[gate]` 이슈는 `AGENTS.md`의 절차대로 처리한다. 원인 조사나 수정
방향이 그 이슈 안에서 정리되지 않으면 버그 문서를 만들고 이슈에서 링크한다.

사람이 연 결함 이슈는 버그 문서와 서로 가리키게 하고, 직접 닫는다.

- 이슈 본문에 버그 문서 링크를 두고, 버그 문서의 `related`에 이슈 URL을 적는다. 이슈의 제목, 요약, 댓글은 영어로
  쓴다([규칙](../../AGENTS.md#language-of-pull-requests-and-issues)). 버그 문서는 한국어로 둔다.
- 수정 PR은 본문의 `## Related` 절에 버그 문서와 이슈를 적는다([PR 템플릿](../../.github/pull_request_template.md)).
- 수정 PR이 `dev`에 병합돼도 이슈는 닫히지 않는다. PR 본문의 `Fixes #N`은 무시되고, 커밋
  메시지의 `Fixes #N`은 그 커밋이 `main`으로 승격될 때 이슈를 닫는다. 버그 문서와 연결된 이슈는
  아래처럼 문서를 닫을 때 닫으므로 커밋 메시지에도 쓰지 않는다.
- 버그 문서를 `completed/`로 옮길 때 이슈에 문서 링크, 수정 PR, 확인 결과를 남기고 닫는다.
  `wont-fix`, `duplicate`, `cannot-reproduce`로 닫을 때도 같다.

## Directory Structure

```txt
bugs/
  README.md
  template.md
  active/
  completed/
```

- `active/`: 원인 조사, 수정, 수정 확인 중 하나가 남은 결함
- `completed/`: 고쳐졌음을 확인했거나 고치지 않기로 결정해 닫은 결함

문서 목록은 README에 복제하지 않는다. `find docs/bugs/active -name '*.md'`처럼 파일
시스템으로 확인한다.

## Lifecycle

`status`는 문서 위치와 같다. `active/`는 `active`, `completed/`는 `completed`다.

`stage`는 `active` 문서에서만 쓰고, `completed` 문서는 `null`로 둔다.

| `stage` | 의미 |
| --- | --- |
| `investigating` | 원인을 확정하지 못함. Cause에 가설과 확인 방법을 남긴다 |
| `confirmed` | 원인을 확인했고 수정 PR은 아직 없음 |
| `fixing` | 수정 PR이 열려 있음 |
| `verifying` | 수정이 `dev`에 병합됐고 Verification의 확인이 남음 |

`resolution`은 `completed` 문서에서만 쓰고, `active` 문서는 `null`로 둔다.

| `resolution` | 의미 |
| --- | --- |
| `fixed` | 수정이 병합됐고 Verification의 완료 기준을 확인함 |
| `wont-fix` | 고치지 않기로 결정함. 결정한 사람과 이유를 Resolution에 남긴다 |
| `duplicate` | 다른 버그 문서와 같은 결함. 그 문서를 링크한다 |
| `cannot-reproduce` | 기록된 조건으로 다시 재현되지 않음. 시도한 조건과 결과를 남긴다 |

## Metadata

```yaml
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "YYYY-MM-DD"
completed-at: null
found-in: null
owners: []
related: []
primary-area: null
observed-environments: []
fixed-by: []
conclusion-summary: null
follow-up: []
```

- `severity`: 아래 Severity 표의 값 중 하나
- `found-in`: 결함을 관찰한 커밋 SHA 또는 플러그인 버전
- `owners`: 수정과 판단의 책임자
- `related`: 근거가 되는 보고서, 제안서, 이슈, 실행. `docs/...md` 경로 또는 `https://` URL
- `primary-area`: `<영역>/<기능>` 형태. 예: `plugin/codex-runtime`
- `observed-environments`: `환경 | 표면 | 런타임·기기 | 역할` 순서로 관찰한 환경
- `fixed-by`: 수정 PR URL. 수정 전에는 빈 배열
- `conclusion-summary`: 닫을 때 결과를 한 문장으로 요약. 진행 중이면 `null`
- `follow-up`: 닫은 뒤에도 남는 후속 작업의 `docs/...md` 경로 또는 issue·PR URL

## Severity

사용자가 겪는 영향으로 정한다. 시험 코드나 CI 장치의 결함은 그것이 막는 검증을
기준으로 정한다.

| `severity` | 기준 |
| --- | --- |
| `blocker` | 핵심 흐름(연결, 실행, 승인, 배포)이 막히고 우회 방법이 없음 |
| `high` | 핵심 흐름이 막히지만 우회 방법이 있거나, 원인을 알 수 없는 실패로 끝남 |
| `medium` | 흐름은 끝나지만 잘못된 결과, 불필요한 경고, 확인할 수 없는 상태가 남음 |
| `low` | 표시나 문구처럼 결과에 주는 영향이 작음 |

## File Naming

```txt
active/<area>-<symptom>.md
completed/YYYY-MM-DD-<area>-<symptom>.md
```

이름은 원인이 아니라 증상을 드러낸다. 원인은 조사 중에 바뀔 수 있다. 완료 문서의
날짜는 `completed/`로 옮긴 날이다.

예: `active/codex-role-files-ignored.md`

## Template

새 버그 문서는 [template.md](./template.md)를 복사해서 작성한다. 섹션의 질문에 답할
수 없으면 비워 두지 말고 "아직 확인하지 못함"과 다음 확인 방법을 적는다.

## Writing Rules

- 확인한 사실, 강한 추론, 확인하지 않은 가설을 구분해 쓴다.
- 근거마다 다시 찾을 수 있는 위치를 적는다: 실행 번호, `파일:행`, 커밋, PR, 보고서.
- 원인을 적을 때 그 코드가 들어온 커밋과 지금까지 검사가 잡지 못한 이유를 함께 적는다.
- 저장소는 공개다. 토큰, 계정 식별자, 개인정보, 비공개 모델 원문은 넣지 않는다.
  비공개 실행의 내용은 실행 번호와 요약으로만 남긴다.
- 결함 하나에 문서 하나를 쓴다. 한 검증에서 여러 결함을 찾았더라도 고쳐지는 시점이
  다르면 문서를 나눈다.

## Move Criteria

`completed/`로 옮기려면 아래를 모두 만족해야 한다.

- `resolution`이 정해졌고 그 근거가 Resolution에 있음
- `fixed`이면 `fixed-by`의 PR이 `dev`에 병합됐고, Verification의 완료 기준마다 결과와
  근거가 기록됨
- 회귀를 막는 테스트를 추가했거나, 추가하지 않은 이유가 Verification에 있음
- `status`, `stage`, `resolution`, `completed-at`, `conclusion-summary`, `follow-up`이
  완료 상태와 맞음
- 파일 이름에 완료 날짜를 붙여 옮겼고, 이 문서를 가리키던 링크를 고침
- `related`에 GitHub 이슈가 있으면 그 이슈를 닫음

## Validation

문서를 추가, 이동 또는 완료 처리한 뒤 실행한다. CI의 `npm run check`에서도 실행된다.

```bash
npm run docs:check
```

`npm run docs:check`(`scripts/checks/verify-docs.mjs`)가 `active/`와 `completed/`의 문서에서
자동으로 확인하는 범위:

- 위 Metadata의 14개 키, 배열 필드의 문자열 배열 형식
- `status`와 폴더의 일치
- `active`: `stage`가 위 표의 값이고, `resolution`, `completed-at`, `conclusion-summary`가 `null`
- `completed`: `stage`가 `null`이고, `resolution`이 위 표의 값이며, `conclusion-summary`가 있음.
  파일 이름이 `YYYY-MM-DD-`로 시작하고 `completed-at`과 같음
- `fixing`, `verifying`, `fixed`이면 `fixed-by`가 비어 있지 않음. `fixed-by`는 `https://` URL
- `severity` 값과 `created-at` 날짜 형식
- `related`와 `follow-up`의 `docs/...md` 경로가 실제로 있음

`fixed-by`의 PR이 병합됐는지, 연결된 이슈가 닫혔는지, 본문 내용은 자동으로 확인하지 않는다.
템플릿의 Review Checklist로 사람이 확인한다.
