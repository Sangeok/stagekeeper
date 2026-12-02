---
status: "proposed"
date: "2026-12-01"
applies-to: ["scripts/pr", "dev pull requests", "local worktree cleanup"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors"]
supersedes: []
superseded-by: null
---

# Use Separate Success Criteria for PR Merges and Local Worktree Cleanup

## Context and Problem Statement

기존 도구는 원격 브랜치가 작업 커밋을 보존하면 PR 병합 전에도 로컬 worktree를 제거할 수 있었다.
원격 브랜치에 커밋이 있어도 그 변경이 `dev`에 들어갔는지는 별도로 확인해야 한다.
또한 PR이 병합된 뒤에도 로컬 프로세스가 worktree를 사용할 수 있다.

## Scope

`dev`에 병합한 PR과 그 작업의 로컬 worktree를 정리하는 흐름에 적용한다.
병합 없이 작업을 종료할 때는 별도의 `retire` 절차를 따른다.

## Decision Drivers

- 해당 PR의 변경이 `dev`에 들어갔는지 확인할 수 있어야 한다.
- 사용 중인 worktree와 그 안의 자료를 보존해야 한다.

## Considered Options

| 선택지 | 이점 | 비용 |
| --- | --- | --- |
| 원격 브랜치가 커밋을 보존하면 worktree를 정리한다. | 작업 공간을 일찍 회수한다. | PR 검토 중에도 작업 공간을 잃을 수 있다. |
| 양쪽 OS에서 자동 정리가 가능해질 때까지 전환을 미룬다. | Windows와 macOS에 같은 완료 조건을 적용한다. | Windows에서 사용 여부를 확인할 수 없으면 새 도구로 병합하는 일까지 미뤄진다. |
| PR 병합을 확인하고 로컬 정리 조건을 따로 검사한다. | 로컬 사용 여부가 불확실해도 병합 결과를 기록할 수 있다. | 병합 뒤에도 worktree가 남을 수 있다. |

## Decision Outcome

세 번째 방식을 채택했다. 도구는 해당 PR의 마지막 커밋을 확인하고 병합 커밋이 최신 `dev` 이력에 있는지 확인한다.
자동 정리 직전에는 대상 worktree와 보존할 파일을 다시 확인한다.
검증된 환경에서 관측을 마치고 worktree가 사용 중이지 않음을 확인해야 제거할 수 있다.

OpenClaw에서 병합을 확인한 뒤 정리하는 순서와 사용 중인 작업 경로를 보존하는 방식을 참고했다.
Stagekeeper는 이 흐름을 `dev`의 필수 검사와 로컬 사용 확인 절차에 맞춰 Node.js로 직접 구현했다.
참고한 버전은 `c7ccc5e8bc96d9ba1dc2463145ebd33338813d02`다. [병합 흐름](https://github.com/openclaw/openclaw/blob/c7ccc5e8bc96d9ba1dc2463145ebd33338813d02/scripts/pr-lib/merge.sh#L1392-L1449) · [사용 중인 경로 확인](https://github.com/openclaw/openclaw/blob/c7ccc5e8bc96d9ba1dc2463145ebd33338813d02/scripts/pr-lib/common.sh#L633-L737) · [원본 라이선스](https://github.com/openclaw/openclaw/blob/c7ccc5e8bc96d9ba1dc2463145ebd33338813d02/LICENSE)

### Acceptance

이미 운영 중인 동작의 결정 근거를 기록한다. 이 ADR의 승인 여부는 저장소 관리자가 PR에서 검토한다.

### Consequences

worktree를 사용 중이거나 사용 여부를 확인할 수 없으면 도구는 worktree와 로컬 브랜치를 보존한다.
병합은 유효하다. 작업자는 나중에 로컬 정리만 재개할 수 있다.

### Confirmation

병합 시험은 대상 커밋의 병합을 확인할 수 없을 때 worktree를 보존하는지 검사한다.
정리 시험은 사용 여부가 불확실할 때 병합 기록과 worktree가 함께 남는지 검사한다. [병합 시험](../../scripts/pr/merge.test.mjs) · [정리 시험](../../scripts/pr/cleanup.test.mjs)

## More Information

- [운영 절차](../architecture/verification.md#자기-작업의-worktree-종료)
- [원본과 Stagekeeper 동작 비교](../proposals/active/pr-worktree-closeout.md#openclaw-reference)
- [macOS와 Windows의 사용 확인 시험](../test-reports/active/pr-worktree-qualify.md)
