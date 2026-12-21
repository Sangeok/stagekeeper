---
status: "active"
stage: "investigating"
resolution: null
severity: "high"
created-at: "2026-12-16"
completed-at: null
found-in: "1ea30cb8, plugin 0.6.44"
owners: []
related:
  - "docs/bugs/active/resident-git-input-refusals.md"
  - "docs/architecture/protocol.md"
  - "docs/proposals/completed/2026-12-16-resident-git-plan-recovery.md"
  - "docs/test-reports/completed/2026-12-16-resident-git-plan-recovery.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | 신규 설치 전체 파이프라인 | macOS arm64, Codex CLI 0.167.1 | 메인 루프"
  - "격리 실험 | 로컬 MCP 및 Git 저장소 | macOS arm64 | 계획 인계"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# 계획 인계 중 Git 조회 입력이 거부되면 미커밋 파일을 남긴 채 진행이 멈춘다

## Summary

전용 실행 49687227579에서 개발 역할이 계획 파일을 준비한 뒤 첫 Git 조회가 공통 입력 검사에서 거부됐다.
현재 주기가 끝났고 계획 커밋과 보고가 이루어지지 않았다. 원래 요청에서 위반한 필드는 확인할 수 없었다.

## Symptom

- 작업은 확인된 현재 계획 파일을 커밋하고 같은 역할 실행을 재개해야 한다.
- 실행 기록에 `resident_git`의 `-32000`과 `Unexpected main-loop arguments`가 남았다.
  이후 모델 주기는 정책상 중단됐다. 서버에는 계획 인계 요청과 열린 역할 실행이 남았다.
- 전용 리허설이 인계를 5분 넘게 기다린 뒤 실패해 구현 검증·QA·인수·감사에 이르지 못했다.
  같은 오류가 난 기본 실행은 소유자 확인 없이는 중단 상태가 이어질 수 있어 영향을 high로 판단했다.

## Reproduction

1. 기본 Codex 상주 실행에서 계획 인계 하나가 열려 있고 해당 파일이 아직 커밋되지 않은 상태를 만든다.
2. 0.6.44에서 `resident_git`에 `operation: "head"`만 제공하거나 현재 작업 키만 제공한다.
3. 두 경우 모두 공통 입력 거부와 주기 중단을 확인한다. 같은 연결에서 정상 요청을 다시 보내도 커밋과 재개는 실행되지 않는다.

## Evidence

| 관측 | 근거 |
| --- | --- |
| 해당 공통 오류 한 건과 완료 보고 0건 | 전용 실행 49687227579의 메인 주기·최종 단계 기록 |
| 일반 입력 오류 6건이 같은 거부를 남김 | 0.6.43과 0.6.44의 합성 61조건 비교 |
| 인계를 기다리는 동안 자동으로 새 주기가 열리지 않음 | [작업 선별](../../../plugin/runtime/execution/watch.mjs)과 [실행기](../../../plugin/runtime/background.mjs)에서 가상 시계 301초 대조 |
| 응답 코드만 바꾸면 먼저 도착한 쓰기·배정도 진행됨 | [메인 브리지](../../../plugin/runtime/codex-main-loop.mjs)의 동시 요청 대조 28개 상황, 5가지 처리 방식 |

## Cause

`ae6e7d6c`에서 시작한 메인 도구의 공통 필드 검사는 누락과 미등록 필드를 같은 오류로 처리한다.
[이전 연산별 진단](./resident-git-input-refusals.md)은 이 검사 이후에만 동작한다.
실행기에서 인계 대기만 남은 기본 실행은 새로 배정할 일이 없고, 다른 작업이 있어도 미커밋 변경은 보존된다.
기존 검증은 각 거부를 확인했지만 이 상황에서 교정부터 역할 종료까지 연결하지 않았다.

| 가설 | 관측과 남은 확인 | 판단 |
| --- | --- | --- |
| 공통 필드 검사에서 거부된 뒤 인계 중단 | 원래 오류와 주기 종료를 재현했다. | confirmed |
| 실제 요청이 두 단일 누락 가운데 하나에 해당 | 추가 필드와 두 키 동시 누락도 같은 메시지를 낸다. 이후 세분한 기록이 필요하다. | inconclusive |
| CLI가 정상 요청에서 필수 키를 제거 | 두 버전의 합성 정상 호출 8건을 검사했을 때 모두 그대로 전달했다. 실제 모델의 원문은 없다. | inconclusive |

## Fix

[교정 명세](../../proposals/completed/2026-12-16-resident-git-plan-recovery.md)에 따라 확인된 계획 인계에서만
한 번의 명시적 HEAD 재요청을 받는다. 앞선 요청을 재생하지 않고 인계 상태를 다시 검사한다.
잘못된 요청을 자동으로 완성하거나 모든 공통 오류를 교정 가능하게 바꾸는 방식은 제외한다.

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 두 단일 누락의 정상 재개 | 실제 Git 커밋과 같은 역할 실행의 완료를 확인 | 통과 | [입력 대조](../../test-reports/completed/2026-12-16-resident-git-plan-recovery.md#test-matrix) |
| 정책 위반·대기 요청·인계 변경의 차단 | 지연 요청과 변경된 실행, 동시 제출 대조 | 통과 | [브리지와 서버 시험](../../test-reports/completed/2026-12-16-resident-git-plan-recovery.md#evidence-registry) |
| 실제 사용 확인 | 전용 Mac 신규 설치 파이프라인 | 미실행 | 별도 인수 |

## Resolution

아직 닫지 않음. 실제 요청이 교정 가능한 단일 누락이었는지는 알 수 없다.

## Review Checklist

- [x] 실패 위치와 재현한 입력의 한계를 구분했다.
- [x] 비공개 원문과 자격 증명을 제외했다.
- [x] 로컬 결과와 남은 실제 실행 확인을 분리했다.
