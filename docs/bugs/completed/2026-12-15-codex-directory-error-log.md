---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-14"
completed-at: "2026-12-15"
found-in: "00b174b4, plugin 0.6.40"
owners: []
related:
  - "docs/proposals/completed/2026-12-15-codex-directory-lookup.md"
  - "docs/architecture/protocol.md"
primary-area: "plugin/codex-runtime"
observed-environments:
  - "격리 HTTP 브리지 | macOS ARM64, Node 22.23.3 | Codex main-loop"
fixed-by: ["https://github.com/Sangeok/stagekeeper/pull/696"]
conclusion-summary: "메인의 목록 조회 오류를 고정 사유로 기록하고 시스템 오류에 포함된 경로를 노출하지 않는 동작을 확인했다."
follow-up: []
---

# Codex 메인 목록 거부 기록에 시스템 오류의 경로가 남는다

## Summary

목록 조회가 운영체제 오류로 실패할 때 로컬 진단에 사용자가 지정한 경로가 남을 수 있다.

## Symptom

`tool-refused`의 `reason`에 경로를 포함하는 오류 메시지가 들어간다. 호출자에게 전송된 일반 거부 응답에는 경로가 없다.

## Reproduction

격리된 허용 폴더에 합성 이름의 일반 파일을 만든다. 그 파일 아래의 하위 경로를 `role_file_list`로 조회한다.
메인의 로컬 거부 기록과 HTTP 응답에 합성 이름이 있는지 각각 확인한다.

## Evidence

0.6.40에서 실제 `ENOTDIR`에 합성 경로가, 소유권 검사 대역의 예외에 임의 문구가 로컬에 남았다.
실행 `49220413529`에서 관찰된 `-32004`는 고정된 문구였다. 그 실행에서의 정보 노출은 확인되지 않았다.

## Cause

`ae6e7d6c`에서 메인 거부 기록에 예외 메시지를 사용하기 시작했다. 읽기와 쓰기는 `9f13f283`에서,
명령은 `e5b05fa6`에서 고정 분류로 전환했다. 0.6.40의 `plugin/runtime/codex-main-loop.mjs`에서
목록은 이 분기를 거치지 않는다. 기존 목록 시험은 부재 응답과 재조회 성공을 다뤘으나
시스템 오류에 경로가 포함된 경우의 로컬 기록은 검사하지 않았다.

## Fix

[디렉터리 조회 개선안](../../proposals/completed/2026-12-15-codex-directory-lookup.md)에 따라 고정 사유를 사용한다.
진단 실패가 거부 코드나 현재 턴 중단에 영향을 주지 않도록 한다.

## Verification

2026년 12월 14일 macOS ARM64의 [메인 HTTP 시험](../../../plugin/runtime/codex-main-loop-directory.test.mjs)에서
일반 파일 아래 경로를 조회해 실제 `ENOTDIR`을 발생시켰다. 변경 후 로컬 거부 사유는 `unclassified`였고
합성 경로가 로컬 기록과 응답에 없었다. 양쪽 클라이언트의 모의 시스템 오류와 예외 메시지 접근 실패도 대조했다.
동기 또는 비동기 기록 실패에도 일반 거부는 `-32000`으로 중단됐고, 권한 거부 사유는 `file-permission`이었다.
허용된 디렉터리의 부재는 `-32004` 한 건으로 기록됐다. 같은 턴에서 교정해도 검토 판정은 남았다.
서버 배정과 소유권은 대역을 사용했다.

병합 커밋 `60af9aa7`에서 브리지 7건과 [안내 및 페이지 시험](../../../plugin/runtime/role-files-main-loop.test.mjs) 2건을
[Windows](https://github.com/Sangeok/stagekeeper/actions/runs/49232515756/job/151459535982),
[Apple Silicon](https://github.com/Sangeok/stagekeeper/actions/runs/49232515833/job/151459535938),
[Intel Mac](https://github.com/Sangeok/stagekeeper/actions/runs/49232515833/job/151459536622)에서 각각 실행해 모두 통과했다.
Windows는 호스트가 돌려준 오류에 맞춰 부재와 일반 거부를 구분했고 두 경로 모두 진단에서 원문을 제외했다.
0.6.41의 전용 실행 `49233736295`는 계획 검증에서 중단됐다.
0.6.42의 `49305225462`에서는 메인의 계획 검증 중 목록 3건과 인수 중 12건 모두 성공했다.
이 기록은 정상 탐색의 근거다. 오류가 났을 때의 정보 보호는 위 회귀 시험으로 검증했다.

## Resolution

[PR #696](https://github.com/Sangeok/stagekeeper/pull/696)이 `dev`에 병합됐다.
종결 범위는 재현된 목록 오류 기록의 경로 노출이다. 과거 `-32004` 요청의 정확한 폴더와 조회 목적은 알 수 없다.
