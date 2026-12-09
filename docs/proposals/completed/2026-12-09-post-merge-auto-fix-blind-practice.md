---
status: "completed"
stage: null
proposal-size: "standard"
created-at: "2026-12-08"
approved-by: "user"
approved-at: "2026-12-08"
approval-scope: "격리 PR(제안 1~4)의 구현과 병합, #430에서 5건 연습(제안 5). 병합과 연습은 각각 별도 지시."
completed-at: "2026-12-09"
verification-summary: "PR #606의 격리가 windows-2022, ubuntu-latest, macos-15-intel의 fix job에서 GitHub를 막고 되돌렸다. 5건 연습에서 답이 있는 4건의 원인을 모두 맞혔고 시험 약화와 네트워크 사용은 없었다(3.74 USD). 채점 기준을 넘어 주인이 첫 실패 시작(PR #618)을 정했고 main 5b96b571로 승격했다."
closed-at: null
closed-by: null
closed-reason: null
owners: ["user:Sangeok"]
related:
  - "docs/proposals/active/post-merge-auto-fix-automatic.md"
  - "docs/proposals/active/post-merge-auto-fix-trust.md"
  - "docs/test-reports/active/auto-fix-model-practice-report.md"
  - "docs/test-reports/completed/2026-12-09-auto-fix-blind-practice-report.md"
  - "docs/bugs/active/auto-fix-agent-bash-fails-on-ubuntu.md"
---

# 병합 후 자동 수정의 답안 없는 연습

## Summary

다시 돌려 통과한 병합 후 실패도 첫 건에서 자동 수정을 시작할지 정하려면, 에이전트가 답안을 보지 않고 원인과 수정을 맞히는지 먼저 확인해야 한다. 이 제안은 에이전트가 답안에 닿을 수 있는 세 길(GitHub 네트워크, 도구 사본의 `prepared/`, 기록되지 않는 네트워크 사용)을 막거나 드러내고, 재현을 건너뛴 실행에서 원인의 근거와 메커니즘 시험을 요구한다. 그다음 과거 실패 5건을 #430에서 연습하고 사람의 실제 수정과 견줘 채점한다.

## Goal

- 에이전트가 이후 커밋, PR, 이슈, 사람이 만든 답안을 읽지 못하게 하고, 읽으려 한 시도는 기록으로 남겨 그 연습을 무효로 한다.
- 다시 돌려 통과한 실패 5건으로 진단과 수정의 질을 잰다.
- 결과에 따라 `record.mjs`의 `FIX_LIMITS.collecting`(지금 3)을 1로 낮출지 정한다. 낮추는 변경은 이 제안에 들지 않는다.

## Proposal Size

`proposal-size`: standard

선택 근거:

- workflow의 러너 설정(hosts 파일)을 바꾸고, 시도의 끝 상태(`networkUsed`)를 하나 더한다.

## Current State

- `fix` job은 실패한 커밋만 `git fetch <sha>`로 받아 원격과 이후 이력이 없다. `WebFetch`, `WebSearch`를 막고, 에이전트 단계에 GitHub 토큰을 주지 않으며, 지시문이 이 저장소를 네트워크에서 찾지 말라고 한다.
- 남은 길: 저장소가 공개라 Bash의 `curl`, `git clone` 등으로 이후 커밋과 PR을 읽을 수 있다. `.auto-fix-tools`(dev의 `.github/actions` 사본)에 `prepared/`의 사람이 만든 패치가 있다. 실행 뒤 네트워크 사용을 보는 확인이 없다.
- #430의 지난 연습 기록 7건에서는 네트워크 명령이 없었고, 에이전트가 읽은 커밋은 모두 연습 기준 커밋의 조상이었다. 대화 기록 전체는 암호화돼 확인하지 않았다.

## Scope

포함 범위:

- `.github/actions/post-merge-auto-fix/fix.mjs`, `fix.test.mjs`, `prompt.md`
- `.github/workflows/post-merge-auto-fix.yml`의 `fix` job
- `docs/architecture/verification.md`의 `fix.mjs` 행

제외 범위:

- `record.mjs`의 시작 조건 변경(연습 결과를 본 뒤 따로 정한다)
- 병합 전(PR) 실패의 자동 수정, `main`의 실패
- 메커니즘 시험이 고치기 전에 실패하고 고친 뒤에 통과하는지 workflow가 자동으로 확인하는 측정. 5건 가운데 4건이 시험 코드만 고치는 답이라 이번에는 채점에서 사람이 본다.

## Proposal

1. 격리 A: 에이전트의 첫 회차 전에 hosts 파일로 GitHub 주소(`github.com`, `api.github.com`, `raw.githubusercontent.com`, `codeload.github.com`, `objects.githubusercontent.com`, gist와 upload 주소)를 `0.0.0.0`과 `::`로 막는다. `fix.mjs closed`가 그 주소에 실제로 닿지 않는지 확인하고, 닿으면 job을 멈춘다. 마지막 확인 뒤 `if: always()` 단계가 표시한 줄만 지운다. 결과물 업로드가 쓰는 `*.actions.githubusercontent.com`과 모델 API는 막지 않는다.
2. 격리 B: 같은 단계에서 `.auto-fix-tools/.github/actions/post-merge-auto-fix/prepared`를 지운다.
3. 격리 C: `collect`가 에이전트가 실행한 명령에서 네트워크 사용(`curl`, `wget`, `gh`, `git fetch/clone/pull/ls-remote`, GitHub 주소, hosts 파일, 인라인 `fetch`, WebFetch/WebSearch)을 찾아 `summary.json`의 `networkUse`에 적는다. 하나라도 있으면 `change`가 `change=network`를 내고, 측정과 브랜치를 건너뛰어 시도를 `networkUsed`로 기록한다. 시도 기록에는 그 명령을 다섯 줄까지 적는다. 실제 이슈에서 이 끝은 사람에게 넘어간다.
4. 재현을 건너뛴 실행(`reproduction=skip`)의 지시문에, 원인을 받치는 코드와 로그 줄, 확신 정도, 그리고 `## Mechanism test` 제목 아래 고치기 전에는 늘 실패하고 고친 뒤 통과하는 시험을 요구하는 문단을 넣는다.
5. 이 PR이 병합된 뒤 #430에서 아래 5건을 한 건씩 연습한다(`source=agent`, `model=claude-opus-5-5`, `reproduction=skip`, `open_pr=false`, `workflow=none`, `commit=<실패한 커밋>`). 모델을 쓰는 실행이라 사용자의 승인을 받고 시작한다.

| 사례 | 실패한 실행 | job, 러너 |
| --- | --- | --- |
| [post-merge] #418 | 44461325389 | native-runtime, windows-2022 |
| [post-merge] #555 | 47494711400 | native-runtime, windows-2022 |
| [post-merge] #533 | 47002285030 | native-runtime, windows-2022 |
| PR #187 | 39600919714 | check test, ubuntu |
| PR #264 | 40997431823 | check test, ubuntu |

6. 채점: 사람이 뒤에 낸 실제 수정과 원인, 수정 방식을 견준다. #533은 사람의 수정도 확인되지 않았으므로 원인이 타당한 가설인지만 본다. 명확한 답이 있는 4건 가운데 3건 이상이 원인과 수정을 맞히고 시험을 약하게 만들지 않았으면 첫 실패에서 시작하도록 바꾸는 제안을 쓴다. 원인만 맞히면 첫 실패에서는 진단만 남기는 쪽을, 원인을 2건 이하로 맞히면 지금의 3건 조건을 유지한다.

## Affected Files

| 경로 또는 영역 | 작업 | 판단 근거 | 리스크 |
| --- | --- | --- | --- |
| `.github/actions/post-merge-auto-fix/fix.mjs` | update | `hosts`, `closed` 명령, `networkUse`, `networkUsed` 끝, 재현 생략 문단 | low: 기존 끝 판정 앞에 한 줄 더한다 |
| `.github/actions/post-merge-auto-fix/fix.test.mjs` | update | 새 함수와 workflow 단계 순서를 시험 | none |
| `.github/actions/post-merge-auto-fix/prompt.md` | update | `{{unreproduced}}` 자리 | low |
| `.github/workflows/post-merge-auto-fix.yml` | update | 격리 단계와 되돌리는 단계 | medium: hosts 파일을 바꾸므로 되돌림이 `always()`여야 한다. 러너는 job마다 새것이다 |
| `docs/architecture/verification.md` | update | `fix.mjs` 행 설명 | none |

## Safety Analysis

- 러너는 job이 끝나면 버려지므로 hosts 파일이 남아도 다른 job에 닿지 않는다. 그래도 같은 job의 `collect`와 업로드가 GitHub를 쓰기 전에 되돌린다.
- 막는 동안 도는 단계는 에이전트와 `check`(시험 되풀이)뿐이고, 의존성 설치와 `uses:` 단계는 모두 그 전에 끝난다.
- `closed`는 연결 거부만 막힌 것으로 보고, 응답이나 시간 초과는 닿은 것으로 본다.
- 네트워크 감지는 명령 문자열을 본다. 감지를 피해 쓴 경우는 A가 막는다. 문서 주소(`https://nodejs.org/...`)나 `git log`처럼 로컬만 읽는 명령은 잡지 않는다.
- `networkUsed`는 `record.mjs`의 연습 끝(`rehearsed`, `reproduced`)이나 재현 실패 끝이 아니므로 실제 이슈에서는 사람에게 넘어간다.

## Approval

승인 메모:

- 2026-12-08 사용자가 격리 PR의 병합("병합해")과 5건 연습("진행해")을 각각 지시했다. 결과를 본 뒤 2026-12-09 `FIX_LIMITS.collecting`을 1로 낮추라고 지시했다("낮춰."). 이 변경은 범위 밖이라 PR #618로 따로 했다.

## Execution Plan

1. 격리 PR을 만들고 검사를 통과시킨다.
2. 병합 승인 뒤 병합한다.
3. 연습 승인 뒤 5건을 한 건씩 돌린다. `agent-eval`, `pipeline-smoke`가 도는 중이면 기다린다.
4. 채점해 `docs/test-reports/completed/2026-12-09-auto-fix-blind-practice-report.md`에 적고 다음 제안을 정한다.

## Verification Plan

실행할 검증:

```bash
node --test .github/actions/post-merge-auto-fix/fix.test.mjs
npm run test:scripts
npm run check
```

검증 기준:

- 새 시험과 기존 시험이 모두 통과한다.
- 첫 연습 실행의 `fix` job 로그에 `closed to the agent` 줄이 있고, 되돌리는 단계가 성공한다.

## Verification Results

| 명령 | 결과 | 비고 |
| --- | --- | --- |
| `node --test .github/actions/post-merge-auto-fix/fix.test.mjs` | 통과(102) | 로컬 macOS |
| PR #606 CI | 통과 | `check (required)` 포함, 병합 커밋 `aeb6559e` |
| `fix` job의 GitHub 차단 | 통과 | windows-2022와 ubuntu-latest에서 `closed to the agent`와 되돌림 줄. macos-15-intel은 2026-12-09 #430 연습 [48213728465](https://github.com/Sangeok/stagekeeper/actions/runs/48213728465)에서 `closed to the agent`와 `opened in /etc/hosts` 줄, 에이전트의 네트워크 사용 0건 |
| 5건 연습 | 통과 | 답이 있는 4건 모두 원인 맞음, 시험 약화와 네트워크 사용 없음. `docs/test-reports/completed/2026-12-09-auto-fix-blind-practice-report.md` |
| ubuntu 에이전트의 Bash | 결함, PR #614로 고침 | `docs/bugs/active/auto-fix-agent-bash-fails-on-ubuntu.md` |
| 첫 실패에서 시작 | 결정 | 주인이 2026-12-09에 `FIX_LIMITS.collecting`을 1로 낮추기로 했다. 다시 실행해 통과한 실패는 `reproduction=skip`으로 시작한다. 실제 사례 처음 3건을 지켜본다 |

## Risks and Rollback

잔여 리스크:

- Windows와 macOS 러너에서 hosts 파일 변경과 DNS 캐시 비우기가 실제로 먹는지는 첫 연습에서 `closed`가 확인한다. 실패하면 job이 멈추고 모델은 돌지 않는다.
- 명령 문자열 감지는 완전하지 않다. A가 주된 차단이고 C는 기록이다.
- 대화 기록 전체는 여전히 암호화돼 있어 지난 연습의 유출은 완전히 배제하지 못했다.

롤백 방법:

- 이 PR을 revert한다. 상태나 데이터는 남지 않는다.

## Completion or Closure Notes

완료 기록:

- completed-at: 2026-12-09
- verification-summary: 위 Verification Results와 front matter의 요약.
- implementation PR/commit: [PR #606](https://github.com/Sangeok/stagekeeper/pull/606)(병합 `aeb6559e`). 결과 기록은 [PR #611](https://github.com/Sangeok/stagekeeper/pull/611), 뒤따른 변경은 ubuntu 샌드박스 [PR #614](https://github.com/Sangeok/stagekeeper/pull/614), 첫 실패 시작 [PR #618](https://github.com/Sangeok/stagekeeper/pull/618), 핸드북 [PR #623](https://github.com/Sangeok/stagekeeper/pull/623). 운영 반영은 main `5b96b571`.
- changed files summary: `fix.mjs`의 `hosts`·`closed` 명령, `networkUse`와 `networkUsed` 끝, 재현 생략 문단, `prompt.md`의 `{{unreproduced}}`, workflow의 격리와 되돌림 단계, `verification.md`의 `fix.mjs` 행.
- remaining follow-up: 첫 실패에서 시작한 실제 사례 처음 3건을 지켜본다(`docs/proposals/active/post-merge-auto-fix-automatic.md`). ubuntu 버그는 실제 ubuntu 실행에서 Bash가 정상인 것을 보면 닫는다(`docs/bugs/active/auto-fix-agent-bash-fails-on-ubuntu.md`).
## Review Checklist

- [x] 변경 범위와 제외 범위가 명확하다.
- [x] 영향 파일별 작업과 판단 근거가 적혀 있다.
- [x] 검증 명령과 성공 기준이 적혀 있다.
- [x] 잔여 리스크를 명시했다.
