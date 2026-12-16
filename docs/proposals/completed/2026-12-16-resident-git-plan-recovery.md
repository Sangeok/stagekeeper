---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-16"
approved-by: "user"
approved-at: "2026-12-16"
approval-scope: "두 가지 Git 조회 누락의 제한적 교정, 공통 오류 분류, 대기 요청 차단과 인계 보호를 구현한다. 검증 및 테스트 변경 검토를 거쳐 두 저장소의 dev에 병합하고 기존 구독으로 전용 Mac 전체 리허설을 한 번 실행한다."
completed-at: "2026-12-16"
verification-summary: "신규 패키지에서 교정 31개와 기존 61개·보충 12개 대조를 통과했다. 격리 서버의 두 템플릿 채널에서 계획 제출과 역할 종료가 각각 한 번씩 기록됐다."
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/bugs/active/resident-git-plan-handoff-stops.md"
  - "docs/architecture/protocol.md"
  - "docs/architecture/macos-runtime.md"
  - "docs/test-reports/completed/2026-12-16-resident-git-plan-recovery.md"
---

# 계획 인계 중 누락된 Git 조회 필드의 제한적 교정

## Summary

[전용 Mac에서 발생한 인계 중단](../../bugs/active/resident-git-plan-handoff-stops.md)을 줄이기 위해
현재 계획 실행이 하나로 확인될 때만 같은 주기에서 명시적인 새 HEAD 조회를 한 번 받는다.

## Goal

입력 실수를 교정해도 앞서 들어온 작업이 실행되거나 다른 단계에 계획을 제출할 수 없어야 한다.
인계가 완료되지 않으면 주기 성공을 보고하지 않는다.

## Proposal Size

메인 도구, HTTP 대기열, 인계 확인과 서버의 제출 트랜잭션을 함께 변경하는 standard 작업이다.

## Current State

0.6.44는 공통 필드 오류에서 주기를 닫는다. 단순히 오류 코드를 바꾼 격리 대조에서는
대기하던 쓰기·커밋·배정이 조회 교정 전에도 진행됐다. 키와 경로가 그대로여도 역할 실행은 바뀔 수 있다.

## Scope

기본 Codex 상주 메인의 slots-v1 계획 인계를 다룬다. 일반 Git 조회 권한, 단계별 모델 실행,
QA, 외부 역할의 도구, 기존 조회 오류의 처리와 시간 제한은 유지한다.
전체 파이프라인 재호출, 임의 키 보완, 자동 커밋·자동 재제출, 운영 작업과 DB 스키마 변경은 제외한다.

## Proposal

1. 공통 필드 검사에서 `resident_git`의 누락·추가·복합 오류를 고정 분류값으로 구분한다.
   프로젝트·클라이언트·소유권 검사를 앞에 유지하고 값, 경로, 필드명 원문은 새로 기록하지 않는다.
2. 유일한 현재 계획 인계가 관측됐고 커밋 정책과 소유권이 유효할 때 정규화 후
   `{operation: "head"}` 또는 `{key: 현재 항목 키}` 하나만 온 경우에만 기회를 연다.
   다른 형식, 두 필드 동시 누락, 추가 필드, 모호한 배정은 중단한다.
3. 그 요청은 실행하지 않고 `-32602`와 고정 안내만 반환한다. 새 요청에는 같은 키와
   `operation: "head"`가 모두 있어야 한다. 다른 요청은 교정으로 인정하지 않는다.
   요청 본문을 읽기 전에 접수 시점을 구별해 기존 대기 요청과 교정 도중 도착한 요청은 재생하지 않는다.
   두 번째 잘못된 교정, 소유권·권한 상실, 만료와 미완료 종료는 성공으로 집계하지 않는다.
4. 원래 역할, 파이프라인·단계·역할 실행, 버전, 템플릿과 산출물을 고정한다. 교정 조회, 커밋과 재개 직전에
   같은 인계인지 확인한다. 추가 확인 목적으로 상태 전진이 가능한 `pipeline_next`를 반복하지 않는다.
   별도 파일 해시 확인과 명시적 커밋을 요구하며 원래 역할의 제출과 종료 전까지 완료로 보지 않는다.
5. 기존 `board_get`의 선택적 `planHandoff`는 `{agent,agentRunId,entry:{runId,entryId,slotId:"plan"},version,templateReleaseId,noteSha256}`를 받는다.
   `templateReleaseId`는 문자열 또는 null이며 `noteSha256`은 양끝 공백을 제거한 인계 경로 안내의 UTF-8 SHA-256이다.
   읽기 전용 트랜잭션은 검증된 경우 `{planHandoff:{state:"current",stamp}}`, 그 외에는
   `{planHandoff:{state:"stale"}}`을 반환한다. stamp는 현재 보드·단계와 마지막 인계 기록에 결합된
   64자리 소문자 SHA-256이다. 기존 QA 조회와 함께 요청할 수 없다.
6. 교정된 경로의 도우미는 역할의 `plan_submit`을 전송할 때만 필수 `commit`을
   `{sha, planHandoff}`로 묶는다. `planHandoff`는 같은 조회 조건에 stamp를 추가한 값이다.
   선택 필드로만 보내면 구형 서버가 인계 확인 정보를 버리고 기존 요청으로 처리할 수 있어,
   필수 필드의 자료형으로 두 형식을 구별한다. 구형 서버는 객체를 거부한다.
   모델에는 기존 커밋 문자열만 허용한다. 서버는 기존 프로젝트 쓰기 잠금 안에서 현재 실행과 stamp를
   다시 확인하고 일치할 때만 계획을 한 번 제출한다. 일반 요청은 문자열 커밋을 그대로 사용한다.

## Affected Files

`plugin/runtime`의 메인 도구·브리지·인계 처리, 두 매니페스트, `src/server/mcp` 도구와
`src/server/pipeline`의 조회·계획 제출, 담당 시험과 [프로토콜](../../architecture/protocol.md)에 한정한다.

## Safety Analysis

Git 커밋과 서버 변경은 하나의 트랜잭션이 아니다. 최종 확인 후 인계가 바뀌면 서버의 조건부 제출을
거부하고 이미 만든 로컬 커밋을 보존한다. 불확실한 응답 뒤의 자동 재전송은 금지한다.
구형 서버가 올바른 확인 응답을 주지 못하면 교정을 진행하지 않는다.
거부 수와 검토 표시는 유지한다.

## Approval

실제 검증이 실패하더라도 자동으로 재실행하지 않는다. 운영 승격은 제외한다.

## Execution Plan

서버 조회·조건부 제출과 플러그인의 입력·대기열 처리를 독립적으로 구현한 뒤 통합한다.

## Verification Plan

- 공통 거부 분류 및 민감값 비노출, 단일 누락 두 유형과 나머지 중단 조건을 확인한다.
- 지연 본문, 대기 중인 배정·커밋, 복수 오류, 다른 항목과 미완료 종료를 대조한다.
- 실제 Git과 격리 PostgreSQL에서 같은 인계만 한 번 제출하고 재배정·동시 제출을 거부하는지 확인한다.
- 변경 전 61개 조건 및 후속 대조, 테스트 작성 기준, 구조·타입·전체 테스트·빌드와 패키지를 검사한다.

## Verification Results

[검증 보고서](../../test-reports/completed/2026-12-16-resident-git-plan-recovery.md)에 입력 범위와
대기열, 조건부 제출과 구형 서버의 거부를 기록했다. 모델 동작은 합성하고 Git·MCP 요청·DB는
실제 구성으로 확인했다. 원래 실패한 요청이 두 교정 유형에 해당했는지는 확인되지 않았다.

## Risks and Rollback

서버와 플러그인의 혼합 버전 및 동시 변경을 별도로 점검한다. 회귀 시 플러그인의 교정 진입을
먼저 중지한다. 이미 등록한 계획이나 사용자의 작업 파일은 복구를 위해 그대로 둔다.

## Completion or Closure Notes

0.6.45의 로컬 구현과 검증을 완료했다. 전용 CI에서 병합 결과를 고정한 뒤 실제 실행을 따로 확인한다.

## Review Checklist

- [x] 교정 대상과 기존 권한 경계를 대조했다.
- [x] 응답 유실, 인계 변경과 미완료 종료를 시험했다.
- [x] Git과 DB 사이의 한계와 후속 검증을 기록했다.
