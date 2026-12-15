---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-16"
approved-by: "user"
approved-at: "2026-12-16"
approval-scope: "resident_git 연산별 입력 명세와 민감한 원문을 남기지 않는 최초 위반 규칙 기록, 기존 61개 조건과 저장소·배포본의 로컬 회귀 검증. Git 권한과 거부 정책을 유지한다."
completed-at: "2026-12-16"
verification-summary: "61개 조건과 추가 12개 조건의 판정이 유지됐다. 일곱 조합을 명세에서 제외했고 두 Codex CLI가 새 도구 목록을 읽었다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/bugs/active/resident-git-input-refusals.md"
  - "docs/architecture/protocol.md"
  - "docs/architecture/macos-runtime.md"
  - "docs/test-reports/completed/2026-12-16-resident-git-input.md"
---

# 메인 루프의 Git 조회 입력 안내와 거부 사유 구분

## Summary

[입력 거부 조사](../../bugs/active/resident-git-input-refusals.md)에서 확인한 일곱 입력 조합을
도구 명세에서 구별한다. 메인 루프의 기존 로컬 거부 기록에 실제 검사에서 처음 위반한 규칙을 남긴다.

## Goal

모델이 유효한 요청을 구성할 수 있게 하고, 거부가 다시 발생하면 입력 원문 없이 원인을 식별한다.

## Proposal Size

도구 명세, 진단, 배포 버전과 여러 회귀 시험에 걸친 standard 변경이다.

## Current State

실행 49489533392의 두 거부는 같은 오류를 냈다. 원래 인자는 남지 않았다.
기존 도구는 모든 연산에 같은 선택 필드를 노출한다. 같은 설치본을 사용한 격리 시험에서는
잘못된 조합 일곱 개가 입력 스키마를 충족했다.

## Scope

상주 메인의 `resident_git` 명세와 초기 Git 입력 오류 분류를 다룬다.
서버, 다른 역할의 도구 계약, 설치 권한, 자동 교정·재시도, 공개 CI 요약과 판정은 변경하지 않는다.

## Proposal

- 도구 목록은 기존 최상위 객체와 필수 `key`, `operation`을 유지한다. 연산별 조건을 JSON Schema와
  설명에 명시한다. 모든 경로는 허용된 절대 파일 경로다.
- `head`는 두 선택 필드를 생략하고, `show`는 파일 한 개, `diff`와 `status`는 1~50개를 지정한다.
  `ref`는 `show`와 `diff`에서만 기존 허용 범위로 지정한다.
- 기존 검사가 거부하는 지점에서 최초 위반을 고정 분류값으로 구별한다. 연산값, 경로 배열 형식,
  연산별 개수 위반과 허용하지 않는 참조 필드를 구분한다. 복수 위반은 원래 검사 순서를 따른다.
  호출자가 오류 문구를 흉내 내도 분류값을 만들 수 없어야 한다.
- 로컬 `tool-refused`에만 제한된 사유를 더한다. 파일명, 경로, 키, 참조값, 임의의 필드명과 인자는 기록하지 않는다.
  공통 필드 검사, 정책·파일 접근 거부, 관리형 참조 검사와 파일 부재 등은 기존 판정을 보존한다.

## Affected Files

`plugin/runtime/role-git.mjs`, `codex-main-loop-tools.mjs`, `codex-main-loop.mjs`와 소유 테스트,
플러그인 매니페스트 두 개, [프로토콜](../../architecture/protocol.md)을 다룬다.

## Safety Analysis

스키마를 사용하지 않는 호출도 같은 실행기 검사를 거친다. 기존 오류 코드·응답과 다음 호출의 허용 여부,
권한 범위, 원본 저장소 보호, 거부 횟수와 `reviewRequired`를 보존한다. 입력을 임의로 보정하지 않는다.

## Approval

요청자가 앞서 제시한 입력 명세와 거부 진단 수정을 진행하도록 했다. 운영 변경은 제외한다.

## Execution Plan

1. 현행 설치본과 격리 실험의 관측 결과를 고정한다.
2. 연산별 제약과 로컬 오류 분류를 반영하고 두 매니페스트의 패치 버전을 일치시킨다.
3. 회귀 시험과 설치 가능한 번들에서 명세·응답·진단을 각각 검증한다.

## Verification Plan

- 기존 61개 입력의 응답 코드와 문구, 후속 처리, 성공 범위와 저장소 상태가 이전과 같아야 한다.
- 기존 스키마를 통과하던 잘못된 조합 7개를 새 명세에서 거부하고 각 연산의 정상 요청과 경계값은 허용한다.
- 기본 입력 거부 20건은 실제 위반 규칙으로 구분한다. 다른 거부에는 잘못된 분류를 붙이지 않는다.
  임의의 인자에 넣은 표식이 진단에 남지 않아야 한다.
- 저장소 구조·린트·타입·문서·제품·스크립트 시험과 빌드, 플러그인 패키징과 버전 검사를 수행한다.

## Verification Results

[격리 검증](../../test-reports/completed/2026-12-16-resident-git-input.md)에서 변경 전후의
기본 입력 거부 20건을 구분했다. 새 명세는 기존의 정상 조합을 계속 허용했다.
관련 시험은 102건이 통과했고 Windows 전용 2건은 macOS에서 건너뛰었다.
아키텍처 시험은 940건 통과, 7건 건너뜀, 제품 시험은 1,033건 통과, 69건 건너뜀이었다.
프로덕션 빌드와 산출물 검사 15건, 두 플러그인 매니페스트의 버전 검사를 통과했다.

## Risks and Rollback

구형 클라이언트가 연산별 조건을 해석하지 못할 수 있어 기본 설명과 기존 실행기 검사를 유지한다.
도구 등록이나 정상 조회에 영향이 있으면 해당 변경을 되돌리고 이미 배포한 버전은 재사용하지 않는다.

## Completion or Closure Notes

로컬 구현과 회귀 시험을 완료했다. 실제 모델의 인자 선택은 별도의 전용 Mac 실행에서 확인한다.
기존 두 요청의 원래 인자는 이 변경으로 복원되지 않는다.

## Review Checklist

- [x] 기존 거부 정책과 민감한 값의 비노출을 확인했다.
- [x] 61개 대조와 저장소 검증 결과를 남겼다.
