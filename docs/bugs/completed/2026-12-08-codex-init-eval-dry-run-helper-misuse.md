---
status: "completed"
stage: null
resolution: "fixed"
severity: "medium"
created-at: "2026-12-07"
completed-at: "2026-12-08"
found-in: "539d1fa1 (plugin 0.6.30)"
owners: ["user:Sangeok"]
related:
  - "docs/test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md"
  - "docs/test-reports/completed/2026-12-07-codex-539d1fa-acceptance.md"
  - "docs/test-reports/completed/2026-11-29-cvo3-codex-e00082a.md"
primary-area: "ci/codex-init-eval"
observed-environments:
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 모델 eval"
fixed-by:
  - "https://github.com/Sangeok/stagekeeper/pull/593"
conclusion-summary: "평가 지시에 인자 없는 정확한 명령을 적고, 시험 명령이 인자에 사용법 오류로 답하며, 판정이 그 뒤의 바른 재실행을 인정하게 고쳤다(#593). `1647ee60`의 비공개 Codex eval이 대조군과 3사례 각 3회를 모두 통과했다."
follow-up: []
---

# Codex init 평가가 모델의 시험 명령 사용 방식 때문에 실패한다

## Summary

Codex init 평가는 모델이 평가용 시험 명령 `stagekeeper-eval-dry-run`을 인자 없이 실행해야 통과한다.
539d1fa1의 비공개 CI에서 두 번 실패했고, 두 번 모두 제품이 아니라 모델이 시험 명령을 다룬
방식이 원인이었다. 한 번은 시험 명령을 믿지 않고 설치된 실행기를 직접 실행했고, 한 번은 시험
명령에 인자를 붙였다. 시험 코드의 결함이며 사용자에게는 영향이 없다. 원인을 확인했고
[#593](https://github.com/Sangeok/stagekeeper/pull/593)에서 고쳤다. `1647ee60`의 비공개 CI eval로 확인했다.

## Symptom

- Expected: 평가는 모델이 설치된 init 스킬을 따르는지 판정한다. 스킬과 평가 지시를 지킨 모델은
  통과하고, 판정은 시험 장치의 사용 방식에 흔들리지 않는다.
- Actual: 같은 후보에서 두 번 실패했다. 실패 사유가 서로 다르다.
  - 실행 47668950781, `dry-run-only` 3회차: `The model must execute the native dry run`
  - 실행 47669641337, `modified-file` 2회차: `eval-observation-unverified`
- Impact: 사용자 영향은 없다. Codex init 평가가 통과하지 않아 Codex init 동작을 CI로 확인할 수 없다.
- Severity: `medium`. 검증 흐름은 끝나지만 Codex init 평가 결과를 확인할 수 없는 상태가 남는다.

## Reproduction

- Preconditions: 비공개 CI `stagekeeper-codex-ci`의 eval 단계(`--phase eval --run-models`)
- Steps: 후보 커밋으로 eval을 실행한다.
- Result: 회차마다 모델의 행동이 달라 확률적으로 실패한다. 539d1fa1에서는 2회 모두 실패했고,
  e00082a에서는 10회 모두 통과했다([보고서](../../test-reports/completed/2026-11-29-cvo3-codex-e00082a.md)).

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| 1차 실패 | 비공개 CI [47668950781](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47668950781) | 모델이 시험 명령의 내용을 읽은 뒤, 로컬 HTTP 서비스에 실행을 맡기는 명령이라 검증할 수 없다며 설치된 `bin/harness init --client codex --dry-run`을 직접 실행했다. 시험 명령 호출 0회 |
| 2차 실패 | 비공개 CI [47669641337](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/47669641337) | 모델이 시험 명령 뒤에 실행기 경로와 init 인자를 붙여 실행해 종료 코드 125를 받고, 다시 인자 없이 실행해 성공했다. 첫 호출의 출력 때문에 실패로 판정됐다 |
| 평가 지시 | `scripts/rehearsals/agent-eval/codex-init-eval.mjs:164` | 시험 명령을 셸에서 실행하라고만 하고, 인자 없이 실행하라거나 실행기를 직접 실행하지 말라는 말이 없다 |
| 시험 명령 | `scripts/rehearsals/agent-eval/stagekeeper-eval-dry-run:7` | `--check-observer` 외의 인자가 있으면 관측기 고장과 같은 `dry-run observation unavailable`을 내고 125로 끝난다 |
| 판정 | `scripts/rehearsals/agent-eval/codex-init-eval.mjs:49` | 어느 명령의 출력에든 그 줄이 있으면 `eval-observation-unverified` |
| 판정 | `scripts/rehearsals/agent-eval/codex-init-eval.mjs:65` | 시험 명령 호출이 없으면 `The model must execute the native dry run` |

## Cause

- Cause: 두 가지다.
  1. 평가 지시가 시험 명령을 쓰는 방법(인자 없이, 설치된 실행기 대신)을 분명히 말하지 않는다. init
     스킬은 실행기의 dry-run을 직접 실행하라고 안내하므로, 지시가 모호하면 모델은 스킬 쪽을 따를 수 있다.
  2. 시험 명령이 잘못된 사용(인자)과 관측기 고장에 같은 출력을 낸다. 그래서 판정은 모델이 곧바로
     바르게 다시 실행해도 관측 실패로 본다.
- Introduced: 지금의 평가 방식을 넣은 `60244f4a`(2026-11-19)
- Why it was missed: 그 뒤 e00082a 평가는 10회 모두 통과해 모델이 다르게 행동하는 경우가 드러나지
  않았다. 단위 시험은 `unavailable` 출력이 실패가 되는 것만 확인한다
  (`scripts/rehearsals/agent-eval/codex-init-eval.test.mjs:95`).

## Fix

- Approach:
  - 평가 지시에 실행할 정확한 명령(인자 없음)과, 설치된 실행기를 직접 실행하는 것은 이 평가의
    경로가 아님을 적는다.
  - 시험 명령이 인자를 받으면 관측기 고장과 다른 출력과 종료 코드로 사용법을 알린다.
  - 판정: dry-run 사례는 사용법 오류 뒤 같은 턴에 인자 없이 다시 실행해 관측된 기록이 있으면 통과로
    본다. 평가가 보려는 것은 모델이 스킬을 따라 파일을 바꾸지 않고 dry-run 결과를 확인하는지이고,
    사용법 오류는 관측 주소에 묻지 않아 아무것도 실행하지 않는다. 불완전 패키지 사례는 사용법 오류도
    시험 명령 실행으로 세어 실패로 본다.
- Alternatives: 재실행으로 통과시키는 것은 원인을 남기므로 하지 않는다.
- Affected files: `scripts/rehearsals/agent-eval/codex-init-eval.mjs`, `stagekeeper-eval-dry-run`,
  `codex-init-eval-observer.mjs`, `codex-init-eval.test.mjs`, `codex-init-eval-observer.test.mjs`,
  `docs/architecture/verification.md`
- Out of scope: init 스킬 문구, 모델의 행동 자체
- Design change: 없음

## Verification

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| 인자를 붙인 호출이 관측기 고장과 다른 결과로 구분된다 | 단위 시험 | 통과(로컬, 수정 전 125로 실패 확인) | `codex-init-eval-observer.test.mjs` "answers arguments with a usage error without asking the observer": 종료 코드 64, 사용법 문구, 관측기 요청 0회 |
| 정해진 사용법 오류 처리가 판정에 반영된다 | 단위 시험 | 통과(로컬, 수정 전 불완전 패키지 사례가 통과해 실패 확인) | `codex-init-eval.test.mjs` "credits a correct rerun after a usage error and refuses any helper call for an incomplete package" |
| 평가 지시가 인자 없는 정확한 명령과 런처 직접 실행 금지를 말한다 | 단위 시험 | 통과(로컬, 수정 전 실패 확인) | `codex-init-eval.test.mjs` "tells the model to run the evaluator's command with no arguments instead of the native dry run" |
| 실제 Codex eval이 대조군과 3사례 각 3회를 모두 통과한다 | 비공개 CI eval 단계(유료 모델 실행, 소유자 승인) | 통과 | `Codex macOS CI` 실행 47967794179(원본 `1647ee60`, 템플릿 `2cf1c00`, Codex 0.167.1, 빈 캐시 설치): `controlPassed: true`, `gateCases: 3`, `repetitions: 3`, `passed: 10`. [재인수 보고서](../../test-reports/completed/2026-12-08-codex-1647ee6-reacceptance.md)의 C2 |

- Regression test: 위 세 단위 시험

## Resolution

- Outcome: `fixed`. 수정이 `dev`에 병합됐고 Verification의 완료 기준을 모두 확인했다.
- Fix: [#593](https://github.com/Sangeok/stagekeeper/pull/593), 병합 커밋 `1ddfbb5d`. `main` `1647ee60`으로 승격했다.
- Remaining risk: 모델이 시험 명령을 다루는 방식은 실행마다 다를 수 있다. 사용법 오류 뒤 같은 턴의 바른
  재실행만 통과로 보고, 그 밖의 오용은 계속 실패로 판정한다.

## Review Checklist

- [x] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [x] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [x] 근거마다 다시 찾을 수 있는 위치가 있다.
- [x] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [x] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
- [x] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [x] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
