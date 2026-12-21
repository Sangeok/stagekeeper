---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-21"
approved-by: "user"
approved-at: "2026-12-21"
approval-scope: "Show done items as Implemented until the acceptance record and Accepted after it on the Board, item page, History and Backlog; show commit waits in Board Activity and Team rows; update copy docs, demo data and add a K-5 scene. Keep stored status values and the server pipeline unchanged."
completed-at: "2026-12-21"
verification-summary: "check·test:fsd·test:server·test:architecture·build와 실제 앱 확인을 통과했고, #754의 CI(check, screen-capture)가 녹색이었다. 화면 판정은 Board 1280 한 행의 판정 오류로 멈춰 judge-wrong으로 병합했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/bugs/completed/2026-12-21-board-rows-hide-commit-wait.md"
---

# 완료 상태 이름을 Implemented·Accepted로 나누고 커밋 대기를 Board 줄에 보인다

## Summary

`done` 상태는 구현 구간이 끝났다는 뜻인데 화면은 "Done"이라고 써서, impl-verify·qa·accept 단계가 남았거나 커밋을 기다리는
항목도 다 끝난 것처럼 읽힌다. 표시 이름을 acceptance record 전에는 **Implemented**, 뒤에는 **Accepted**로 나누고,
Board의 Activity·Team 줄이 커밋 대기를 보이게 한다([결함 기록](../../bugs/completed/2026-12-21-board-rows-hide-commit-wait.md)).
저장된 상태 값과 서버 파이프라인은 바꾸지 않는다.

## Goal

- 상태 칩과 상태 줄이 구현 완료와 Accept 단계 완료를 구분해 보인다.
- 커밋 대기 항목을 배너·Activity·Team 어디서나 주인의 차례로 보인다.
- 작업 유형: 화면 문구와 표시 규칙 변경, 문서 갱신

## Proposal Size

`proposal-size`: standard

선택 근거:

- 5개 이상 파일을 바꾸고, 페이지 로더가 읽는 데이터(`acceptedAt`)를 늘린다.

## Current State

- `done`은 커서가 impl-verify·qa·accept에 들어갈 때 정해진다(`packages/app-core/pipeline/pipeline.mjs` `advance()`, `protocol.md`).
  그 뒤 슬롯이 계속 돈다. `acceptedAt`은 main loop의 acceptance record가 들어올 때 정해진다.
- 화면은 `statusLabel`(`src/fsd/entities/board-item/model/status-label.ts`)로 `done`을 "Done"으로 쓴다. 랜딩은 이미
  단계 이름으로 "Implemented"·"Accepted"를 쓰고, `product-copy.md` §16은 둘을 합치지 않는다고 정한다.
- 항목 상세 상태 줄은 수락 뒤 "Done · Accepted 3 days ago"라고 쓴다.
- Board 줄은 커밋 대기를 모른다(결함 기록 참고).

## Scope

포함 범위:

- 상태 칩·상태 줄: Board Activity, 항목 상세 상태 줄과 History 전이, History 탭 항목 칩, Backlog "On board:"와 제거 표시.
  제거 표시도 acceptance record 뒤에는 Accepted로 쓴다(화면 판정에서 "On board: Accepted" 옆의 Implemented 표시가 어긋난다고 나와 고쳤다)
- Board Activity·Team 줄의 커밋 대기
- 페이지 로더(History, Backlog)의 `acceptedAt` 조회
- 문서: `CONTEXT.md`, `product-copy.md`(§3·§6·§8·§11·§19, 주장 목록), 앱 안 문서 페이지, `README.md`,
  `docs/architecture/pipeline-execution.md`, verify-stagekeeper 스킬
- 데모 데이터에 커밋 대기 항목(K-8) 추가, K-5 항목 상세 장면과 Backlog의 제거 항목 보기 장면 추가. K-8은 impl-verify가 있는 두 번째 파이프라인
  **Implementation check**에서 `done` 상태로 impl-verifier의 커밋을 기다린다. 구현 단계에 두면 열린 항목이 4개가 되고,
  사람이 implementing 항목을 보류하거나 버릴 수 없어 Backlog 확인 절차의 성공 단계가 막히기 때문이다.

제외 범위:

- 저장 상태 값 `done`과 서버 파이프라인(`src/server/pipeline`), MCP 응답
- 배너와 항목 상세의 커밋 대기 문구(이미 있음)
- Models 실행 상태의 "Done"(§19 Models, 다른 개념)

## Proposal

1. `itemStateLabel(status, accepted)`를 `entities/board-item`에 두고, `STATUS_LABEL.done`을 "Implemented"로 바꾼다.
   `accepted`이면 "Accepted"를 돌려준다. 전이 기록(History)은 상태 값만 있으므로 "Implemented"로 읽힌다.
2. 항목 상세 상태 줄은 수락 뒤 "Accepted · 3 days ago"로 쓴다(`itemProgressLine`이 나이만 돌려준다).
3. History 항목 목록과 Backlog 로더는 각 항목의 최신 라운드 `acceptedAt`을 페이지 로더에서 따로 읽는다.
   서버 서비스는 바꾸지 않아 promotion 때 pipeline-smoke 대상이 늘지 않는다.
4. Board 로더가 `handoff` 유무를 줄에 넘긴다. Activity 줄은 실패한 Accept 단계 다음, 슬롯 줄보다 먼저
   `waiting for your commit · <node>`(pending 색)로 쓰고, 보류 항목은 제외한다. Team 줄은
   Working on > Ready for > Waiting for your commit on 순서로 고른다.
5. 문서와 스킬, 데모 데이터, 장면을 같은 변경에서 고친다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/fsd/entities/board-item/` | update | 상태 이름의 단일 출처 | low: 공개 API에 함수 하나 추가 |
| `src/fsd/pages/project-board/` | update | Activity·Team 줄과 칩 | low |
| `src/fsd/pages/board-item/`, `src/fsd/widgets/turn-banner/model/turn.ts` | update | 상태 줄 중복 제거 | low |
| `src/fsd/pages/project-history/`, `src/fsd/pages/project-backlog/` | update | 칩·로더 `acceptedAt` | low: 조회 1회 추가 |
| `src/fsd/pages/docs/ui/` | update | 앱 안 문서의 Done 문구 | low |
| `src/fsd/**/*.test.*`, `tests/server/` | update | 고정된 "Done" 문구와 로더 호출 | low |
| `scripts/verify/seed.ts`, `tests/screens/accepted-item.json`, `tests/screens/backlog-removed.json` | update/add | 데모 K-8(impl-verify가 있는 두 번째 파이프라인), K-5 장면 | low: 열린 항목 수는 3개 그대로다 |
| `CONTEXT.md`, `README.md`, `docs/conventions/product-copy.md`, `docs/architecture/pipeline-execution.md` | update | 승인된 용어 | low |
| `.claude/skills/verify-stagekeeper/` | update | 데모 표와 단계 | low |

## Safety Analysis

- 저장 값과 API 계약을 바꾸지 않는다. MCP `backlog_list`는 필드를 골라 내보내므로 로더의 새 필드가 새지 않는다.
- FSD 방향: 페이지만 엔티티의 공개 API를 쓴다. 페이지 로더의 `prisma` 사용은 기존 로더와 같다.
- History 로더의 조회는 History 항목 쿼리와 같은 순서(`proposedOn` 내림차순)로 최신 라운드를 고른다. Backlog 조회는
  `latestBoard`와 같은 조건(`discardedAt: null`)을 쓴다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계
- [x] 정적 `import` / `export from`
- [x] barrel export(`index.ts`) 경유 참조
- [x] 테스트와 스크립트 참조
- [x] 타입 선언, 전역 선언, ambient module 영향
- [x] API, localStorage/sessionStorage, analytics, 외부 SDK 영향

## Approval

승인 메모:

- 대화에서 13차 보완안으로 정리한 뒤 사용자가 진행을 지시했다. 병합은 따로 허락을 받는다.

## Execution Plan

1. 결함 기록과 이 제안서를 쓴다.
2. 엔티티·페이지·로더를 고치고 테스트를 고친다.
3. 문서·스킬·데모 데이터·장면을 고친다.
4. 검사와 실제 앱 확인 뒤 PR을 연다.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:fsd
npm run test:server
npm run test:architecture
npm run build
npm run app:verify -- launch
```

검증 기준:

- 모든 명령이 통과한다. 로컬 macOS TMPDIR 문제로 알려진 실패는 실제 경로 TMPDIR로 다시 돌려 구분한다.
- 데모 Board에서 K-4는 Implemented, K-5는 Accepted, K-8은 `waiting for your commit · impl-verify`로, Team의
  impl-verifier는 `Waiting for your commit on K-8`로 보인다.

## Verification Results

2026-12-21, 작업 worktree에서 실행했다(`TMPDIR`은 실제 경로).

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | 통과 | lint·docs:check·verify:skills·tsc·test:scripts 포함 |
| `npm run test:fsd` | 통과 | 492개 |
| `npm run test:server` | 통과 | 582개 + 187개 |
| `npm run test:architecture` | 통과 | 1026개 통과, 7개 건너뜀 |
| `npm run build` | 통과 | — |
| `npm run app:verify -- launch` | 확인 | Board·항목 상세(K-4·K-5·K-8)·History·Backlog·Pipeline. Backlog의 열린 항목은 3개 그대로 |
| PR #754 CI | 통과 | `check (required)`, screen-capture, pr-screens, pr-language, test-changes(이름 바꾼 테스트 1개, 판정 모델 18개 hunk 중 느슨해짐 0개) |
| 화면 판정 | 멈춤 뒤 병합 | 4번 돌렸다. 문장과 Backlog 제거 표시를 고친 뒤 마지막 판정은 `/p/demo` 1280 한 행에서 "Board에 배너가 없다"고 멈췄다. product-copy §5가 Board의 "Waiting on you" 줄을 배너로 정하고 앞선 3번은 같은 사진이 통과해, 사용자가 `judge-wrong`을 정했다(PR 댓글) |
| 통합 테스트 | 실행 안 함 | 로컬 Postgres가 없어 CI에서 확인한다. 바뀐 문구와 로더 모양을 `tests/server/integration`에서 찾아 충돌이 없음을 확인했다 |

## Risks and Rollback

잔여 리스크:

- 데모에 파이프라인이 하나 늘어 Pipeline 탭 목록과 Backlog의 파이프라인 선택지가 달라진다. 배너(Board에서는 "Waiting on you" 줄)는 Inbox를 뺀 프로젝트 탭과 항목 상세에서 K-8을 함께 말하고, Board와 Inbox의 Next 상자는 K-8 커밋 줄을 먼저 보인다. Projects 화면은 "1 open agent run"을 보인다.

롤백 방법:

- 이 PR을 되돌린다. 저장 데이터는 바뀌지 않는다.

## Completion or Closure Notes

- completed-at: 2026-12-21
- verification-summary: front matter와 같다.
- implementation PR/commit: [#754](https://github.com/Sangeok/stagekeeper/pull/754), `dev` 병합 커밋 `2b665a74`
- changed files summary: 엔티티 상태 이름 함수(`itemStateLabel`), Board briefing과 로더, 항목 상세·History·Backlog 화면과 로더,
  앱 안 문서 페이지, `CONTEXT.md`·`README.md`·`product-copy.md`·`pipeline-execution.md`, verify-stagekeeper 스킬,
  데모 데이터(K-8과 두 번째 파이프라인), 장면 2개(accepted-item, backlog-removed), 테스트
- remaining follow-up: 없음. 운영 화면에는 다음 `main` 승격 때 반영된다.

닫힘 기록: 해당 없음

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
