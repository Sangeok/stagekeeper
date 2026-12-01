---
status: "completed"
stage: null
result: "pass"
report-kind: "acceptance"
report-size: "standard"
test-levels: ["integration", "end-to-end"]
test-tools: ["GitHub Actions", "GitHub CLI", "Codex CLI", "Claude Code"]
created-at: "2026-12-01"
completed-at: "2026-12-01"
last-executed-at: "2026-11-30T15:13:11Z"
tested-revision: "5faf73ff801ac45809bf1eda8fce89913f6c05f6"
owners: ["user:Sangeok"]
related:
  - "docs/proposals/completed/2026-12-01-ci-verification-code-organization-phase-cvo3.md"
  - "docs/test-reports/completed/2026-11-29-cvo3-codex-e00082a.md"
  - "docs/test-reports/completed/2026-11-19-cvo3-client-acceptance-84d8016.md"
primary-area: "ci/client-acceptance"
observed-environments:
  - "public main·dev | GitHub-hosted Windows 2022, macOS 15 ARM64, macOS 15 Intel | native, 작업 트리, 공유 배포"
  - "public main·dev | Claude Code 2.1.332 | Windows 2022, macOS 15 ARM64 | 설치, eval, 파이프라인"
  - "private dev | Codex CLI 0.167.1 | macOS ARM64 전용 러너 | 실제 설치, 모델 eval, 파이프라인"
test-summary: "pass: 후보 5faf73f(플러그인 0.6.25, 템플릿 R4 7b3370f)에서 CVO3 필수 17개 모두 통과"
follow-up: ["https://github.com/Sangeok/stagekeeper/issues/513", "https://github.com/Sangeok/stagekeeper/issues/515"]
---

# CVO3 후보 5faf73f의 클라이언트 인수

## Summary and Decision

**PASS.** 후보 `5faf73f`에서 CVO3 필수 17개가 모두 통과했다.

- 이 커밋은 2026-11-30 `main`으로 승격됐다. 플러그인은 0.6.25이고, 운영 템플릿은 같은 날 활성화한 R4 `7b3370f`이다.
- 세 native 환경과 두 OS의 작업 트리 검사가 통과했다.
- 공개 Claude 설치 네 다리, 비공개 Codex 신규·업데이트 설치가 통과했다.
- 공개 Claude eval, 공개 파이프라인 네 다리(두 OS × `slug`·`truncate`), 비공개 Codex eval과 파이프라인이 통과했다.
- 공개 파이프라인의 도구 거부 두 건(#512, #516)은 봉인된 기록을 열어 원인을 확인하고 닫았다.
- 시험 데이터 정리는 모든 실행에서 확인했다.

이 결과로 [REQ-CVO-007](../../proposals/active/ci-verification-code-organization.md#req-cvo-007-실제-실행-검증의-동등성)을 충족한다.

## Scope and Criteria

판정 범위는 [CVO3 상세 실행 계획](../../proposals/completed/2026-12-01-ci-verification-code-organization-phase-cvo3.md)의 T01–T18이다. 이 가운데 T05는 보조 증거이고, 나머지 17개를 필수로 센다. 합격 조건은 TASK-CVO3-02·03·04를 따른다.

- 필수 17개가 같은 후보에서 통과해야 한다.
- 도구 거부가 있었던 공개 파이프라인 다리는 기록을 검토해야 한다.
- 모든 실행에서 시험 데이터 정리 실패 경고가 없어야 한다.

schema 2 수집기(`evaluateClientCandidate`)로는 판정하지 않았다. 이 보고서의 판정은 기존 게이트의 행동 판정이다.

## Test Target

- 후보: `5faf73ff801ac45809bf1eda8fce89913f6c05f6`
  - #510이 `dev`에 병합된 커밋이다.
  - #507, #508, #509를 포함하고, `main` 승격 `dfc4142` 위에 있다.
- 플러그인: 0.6.25.
- 비공개 템플릿: R4 `7b3370fa27df1a5702b80eb0cb8962cbde70a154`. 공개 Claude 설치 검사는 그 시점 고정값인 R1 `8ccb37a`를 썼다.
- 이전 설치물(업데이트 기준): `f882bb96450580d51dc63f142d19531a67185132`.

## Preconditions and Test Data

- 공개 파이프라인은 일회용 PostgreSQL과 시험 사용자로 실행하고, 실행마다 `deleteFixtureUser`로 지운다.
- 비공개 Codex 리허설은 실행마다 새 로컬 PostgreSQL 클러스터를 만들고, 끝나면 정지한다.
- 모델 실행은 실행마다 소유자가 승인했다.

## Test Matrix

| 행 | VFY | gate | 내용 | 판정 | 근거 |
| --- | --- | --- | --- | --- | --- |
| T01 | VFY-CVO-08 | required | Windows x64 native·offline build | PASS | E1 |
| T02 | VFY-CVO-08 | required | macOS ARM64 native·offline build | PASS | E1 |
| T03 | VFY-CVO-08 | required | macOS Intel native·offline build | PASS | E1 |
| T04 | VFY-CVO-08 | required | Windows·macOS 작업 트리 | PASS | E1 |
| T05 | VFY-CVO-09 | informational | 공개 Codex 공유 배포, 세 OS | PASS | E2 |
| T06 | VFY-CVO-09 | required | 공개 Claude Windows 신규 설치 | PASS | E3 |
| T07 | VFY-CVO-09 | required | 공개 Claude Windows 업데이트 | PASS | E3 |
| T08 | VFY-CVO-09 | required | 공개 Claude macOS 신규 설치 | PASS | E3 |
| T09 | VFY-CVO-09 | required | 공개 Claude macOS 업데이트 | PASS | E3 |
| T10 | VFY-CVO-09 | required | 비공개 Codex 신규 설치 | PASS | E6 |
| T11 | VFY-CVO-09 | required | 비공개 Codex 업데이트 | PASS | E6 |
| T12 | VFY-CVO-10 | required | 공개 Claude 전체 eval | PASS | E4 |
| T13 | VFY-CVO-10 | required | 공개 Claude Windows `slug` | PASS | E5 |
| T14 | VFY-CVO-10 | required | 공개 Claude macOS `slug` | PASS | E5 |
| T15 | VFY-CVO-10 | required | 공개 Claude Windows `truncate` | PASS | E5 |
| T16 | VFY-CVO-10 | required | 공개 Claude macOS `truncate` | PASS | E5 |
| T17 | VFY-CVO-10 | required | 비공개 Codex eval | PASS | E6 |
| T18 | VFY-CVO-10 | required | 비공개 Codex 파이프라인 | PASS | E6 |

## Commands and Static Checks

- 공개 게이트
  - `gh workflow run client-init-smoke.yml --ref dev`
  - `gh workflow run agent-eval.yml --ref dev`
  - `gh workflow run pipeline-smoke.yml --ref dev --field templates-ref=7b3370f…`: `slug`
  - `gh workflow run pipeline-smoke.yml --ref main --field templates-ref=7b3370f… --field scenario=truncate`: 그 시점 `main`이 이 후보였다.
  - `gh workflow run shared-distribution-acceptance.yml --ref dev`
- 비공개 Codex
  - `node scripts/start-runner.mjs --dispatch --phase pipeline --run-models`
  - `node scripts/start-runner.mjs --dispatch --phase all --run-models`
- 각 게이트를 띄우기 전에 `dev` 또는 `main`이 이 후보인지 확인했다. 실행 요약의 `headSha`도 이 후보다.

## Evidence Registry

**E1. Native와 작업 트리.** 모두 이 후보에 대한 `push` 실행이다.

- [windows-role-runtime `46368845448`](https://github.com/Sangeok/stagekeeper/actions/runs/46368845448): `native-runtime` 성공.
- [macos-runtime-contracts `46368845510`](https://github.com/Sangeok/stagekeeper/actions/runs/46368845510): `runtime contracts (macos-15)`, `runtime contracts (macos-15-intel)` 성공.
- [check `46373462363`](https://github.com/Sangeok/stagekeeper/actions/runs/46373462363): `task worktree tests`가 Windows 네 조각과 macOS에서 모두 성공.

**E2. 공유 배포.** [`46372657884`](https://github.com/Sangeok/stagekeeper/actions/runs/46372657884)에서 Windows, macOS ARM64, macOS Intel 세 다리가 성공했다. 템플릿 고정값은 그 시점의 R1 `8ccb37a`다. 요약 artifact는 2026-12-14에 만료된다.

| 다리 | artifact |
| --- | --- |
| Windows | `15355820019` |
| macOS ARM64 | `15355650640` |
| macOS Intel | `15355456674` |

**E3. 공개 Claude 설치.** [client-init-smoke `46368913467`](https://github.com/Sangeok/stagekeeper/actions/runs/46368913467)에서 Windows·macOS × 신규·업데이트 네 다리가 통과했다. 게이트 기록 #319의 `findings`는 `[]`다.

**E4. 공개 Claude eval.** [agent-eval `46368916902`](https://github.com/Sangeok/stagekeeper/actions/runs/46368916902)이 통과했다. 기본 gate 선택이고, 비용은 4.1달러다. `findings`는 `[]`다.

**E5. 공개 Claude 파이프라인.** 두 실행 모두 템플릿은 R4다.

| 실행 | 시나리오 | 다리 | 검증 패스 | 도구 거부 | 비용 |
| --- | --- | --- | --- | --- | --- |
| [`46369573185`](https://github.com/Sangeok/stagekeeper/actions/runs/46369573185) | `slug` | Windows | 1 | `agent_next` 1 | 2.27달러 |
| | | macOS | 2 | 0 | 2.02달러 |
| [`46440139681`](https://github.com/Sangeok/stagekeeper/actions/runs/46440139681) | `truncate` | Windows | 1 | `agent_next` 1 | 1.90달러 |
| | | macOS(시도 2) | 1 | 0 | 1.66달러 |

- `truncate`의 macOS 다리는 시도 1에서 호스트 실행기를 받지 못해 취소됐다. GitHub 알림은 "not acquired by Runner … after multiple attempts"였다. 실행 전 인프라 실패이므로 같은 실행의 해당 job만 한 번 다시 돌렸다.
- 도구 거부 두 건은 봉인된 Windows 기록을 열어 확인했다. 확인한 기록은 지웠다.
  - [#512](https://github.com/Sangeok/stagekeeper/issues/512): doc-auditor의 첫 `agent_next`가 `stale`로 거부됐다. 원인 조사는 [#513](https://github.com/Sangeok/stagekeeper/issues/513)에서 따로 한다.
  - [#516](https://github.com/Sangeok/stagekeeper/issues/516): plan-verifier의 첫 `agent_next`에 `key`가 빠져 거부됐다. 원인은 런북의 "Project-scoped agents omit key" 규칙과, `verify` 안내문에 "with the item key"가 없는 점이 겹친 것이다.
  - 두 건 모두 바로 다음 호출에서 진행됐고, 이 후보의 변경이 만든 거부가 아니다.

**E6. 비공개 Codex.** 템플릿은 모두 R4 `7b3370f`다.

| 실행 | 단계 | 결과 |
| --- | --- | --- |
| [`46369192527`](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/46369192527) | 파이프라인 | PASS. 13단계, 소유자 승인 3개, plan-verifier 1회 |
| [`46380276804`](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/46380276804) | 전체 | 신규·업데이트 설치 PASS. eval은 `eval-timeout`으로 실패해 파이프라인을 실행하지 않음 |
| [`46423005457`](https://github.com/Sangeok/stagekeeper-codex-ci/actions/runs/46423005457) | 전체 | PASS. 신규·업데이트 설치, eval 10/10, 파이프라인 13단계와 plan-verifier 3회 |

- `46380276804`의 eval 실패는 이렇게 일어났다.
  - `dry-run-only` 3회차에서 모델 출력이 명령 10번 뒤 멈췄다.
  - 앞의 두 회차는 같은 사례를 각각 약 40초에 통과했다.
  - 다시 실행한 `46423005457`에서는 10개 사례가 모두 1분 30초 안에 끝났다.
  - 그래서 외부의 일시적 멈춤으로 보고, 같은 후보에서 한 번 다시 실행했다.
  - 제한 시간이 지난 뒤 정리가 약 20분 늦어진 점검 도구 문제는 [#515](https://github.com/Sangeok/stagekeeper/issues/515)에 남겼다.
- 비공개 파이프라인의 도구 거부는 모두 스스로 고칠 수 있는 입력 오류였다(없는 경로, 형식 오류). 단계 거부는 0건이다. 그래서 `reviewRequired`의 검토 결정은 "문제없음"이다.

## Findings and Follow-up

- [#513](https://github.com/Sangeok/stagekeeper/issues/513): doc-auditor의 첫 `agent_next`가 `stale`로 거부된 원인은 아직 모른다. 판정에는 영향이 없다.
- [#515](https://github.com/Sangeok/stagekeeper/issues/515): Codex init eval에서 제한 시간이 지난 뒤 정리가 늦어진다. 점검 도구 문제다.
- `verify` 안내문에 "with the item key"를 넣는다. #516의 후속이다.
- 공개 Claude 설치 검사와 공유 배포 검사의 템플릿 고정값은 이 실행 뒤 R4로 바꿨다(#514). 이 후보에서는 R1으로 실행했다.

## Test Data and Cleanup

- 공개 실행 `46368913467`, `46369573185`, `46440139681`의 로그에 `cleanup: the fixture user was not deleted` 경고가 없다.
- 비공개 실행 `46369192527`, `46423005457`은 모두 `runnerSettled: true`, `databaseStopped: true`이고, 정리 로그에 실패 경고가 없다.
- 봉인된 기록은 원인 확인 뒤 지웠다. 비공개 원본은 비공개 보관 위치에만 있다.

## Conclusion

후보 `5faf73f`에서 CVO3 필수 17개가 모두 통과했다. 같은 날 Codex 파이프라인을 9번 실행하며 드러난 약점을 고쳤다(#498–#510, 템플릿 R3·R4). 그 수정이 들어간 이 후보에서 Codex 파이프라인은 두 번 모두 최종 수락까지 통과했다. 그중 한 번은 신규·업데이트 설치, eval과 함께 돌린 전체 실행이다.

## Review Checklist

- [x] 필수 17개가 같은 후보 `5faf73f`에서 실행됐다.
- [x] 도구 거부가 있었던 공개 파이프라인 다리를 검토했다(#512, #516).
- [x] 재실행은 외부 원인(실행기 미배정, 모델 멈춤)에 한해 한 번씩만 했다.
- [x] 시험 데이터 정리 경고가 없다.
- [x] 비공개 원본, 인증값, 템플릿 본문, 모델 출력을 이 보고서에 넣지 않았다.
