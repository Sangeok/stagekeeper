---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "2026-12-09"
completed-at: null
found-in: "dev `5faf73f`, 템플릿 `7b3370f`"
owners: ["user:Sangeok"]
related:
  - "https://github.com/Sangeok/stagekeeper/issues/513"
  - "https://github.com/Sangeok/stagekeeper/issues/512"
  - "https://github.com/Sangeok/stagekeeper/pull/519"
primary-area: "server/agent-next"
observed-environments:
  - "CI | pipeline-smoke Windows 다리 | Claude Code | 메인 루프, doc-auditor"
fixed-by: []
conclusion-summary: null
follow-up: []
---

# doc-auditor의 첫 agent_next가 방금 받은 entry로도 stale로 거부된다

## Summary

`pipeline-smoke` 실행에서 doc-auditor가 메인 루프가 몇 초 전에 `pipeline_next`로 받은 doc-audit entry로 첫
`agent_next`를 부르자 `stale`로 거부됐다. doc-auditor는 standalone 실행으로 바꿔 감사를 끝냈고 항목은 `done`이
됐다. 어느 조건에 걸렸는지 서버가 남기지 않아 원인을 모른다. #519가 그 조건을 서버 기록에 남기게 했고, 그 뒤
`pipeline-smoke` 12번에서는 다시 일어나지 않았다. #513에서 옮긴 기록이다.

## Symptom

- Expected: `pipeline_next`가 방금 준 entry로 부른 `agent_next`는 받아들여진다. doc-audit 단계는 그 entry에 묶인
  doc-auditor 실행이 끝나야만 넘어가므로(`slotComplete`) 그 사이에 entry가 바뀌지 않는다.
- Actual: `stale: call pipeline_next and agent_next without outcome; do not resubmit old work with new ids`로 거부됐다.
  `pipeline_next`와 그 `agent_next` 사이에 메인 루프가 부른 다른 도구는 없었다.
- Impact: 감사는 standalone으로 끝났지만, 파이프라인의 doc-audit 단계가 그 실행으로 기록됐는지는 확인하지 못했다.
  게이트 기록에서 `agent_next` 거부는 이때가 처음이었다.
- Severity: `medium`. 흐름은 끝났지만 불필요한 거부가 났고, 단계 기록이 맞는지 확인할 수 없는 상태가 남았다.

## Reproduction

- Preconditions: `pipeline-smoke`, `dev` `5faf73f`, 템플릿 `7b3370f`, Windows 다리.
- Steps: 항목을 배정부터 수락까지 진행한 뒤 doc-audit 단계에 들어간다.
- Result: 아직 재현하지 못함. 실행 `46369573185`에서 한 번 관찰됐다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 관찰된 실행 | `pipeline-smoke` `46369573185`, 게이트 이슈 #512 | Windows 다리에서 doc-auditor의 첫 `agent_next`가 `stale`로 거부됐다 |
| 거부 문구의 출처 | `src/server/agents/run-service.ts`의 `StaleCursor`, `CursorRollback` | 커서 충돌 검사가 이 문구를 돌려준다 |
| 조건 기록 | #519, `src/server/agents/run-service.ts:177` | 거부할 때 걸린 조건 이름(`check`)을 `console.warn("agent_next: stale", …)`로 남긴다. 서버 기록은 봉인된 기록에 들어간다 |
| 재발 여부 | 2026-12-03 이후 `pipeline-smoke` 12번, 게이트 이슈 #540, #546, #548 | 어느 게이트 이슈에도 `stale` 거부가 없다. 나머지 9번은 하네스 오류와 단계 거절이 없어 이슈가 열리지 않았다 |

## Cause

- Cause: 아직 확정 전.
- Introduced: 아직 확인하지 못함. 원인 조건을 알아야 정할 수 있다.
- Why it was missed: 서버가 걸린 조건을 남기지 않았고, 거부가 한 번뿐이었다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | 항목의 현재 실행이 entry의 실행과 다르다(`item-run-replaced`) | #519에서 코드로 좁힌 남은 후보 | 다시 일어나면 서버 기록의 `check`를 본다 | unverified |
| H2 | 템플릿 판을 찾지 못했다(`template-pin-missing`) | 같음 | 같음 | unverified |
| H3 | 그 밖의 조건 | 같음 | 같음 | unverified |

## Fix

- Approach: 다시 일어나면 서버 기록의 `check` 이름으로 원인을 정하고 고친다.
- Alternatives: 재현을 위해 `pipeline-smoke`를 반복하는 방법은 모델 비용이 들고 한 번 관찰된 빈도라 쓰지 않는다.
- Affected files: 아직 정하지 않았다.
- Out of scope: 없음
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 거부의 원인 조건을 안다 | 재발한 실행의 서버 기록 | Not verified yet | |
| doc-audit 단계가 doc-auditor 실행으로 기록된다 | 재발한 실행의 보드 기록 확인 | Not verified yet | |

- Regression test: 원인을 정한 뒤 정한다.

## Resolution

아직 닫지 않음. 재발하지 않은 채 오래 지나면 `cannot-reproduce`로 닫는 것을 검토한다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
