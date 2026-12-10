---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-10"
approved-by: "user:Sangeok"
approved-at: "2026-12-10"
approval-scope: "2026-12-10 대화에서 정한 랜딩 변경(제품 화면 녹화 구역, 맨 아래 사실 구역 삭제, 푸터 위 시작 버튼 구역)의 구현과 dev로의 PR 작성. Vercel Blob 공개 스토어 생성과 녹화·포스터 업로드. PR 병합은 따로 승인"
completed-at: "2026-12-10"
verification-summary: "로컬에서 check, test:fsd(424개), verify 3종, test:architecture, build가 통과했다. 브라우저에서 한 번에 녹화 하나만 재생되고, 화면 밖 녹화는 0초와 포스터로 돌아가며, 버튼으로 모두 멈추고, 동작 줄이기 설정에서는 누른 녹화만 재생되는 것을 확인했다. 실제 Blob 주소 여덟 개가 200으로 응답하고 올린 파일과 내용이 같으며, 그 주소로 네 녹화가 재생됐다. PR #651의 CI가 모두 통과했다. Safari와 iOS의 자동 재생은 확인하지 못했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/conventions/product-copy.md"
  - "docs/conventions/design.md"
  - "docs/ADR/0011-attach-screen-media-to-pull-requests.md"
---

# 랜딩에 제품 화면 녹화 구역과 맨 아래 시작 버튼을 둔다

## Summary

공개 랜딩(`/`)의 첫 화면 아래에 제품 화면 녹화 넷을 좌우로 번갈아 놓고, 각 녹화 옆에 제목과 설명을 둔다.
맨 아래 사실 세 줄은 그 설명으로 옮기고 구역을 없앤다. 푸터 위에는 첫 화면과 같은 시작 버튼을 한 번 더 둔다.
녹화와 포스터 파일은 저장소에 넣지 않고 Vercel Blob 공개 스토어에 둔다.

## Goal

- 방문자가 가입하기 전에 실제 제품 화면이 움직이는 모습을 본다.
- 같은 문장이 랜딩에 두 번 나오지 않는다.
- 끝까지 읽은 방문자가 위로 돌아가지 않고 시작할 수 있다.
- 작업 유형: 화면 구역 추가, 구역 삭제, 문구·디자인 규칙 갱신.

## Proposal Size

`proposal-size`: standard

선택 근거:

- 구역 삭제가 있고 5개 이상 파일을 바꾼다.
- 랜딩이 저장소 밖의 정적 주소(Vercel Blob)를 읽게 된다.

## Current State

- 랜딩에는 움직이는 제품 화면이 없다. 첫 화면 오른쪽의 Inbox 카드는 정적인 그림이다.
- 맨 아래 "Three facts" 구역은 제품의 성질 세 가지를 글로만 말한다.
- 시작 버튼은 첫 화면에만 있다. 2026-12-10에 다른 제품 랜딩 10곳의 HTML을 받아 본 결과 8곳이 푸터 앞에 시작 버튼을 다시 둔다.
- `design.md`는 "Agents are working" 앞의 점 하나 외의 모션을 금지한다.

## Scope

포함 범위:

- `src/fsd/pages/landing/`의 화면, 문구 자료, 테스트
- `docs/conventions/product-copy.md` §16, `docs/conventions/design.md`
- Vercel Blob 공개 스토어 `stagekeeper-landing-clips`(`sangeok` 계정, Vercel 프로젝트 `stagekeeper`에 연결)과 그 안의 mp4 넷, 포스터 넷

제외 범위:

- 헤드라인, 소개 문장, 첫 화면 버튼, 구역 순서, 머리와 푸터
- 요금제 공개 페이지, 개인정보 처리방침과 이용약관(따로 다룬다)
- 다크 모드용 녹화(만들지 않는다. 녹화는 밝은 화면 하나다)

## Proposal

1. 첫 화면 바로 아래에 구역 "In the product"를 둔다. 줄 넷, 줄마다 번호·제목·설명과 녹화 하나.
   - `xl`(1280px) 이상: 글 열 328px과 녹화를 나란히 놓고, 줄마다 좌우를 바꾼다. 녹화는 본문 열 밖으로 한쪽 120px 나가 약 750px이 된다.
   - 그보다 좁으면: 글이 먼저, 녹화가 그 아래에 온다.
2. 문구: 1·2·4번은 기존 사실 세 줄의 제목과 설명 그대로다. 3번은 "A failed check stops the item." / "When an acceptance check fails, the item waits for you. Run acceptance again, or reopen the work."
   2번에는 "Example: adding a gate on Pro or Max."를 붙인다.
3. 재생 규칙:
   - 화면에 절반 이상 보이는 녹화 가운데 가장 많이 보이는 하나만 재생하고, 끝나면 되풀이한다.
   - 화면 밖으로 나간 녹화는 멈추고 포스터로 돌아간다.
   - 녹화마다 버튼이 있다. 재생 중인 녹화의 버튼을 누르면 모든 녹화가 멈추고, 멈춘 녹화의 버튼을 누르면 그 녹화가 재생된다.
   - `prefers-reduced-motion`이면 스스로 재생하지 않고, 버튼을 누른 녹화만 재생한다.
   - 소리는 없다. `preload="none"`이라 재생 전에는 포스터만 받는다.
4. 맨 아래 사실 구역을 없앤다.
5. 푸터 위에 구역을 하나 둔다. 제목은 기존 한 줄 "Connect a GitHub repository and install the Claude Code plugin to start.", 그 아래 첫 화면과 같은 버튼(**Continue with GitHub**, 로그인 상태면 **Open projects**)과 **View setup guide**.
6. 3번 녹화의 실패 사유를 "3 Verify command · The verify command could not start: the test database was not running."으로 정한다. 녹화가 누르는 **Run acceptance again**은 확인을 실행하지 못했을 때 쓰는 동작이라, 이전 사유(구현이 스케치와 다름)와 맞지 않았다.
7. 파일은 `https://a8dhjssaqurnex3t.public.blob.vercel-storage.com/landing/v1/` 아래에 둔다. mp4는 1920x1080, H.264, 소리 없음, 각 0.8~1.0MB다. 내용을 바꿀 때는 `v2`처럼 새 경로에 올리고 `model/landing-clips.ts`의 주소를 바꾼다.
8. `design.md`에 모션 예외(랜딩 녹화 하나)와 `xl` 폭에서의 줄 배치를 적는다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `src/fsd/pages/landing/model/landing-clips.ts` | add | 녹화 넷의 문구와 파일 주소 | low |
| `src/fsd/pages/landing/ui/landing-clips.tsx` | add | 재생 규칙을 가진 Client Component | medium: 브라우저 자동 재생 정책에 기대는 동작 |
| `src/fsd/pages/landing/ui/landing-page.tsx` | update | 구역 추가·삭제, 시작 버튼 묶음을 두 곳에서 씀 | low |
| `src/fsd/pages/landing/ui/landing-page.test.ts` | update | 문구 잠금, 영상 속성, 맨 아래 시작 버튼 | none |
| `docs/conventions/product-copy.md` | update | §16에 구역과 잠금 추가, Three facts 삭제 | none |
| `docs/conventions/design.md` | update | 모션 예외, `xl` 줄 배치 | none |

## Safety Analysis

- 랜딩은 `src/app/page.tsx`가 `@/fsd/pages/landing`의 `LandingPage`만 쓴다. 공개 API(`index.ts`)는 바뀌지 않는다.
- `FACTS`는 `landing-page.tsx` 안에서만 쓰였다. 저장소 전체에서 "Three facts"와 사실 제목을 찾은 결과는 이 파일과 `product-copy.md`뿐이다.
- 응답 머리에 Content-Security-Policy를 두는 코드가 없어 다른 출처의 영상과 포스터를 막지 않는다.
- `npm run verify:media`는 저장소의 영상·사진을 막는다. 파일을 커밋하지 않으므로 해당하지 않는다.
- Blob 주소가 응답하지 않아도 글과 배치는 그대로다. 녹화 칸은 `field` 바탕의 빈 16:9 상자로 남는다.

확인한 항목:

- [x] 앱 진입점과 라우팅 경계
- [x] 정적 `import` / `export from`
- [x] barrel export(`index.ts`) 경유 참조
- [x] 테스트와 스크립트 참조
- [x] 정적 자산 URL 또는 `public` 직접 접근 가능성
- [x] 런타임 side effect 또는 초기화 코드
- [x] API, localStorage/sessionStorage, analytics, 외부 SDK 영향

## Approval

승인 메모:

- PR 병합은 요청자가 따로 말할 때만 한다.

## Execution Plan

1. 3번 녹화의 실패 사유를 고쳐 다시 렌더하고, 넷을 웹용 mp4로 줄이고 포스터를 뽑는다.
2. Blob 공개 스토어를 만들고 mp4 넷과 포스터 넷을 올린다.
3. 화면, 문구 자료, 테스트, 두 규칙 문서를 고친다.
4. 375px, 1280px, 다크, 동작 줄이기에서 화면을 확인한다.
5. dev로 PR을 열고 녹화와 전/후 화면을 PR 본문에 붙인다.

## Verification Plan

실행할 검증:

```bash
npm run check
npm run test:fsd
npm run verify:fsd
npm run verify:server
npm run verify:shared
npm run test:architecture
npm run build
```

검증 기준:

- 위 명령이 모두 통과한다.
- 브라우저에서: 한 번에 녹화 하나만 재생된다. 화면 밖으로 나간 녹화는 0초와 포스터로 돌아간다. 버튼으로 모두 멈춘다. 동작 줄이기 설정에서는 누르기 전에 재생되지 않는다. 375px와 1280px에서 가로 넘침이 없다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `npm run check` | 통과 | 850개 통과, 8개 건너뜀 |
| `npm run test:fsd` | 통과 | 424개 |
| `npm run verify:fsd`, `verify:server`, `verify:shared` | 통과 | |
| `npm run test:architecture` | 통과 | 733개 통과, 7개 건너뜀 |
| `npm run build` | 통과 | |
| 브라우저(데모 데이터 빌드, 1280px·1100px·375px) | 통과 | 한 번에 하나 재생, 화면 밖 녹화는 0초와 포스터, 버튼으로 모두 멈춤, 동작 줄이기에서는 누른 녹화만 재생, 가로 넘침 없음 |
| 실제 Blob 주소 | 통과 | 주소 여덟 개 200, 올린 파일과 같은 내용, 브라우저에서 네 녹화 재생 |
| PR #651 CI | 통과 | macOS 작업 트리 테스트가 단계 기록 없이 15분에 취소되어 한 번 다시 실행했다 |
| Safari, iOS 자동 재생 | 확인하지 못함 | |

## Risks and Rollback

잔여 리스크:

- 자동 재생을 막는 브라우저에서는 녹화가 포스터로 남는다. 버튼을 누르면 재생된다.
- 녹화는 밝은 화면이라 다크 모드에서 밝은 상자로 보인다.
- 제품 화면이 바뀌면 녹화가 낡는다. 녹화 안의 화면 문구는 테스트가 지키지 못한다.

롤백 방법:

- PR을 revert한다. Blob의 파일은 남겨 두어도 랜딩이 읽지 않는다.

## Completion or Closure Notes

완료 기록(`status: "completed"`일 때 작성):

- completed-at: 2026-12-10
- verification-summary: front matter와 Verification Results 그대로다.
- implementation PR/commit: [#651](https://github.com/Sangeok/stagekeeper/pull/651)(병합 `e27072d1`)
- changed files summary: Affected Files 표의 파일. 이 문서는 `completed/`로 옮겼다.
- 계획과 달라진 것: 처음 만든 스토어 `stagekeeper-landing`은 Vercel 프로젝트에 연결되지 않아 명령줄로 올릴 수 없었고, 프로젝트에 연결된 `stagekeeper-landing-clips`를 새로 만들어 올렸다. 연결로 프로젝트의 Development 환경에 `BLOB_READ_WRITE_TOKEN`이 생겼고 앱은 이 값을 읽지 않는다.
- remaining follow-up: 빈 스토어 `stagekeeper-landing`은 Vercel 명령줄이 에이전트의 스토어 삭제를 막아 남아 있다. 저장소 maintainer가 지운다. Safari와 iOS의 자동 재생은 실제 기기에서 확인한다.

## Review Checklist

- [x] `status`는 `pending`, `completed`, `closed`만 사용했다.
- [x] 문서 위치와 `status`가 일치한다.
- [x] 완료 문서라 `stage: null`이고 `completed-at`, `verification-summary`, Completion or Closure Notes를 실제 결과로 갱신했다.
- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 잔여 리스크를 명시했다.
