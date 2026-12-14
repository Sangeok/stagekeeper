---
status: "active"
stage: "investigating"
resolution: null
severity: "high"
created-at: "2026-12-14"
completed-at: null
found-in: "60af9aa7, plugin 0.6.41"
owners: []
related:
  - "docs/architecture/macos-runtime.md"
  - "docs/architecture/protocol.md"
  - "docs/proposals/active/role-command-time-limit.md"
  - "docs/proposals/active/dual-client-ci-parity.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | macOS ARM64 | Codex CLI 0.167.1 | 상주 메인 | 계획 검증"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Codex 계획 검증 중 macOS 명령의 종료를 확인하지 못하고 파이프라인이 멈춘다

## Summary

상주 메인이 계획 검증 중 네이티브 명령의 종료를 확인하지 못했다. 작업은 검토 상태에 남았고,
실행 기록에 최초 실패 지점이 남지 않아 원인을 좁히기 어려웠다. 소유권을 확인할 수 없을 때
잠금을 유지하는 보호 규칙은 계속 지켜야 한다.

## Symptom

실행기에서 `resident-run-unsettled`가 발생했다. 로컬 상태는 `stopping`, `unsettled`였으며,
계획 제출 이후 구현으로 진행하지 못했다. 리허설은 실패를 기록하고 시험용 서버를 남겼다.
전용 CI는 리허설 종료를 기다렸다. 정상 종료를 완료하려면 소유자의 확인과 수동 복구가 필요했다.

## Reproduction

실제 실행에서 한 번 관찰했다. 같은 실패를 만드는 입력은 아직 확인하지 못했다.
실제 모델을 쓰지 않는 첫 대조는 설치한 0.6.41과 합성 저장소에서 독립 검증 결과를 받은 뒤
메인이 수정한 계획을 다시 검증하는 순서로 진행한다. 연속 두 명령의 정상 종료를 기준으로,
두 번째 명령 중 감독 프로세스 종료, 자식 종료 확인 실패, 세션 갱신 실패와 턴 종료를 하나씩 따로 주입한다.
각 경우에 첫 실패 위치, 등록 자식의 해제, 실행기 잠금과 리허설 종료를 대조한다.

## Evidence

전용 실행 `49233736295` 첫 시도, 2026년 12월 14일 한국 시각이다.
공개 [병합 커밋](https://github.com/Sangeok/stagekeeper/commit/60af9aa72a10d57803ca3abc779a79498d0b6aa3)으로
만든 설치본의 해시와 모드를 확인했다. 배정, 계획 작성, 첫 독립 계획 검증의 실행 세 건은 종료됐고
서버 단계 거부는 0건이었다. 보드 항목은 `in_review`에 남았다.

| 시각 | 확인 근거 |
| --- | --- |
| 16시 32분 05.785초 | 메인 도구 기록에서 앞선 명령 RPC가 60,218ms 뒤 반환됐다. 명령의 종료 코드는 이 이벤트로 알 수 없다. |
| 16시 32분 11.111초 | 다음 macOS 명령의 감독 프로세스가 등록됐다. 해당 요청의 제한은 300초였다. |
| 16시 33분 30.706초 | 잠금에 남은 마지막 갱신 시각 |
| 16시 33분 31.244초 | 메인이 종료 미확인 오류를 기록했다. 명령 등록 후 80.133초가 지났다. |
| 16시 33분 34.791초 | 리허설이 `verify`에서 실패를 기록했다. 당시 `runnerStopped=false`였다. |

[자식 집계](../../../plugin/runtime/local-session.mjs)에서 제외하는 이전 버전 보호 표식 하나와
Seatbelt 감독 프로세스 기록 한 개가 있었다. 사후 관측에서 감독 프로세스와 폴러는 보이지 않았다.
실패 당시 어느 프로세스가 살아 있었는지는 확인하지 못했다.
이 실행에서 메인의 디렉터리 목록 요청은 0건이었다. QA와 인수에는 도달하지 않았다.

## Cause

첫 예외는 미확정이다. `fe8b0830`에서 도입한 [실행 종료 확인](../../../plugin/runtime/background.mjs)의
현재 구현은 실행 실패를 `ResidentRunUnsettled`로 감싼다. [백그라운드 실행기](../../../plugin/bin/harness-background.mjs)의
733–743행은 이 경우 바깥 오류 문구와 고정 코드만 남긴다. `60af9aa7` 기준으로
[Codex 메인](../../../plugin/runtime/codex-main-loop.mjs) 317–339행의 종료 확인과
[macOS 명령](../../../plugin/runtime/macos-commands.mjs) 41–69행의 감독·종료 검사 중 어느 지점에서
처음 실패했는지 구분할 수 없다. 각각의 경로는 `ae6e7d6c`와 `9f213c64`에서 도입됐다.
도입 커밋만으로 증상이 처음 나타난 시점을 알 수 없다.

300초 명령 한도와 상주 실행 60분 한도에는 도달하지 않았다. 디스크 부족이나 시간 초과를 입증하는
오류도 발견하지 못했다. 0.6.40에서 0.6.41로 바뀔 때 명령 감독·시간 한도·잠금 정산 코드는 동일했다.

[리허설](../../../scripts/rehearsals/rehearse-codex-macos.mjs) 406–464행은 종료 미확인 시
서버 정리를 건너뛴다. 실제로 실패 요약이 작성된 뒤에도 자식 HTTP 서버와 리허설이 남아 있었다.
소유자가 잠금을 해제하고 이 시험의 HTTP 서버에 정상 종료 신호를 한 번 보낸 뒤 외부 실행기가
DB를 종료했다. 이 사후 복구는 앞선 종료 미확인 오류의 원인을 설명하지 않는다.

[네이티브 시험](../../../plugin/runtime/macos-commands.test.mjs)은 감독 프로세스 종료와 복구를,
[메인 시험](../../../plugin/runtime/codex-main-loop.test.mjs)은 미확인 자식을 보존하는 동작을 다룬다.
이번 설치본에서 확인한 연속 명령과 리허설 종료까지 묶어 최초 오류를 구분하는 근거는 부족하다.

## Fix

아직 수정하지 않았다. 실제 명령어·경로·출력·세션을 남기지 않고 감독 시작, 실행 결과 수신,
하위 프로세스 종료 확인, 등록 해제, 턴 종료 중 처음 실패한 단계를 격리 시험에서 식별한다.
그 결과로 수정 범위를 정한다. 잠금 강제 해제나 시간 한도 일괄 연장을 해결책으로 사용하지 않는다.

## Verification

- 정상 종료와 시간 초과, 취소 및 실제 종료 미확인 사례를 구분한다. 정상 경로에서는 등록과 잠금이 남지 않아야 한다.
- 확인되지 않은 자식은 보존하고, 별도 소유자의 프로세스와 자료에 영향이 없어야 한다.
- 리허설이 실패해도 종료 상태와 남은 자원을 구분할 수 있어야 한다. 복구가 성공해도 원래 실패는 남긴다.
- 실제 모델의 QA·인수 진행과 목록 거부 재발 여부는 후속 실행에서 확인한다.

## Resolution

미해결이다. 이번 실행은 승인된 공식 해제 후 전용 실행기의 최종 `runnerSettled`와
`databaseStopped`가 모두 참이었고 등록된 실행기는 0개였다. 최초 실행의 실패 판정은 유지했다.
