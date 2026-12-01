# GitHub Actions 워크플로 실행 시점

실행 시각은 한국 시간(KST) 기준이다. 워크플로 이름을 누르면 YAML의 `on`에서 대상 브랜치와 변경 경로를 확인할 수 있다. ‘직접 실행’은 운영자가 GitHub Actions나 CLI에서 새 실행을 시작하는 경우다.

| 워크플로 | 자동으로 시작되는 때 | 직접 실행하는 경우 | `dev` → `main` 승격 시 확인할 결과 |
| --- | --- | --- | --- |
| [check](./check.yml) | `dev`·`main` 대상 PR과 두 브랜치의 push | — | 승격할 커밋의 `dev` push 검사 성공 |
| [windows-role-runtime](./windows-role-runtime.yml) | 지정 경로를 바꾼 `dev` 대상 PR, 모든 `dev` push, `post-merge-auto-fix`가 Windows 검사를 호출할 때 | — | 해당 커밋의 Windows push 검사 성공 |
| [macos-runtime-contracts](./macos-runtime-contracts.yml) | 지정 경로를 바꾼 `dev` 대상 PR, 모든 `dev` push, `post-merge-auto-fix`가 macOS 검사를 호출할 때 | macOS 런타임 검사와 추가 진단 실행 | 해당 커밋의 macOS push 검사 성공 |
| [client-init-smoke](./client-init-smoke.yml) | 플러그인·서버·설치 리허설 등 지정 경로를 바꾼 `dev` 대상 PR | Windows·macOS에서 Claude 플러그인의 신규 설치·업데이트와 초기화 확인 | 매 승격 시 해당 커밋의 설치·초기화 검사 성공 |
| [shared-distribution-acceptance](./shared-distribution-acceptance.yml) | 지정 경로를 바꾼 `dev` 대상 PR 또는 `dev` push. push에는 더 좁은 경로 목록을 적용 | Windows·macOS에서 Codex 번들의 설치·업데이트 확인 | 매 승격 시 해당 커밋의 모든 OS 검사 성공 |
| [agent-eval](./agent-eval.yml) | 매주 월요일 12시(정오) | 실제 Claude 모델로 초기화 스킬 평가 | 배포되는 `plugin/` 파일이 바뀌면 해당 커밋의 평가 성공 |
| [pipeline-smoke](./pipeline-smoke.yml) | 매주 목요일 오전 3시 | 실제 모델과 백그라운드 실행기로 백로그 작업 하나를 끝까지 처리 | 승격 규칙에 지정된 파이프라인·런타임·리허설 등 경로가 바뀌면 해당 커밋의 시나리오 성공 |
| [post-merge-failure-record](./post-merge-failure-record.yml) | `dev`의 기본·Windows·macOS 검사 또는 `main`의 기본 검사에서 push 실행이 끝날 때, 매시 17분 | 병합 후 실패 기록 재점검 또는 `dry-run`으로 처리 예정 내역 확인 | 승격할 변경과 관련된 열린 `[post-merge]` 이슈의 원인과 처리 결정 |
| [post-merge-auto-fix](./post-merge-auto-fix.yml) | `AUTO_FIX_MODE=on`이고 실패 이슈가 자동 수정 조건을 충족하면 `post-merge-failure-record`가 실행 요청 | 특정 실패 이슈를 지정해 재현하거나 수정 시도 | — |
| [template-release](./template-release.yml) | — | 스테이징·운영 환경의 템플릿 최초 이관, 릴리스 등록·활성화, 상태·결과 조회 | — |

승격 전에는 먼저 해당 `dev` 커밋의 성공 기록을 확인한다. `client-init-smoke`, `agent-eval`, `pipeline-smoke`는 템플릿 커밋·시나리오 등 해당 실행의 입력도 일치해야 기존 결과를 사용할 수 있다.
이 셋과 `shared-distribution-acceptance` 중 이번 승격에 필요한 검사의 성공 기록이 없으면 직접 실행한다. [전체 승격 규칙](../../AGENTS.md#branching-and-pull-requests) · [게이트 실행 기록](https://github.com/Sangeok/stagekeeper/issues/319)
