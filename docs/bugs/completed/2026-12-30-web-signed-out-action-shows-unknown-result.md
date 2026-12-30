---
status: "completed"
stage: null
resolution: "fixed"
severity: "low"
created-at: "2026-12-29"
completed-at: "2026-12-30"
found-in: "f2fb1bb3892d07e3f9333c45c6682a2117e21259"
owners: []
related: ["docs/bugs/active/web-connect-sign-in-loses-destination.md"]
primary-area: "web/sign-in"
observed-environments: ["local | web | Chromium, Next.js 16.5.0, macOS | owner"]
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/821"]
conclusion-summary: "#821 이후 로그인 쿠키 없이 버튼을 누르면 알림 없이 로그인 화면으로만 이동한다."
follow-up: []
---

# 로그인 쿠키 없이 버튼을 누르면 로그인 화면에 결과를 확인하지 못했다는 알림이 남는다

## Summary

화면을 연 뒤 로그인 쿠키가 없어진 사용자가 저장·변경 버튼을 누르면 로그인 화면으로 이동하지만, 결과를 확인하지 못했다는 알림이 함께 남는다.
proxy가 Server Action 요청을 `/login`으로 307 이동시켜 클라이언트가 로그인 이동이 아닌 일반 오류를 받았기 때문이다. #821에서 Action 요청을 통과시켜 Action의 로그인 검사가 이동시키도록 고쳤다.

## Symptom

- Expected: Action이 실행되지 않고 로그인 화면으로만 이동한다. 서버에서 끝난 세션과 제한된 계정은 `src/server/auth/guard.ts`의 redirect로 이렇게 동작한다.
- Actual: 로그인 화면에 `Couldn't confirm the result. Refresh to check the latest repository connection.` 같은 알림이 남는다.
- Impact: 저장소 연결 해제, 프로젝트 선택, 모델 기본값 저장, 인수 재실행에서 확인했다. 세션 쿠키의 수명이 8시간이라 오래 열어 둔 화면에서도 같을 것으로 추론하며, 실제 만료를 기다려 확인하지는 않았다.
- Severity: 이동은 되고 변경은 저장되지 않는다. 잘못된 문구만 남아 low로 정했다.

## Reproduction

- Preconditions: `npm run app:verify -- launch`로 연 데모 앱에 로그인한다.
- Steps: `/projects`에서 More actions → Disconnect repository…를 열고, 브라우저 쿠키를 지운 다음 Disconnect repository를 누른다.
- Result: `/login`으로 이동하고 위 알림이 표시된다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 실제 브라우저 | 2026-12-29 로컬 production build | 위 네 버튼 모두 로그인 화면에 알림이 남음 |
| HTTP 응답 | 쿠키 없이 `Next-Action` 헤더로 `POST /projects` | 307로 `/login` 이동, 이어진 POST는 400과 `x-nextjs-action-not-found: 1` |
| 이동 코드 | `src/server/auth/config.base.ts`의 `signInRedirect` | 요청 종류를 구분하지 않고 307을 반환 |
| 클라이언트 처리 | 설치된 Next.js 16.5.0의 `server-action-reducer.js` | 이 헤더를 받으면 `UnrecognizedActionError`를 던지며, 로그인 이동 오류로 취급하지 않음 |

## Cause

- Cause: proxy의 로그인 검사가 Action보다 먼저 실행된다. 307은 POST를 유지하므로 Action 요청이 `/login`으로 다시 전송되고, 그 화면에는 해당 Action이 없어 일반 오류가 된다. 화면의 `unstable_rethrow`는 이 오류를 로그인 이동으로 구분할 수 없다.
- Introduced: 보호 경로의 proxy 로그인 검사는 `c128864f`에서 들어왔다. 이 증상이 처음 나타난 버전은 확인하지 못했다.
- Why it was missed: 로그인 설정 테스트는 반환한 이동 주소를 확인하고, Action을 보낸 화면의 후속 상태는 확인하지 않는다.

## Fix

- Approach: proxy가 `Next-Action` 헤더가 있는 POST만 통과시키고, Action의 `src/server/auth/guard.ts` 검사가 로그인 화면으로 이동시킨다. 끝난 세션이 이미 쓰는 경로와 같다. proxy가 Action용 이동 응답을 만드는 방법은 Next.js 내부 응답 헤더에 의존해 고르지 않는다.
- Alternatives: 화면마다 `UnrecognizedActionError`를 숨기는 방법은 배포 교체로 Action을 찾지 못한 경우까지 가리므로 고르지 않는다.
- Affected files: `src/server/auth/config.base.ts`와 관련 테스트
- Out of scope: 로그인 후 복귀 주소, `/connect`의 Action 요청. 이 경로는 복귀 주소를 지키는 303 이동을 그대로 둔다.
- Design change: 없음. 로그인·로그아웃을 제외한 모든 Action이 스스로 로그인을 검사함을 확인했고, `docs/architecture/system-overview.md`의 런타임 경계와 맞는다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 쿠키가 없을 때 알림 없이 로그인 화면으로 이동 | 위 재현 절차를 네 버튼에서 실행 | 통과 | #821 화면 첨부, 2026-12-29 로컬 production build, Chromium. 네 버튼 모두 `/login`으로 이동하고 알림 없음 |
| 미로그인 요청이 데이터를 바꾸지 않음 | 모든 Action의 로그인 검사 확인과 거부 테스트 | 통과 | 2026-12-29 로컬 production build에서 쿠키 없이 Action 44개를 직접 호출. 42개는 `/login` 이동, `/connect`의 2개는 proxy가 차단. 호출 전후 DB 69개 테이블이 같음 |
| 응답 유실 때는 알림 유지 | POST를 중단하고 같은 버튼 실행 | 통과 | 2026-12-29 로컬 production build, 네 버튼 모두 기존 알림 표시 |

- Regression test: `src/server/auth/config.base.test.mjs`가 통과시키는 요청과 막는 요청을 확인하고, `src/server/auth/action-sign-in.test.ts`가 로그인 검사를 먼저 기다리지 않는 Action을 찾는다. 앞의 테스트는 수정 전 단언에서 실패했고, 둘 다 #821의 `check` 실행 52477922137에서 통과했다.

## Resolution

- Outcome: `fixed`. #821이 `dev`에 병합됐고 Verification의 기준을 모두 확인했다.
- Fix: [#821](https://github.com/Sangeok/stagekeeper/pull/821), 병합 커밋 `8eb3faeb`
- Remaining risk: 쿠키를 지워 확인했고 8시간 뒤의 실제 만료는 기다려 보지 않았다. `/connect`에서 쿠키 없이 누른 버튼의 표시는 확인하지 않았다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
