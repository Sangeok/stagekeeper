---
status: "pending"
stage: "approved"
proposal-size: "standard"
created-at: "2026-12-12"
approved-by: "user"
approved-at: "2026-12-12"
approval-scope: "확인된 Codex QA 인계의 제출 정보 고정과 불일치 거부, 전용 CI의 대상 갱신과 실제 모델 재검증"
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/bugs/active/codex-qa-report-handoff-does-not-finish.md"
  - "docs/architecture/protocol.md"
  - "docs/architecture/qa-verifier.md"
---

# Codex의 QA 보고서 제출을 확인된 인계에 고정한다

## Summary

QA 보고서를 커밋한 뒤 같은 실행을 재개할 때 도우미는 이미 보고서의 경로와 전체 커밋, 항목과 실행을 확인한다.
역할이 이 식별자를 다시 작성하는 과정에서 생길 수 있는 오류를 줄이고, 제출이 실패한 위치를 구분한다.
실제 사례의 최초 거부 인자는 남아 있지 않다.

## Goal

검증한 보고서에 대해서만 현재 QA 실행의 결과를 제출하고 기존 확인이 실패하면 서버에 전송하지 않는다.

## Proposal Size

여러 파일과 역할별 도구 인자에 영향을 주는 standard 변경이다.

## Current State

[조사 기록](../../bugs/active/codex-qa-report-handoff-does-not-finish.md)의 실패는 QA 검증과 커밋 뒤 발생했다.
잘못된 인계 커밋, 절대 경로, receipt 불일치가 모두 같은 진단값을 남겼다.

## Scope

확인된 인계를 가진 Codex qa-verifier의 보고서 제출에만 적용한다. 서버 계약, 다른 역할의 도구 인자,
브라우저 검증, 인수 권한 및 보고서 내용은 유지한다.

## Proposal

- 도구는 역할이 검증한 결과인 qa를 받는다. 항목, 역할, 상대 경로, 보고서 커밋과 실행은 도우미가 제공한다.
  기존 형식의 식별자가 명시되면 일치하는지 확인한다. 어긋난 값을 바꿔 전송하지 않는다.
- 먼저 기존 실행의 보고 단계와 receipt를 읽고 현재 세션과 제출 직전의 파일 내용, 커밋과 실행 연결을 대조한다.
  구현 대상 qa.targetCommit과 보고서 자체의 커밋은 서로 바꾸지 않는다.
- 거부 지점을 분류하되 원문, 경로, 커밋과 실행 식별자는 진단에 남기지 않는다.

## Affected Files

`plugin/runtime/codex-thread.mjs`, 인계 검사와 진단 모듈, 인접 시험, 플러그인 버전과 규약을 갱신한다.

## Safety Analysis

파일 변경, 다른 항목이나 실행, 불일치한 커밋, 인계 누락은 기존처럼 거부한다.
QA 결과가 없는 요청을 보완하거나 판정을 생성하지 않는다. 커밋 권한을 추가하지 않는다.

## Approval

동일한 제출 정보를 반복 입력하는 부분과 오류 구분만 변경한다.

## Execution Plan

실제 도구 브리지에서 입력 변형과 전송 횟수를 대조한다. 이후 네이티브 설치본에서 실제 모델로 파이프라인을 확인한다.

## Verification Plan

정상 요청은 정확한 인자로 한 번 제출돼야 한다. 불일치·변조와 이전 단계는 전송하지 않는다.
독립 역할과 기존 명시적 형식을 확인하고 QA 인계와 뒤이은 문서 감사의 완료 여부를 확인한다.

## Verification Results

수정 전에는 역할이 QA 결과만 보낼 수 있는 도구 형식과 인계 오류 분류 검사 두 건이 단언에서
실패했다. 수정 후 로컬 브리지에서 정상 인계와 기존 명시 형식은 정확한 제출 인자가 만들어졌고
변조, 다른 식별자, 이전 단계는 제출되지 않았다. [PR #668](https://github.com/Sangeok/stagekeeper/pull/668)의
병합본에서는 격리 DB까지 연결해 통과·실패·차단의 제출과 인수 가능 여부를 대조했다.
전용 CI 확인 범위는 [버그 기록](../../bugs/active/codex-qa-report-handoff-does-not-finish.md)에 구분해 남겼다.

## Risks and Rollback

구형 지침이 명시적 인자를 요구할 수 있어 동일한 명시적 인자를 허용한다.
호환 문제가 있으면 새 실행을 보류하고 이전 형식으로 되돌린다. 이미 수락한 보고서는 다시 제출하지 않는다.

## Completion or Closure Notes

실제 검증 결과와 원래 실패의 원인 확정 여부를 따로 남긴다.

## Review Checklist

- [x] 서버의 검증 책임과 역할 도구의 책임을 분리했다.
- [x] 호환성 및 변조 거부 조건을 기록했다.
- [ ] 실행 결과와 남은 제약을 기록한다.
