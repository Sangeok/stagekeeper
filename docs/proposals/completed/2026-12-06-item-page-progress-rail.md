---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-06"
approved-by: "user"
approved-at: "2026-12-06"
approval-scope: "이 제안서 전체(합의에서 다듬은 세 가지 포함)의 구현과 검증. 커밋·푸시·PR은 진행하고, dev 병합은 별도 지시."
completed-at: "2026-12-06"
verification-summary: "PR #568(head 8bf57d05)의 check CI가 통과했고(check (required) 성공), dev에 병합됐다(merge 46364d59). 로컬에서 #565를 받은 뒤 check·test:fsd·test:server·test:architecture·npm test·build가 실패 0으로 통과했다. 일회용 DB와 next start로 1280px·375px 전후 화면 6상태를 비교했고 가로 넘침은 없었다. 통합 시험의 고정 버전 단정은 CI의 server tests 작업(Postgres 통합 시험 포함)에서 통과했다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/conventions/product-copy.md"
  - "docs/conventions/design.md"
  - "docs/architecture/fsd.md"
---

# 항목 페이지에 진행 레일과 다음 행동 보여 주기

## Summary

항목 페이지는 지금 이 항목이 파이프라인의 어디쯤인지, 사람이 다음에 무엇을 해야 하는지 말하지 않는다. 머리에는 회색 상태 칩만 있고, 인수를 기다리는지는 본문 중간의 안내문 한 줄로만 알 수 있다. 가장 눈에 띄는 파란 버튼은 되돌리는 동작(Reopen implementation)이다. 이 제안은 항목 페이지를 인박스 결정 카드와 같은 순서로 바꾼다: 머리(상태 줄과 진행 레일) → 지금 할 일 → 읽을 것 → Other actions → History. 진행 레일은 랜딩의 단계 표시를 공용 컴포넌트로 꺼내 함께 쓰고, 항목이 시작할 때 고정된 파이프라인 버전의 그래프에서 항목 구간만 그린다. 서버 데이터는 기존 조회에 그래프·버전·커서를 더할 뿐이고, 마이그레이션은 없다.

## Goal

- 항목 페이지 맨 위에서 "이 항목이 어디쯤이고, 지금 누구를 기다리는가"가 읽힌다.
- 사람이 할 일이 있으면 그 행동이 페이지에서 가장 먼저 보이고, 되돌리는 동작은 보조 영역으로 내려간다.
- 랜딩이 설명하는 흐름 그림과 앱의 진행 표시가 같은 컴포넌트를 쓴다.
- 작업 유형: 화면 재구성, 공용 UI 컴포넌트 추출, 서버 조회 결과(`ItemPipelineView`) 확장, 화면 문구 변경, 문서 갱신.

비목표:

- 보드·인박스 카드에 레일을 넣는 것. 보드는 상태만 보여 준다는 design v4 결정을 유지한다(2026-12-06 합의 질문 16).
- 항목 상태 이름(Proposed·Planning·In review·Implementing·Done)이나 전이 규칙을 바꾸는 것.
- 파이프라인 편집기(Pipeline 탭)의 세로 레일. C2(PR #564)에서 끝났다.
- 인박스 빈 상태와 모바일 탭 스크롤바. 다음 묶음 D에서 한다.

실패로 보는 결과(기술적으로 동작해도):

- 레일이 이 항목이 거치지 않는 단계(Discover work, Assign work)를 보여 준다.
- 게이트에서 기다리지 않는데 레일이나 상태 줄에 파란색(`mine`)이 보인다.
- 상태 줄과 배너가 같은 상황을 다른 말로 설명한다.
- 랜딩의 "An example workflow" 그림이 달라진다.

## Proposal Size

`proposal-size`: `standard`

선택 근거: 서버 조회 결과의 형태(`ItemPipelineView`)가 바뀌고, 공용 컴포넌트를 새로 만들며, 다섯 개가 넘는 파일(서버·entities·widgets·pages·shared·문서)이 바뀐다. 데이터 구조와 마이그레이션은 바뀌지 않아 롤백은 revert 하나다.

## Current State

### 항목 페이지 (`src/fsd/pages/board-item/ui/board-item-page.tsx`)

- 머리: mono `ITEM-02 · dev · README.md` / 제목 / 회색 상태 칩(45행)과 mono `Proposed …`·`Accepted …`.
- 그 아래 `Pipeline · Default · Run in progress` 한 줄(51행)과 **Run pipeline** 링크(52행)가 붙어 있다. 링크는 `/p/<slug>/pipeline?work=ITEM-02`로 가서 이 항목에 다른 파이프라인을 실행하는 기능인데, "Run in progress" 바로 아래라 이미 도는 실행을 다시 시작하라는 말처럼 읽힌다.
- 인수 대기는 "The pipeline finished. This work has not been accepted."(53행)와 "The implementation span is complete. Acceptance is recorded separately after the five checks."(95행) 두 안내문으로만 드러난다.
- 순서: 머리 → 파이프라인 줄 → Change pipeline(54행) → Evidence·Result·Validation → Assignment decision → Documents → Acceptance failed(114행) → Hold, send back or discard(127행) → Reopen(129행) → History.
- Reopen 진입 버튼과 확인 버튼은 `mine-outline`이다(`src/fsd/features/review-gate/ui/reopen-actions.tsx:83,106`). 다음 명령은 보드·인박스 배너의 "Next, in Claude Code" 상자에만 있다.

### 데이터

- 페이지 로더(`src/fsd/pages/board-item/api/board-item-page.server.ts`)는 `loadItemPipelineView`(`src/server/pipeline/run-service.ts:137`)로 파이프라인 이름·실행 상태·변경 가능 여부만 받는다(형태는 같은 파일 41행).
- 실행이 고정한 그래프는 `PipelineVersion.nodes`·`gates`(`prisma/schema.prisma:421`)에, 현재 위치는 `PipelineRun.node`(같은 파일 467행)에 있다. 실행이 끝나면 `node`는 마지막 단계에 그대로 남고 `closedAt`이 찍히며 `pipeline-completed:<runId>` 이벤트가 남는다(`src/server/pipeline/board-service.ts:721,726`).
- 항목 구간은 Assign work 다음부터다. `itemGraph`(`packages/app-core/pipeline/pipeline.mjs:25`)가 그렇게 자르고, product-copy §18도 "Specific-item runs use the task portion after Assign work."(1604행)라고 적는다.
- 배너 문장은 `sessionWorkLine`(`src/fsd/widgets/turn-banner/model/turn.ts:131`)과 `nextStepLine`(같은 파일 150행)이 만든다. 입력 `TurnItem`은 `loadTurn`이 `loadExecutionFacts`로 만든다(`src/fsd/widgets/turn-banner/api/turn-data.server.ts:49`). 배너의 실행 클라이언트 기본값은 runner의 클라이언트다(`src/fsd/widgets/turn-banner/ui/turn-banner.tsx:36`).
- 항목을 만든 이벤트는 `from: null`이고, 사람이 올렸으면 actor가 `human`이다(`src/server/pipeline/board-service.ts:387`). Assign work가 고른 항목에는 `selectionDecision`이 있다.

### 랜딩과 디자인 규칙

- 랜딩 "An example workflow"는 `CYCLE` 7단계(`src/fsd/pages/landing/ui/landing-page.tsx:17`)를 `md` 이상 가로(128행 `md:grid-cols-7`), 좁으면 세로로 그린다. product-copy §16은 "1 Proposed · 2 Plan requested · … · 7 Accepted를 유지하고 2와 5에만 `you`를 표시한다"고 정한다(1439행). 게이트가 번호 붙은 단계로 그려지는 것이 고정 규칙이다.
- design.md는 "길이가 정해지지 않은 순서(파이프라인 단계)는 가로로 늘이지 않고 세로로 쌓는다"(219행), "사람이 지금 누를 수 있는 것에만 `mine`을 쓴다"(201행), "에이전트 차례·완료·보류를 색으로 칠하지 않는다"(208행)고 정한다. 결정 카드 순서는 머리 → 읽을 것 → 결정 블록 → 보조 동작 → 도움말이다(169행).

## Scope

포함 범위:

- 항목 페이지의 머리, 진행 레일, 다음 명령 상자, 섹션 순서, Other actions 묶음.
- 랜딩 단계 표시를 공용 컴포넌트로 추출(모양 변화 없음).
- `ItemPipelineView`에 버전 번호·그래프·커서 추가.
- 배너 문장 함수를 항목 페이지와 나눠 쓰도록 정리(배너 문장은 그대로).
- product-copy §11, design.md 컴포넌트·반응형 규칙.

제외 범위:

- 보드·인박스·History 탭 화면.
- 인박스 결정 카드의 동작, 게이트 승인 경로, 전이 규칙.
- Reopen·Hold·Discard·Change pipeline·Run acceptance again의 서버 동작과 문구.
- 데이터 구조와 마이그레이션.

## Proposal

### 1. 화면 순서

| 순서 | 영역 | 내용 |
| --- | --- | --- |
| 1 | 머리 | mono `ITEM-02 · dev · README.md` / 제목 / **상태 줄** / mono `Proposed 2026-09-29 06:27 · Accepted …`(지금과 같음) |
| 2 | 진행 레일 | 제목 줄 + 단계 표시 |
| 3 | 지금 할 일 | 이 항목의 명령 상자, 또는 인수 실패 블록 |
| 4 | 읽을 것 | Evidence · Result · Validation → Assignment decision → Documents (지금과 같음) |
| 5 | Other actions | Reopen · Hold, send back or discard · Change pipeline · Run another pipeline |
| 6 | History | 지금과 같음 |

지운다: 상태 칩(45행), 단독 파이프라인 줄(51행, 레일 제목으로 옮김), 두 안내문(53·95행, 상태 줄이 대신한다).

### 2. 상태 줄

`<상태 라벨> · <지금 무엇을 기다리는가>` 한 줄이다. 라벨은 `statusLabel` 그대로, 둘째 부분은 배너와 같은 함수가 만든다.

| 상황 | 상태 줄 |
| --- | --- |
| 게이트에서 대기 | `Proposed · Needs a plan request` · `In review · Ready for your approval` · 그 밖의 게이트 `… · Waiting before Verify` |
| 실행 대기(아직 아무도 잡지 않음) | `Planning · Waiting for web-dev` · `In review · Waiting for verification` |
| 실행 중 | `Planning · web-dev is writing the plan` · `In review · The plan is being verified` · `Implementing · web-dev is implementing it` |
| 커밋 대기 | `Implementing · Waiting for your commit` |
| 인수 대기 | `Done · Waiting for acceptance` |
| 인수됨 | `Done · Accepted 3 days ago` |
| 인수 실패 | `Done · Failed acceptance` — 둘째 부분만 `risk` |
| 보류·폐기·열린 실행 없음 | 라벨만(`On hold`, `Discarded`) |

- `sessionWorkLine`을 "주어가 키인 배너 문장"과 "키 없는 항목 문장" 두 형태를 내는 함수 하나로 정리한다. 배너 문장(`ITEM-01 is waiting for web-dev` 등)은 한 글자도 바뀌지 않는다. 기존 배너 시험이 이를 지킨다.
- 게이트·인수 실패·커밋 대기 문장도 배너의 항목별 문장(`ITEM-02 needs a plan request` 등)에서 키만 뺀 것이다. 배너와 같은 상황을 다른 말로 하지 않기 위해서다.
- "3 days ago"는 `agoLabel`이고, 로더가 읽은 시각을 기준으로 한다.

### 3. 진행 레일

**제목 줄**(`text-xs text-quiet`): `Default · version 11 · Run in progress · Put on the board by you`

- 버전 번호는 Pipeline 탭의 "Version N"(product-copy 1570행)과 같은 `PipelineVersion.version`이다.
- 실행 상태: `Run in progress` · `Run completed` · `Run closed`. 실행이 없으면 이름만 쓰고 레일은 그리지 않는다.
- 들어온 길: `selectionDecision`이 있거나 만든 이벤트의 actor가 에이전트면 `Added by Assign work`, `human`이면 `Put on the board by you`. Free 플랜 기록 기간 밖이라 만든 이벤트가 안 보이고 `selectionDecision`도 없으면 생략한다.

**단계**: 실행이 고정한 버전의 그래프에서 항목 구간만 그린다.

- 구간: `assign-work` 다음부터 끝까지. `assign-work`가 없으면 앞쪽의 `propose`와 프로젝트 단위 슬롯(Discover work·Doc audit·Discover work #N)을 뗀다. `sequence`처럼 게이트를 그 단계 앞에 끼운다.
- 단계 이름은 `nodeLabel`, 게이트는 번호 붙은 `you` 단계이고 이름은 인박스 버튼과 같은 `gateActionLabel`(`Request plan`, `Approve implementation`)이다.
- 예: mathgic Default(게이트 before-plan·before-implement) → `1 Request plan (you) · 2 Plan · 3 Verify · 4 Approve implementation (you) · 5 Implement · 6 Implementation check · 7 QA · 8 Accept`.

**상태별 모양**(색 규칙: 파란색은 지금 사람 차례인 게이트 하나에만):

| 단계 상태 | 원 | 이름 |
| --- | --- | --- |
| 지난 단계 | `edge` 테두리 안 ✓, `quiet` | `quiet` |
| 현재 단계(에이전트) | `ink` 채움 | `ink`, `font-medium`, `aria-current="step"` |
| 현재 단계(게이트) | `mine` 채움, `you`도 `mine` | `mine`, `font-medium`, `aria-current="step"` |
| 남은 단계 | `edge` 테두리, 번호 `quiet` | `quiet`. 게이트의 `you`도 `quiet` |
| 끝나지 않고 닫힌 실행의 멈춘 단계 | `edge` 테두리 | `ink` |

- 실행이 끝났으면(`Run completed`) 모든 단계가 지난 단계다.

**배치**: 8단계 이하면 `md` 이상에서 가로(760px ÷ 8 ≈ 95px, 긴 이름은 두 줄), 9단계 이상이거나 `md`보다 좁으면 세로 목록이다.

### 4. 공용 단계 표시 컴포넌트

- `src/fsd/shared/ui/step-rail.tsx`의 `StepRail`. 입력은 `{ key, label, you?, state? }[]`이고 도메인을 모른다. `state`가 없으면 지금 랜딩 모양 그대로(게이트 `mine` 채움, 상태 표시 없음)다.
- 랜딩은 `CYCLE`을 그대로 넘긴다. 모양은 바뀌지 않는다.
- 가로일 때 칸은 같은 너비에서 시작해 가장 긴 낱말만큼만 넓어지고, 소문자 낱말은 하이픈으로 나뉜다. 기본 8단계에서 "Implementation check"가 옆 칸 "QA"와 겹치던 것을 화면 확인에서 찾아 고쳤다.
- 그래프 → 단계 변환은 `src/fsd/entities/pipeline/model/item-rail.ts`의 `itemRailSteps(graph, cursor, runState)`가 한다. `nodeLabel`·`gateActionLabel`과 같은 slice라 FSD 방향(entities → shared)을 지킨다. 랜딩도 이미 `entities/pipeline`을 쓴다.

### 5. 지금 할 일

- `nextStepLine(item)`이 줄을 내면, 보드 상자와 같은 `NextStepContent`를 감싼 `ItemNextStep`(widgets/turn-banner 공개 API)을 둔다. 클라이언트 기본값은 배너와 같이 runner의 클라이언트이고, `/harness:watch` 안내 줄은 뺀다.
- 인수 실패면 `AcceptanceFailure` 블록을 여기로 올린다. 실패했을 때 명령 줄은 없고, 할 일은 다시 돌리거나 되여는 것이기 때문이다. product-copy §11의 "after Documents and before Reopen"을 바꾼다.
- 게이트에서 기다리면 이 영역은 비어 있다. 위 배너 띠가 이미 `Open inbox →`를 보여 준다(`turn-banner.tsx:108`). 승인은 인박스에서만 한다.

### 6. Other actions

`SectionLabel` "Other actions" 아래에 모은다. 쓸 수 있는 사용자에게만 보인다.

- **Reopen implementation**·"Reopen planning instead": 진입 버튼을 `quiet`로 바꾼다(`reopen-actions.tsx:83`). 메모를 쓴 뒤의 확인 버튼(106행)은 `mine-outline` 그대로다.
- **Hold, send back or discard**: 지금 블록과 문구를 그대로 옮긴다. Discard는 `risk` 그대로다.
- **Change pipeline**: 위에서 내려온다. 조건과 문구는 그대로다.
- **Run another pipeline on ITEM-02**(링크, 같은 주소 `/p/<slug>/pipeline?work=ITEM-02`).

### 7. 서버 데이터

- `ItemPipelineView`에 `version: number | null`, `graph: { nodes: string[]; gates: string[] } | null`, `cursor: string | null`을 더한다. `loadItemPipelineView`의 select에 `version.version`·`nodes`·`gates`·`node`를 더한다.
- 로더는 다음을 더 읽는다.
  - `loadExecutionFacts`: 이 항목 하나. `TurnItem`은 `loadTurn`과 같은 매핑 함수(`turnItemOf`, `widgets/turn-banner` 공개 API)로 만든다. 순수 함수라 `index.ts`에서 낸다.
  - `readRunnerState`: 클라이언트 기본값용.
  - 읽은 시각.
- 들어온 길은 이미 읽는 `row.events`와 `selectionDecision`에서 계산한다. 쿼리는 늘리지 않는다.

### 8. 문서

- product-copy §11: 머리·상태 줄·레일·지금 할 일·Other actions·문구 `Run another pipeline on ITEM-02`·지운 두 안내문을 먼저 고친다.
- design.md:
  - 컴포넌트에 "진행 레일" 줄을 넣는다.
  - 반응형 219행을 "편집하는 순서는 세로로 쌓는다. 읽기 전용 진행 레일은 8단계 이하일 때만 `md` 이상에서 가로로 놓는다"로 고친다.

### 합의(질문 16~21)에서 다듬은 점

1. 질문 17은 게이트를 "단계 사이 파란 점"으로 그린다고 했다. 랜딩 규칙(product-copy 1439행)이 게이트를 번호 붙은 `you` 단계로 고정하므로, 같은 컴포넌트를 쓰려고 항목 레일도 게이트를 단계로 그린다. 게이트가 커서 위치가 될 수 있어서 이쪽이 더 정확하기도 하다.
2. 질문 17은 `md` 이상 가로라고 했다. 항목 구간은 게이트를 포함해 최대 열 단계를 넘을 수 있고, design.md 219행이 늘어나는 순서를 가로로 놓지 않으므로 8단계 이하일 때만 가로로 둔다.
3. 인수 실패 블록을 "지금 할 일" 자리로 올린다(질문 19의 순서를 실패 경우에 적용).

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `docs/conventions/product-copy.md` §11 | update | 화면 문구의 기준 | low |
| `docs/conventions/design.md` | update | 컴포넌트·반응형 규칙 | low |
| `src/fsd/shared/ui/step-rail.tsx` (+ test) | add | 랜딩·항목 공용 표시 | low |
| `src/fsd/pages/landing/ui/landing-page.tsx` | update | `StepRail` 사용, 모양 그대로 | low: 전후 화면 비교 |
| `src/fsd/entities/pipeline/model/item-rail.ts` (+ test), `index.ts` | add/update | 그래프 → 단계 | low |
| `src/fsd/widgets/turn-banner/model/turn.ts` (+ test), `index.ts` | update | 문장 함수 공유 | medium: PR #565도 이 파일을 고친다 |
| `src/fsd/widgets/turn-banner/api/turn-data.server.ts` (+ test) | update | `loadTurn`이 `turnItemOf`를 쓴다 | medium: 같은 이유 |
| `src/fsd/widgets/turn-banner/ui/item-next-step.tsx` | add | 항목 명령 상자 | low |
| `src/server/pipeline/run-service.ts` | update | `ItemPipelineView` 확장 | low: 필드 추가만 |
| `src/fsd/pages/board-item/api/board-item-page.server.ts` | update | 로더 | low |
| `src/fsd/pages/board-item/ui/board-item-page.tsx` (+ test) | update | 화면 재구성 | medium: 화면 전체 |
| `src/fsd/features/review-gate/ui/reopen-actions.tsx` | update | 진입 버튼 `quiet` | low |
| `tests/server/frontend-page-data.test.ts`, `tests/server/integration/pipeline-change.test.ts` | update | 로더·조회 형태 | low: 통합 시험은 CI에서만 돈다 |
| `tests/server/fixtures/src-clean-code-browser.tsx` | update | `BoardItemView` 새 필드 | low: 타입 맞춤만 |

## Safety Analysis

- 라우팅·인증: 항목 라우트(`src/app/(app)/p/[slug]/items/[key]/page.tsx`)와 `requireProjectOwner`는 그대로다. 로더가 더 읽는 것은 같은 프로젝트 범위의 조회다.
- 쓰기 경로: 서버 액션(transition·discard·retryAcceptance·changePipeline)은 그대로 넘긴다. 버튼 위치와 variant만 바뀐다.
- `ItemPipelineView`를 쓰는 곳은 항목 로더와 시험뿐이다(`rg loadItemPipelineView`). 필드를 더하기만 해서 기존 소비자는 깨지지 않는다.
- 공개 API: entities/pipeline, widgets/turn-banner의 `index.ts`에 이름을 더한다. 새로 내는 이름은 모두 순수 함수·클라이언트 컴포넌트·타입이라 `index.server.ts`는 바뀌지 않는다.
- 클라이언트 경계: `ItemNextStep`만 `"use client"`다. `StepRail`과 `itemRailSteps`는 서버 컴포넌트에서 쓰는 순수 코드다.
- 출시된 plugin·MCP·REST 응답은 바뀌지 않는다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계
- [x] 정적 `import` / `export from`
- [x] barrel export(`index.ts`) 경유 참조
- [x] 테스트와 스크립트 참조
- [x] 런타임 side effect 또는 초기화 코드: 없음
- [x] API, localStorage/sessionStorage, analytics, 외부 SDK 영향: 없음

## Approval

승인 메모:

- "합의에서 다듬은 점" 세 가지까지 함께 승인되었다. 추가 조건 없음.

## Execution Plan

1. product-copy §11과 design.md를 먼저 고친다.
2. 시험을 먼저 쓴다:
   - `item-rail.test.ts`: 구간, 게이트 단계, 상태별 결과, 완료·닫힘, 옛 그래프
   - `step-rail.test.ts`: 현재 단계 표시, `you`, 8단계 경계
   - `turn.test.ts`: 항목 문장과 배너 문장
   - `board-item-page.test.ts`: 섹션 순서, 칩 없음, 명령 상자, 인수 실패 위치, Other actions, 읽기 전용
   - `frontend-page-data.test.ts`: 로더 결과

   구현 전 실패를 확인한다.
3. `StepRail`을 만들고 랜딩을 옮긴다(랜딩 전후 화면이 같아야 한다).
4. `itemRailSteps`, 문장 함수 정리, `turnItemOf`, `ItemNextStep`을 만든다.
5. `ItemPipelineView`와 로더를 넓히고 항목 페이지를 재구성한다.
6. 검증하고 PR을 낸다. 병합은 사용자의 지시로만 한다.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:fsd
npm run test:server
npm run test:architecture
npm run build
```

검증 기준:

- 위 명령이 모두 통과한다. 통합 시험(`tests/server/integration`)은 로컬에 Postgres가 없어 CI 결과로 확인한다.
- 일회용 DB와 `next start`로 1280px·375px 전후 화면을 찍는다:
  - 게이트 대기
  - 실행 중
  - 인수 대기
  - 인수됨
  - 인수 실패
  - 읽기 전용
  - 9단계 이상 그래프
  - 랜딩 "An example workflow"(전후 동일)
- 가로 넘침이 없고, 파란색은 게이트에서 기다리는 상태에만 보인다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | 통과 | lint(FSD·server·shared·design 검사 포함)·docs:check·tsc·test:scripts 703 통과, 8 건너뜀 |
| `npm run test:fsd` | 통과 | 402 통과 |
| `npm run test:server` | 통과 | colocated 490, bootstrap 157 통과 |
| `npm run test:architecture` | 통과 | 586 통과, 7 건너뜀 |
| `npm run build` | 통과 | |
| 통합 시험 | CI | 로컬 Postgres 없음. `pipeline-change.test.ts`에 고정 버전·그래프·커서 단정을 더했다 |

화면 확인(일회용 DB와 `next start`, `dev` 69c3ace9 빌드와 비교, 1280px·375px):

- 게이트 대기(K-1): 상태 줄 "In review · Ready for your approval", 레일 8단계 가로, 파란색은 기다리는 게이트 "Approve implementation" 한 곳뿐(375px에서도 같음), 명령 상자 없음.
- 실행 중(K-2, 사람이 올린 항목): "Planning · Waiting for dev", 제목 줄 "… · Put on the board by you", Plan이 현재 단계, 명령 상자 "Continue the pipeline for K-2: plan — dev writes the plan."
- 인수 대기(K-3): "Done · Waiting for acceptance", Accept가 현재 단계, 명령 상자, Other actions 안의 quiet Reopen.
- 인수됨(K-4): "Done · Accepted 3 days ago", "Run completed", 모든 단계 완료 표시.
- 인수 실패(K-5): "Failed acceptance"가 risk 색, 명령 상자 자리에 Acceptance failed 블록이 Evidence 앞에 온다.
- 13단계 그래프(K-6): 데스크톱에서도 세로.
- 읽기 전용은 렌더 시험으로 확인했다(Other actions·명령 상자 없음).
- 모든 화면에서 문서 폭이 뷰포트를 넘지 않았다.
- 랜딩 "An example workflow": 375px 화면은 픽셀이 같다. 1280px 화면은 두 번째 "you" 글자의 안티에일리어싱 45픽셀만 다르다(grid 열에서 flex 열로 바뀐 데 따른 서브픽셀 위치 차이).

## Risks and Rollback

잔여 리스크:

- PR #565(device-connect)가 `turn.ts`·`turn-data.server.ts`·`turn-banner.tsx`를 고친다. 고치는 함수는 다르지만, 먼저 병합되는 쪽 뒤에 다른 쪽이 `dev`를 받아 충돌을 해결해야 한다.
- 9단계 이상 파이프라인은 데스크톱에서도 레일이 세로로 길어져 본문이 내려간다.
- Free 플랜 기록 기간 밖의 항목은 들어온 길을 생략한다.
- 상대 시간("3 days ago")은 페이지를 읽은 시각 기준이라 새로고침 전까지 그대로다.

롤백 방법:

- 이 PR을 revert한다. 데이터 구조와 마이그레이션 변경이 없어 되돌릴 데이터는 없다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-06
- verification-summary: front matter와 같다. 세부 결과는 Verification Results에 있다.
- implementation PR/commit: PR #568, 구현 커밋은 `dev`의 merge 46364d59에 들어 있다.
- changed files summary: Affected Files 표와 같다. 화면 확인에서 8단계 가로 레일의 "Implementation check"가 옆 칸과 겹쳐, 칸이 가장 긴 낱말만큼 넓어지게 고쳤다(§4).
- remaining follow-up: 없음. 빈 Inbox 화면과 탭 스크롤바는 같은 계획의 D 묶음에서 따로 다룬다.

닫힘 기록(`status: "closed"`일 때 작성):

- closed-at: TBD
- closed-by: TBD
- closed-reason: TBD
- close summary: TBD
- remaining follow-up: TBD

## Review Checklist

- [x] 모든 `{placeholder}`를 처리했고, pending 문서의 완료/닫힘 전용 `TBD` 외에는 현재 상태에 맞게 갱신했다.
- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] `stage`는 pending 문서에서만 사용했다.
- [x] `proposal-size`는 `standard`다.
- [x] 승인 기록은 front matter를 단일 기준으로 사용했다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 안전성 분석에서 라우팅, import, 타입, 런타임 side effect를 확인했다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 잔여 리스크를 명시했다.
