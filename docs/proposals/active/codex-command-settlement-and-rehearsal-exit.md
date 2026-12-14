---
status: "pending"
stage: "awaiting-approval"
proposal-size: "standard"
created-at: "2026-12-14"
approved-by: null
approved-at: null
approval-scope: null
completed-at: null
verification-summary: null
closed-at: null
closed-by: null
closed-reason: null
owners: []
related:
  - "docs/bugs/active/codex-verify-command-unsettled.md"
  - "docs/architecture/macos-runtime.md"
  - "docs/architecture/protocol.md"
  - "docs/architecture/verification.md"
  - "docs/proposals/active/dual-client-ci-parity.md"
---

# macOS 명령 종료 기록을 보호하고 실행기 잠금이 남아도 시험 결과를 전달한다

## Summary

명령 종료가 확인된 뒤 자식 등록 해제를 저장하는 과정에서 일시적인 공간 부족이 발생하면 저장만 제한적으로 다시 시도한다.
계획 검증에 실패한 뒤 실행기는 끝나고 잠금만 남은 경우, 리허설이 직접 연 HTTP 서버를 종료해 상위 실행기에 실패를 전달한다.

## Goal

확인된 자식 종료와 저장 실패를 구분한다. 실행한 명령의 결과와 실패 증거를 유지한다.
시험을 멈춘 뒤에도 보존할 자료와 종료할 자원을 구분한다.

## Proposal Size

macOS 명령 실행기와 시험 리허설의 수명주기 두 곳에 영향을 주는 표준 변경이다.

## Current State

[결함 기록](../../bugs/active/codex-verify-command-unsettled.md)의 전용 실행에서 명령 감독 기록 한 건과 잠금이 남았다.
실행기 실패 257ms 전에 macOS 파일 시스템 서비스에서 공간 부족이 관찰됐으나 최초 내부 예외는 확인되지 않았다.
격리 시험에서 명령 실행 중 잠금 쓰기와 거부 기록 추가에 공간 부족 오류를 주입하면 같은 증상을 만들 수 있었다.
리허설은 실행기 종료를 확인하지 못하면 서버 종료도 건너뛴다. 이때 자식 프로세스와 통신 채널이 남아
상위 실행기가 실패 요약을 받지 못하는 경로를 별도로 재현했다.

## Scope

macOS의 종료 확인 후 등록 해제, 비식별 로컬 진단, Codex macOS 전체 파이프라인 시험의 종료 처리와 회귀 시험을 다룬다.
Windows 실행기, 모델·구독·명령 한도, 제품 권한, 사용자 실행기 잠금 해제 권한과 DB 정리 조건은 유지한다.

## Proposal

1. 동일 명령의 종료와 하위 프로세스 부재를 기존 방식으로 확인했을 때만 등록 해제 기록을 다시 시도한다.
   대상은 마지막 정리 경로에서 확인한 잠금 파일 쓰기의 `ENOSPC`로 한정한다.
   대기는 250ms, 500ms, 1초로 제한한다. 잠금 보호 구역 밖에서 기다리고 각 시도는 같은 세션과 자식의
   일치를 다시 확인한다. 다른 세션·자식·불명확한 종료는 보존한다. 명령을 다시 실행하지 않는다.
2. 첫 저장 실패가 발생한 단계와 고정 시스템 코드, 등록 해제 결과를 구분한다. 진단 쓰기가 불가능해도 실제
   오류를 바꾸지 않는다. 뒤늦게 등록 해제에 성공해도 최초 명령 실패를 성공으로 바꾸지 않는다.
   계속 저장할 수 없거나 종료를 확인하지 못하면 기존 보호 절차를 유지한다.
3. 리허설이 시작한 동일한 Codex 세션에서 도구가 `running=false`, `held=true`를 명확히 확인한 경우
   리허설 소유의 HTTP 서버만 기존 종료 함수로 닫고 실패로 끝낸다. 실행 중이거나 다른 세션,
   상태 조회 실패·불명인 경우에는 이 예외를 적용하지 않는다. 미확인 상태에서 사용자·시험 자료를 삭제하거나
   DB를 정리하지 않는다. 잠금 해제와 새 실행은 소유자가 결정한다.

## Affected Files

`plugin/runtime/macos-commands.mjs`, 필요한 범위의 메인 오류 기록 및 인접 시험, 양쪽 플러그인 매니페스트,
`scripts/rehearsals/rehearse-codex-macos.mjs`와 인접 시험, macOS 실행·검증 문서를 갱신한다.

## Safety Analysis

기존 감독 프로세스·자식 종료 증명과 세션 소유권 검사를 그대로 적용한다. PID만으로 종료를 판단하지 않는다.
구체적인 명령·경로·식별자·예외 원문은 진단에 남기지 않는다. 실험에서는 일시적인 쓰기 오류만 모의한다.
실제 디스크를 채우거나 기존 자료를 지우지 않는다.

## Approval

실제 파이프라인을 다시 실행하기 전에는 구독 사용과 실행 범위를 확인한다. 운영 승격은 제외한다.

## Execution Plan

종료 기록과 HTTP 서버 처리를 나눠 구현하고 회귀 시험과 이전 버전 대조를 수행한다.

## Verification Plan

- 정상 종료, 시간 초과와 취소, 일시적·영구적 공간 부족, 다른 시스템 오류와 교체된 세션을 대조한다.
- 실제 macOS 명령이 한 번만 수행됐고, 실패 시 거부 판정과 종료 확인, 같은 자식 등록의 보존 여부가 맞는지 검사한다.
- 리허설의 정상·동일 세션 잠금 보류·실행 중·다른 세션·서버 종료 실패를 대조한다.
  실제 HTTP 자식과 통신 채널의 종료, 실패 요약 전달, 자료 보존과 기존 QA 인계를 확인한다.
- 문서와 아키텍처 검사, 린트·타입·빌드·전체 시험 및 버전 검사를 실행한다.

## Verification Results

변경 전 macOS ARM64의 실제 명령·감독 프로세스와 합성 App Server 조합에서
225ms 동안 잠금 및 로그 저장 영역에만 오류를 주입해 미정산과 기록 누락을 재현했다.
정상 및 반례 대조와 원본에 대한 판단 한계는 연결된 결함 기록을 따른다.

## Risks and Rollback

장기간의 저장 공간 부족은 복구할 수 없다. 이때 자동 해제를 막고 실패를 유지한다.
문제가 생기면 두 변경을 독립적으로 되돌리고, 배포된 실행기를 되돌릴 때는 더 높은 플러그인 버전을 사용한다.

## Completion or Closure Notes

재현한 장애와 과거 실행의 최초 원인 판정을 분리한다.
