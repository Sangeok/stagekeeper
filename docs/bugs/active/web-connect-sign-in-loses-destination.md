---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-protected-changes.md"]
primary-area: "web/device-connect"
observed-environments: ["local | web | Chrome, Next.js 16.5.0 | guest"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 로컬 기기 연결에서 로그인 후 목적지가 프로젝트 목록으로 바뀐다

## Summary

격리 앱의 게스트가 기기 연결을 열면 로그인 화면은 나타나지만 복귀 목적지가 프로젝트로 바뀐다. 기기 연결을 다시 열어야 한다. 로그인 허용 대상 검증은 유지하고 해당 경로의 복귀 값만 고정한다.

## Symptom

- 기대 결과는 새 로그인 전에 기기 연결을 열면 로그인 후 정확히 `/connect`로 복귀하는 것이다. `src/server/auth/config.base.test.mjs`의 같은 출처 검증이 근거다.
- 실제 결과는 로컬 IP로 앱을 열었는데 로그인 이동의 내부 복귀 값이 localhost여서 `signInDestination`이 `/projects`를 선택한다.
- 외부 OAuth에 접속하지 않고 승인 전 목적지까지 확인했다. 다시 연결 페이지를 열 수 있으나 단계가 끊겨 medium으로 분류한다.

## Reproduction

본체의 격리 데모를 IP 기반 루프백으로 실행한다. 로그인하지 않은 Chrome에서 `/connect`를 열고 첫 응답의 상태와 로그인으로 가는 복귀 값, 설정한 공개 출처를 대조한다. 실제 로그인 목적지 선택 함수에 동일 입력을 전달한다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 실제 브라우저 | [보호 작업 검증](../../proposals/active/admin-protected-changes.md#7b-회원의-접속-권한과-수동-플랜), 로컬 변경 상태 | 응답 307. 복귀 경로는 /connect이고 호스트는 localhost다. 공개 출처는 루프백 IP다. |
| 주소 정규화 | [Next.js 16.5.0](https://github.com/vercel/next.js/blob/v16.5.0/packages/next/src/server/web/next-url.ts) | 루프백 주소를 내부적으로 localhost로 정규화한다. |
| 로그인 위치 | [Auth.js 기본 이동](https://github.com/nextauthjs/next-auth/blob/next-auth%405.0.0-beta.32/packages/next-auth/src/lib/index.ts) | 설치된 next-auth 5.0.0-beta.32의 `handleAuth`는 원래 요청의 nextUrl.href를 복귀 값으로 사용한다. |

## Cause

`src/server/auth/config.base.ts`의 같은 출처 확인은 계약에 맞다. 기본 미로그인 동작이 내부 주소 전체를 복귀 값으로 넣어 IP와 localhost가 서로 다른 출처로 판정된다. 기기 복귀 계약은 `f9ab1039`에 도입됐다. 라우팅 정규화와 결합된 최초 장애 시점은 확인하지 못했다. 기존 단위 시험은 같은 호스트를 직접 입력해 프레임워크에서 주소가 바뀌는 경우를 다루지 않았다.

## Fix

게스트의 정확한 기기 연결 경로에서만 고정된 내부 경로를 복귀 값으로 지정한다. 미리보기·운영과 외부 출처 검증은 유지한다. 임의의 URL·출처·쿼리, 연결 번호를 전달하거나 모든 루프백 주소를 같은 출처로 취급하지 않는다. 원래 보호 경로, 정상 로그인과 기존 세션 종료 후의 복귀를 확인한다. 필요한 원본은 auth의 설정·기기 연결 진입점과 관련 시험으로 한정한다. [재전송을 유지하는 307과 별도 조회를 지시하는 303](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4.4)을 구분해 기기 입력 본문을 로그인에 재전송하지 않도록 한다. 새 권한이나 외부 OAuth 연결은 없다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 기기 연결 복귀 | 게스트와 유효한 사용자, 로그인 목적지 판단 | 로컬 통과 | `app:verify`에서 GET·HEAD 307, 매개변수는 고정된 /connect 한 건. 유효한 세션에서 연결 입력을 확인했다. |
| 주소 경계 유지 | 외부·다른 경로와 추가 쿼리 | 로컬 통과 | 단위 시험과 Chrome에서 원래 쿼리를 버리고 POST는 303 뒤 본문 없는 GET으로 로그인했다. |

[최종 합성 가입 경로](../../proposals/active/admin-local-acceptance.md#같은-두-계정의-서비스-여정)에서도 실제 Auth.js와 격리한 OAuth 제공자를 사용했다. 최초 IP와 localhost 혼용에서 승인·교환 출처가 달라진 경우에는 로그인과 회원 생성이 거부됐다. 전용 localhost로 일치시키고 IPv4 루프백으로 제한한 같은 시험에서 기기 우선 가입은 Connect, 일반 재방문은 Projects로 돌아갔다. 기존의 동일 출처와 상태·PKCE 검사는 유지했다.

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

실제 GitHub OAuth 교환은 제외한다. 게스트·로그인·연결 화면을 양쪽 테마와 375px·1280px에서 대조했다. 별도 임시 PGlite에 회수를 모의한 경우에도 연결 경로가 보존됐고 쿠키 제거와 세션 조회 결과가 일치했다. 마지막 실행은 정상 데모 자료를 변경하지 않고 GET·HEAD·POST를 확인했다. 로컬 수정·검증을 마쳤으며 PR·병합·운영 검증 전이므로 기록은 활성 상태에 둔다.

## Review Checklist

- [x] 사용자 증상과 검증 방법을 구분했다.
- [x] 원인과 관찰 지점, 실제 사용자 교환의 제외를 기록했다.
- [x] 실제 자격이나 계정·장치 식별자를 적지 않았다.
