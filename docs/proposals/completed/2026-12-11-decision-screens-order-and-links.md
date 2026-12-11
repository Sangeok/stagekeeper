---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-11"
approved-by: "user:Sangeok"
approved-at: "2026-12-11"
approval-scope: "이 제안서의 구현과 dev로의 PR 작성. 이력의 agent는 권장안(그대로 둠). PR 병합은 따로 승인"
completed-at: "2026-12-11"
verification-summary: "타입 검사, lint, check, fsd·server·architecture·단위 테스트, 빌드와 빌드 산출물 테스트 통과. app:verify 앱에서 1280·375 라이트와 1280 다크로 Verification Plan의 화면 기준 확인. 통합 테스트는 CI"
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/conventions/product-copy.md"
  - "docs/conventions/design.md"
---

# 결정 화면에서 결정할 것이 먼저 보이고 서로 이어지게 한다

## Summary

Inbox, 보드, 항목 페이지, 프로젝트 전환 메뉴, 이력 다섯 곳을 고친다.
Inbox는 결정 카드를 명령 상자보다 위에 둔다. 배너 문장의 항목 키는 그 항목을 처리하는 곳으로 가는 링크가 된다.
보드는 인수에 실패한 항목을 빨간 글자로 알린다. 이력은 저장 값(`in_review`, `human`) 대신 다른 화면과 같은 말을 쓴다.
서버 계약과 DB는 바꾸지 않는다. 보드 화면이 읽기 조회 하나를 더 한다.

## Goal

- 휴대폰 폭에서 Inbox를 열면 첫 화면에 승인 버튼이 있다. 지금은 약 750px 아래에 있다.
- "K-2 is ready for your approval"을 읽은 사람이 K-2를 눌러 그 카드로 간다.
- 인수에 실패한 항목이 보드 Activity에서 끝난 일처럼 흐리게 보이지 않는다.
- 이력에서 `in_review`, `human` 같은 저장 값을 읽지 않는다.
- 작업 유형: 화면 배치 변경, 링크 추가, 표시 문구 변경, 문구 규칙 갱신.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 5개 이상 파일을 바꾼다.
- 모든 프로젝트 탭에 나오는 배너(`turn-banner`)의 구조를 바꾼다.

## Current State

2026-12-10에 화면 241장을 찍어 검토했고, 아래는 그때 확인한 뒤 dev `b9628fa6`의 코드로 다시 확인한 사실이다.

- **Inbox 순서**: `src/app/(app)/p/[slug]/layout.tsx`가 `TurnBanner`를 페이지 내용 위에 그린다. 배너 안에 명령 상자(`NextStepContent`)가 있어서 카드는 항상 그 아래다. 문구 규칙 §5도 상자를 "배너 아래"로 적는다.
- **배너 문장**: `turn.ts`의 `mineDetail`, `workLine`이 문자열 하나를 만든다. 키는 글자일 뿐이다. 배너에서 갈 수 있는 곳은 **Open inbox** 또는 **Open K-4** 하나다.
- **항목 페이지의 띠**: 그 항목이 Inbox에 카드가 있어도 링크는 "Open inbox →"이고 Inbox 맨 위로 간다. Inbox 카드에는 id가 없다.
- **보드 Activity**: `briefing.ts`의 `activityItem`은 인수 실패를 모른다. 실패한 항목은 상태가 `done`이라 결과 첫 문장을 흐린 글자로 보여 준다. 같은 화면의 배너는 "K-4 failed acceptance"라고 말한다.
- **프로젝트 전환 메뉴**: `ProjectSwitcher`는 지금 프로젝트를 목록에서 뺀다. 긴 이름은 여러 줄로 감긴다(촬영본에서 6줄). 테두리는 `border-rule`이다.
- **이력**: `history-row.ts`가 `proposed → planning`, `human`, `agent`를 그대로 보여 준다. 같은 화면의 머리는 `statusLabel`로 "In review"라고 쓴다. 항목 이력과 History 탭이 같은 코드를 쓴다.
- **이력의 `agent`**: `TransitionEvent.actor`는 `human`, `agent`, `pipeline` 셋 중 하나다. 어느 에이전트가 썼는지는 이 값에 없다. Assign work의 등록, 계획 제출, 검증 기록, 인수 실패가 모두 `agent`다.

## Decisions

2026-12-10 대화에서 사용자가 정했다.

1. 항목 페이지에 승인 버튼을 두지 않는다. 결정은 Inbox에서만 한다. 대신 배너의 항목 키를 링크로 만들고, 항목 페이지의 띠가 Inbox의 그 카드로 간다.
2. Inbox에서만 결정 카드를 명령 상자 위에 둔다. 보드의 순서는 그대로다.
3. 인수에 실패한 항목은 보드 Activity에서 "failed acceptance"를 risk 색으로 쓰고 흐리게 하지 않는다. Inbox 카드는 만들지 않는다.

이 제안서에서 새로 정하는 것은 아래 "정할 것" 하나다.

### 정할 것: 이력의 `agent`

시안은 `agent`를 `dev`로 그렸다. 그런데 저장된 값으로는 어느 에이전트인지 알 수 없다(Current State 마지막 항목).

- **권장: `agent`를 그대로 둔다.** `human`만 `you`로 바꾼다. 화면이 기록에 없는 것을 말하지 않는다.
- 대안: 항목의 담당 에이전트 이름을 쓴다. Assign work가 등록한 행과 검증 기록 행에도 `dev`가 찍혀 틀린 말이 된다.
- 대안: 어느 에이전트인지 서버가 기록한다. DB와 MCP 계약이 바뀌므로 이 제안 밖이다.

## Scope

포함 범위:

- Inbox에 카드가 있을 때의 배너 배치
- 배너와 띠의 항목 키 링크, Inbox 카드와 인수 실패 블록의 id
- 보드 Activity의 인수 실패 줄
- 프로젝트 전환 메뉴
- 이력 행의 상태 이름과 행위자 표시(항목 이력, History 탭)
- 휴대폰 폭에서 Inbox 카드의 주 버튼 폭
- `docs/conventions/product-copy.md` §4, §5, §6, §7, §11, §19

제외 범위:

- 항목 페이지의 승인 버튼(결정 1)
- 인수 실패의 Inbox 카드(결정 3)
- 전환 메뉴의 프로젝트별 차례 수(P2에서 뺀 항목)
- 서버 계약, DB, MCP 도구, plugin
- 6번 묶음(백로그 편집)

## Proposal

### 1. Inbox: 카드가 명령 상자 위

배너를 머리와 꼬리 두 컴포넌트로 나눈다. 레이아웃은 `머리 → 페이지 내용 → 꼬리` 순서로 그린다.

- 머리(`TurnBanner`): 제목, 러너 줄, "Assign work waits until you clear one." Inbox에 카드가 있으면 명령 상자를 그리지 않는다.
- 꼬리(`TurnBannerTail`): Inbox 탭이고 카드가 있을 때만 명령 상자를 그린다. 다른 탭에서는 아무것도 그리지 않는다.
- 보드, 빈 Inbox, 다른 탭은 지금과 같다.

CSS `order`로 바꾸지 않는 이유: 보이는 순서와 문서 순서가 달라져 Tab 키가 Copy 버튼에 먼저 간다.

클라이언트 선택(Claude Code / Codex)은 명령 상자 안에서만 쓰이므로 꼬리가 그 상태를 가진다.

### 2. 휴대폰 폭의 카드 버튼

640px 미만에서 카드의 주 버튼(**Request plan**, **Approve implementation**, **Continue to …**, Resume 버튼)이 카드 폭을 다 쓰고 높이 40px이 된다. 640px 이상은 지금과 같다.

### 3. 배너 문장의 키 링크

`Turn`의 `mine`, `theirs`에 "문장에 나온 키와 갈 곳" 목록을 더한다. 문장 문자열은 그대로 둔다(문구 규칙 §5와 테스트가 이 문장을 기준으로 한다). 화면은 문장에서 그 키를 찾아 링크로 감싼다.

| 문장 | 키가 가는 곳 |
| --- | --- |
| K-2 is ready for your approval · needs a plan request · is waiting before … | `/p/<slug>/inbox#item-K-2` |
| K-4 failed acceptance | `/p/<slug>/items/K-4#acceptance-failure` |
| K-5 is waiting for your commit, 에이전트 작업 문장(dev is implementing K-3 등) | `/p/<slug>/items/K-3` |
| 2 plans are ready for your approval 같은 개수 문장 | 키가 없으므로 링크 없음 |

- 전체 배너(보드)와 띠(나머지 탭, 항목 페이지) 둘 다 적용한다.
- 지금 보고 있는 페이지가 그 항목 페이지면 그 키는 링크로 만들지 않는다.
- Inbox 카드 `<article>`에 `id="item-<key>"`, 인수 실패 블록에 `id="acceptance-failure"`를 붙이고 둘 다 `scroll-mt-4`를 준다.

### 4. 항목 페이지의 띠

보고 있는 항목이 Inbox에 카드가 있고 내 차례면 띠의 링크가 **Open K-2 in Inbox →**가 되고 `/inbox#item-K-2`로 간다. 그 밖에는 지금과 같다("Open inbox →", "Open K-4 →", 또는 없음). Inbox에 카드가 있는 키 목록은 `loadTurn`이 이미 가진 값(`needsHumanDecision`)에서 만든다.

### 5. 보드 Activity의 인수 실패

- 조건은 배너와 같다: 상태 `done`, 인수 기록 없음, 실행이 accept 노드에 있음, 해제되지 않은 실패 기록 있음. 이 판정을 `entities/board-item`에 두고 배너와 보드가 같이 쓴다.
- 줄 내용은 "failed acceptance", 글자색 risk, 흐림 없음. 상태 칩은 그대로 **Done**이다.
- 줄 순서는 바꾸지 않는다.
- `loadProjectBoard`가 `acceptanceFailure`(해제되지 않은 것)의 항목 id를 읽는다. `loadTurn`이 하는 조회와 같다.

### 6. 프로젝트 전환 메뉴

- 지금 프로젝트를 맨 위에 둔다. 링크가 아니고, 이름 오른쪽에 quiet 글자 "Current"가 있다.
- 이름은 한 줄이고 넘치면 말줄임이다. 전체 이름은 `title`로 볼 수 있다. 메뉴 폭은 최대 320px이고 화면 폭을 넘지 않는다.
- 테두리는 `border-edge`다. Projects의 ⋯ 메뉴와 같다.

### 7. 이력의 말

| 지금 | 바꾼 뒤 |
| --- | --- |
| `proposed → planning` | Proposed → Planning |
| `— → proposed` | Proposed |
| `planning → discarded` | Planning → Discarded |
| `human` | you |
| `human · session` | you · session |
| `agent` | agent ("정할 것"의 권장안) |
| `pipeline · auto` | 그대로 |

- 상태 이름은 `statusLabel`을 쓴다. 모르는 상태 값은 지금처럼 저장 값을 그대로 보여 준다.
- 항목 이력과 History 탭에 같이 적용된다(같은 코드).
- 전환 줄의 글꼴은 mono에서 본문 글꼴로 바꾼다. 저장 값이 아니라 말이기 때문이다. 시각과 행위자는 mono 그대로다.

### 새 문구

| 화면 | 문구 |
| --- | --- |
| 항목 페이지의 띠 | `Open K-2 in Inbox →` |
| 전환 메뉴 | `Current` |
| 보드 Activity | `failed acceptance` (배너의 말과 같음) |
| 이력 | `you`, `you · session`, `Discarded` |

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/fsd/widgets/turn-banner` (`ui/turn-banner.tsx`, `model/turn.ts`, `api/turn-data.server.ts`, `index.ts`) | update | 머리·꼬리 분리, 키 링크, Inbox 키 목록 | medium: 모든 프로젝트 탭에 나온다 |
| `src/app/(app)/p/[slug]/layout.tsx` | update | 꼬리를 페이지 내용 뒤에 그린다 | low |
| `src/fsd/features/review-gate/ui` (`inbox-card.tsx`, 버튼, `acceptance-failure.tsx`) | update | id, 휴대폰 폭 버튼 | low |
| `src/fsd/entities/board-item/model/acceptance.ts` | update | 인수 실패 판정을 한 곳에 둔다 | low |
| `src/fsd/pages/project-board` (`model/briefing.ts`, `ui`, `api`) | update | 인수 실패 줄, 조회 하나 추가 | low |
| `src/fsd/widgets/app-header/ui/app-header.tsx` | update | 전환 메뉴 | low |
| `src/fsd/widgets/history-feed` (`model/history-row.ts`, `ui/history-list.tsx`) | update | 상태 이름, 행위자 | low |
| 위 파일들의 테스트, `tests/server`의 화면 데이터 테스트 | update | 문구와 구조가 바뀐다 | low |
| `docs/conventions/product-copy.md` | update | §4 전환 메뉴, §5 Inbox 예외와 키 링크, §6 Activity, §7, §11·§19 이력 | none |

## Safety Analysis

- 서버 동작은 그대로다. 승인, 보류, 인수 재실행의 서버 액션과 입력을 건드리지 않는다.
- 배너 문장 문자열은 그대로다. 항목 페이지 상태 줄(`itemProgressLine`)처럼 같은 문장을 쓰는 곳은 바뀌지 않는다.
- `#item-K-2`의 카드가 그 사이 처리되어 없으면 브라우저는 Inbox 맨 위를 보여 준다. 지금의 "Open inbox"와 같은 결과다.
- 이력은 표시만 바뀐다. 저장 값과 History 탭의 조회 조건(`actor: "human"` 등)은 그대로다.
- 보드에 더하는 조회는 `loadTurn`이 같은 요청에서 이미 하는 조회와 같은 모양이다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계: 경로를 더하거나 바꾸지 않는다. 주소의 `#` 부분만 새로 쓴다.
- [x] 정적 `import` / `export from`: `TurnBannerTail`을 `widgets/turn-banner`의 공개 API로 내보낸다. 인수 실패 판정은 `entities/board-item`의 공개 API로 내보낸다. 방향은 pages → widgets → entities다.
- [x] 테스트와 스크립트 참조: 바뀌는 문구를 가진 테스트는 `history-row.test.ts`, `board-item-page.test.ts`, `project-history-page.test.ts`, `briefing.test.mjs`, `app-header.test.ts`, turn-banner 테스트다. 통합 테스트는 구현 때 문구로 검색한다.
- [x] 런타임 side effect: 없다.
- [x] 출시된 plugin·서버와 함께 쓰는 상태: 바꾸지 않는다.

## Approval

승인 메모:

- "정할 것: 이력의 `agent`"는 권장안으로 승인됐다.

## Execution Plan

1. 인수 실패 판정을 `entities/board-item`으로 옮기고 보드 Activity에 적용한다.
2. 이력의 말을 바꾼다.
3. 전환 메뉴를 바꾼다.
4. 배너에 키 링크와 Inbox 키 목록을 더하고, 카드와 실패 블록에 id를 붙인다.
5. 배너를 머리와 꼬리로 나누고 레이아웃에 꼬리를 둔다. 휴대폰 폭 버튼을 바꾼다.
6. 문구 규칙을 갱신한다.
7. 검사와 화면 확인을 하고 PR을 연다. 병합은 따로 승인받는다.

## Verification Plan

실행할 검증:

```bash
npx tsc --noEmit
npm run lint
npm run check
npm run test:fsd
npm run test:server
npm run test:architecture
npm test
npm run build
npm run test:build-output
```

검증 기준:

- 위 명령이 모두 통과한다.
- `npm run app:verify -- launch`로 띄운 앱에서 1280·375 라이트와 1280 다크로 본다.
  - Inbox(카드 있음): 제목 → 카드 → 명령 상자 순서다. Tab 순서도 같다. 375에서 첫 화면(높이 812) 안에 주 버튼이 있다.
  - 빈 Inbox와 보드: 바꾸기 전과 같다.
  - 보드 배너의 K-2를 누르면 Inbox의 그 카드가 화면 위쪽에 온다. K-4를 누르면 항목 페이지의 실패 블록이 온다.
  - 항목 페이지(K-2)의 띠에 "Open K-2 in Inbox →"가 있고 K-2는 링크가 아니다.
  - 보드 Activity의 K-4 줄이 risk 색 "failed acceptance"다.
  - 전환 메뉴: 지금 프로젝트가 맨 위에 "Current"와 함께 있고, 긴 이름이 한 줄이다. 375에서 메뉴가 화면을 넘지 않는다.
  - 이력: "you", "Proposed → Planning"으로 나온다. History 탭도 같다.
- 통합 테스트는 CI에서 확인한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npx tsc --noEmit`, `npm run lint` | 통과 | |
| `npm run check` | 통과 | 845, 실패 0, 건너뜀 8 |
| `npm run test:fsd` | 통과 | 457 |
| `npm run test:server` | 통과 | 158. 처음에는 보드 로더 테스트 2개가 실패했다. 새 조회(`acceptanceFailure`)가 가짜 DB에 없어서였고, 가짜에 더했다 |
| `npm run test:architecture` | 통과 | 728, 건너뜀 7 |
| `npm test` | 통과 | 791, 건너뜀 50 |
| `npm run build`, `npm run test:build-output` | 통과 | 15 |
| 브라우저 | 통과 | Inbox 375에서 첫 버튼 아래끝 491px(화면 높이 812). 카드 → 명령 상자 순서가 문서 순서와 같다. 키 링크, 띠 링크, Activity 실패 줄, 전환 메뉴, 항목 이력 확인 |
| History 탭의 사건 보기 | 브라우저 확인 안 함 | 항목 이력과 같은 코드이고 단위 테스트로 확인 |

## Risks and Rollback

잔여 리스크:

- 배너 구조 변경이 모든 프로젝트 탭에 닿는다. 탭 다섯과 항목 페이지를 차례 종류별(내 차례, 에이전트 차례, 할 일 없음, 처음 설정)로 확인한다.
- History 탭을 저장 값으로 읽던 사람에게는 말이 바뀐다. 저장 값과 조회는 그대로다.

롤백 방법:

- PR 하나를 revert한다. 데이터 변경이 없다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-11
- verification-summary: front matter와 Verification Results 참고
- implementation PR/commit: 이 문서를 옮긴 PR(브랜치 `harness/ui-decision-screens`)
- changed files summary: Affected Files와 같다. 더한 파일은 `src/fsd/features/review-gate/ui/card-button.ts`(휴대폰 폭 버튼 클래스)다. 배너 문장의 키 목록(`mentions`)은 선택 필드로 두어 기존 테스트의 `Turn` 값을 고치지 않았다. 카드와 실패 블록의 id, 그 주소는 `src/fsd/shared/routes/project.ts`에 둔다
- remaining follow-up: 없음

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
