---
status: "active"
stage: "confirmed"
resolution: null
severity: "medium"
created-at: "2026-12-14"
completed-at: null
found-in: "23a02f89, plugin 0.6.37"
owners: []
related:
  - "docs/proposals/active/codex-file-read-diagnostics.md"
  - "docs/architecture/macos-runtime.md"
  - "docs/architecture/protocol.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "전용 CI | 전체 파이프라인 | macOS ARM64, Codex CLI 0.167.1 | main-loop"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# Codex 메인 루프가 읽기 경로 입력을 고칠 기회 없이 종료된다

## Summary

단순 상대 파일명을 잘못 전달한 경우에도 메인 루프가 현재 턴을 중단한다.

## Symptom

메인의 첫 읽기에서 절대 경로 형식 검사가 실패해 현재 턴이 중단됐다. 다음 턴을 시작하고서야 작업이 진행됐다.

## Reproduction

상주 메인 브리지에 `role_file_read`로 `docs/harness/codex-runbook.md`를 전달한다.
같은 브리지에서 허용된 런북 절대 경로로 교정해 다시 요청한다. 첫 요청이 `-32000`으로 종료돼 두 번째 읽기가 막힌다.

## Evidence

전용 CI 실행 `49180280067`에서 2026년 12월 14일 08시 43분 28초 한국 시각에 경로 형식 오류가 기록됐고 136밀리초 뒤 정책상 중단됐다.
이후 시작한 턴에서 읽기가 성공했다. 원래 인자가 남아 있지 않아 어떤 형식이었는지 확정할 수 없다.
같은 버전으로 상대 경로를 사용한 합성 HTTP 요청에서 같은 중단을 재현했다.
다른 여덟 건은 접근 가능한 경로의 부재 응답으로, 같은 턴에서 진행할 수 있었다.

## Cause

`602ce6de`의 파일 경로 검사가 상대 경로와 잘못된 형식 여러 종류에 같은 일반 오류를 낸다.
`ae6e7d6c`에서 메인 브리지가 교정 가능한 예외를 제외하고 턴을 닫기 시작했고,
`2bbb753e`부터는 일반 오류의 코드 `-32000`을 중단 기준으로 쓴다.
관찰 버전의 `plugin/runtime/role-files.mjs:72`와 `plugin/runtime/codex-main-loop.mjs:77–82`에서 두 조건을 확인했다.
기존 메인 브리지 시험은 부재·해시 충돌·권한 거부를 대조했지만 상대 파일명을 준 뒤 같은 턴에서 교정하는 경우는 없었다.
부재 응답에는 대상 종류가 남지 않는다.

## Fix

[읽기 경로 교정 및 진단 제안](../../proposals/active/codex-file-read-diagnostics.md)에 따라 평범한 상대 파일명에 한해 입력 교정을 허용한다.
경로와 인자 원문을 저장하지 않고 오류 유형과 대상 종류를 기록한다.

## Verification

2026년 12월 14일 [메인 HTTP 시험](../../../plugin/runtime/role-files-main-loop.test.mjs)에서 기존 코드가
상대 파일명에 `-32000`을 반환하는 것을 확인했다. 변경 후에는 파일 조회 없이 `-32602`가 반환됐고 같은 턴에서
허용된 절대 경로 읽기가 성공했다. 실제 권한·별칭 거부에 따른 중단도 유지됐다.
[진단 시험](../../../plugin/runtime/file-read-diagnostics.test.mjs)에서 대상과 신규 생성의 연결, 기존 부재 처리 및 실패 집계 보존을 확인했다.
버전 0.6.38의 로컬 검사이며 실제 모델의 재호출 여부는 검증하지 않았다.

## Resolution

검증과 병합을 확인한 뒤 판정한다.
