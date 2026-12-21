---
status: "accepted"
date: "2026-12-10"
applies-to: [".github/actions/test-weakening/evaluator-prompt.md", ".github/actions/test-weakening/evaluate.mjs", ".github/actions/test-weakening/coverage.mjs", "evals/test-weakening/", "scripts/pr/", "AGENTS.md"]
decision-makers: ["repository maintainer"]
consulted: []
informed: ["contributors", "Claude Code and Codex sessions"]
supersedes: []
superseded-by: null
---

# 판정 기준 글의 변경은 별도 계정에 숨긴 시험지로 다시 확인한다

## Context and Problem Statement

ADR 0016의 약화 판정 모델은 판정 기준 글(`evaluator-prompt.md`)을 따른다. 오탐이나 미탐을 고치려고 이 글을 바꿀 때
확인 수단은 공개 시험지(`evals/test-weakening/`, 지어낸 사례 40개)뿐이고, 그 통과도 PR을 연 에이전트가 보고한다.
에이전트는 공개 시험지를 볼 수 있으므로 그 40개에만 맞게 글을 고칠 수 있고, 그러면 공개 점수는 그대로인데 실제 약화를
놓친다. 에이전트는 저장소 관리자 토큰으로 일하므로 같은 계정 안에 숨긴 것은 읽거나 우회할 수 있다. 에이전트가 볼 수 없는
시험지로 판정 기준 글의 변경을 어떻게 확인하고, 그 확인을 피하려는 시도를 어떻게 드러낼 것인가?

## Scope

이 ADR이 적용되는 범위:

- `evaluator-prompt.md`, `evaluate.mjs`, `coverage.mjs`를 바꾼 PR의 병합 조건
- 별도 계정의 숨긴 저장소, 감시 저장소, App과 stagekeeper 사이의 경로

이 ADR이 다루지 않는 범위:

- 1층 판정(ADR 0016)과 `test-changes`의 실패 조건
- `evals/plugin`에서 평가받는 모델이 시험지를 읽는 문제

## Decision Drivers

- 에이전트가 쓰는 자격 증명(Sangeok 관리자 토큰, stagekeeper 시크릿)으로 숨긴 시험지를 읽을 수 없어야 한다.
- 공개 시험지 통과도 에이전트의 보고가 아니라 실행 결과로 확인해야 한다.
- 확인을 피하려는 시도(엿보기, 요청 위조, 우회 병합, 상태 위조, 기록 지우기)가 사용자에게 드러나야 한다.
- 판정 기준 글을 바꾼 PR이 몇 분 안에 결과를 받아야 하고, 그 밖의 PR은 기다리지 않아야 한다.
- 비용은 Free 계정 한도 안이어야 하고 GitHub 약관 안이어야 한다.

## Considered Options

- 같은 계정에 숨긴다(비공개 저장소, Environment 시크릿)
- 별도 계정에 숨기고 사용자가 매번 수동 실행한다
- 별도 계정에 숨기고 stagekeeper가 실행을 요청하며, 별도 계정의 감시가 예비로 실행한다
- 별도 계정에 숨기고 별도 계정이 정기 확인만으로 실행한다(비공개 1시간, 또는 공개 저장소 5분)
- 별도 계정에 숨기고 App 웹훅을 받는 서버가 실행한다

## Decision Outcome

Chosen option: "별도 계정에 숨기고 stagekeeper가 실행을 요청하며, 별도 계정의 감시가 예비로 실행한다", because
에이전트의 자격 증명이 닿지 않는 곳은 별도 계정뿐이고, 그중 몇 분 안에 결과를 내면서 사람 손과 서버 운영이 필요 없는
방식이기 때문이다. stagekeeper에 두는 요청 토큰은 숨긴 저장소와 감시 저장소의 Actions 쓰기만 가지며, 그 오용은 감시가 찾는다. 별도 계정에서는 예약 실행이 돌지 않아(2026-12-16 연습에서 확인) stagekeeper가 하루 두 번 감시를 깨우고, 숨긴 실행이 멈춘 감시를 알린다.

- 실행기는 PR의 판정 기준 글, `dev`의 공개 시험지, 숨긴 시험지를 한 번에 풀고 App이 `hidden-eval` 상태를 단다.
- `complete`는 시험 대상 파일을 바꾼 PR에서 App이 만든 `hidden-eval` 성공 상태를 요구한다.
- 숨긴 시험지 기준은 지금 판정 기준 글로 매번 맞힌 안정 사례를 모두 맞히는 것이고, 놓침과 잘못 표시를 모두 경고로 본다.
- 실제 시험은 하루 3회, fork PR은 자동 실행하지 않는다.
- 감시 저장소는 거부된 요청, 실행 취소·삭제, 위조 상태, 시험받지 않은 내용의 병합(내용 해시), 강제 push를 찾아 이슈로 알린다.

세부 절차와 사용자 설정은 [제안서](../proposals/active/hidden-weakening-eval.md)에 있다.

### Acceptance

2026-12-10 저장소 maintainer가 대화에서 설계를 확정했다. 2026-12-16 연습 실행을 마치고 `complete` 확인을 켜면서 accepted로 바꿨다.

### Consequences

Positive:

- 공개 시험지에만 맞춘 판정 기준 글은 병합 전에 경고가 난다.
- 공개 시험지 통과가 에이전트 보고가 아니라 App 상태로 남는다.
- 확인을 피하려는 시도는 별도 계정의 메일로 사용자에게 간다.

Negative / trade-offs:

- 사용자가 별도 계정, 저장소 둘, App, 토큰, 숨긴 시험지를 만들고 관리해야 한다.
- 실행기는 고정 복사본이라 `evaluate.mjs`·`coverage.mjs`가 바뀌면 사용자가 검토해 복사본을 갱신해야 한다.
- 요청 토큰이 stagekeeper에 있어 에이전트가 실행을 취소·삭제할 수는 있다. 막지 못하고 드러낸다.
- 감시 실행이 별도 계정의 Actions 사용량을 월 약 60분 쓴다.
- 하루 한도, 안정 사례 기준, 감시 간격은 운영으로 조정할 값이다.

### Confirmation

- `scripts/hidden-eval`의 테스트가 요청 확인, 채점, 내용 해시 확인을 고정한다.
- 연습 실행에서 통과, 경고, 위조 요청 거부, fork 처리, 한도 초과, 우회 병합 감지를 확인한다.
- 감시 저장소의 주간 요약이 계속 오는지 사용자가 본다.

## Pros and Cons of the Options

### 같은 계정에 숨긴다

- Good, because 만들 것이 적다.
- Bad, because 관리자는 비공개 저장소를 읽고 Environment 보호를 바꿀 수 있다. 쓰기 권한자는 시크릿을 읽을 수 있다(GitHub 문서).

### 별도 계정, 수동 실행

- Good, because stagekeeper에 토큰이 없다.
- Bad, because 사용자가 매번 실행해야 하고, 놓치면 PR이 멈춘다.

### 별도 계정, stagekeeper 요청 + 감시 예비

- Good, because 몇 분 안에 결과가 나고 사람 손이 필요 없다. 요청이 빠져도 반나절 안에 실행된다.
- Bad, because 요청 토큰을 stagekeeper에 둔다. 권한이 좁고 오용은 감시가 찾지만 막지는 못한다.

### 별도 계정, 정기 확인만

- Good, because stagekeeper에 토큰이 없다.
- Bad, because 비공개 저장소에서는 비용 때문에 간격이 1시간이고, 공개 저장소에서 5분마다 돌리면 약관의 과도한 사용 조항에 가깝고 60일 무활동이면 꺼진다.

### 별도 계정, App 웹훅 + 서버

- Good, because 몇 초 안에 실행되고 stagekeeper에 토큰이 없다.
- Bad, because 사용자가 서버를 하나 더 운영해야 하고 그 서버가 새 공격 지점이 된다. 판정 기준 글 변경은 드물어 얻는 것이 작다.

## More Information

- 근거 사례: 공개 세트와 숨긴 세트를 함께 두고 점수 차이로 맞춤을 찾는 방식(ARC-AGI, SWE-bench Pro, HLE), 서버 쪽 채점과 제출 제한(Kaggle 등).
- GitHub 근거: 쓰기 권한자의 시크릿 접근, Environment 보호의 관리자 우회, 커밋 상태의 삭제 불가와 `creator`, run API, Actions 과금 단위, 약관(2026-08-27판)의 Actions 사용 범위.
- 관련: [ADR 0015](0015-keep-evals-in-a-root-evals-folder.md), [ADR 0016](0016-judge-loosened-test-lines-with-a-model.md).
- 재검토: 운영 4주 뒤 경고·흔들림 수, 사용량, 대기 시간.
