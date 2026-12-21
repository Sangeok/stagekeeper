---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-13"
completed-at: null
found-in: "ec4d595eee72c6ee21cdc79a0a97669b747e16de 기반 로컬 변경"
owners: ["Sangeok"]
related: ["docs/proposals/active/admin-usage-analytics.md","docs/proposals/active/admin-local-acceptance.md"]
primary-area: "server/measurement"
observed-environments: ["local | Node.js | scripts and web intake"]
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 정상적인 요청 본문 잠금 확인이 이전 프로젝트 계약으로 감지된다

## Summary

익명 화면 전송의 읽을 수 없는 본문을 거부하기 위한 웹 표준 속성이 프로젝트 가용성 검사에 걸렸다. CI에서 정상 수집 경계 코드가 이전 프로젝트 계약으로 분류된다.

## Symptom

`npm run test:scripts`의 프로젝트 소유권 검사에서 런타임에 금지된 프로젝트 잠금 접근이 발견됐다고 나온다. 기존 회원 프로젝트의 데이터나 권한 오류를 확인한 것은 아니다.

## Reproduction

본체의 전체 스크립트와 `scripts/project-ownership/project-availability-runtime.test.ts`만 각각 실행한다. 문제가 나타난 소스와 검사한 구문을 대조한다. 첫 집계 최적화 전과 후의 두 사본에서 반복한다.

## Evidence

`src/server/measurement/request.ts`의 요청 본문 접근에서 발생했다. 두 사본 모두 해당 스크립트 4건 중 3건이 통과하고 1건이 실패했다. 스크립트는 제품 런타임의 모든 `.locked` 속성 접근을 검사한다.

## Cause

프로젝트 소유권 검사기가 속성 이름만 읽는다. [Web Streams](https://streams.spec.whatwg.org/#rs-get-reader)의 본문 읽기 상태와 예전 프로젝트 데이터의 이름이 같았다. 현재 본문 처리에서 읽기 도구를 실제로 얻는 과정은 예외 처리 전이다.

## Fix

[요청 본문 경계](../../proposals/active/admin-usage-analytics.md#화면-수집의-본문-읽기-실패)에서 직접 읽기 권한을 얻도록 한다. [읽기 도구 획득 계약](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStream/getReader)에 따라 이미 사용 중이면 실패하므로 사전 속성 판정에 의존하지 않는다. 다른 읽기 도구가 가진 스트림에 손대지 않는다. 소유권 검사와 다른 시험은 보존한다.

## Verification

| 조건 | 방법 | 결과 |
| --- | --- | --- |
| 읽기 사용 중·소진·시작 오류 | 400, 저장 0과 빈 응답, 다른 읽기 도구의 소유 확인 | 원래 읽기 도구와 본문 바이트를 보존했다. 획득 오류와 처리 중 오류도 빈 400·저장 금지, 정상 복귀 204 |
| 정상과 실패 | 허용 입력과 경계 2,048바이트·413·스트림 읽기 오류·거절과 복구 | 요청 시험 10/10, 타입·린트·경계 검사 통과 |
| 프로젝트 권한 | 검사기 변경 없이 원래 스크립트와 관련 회귀 | 3/4 재현 뒤 4/4, 소유권 검사 전체 15/15, 공식 스크립트 851건 통과·조건별 8건 제외 |

[후속 통합 인수의 판정과 증거](../../test-reports/completed/2026-12-13-admin-integration.md#evidence-registry)에서 격리 자료의 재검증 결과를 확인할 수 있다.

## Resolution

실제 본문 읽기 도구를 얻지 못한 요청은 저장에 도달하기 전에 거절한다. 측정 파일 두 개에만 적용했다. 기존 소유권 검사와 Git 인덱스를 보존했다. 개발 브랜치 병합 전까지 활성으로 유지한다.

## Review Checklist

- [x] 사용자 업무와 정적 판정의 차이를 확인했다.
- [x] 이전 정책을 유지하면서 읽기 실패와 소유권을 검증한다.
