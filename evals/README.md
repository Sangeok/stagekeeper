# 평가지(evals)

모델이나 모델에게 주는 지시문이 바르게 판단하는지 재는 평가지를 둔다. 사례와 정답, 통과 기준, 기준 점수, 실행 스크립트가
평가지마다 한 폴더에 있다. 결정은 [ADR 0015](../docs/ADR/0015-keep-evals-in-a-root-evals-folder.md), 개념과 절차는
[핸드북](../docs/handbook/evals/index.html)에 있다.

## 목록

| 이름 | 평가 대상 | 층 | 실행 |
| --- | --- | --- | --- |
| [test-weakening](test-weakening/) | `test-changes`의 평가자([ADR 0016](../docs/ADR/0016-judge-loosened-test-lines-with-a-model.md)) | 빠름 | `npm run evals -- test-weakening` |
| [plugin](plugin/) | 플러그인 init 스킬(`plugin/skills/init`) | 느림 | CI만: `gh workflow run agent-eval.yml --ref <브랜치>`. workflow가 사례를 플러그인 사본의 `evals/`로 복사해 돌린다 |

층은 비용과 시간이다. 빠름은 몇 분 안에 구독 사용량이 작고, 느림은 실제 에이전트를 여러 번 돌린다. 모델을 바꿀 때는
빠른 평가지부터 돌린다.

## 실행

```sh
npm run evals -- test-weakening
npm run evals -- --all
npm run evals -- test-weakening -- --model claude-opus-5-5 --runs 1
npm run evals -- test-weakening -- --update-baseline
npm run evals -- test-weakening -- --results <폴더>
```

로컬에서 로그인한 `claude`로 돈다. 결과 JSON은 저장소 밖(기본값은 OS 임시 폴더의 `stagekeeper-evals/<이름>/`)에 쓰고
경로를 마지막에 출력한다. 작업 폴더 안에 무시된 결과 파일이 남으면 `npm run pr -- complete`가 그 파일을 보존 대상으로
보고 병합 전에 멈추기 때문이다.

## 한 평가지의 구성

| 파일 | 내용 |
| --- | --- |
| `eval.json` | 대상(`subject`), 층(`tier`), 신뢰 등급(`reliability`), 반복 횟수(`runs`), 실행 명령(`command`) 또는 CI에서만 도는 평가지의 workflow(`workflow`), 감시 경로(`watch`) |
| 사례 파일 | 문제와 정답. `test-weakening`은 `cases.jsonl`에 한 줄에 하나 |
| `baseline.json` | 지금 지시문과 모델로 받은 점수. 지시문은 SHA-256으로 적는다 |
| 실행 스크립트 | 사례를 풀게 하고 정답과 맞춰 본다. 통과하면 0, 아니면 1로 끝난다 |

신뢰 등급 `always`는 `runs`번 돌려 매번 모든 사례가 맞아야 통과다. 모델 판단은 흔들리므로, 결과가 갈리지 않는 차이는
점수에서 빼고 따로 보고할 수 있다. `test-weakening`은 느슨해짐·기한 늘어남인지 아닌지만 채점하고, 네 판정이 정확히 같은
수는 함께 출력한다.

## 지시문이나 모델을 바꿀 때

1. 지시문이나 모델을 고친다.
2. 그 평가지를 돌린다. 실패하면 틀린 사례를 보고 고친다.
3. 통과하면 `--update-baseline`으로 `baseline.json`을 갱신해 같은 PR에 넣는다.
4. PR의 `test-changes` 요약에 "Run these evals before merging"이 있으면 그 평가지를 돌렸는지 병합 보고에 적는다.

`test-changes`는 base 커밋의 `evals/*/eval.json`에서 `watch`를 읽고, 그 경로를 바꾼 PR의 요약에 돌릴 평가지를
적는다. 알림만 하고 막지 않는다.

## 평가지를 더할 때

`evals/<이름>/`에 `eval.json`, 사례 파일, `baseline.json`, 실행 스크립트를 두고 위 목록에 행을 더한다. 평가지 둘 이상이
같은 코드를 쓰게 되면 `evals/shared/`로 옮긴다. 따로 배포하는 독립 도구의 평가지는 그 도구 안에 둔다.
