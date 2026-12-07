---
status: "active"
stage: "investigating"
resolution: null
severity: "medium"
created-at: "YYYY-MM-DD"
completed-at: null
found-in: null
owners: []
related: []
primary-area: null
observed-environments: []
fixed-by: []
conclusion-summary: null
follow-up: []
---

<!--
Template use:
- 현재 동작이 의도와 다른 결함에 사용합니다. 기준은 bugs/README.md를 따릅니다.
- 기대 동작을 새로 정하는 작업은 proposals/, 결함이 아닌 조사는 investigations/를 사용합니다.
- TODO는 실제 내용으로 바꾸고, 해당 없으면 "없음", 모르면 "아직 확인하지 못함"과 확인 방법을 적습니다.
- 작성 후 이 안내 주석은 삭제합니다.
-->

# TODO: 증상을 한 문장으로

## Summary

TODO: 무엇이 잘못 동작하는지, 누가 영향을 받는지, 원인이 무엇인지, 지금 어느 단계인지를
2~4문장으로 쓴다.

## Symptom

- Expected: TODO: 기대 동작과 그 근거(문서, 계약, 테스트)
- Actual: TODO: 실제 동작. 오류 메시지는 그대로 인용한다
- Impact: TODO: 누가, 어떤 조건에서, 얼마나 자주 겪는지
- Severity: TODO: front matter `severity`를 고른 이유

## Reproduction

- Preconditions: TODO
- Steps: TODO
- Result: TODO

재현하지 못했으면 관찰된 실행과 조건을 적고 "아직 재현하지 못함"이라고 쓴다.

## Evidence

| 근거 | 위치 | 확인한 것 |
| --- | --- | --- |
| TODO | TODO: 실행 번호, `파일:행`, 커밋, PR, 보고서 | TODO |

## Cause

- Cause: TODO: 확인된 원인과 코드 위치. 확정 전이면 "아직 확정 전"
- Introduced: TODO: 그 코드가 들어온 커밋 또는 버전
- Why it was missed: TODO: 기존 테스트와 검증이 잡지 못한 이유

원인을 확정하지 못했으면 가설을 표로 남긴다. 현재 판단에는 `investigations/README.md`의
가설 판단값을 쓴다.

| ID | 가설 | 근거 | 확인 방법 | 현재 판단 |
| --- | --- | --- | --- | --- |
| H1 | TODO | TODO | TODO | unverified |

## Fix

- Approach: TODO: 고칠 방향
- Alternatives: TODO: 검토한 다른 방법과 고르지 않은 이유
- Affected files: TODO
- Out of scope: TODO
- Design change: TODO: 설계 결정이 필요하면 proposal 링크, 아니면 "없음"

## Verification

고쳐졌다고 판단할 기준과 결과를 기록한다. 확인 전이면 결과를 `Not verified yet`으로 둔다.

| 완료 기준 | 방법 | 결과 | 근거 |
| --- | --- | --- | --- |
| TODO | TODO: 테스트, 명령, 재현 절차, CI 실행 | Not verified yet | TODO |

- Regression test: TODO: 추가한 테스트, 또는 추가하지 않은 이유

## Resolution

TODO: 닫을 때 작성한다. 진행 중이면 "아직 닫지 않음"이라고 둔다.

- Outcome: TODO: `resolution` 값과 이유
- Fix: TODO: 병합된 PR과 커밋
- Remaining risk: TODO: 없으면 "없음"

## Review Checklist

- [ ] 제목과 파일 이름이 원인이 아니라 증상을 드러낸다.
- [ ] 기대 동작과 실제 동작이 근거와 함께 구분돼 있다.
- [ ] 근거마다 다시 찾을 수 있는 위치가 있다.
- [ ] 원인을 확정했으면 도입 시점과 놓친 이유가 있고, 아니면 가설과 확인 방법이 있다.
- [ ] 완료 기준이 확인할 수 있는 결과로 적혀 있다.
- [ ] 토큰, 계정 식별자, 개인정보, 비공개 모델 원문이 없다.
- [ ] `status`, `stage`, `resolution`이 문서 위치와 단계에 맞다.
