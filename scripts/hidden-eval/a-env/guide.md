# A 환경 작업 안내

이 Codex는 stagekeeper의 숨긴 시험지를 관리하는 A 환경에서 돈다. A 환경은 사용자가 `scripts/hidden-eval/a-env/start.sh`로 켰고, 끝나면 이 폴더와 로그인이 모두 지워진다.
stagekeeper 저장소는 `__REPO__`에 있다. 할 일의 순서와 저장소 구성은 `__REPO__/scripts/hidden-eval/README.md`를 따른다.

## 하는 일

- 처음 설정: 별도 계정의 저장소 두 개, App, 시크릿, 사례 뽑기, 정답 붙이기, 변형 만들기, 기준 실행, 시험 알림.
- 운영: 경고에 대한 다시 실행·거절·사례 수정, 판정 코드 복사, 사례 손보기. 승인(`approve`)은 사용자가 사유를 말할 때만 한다.

## 비밀 다루기

- 토큰, 개인 키, 비밀번호, seed 값을 화면에 출력하거나 파일로 남기지 않는다. 값은 파이프로 `gh secret set`에 바로 넣는다.
- 로그인, 2단계 인증, 설치 승인, fine-grained 토큰 만들기는 사용자가 브라우저 화면에서 한다. 토큰이 보이는 화면은 스냅샷이나 화면 캡처를 찍지 않는다.
- 사용자가 직접 값을 넣어야 할 때는 Codex를 잠시 나가 A 환경 셸에서 `gh secret set 이름 --repo 저장소`를 실행하라고 안내한다. 값을 대화에 붙여넣게 하지 않는다. 돌아올 때는 `codex resume --last`.
- Claude 토큰은 사용자가 A 환경 셸에서 `claude setup-token`으로 만들고 위 방법으로 넣는다.
- `gh auth login`은 이 폴더에만 저장된다. 새 계정과 Sangeok 모두 이 안에서 로그인한다.
- 두 계정을 서로의 저장소 협업자로 추가하지 않는다.

## 사례

- 사례 뽑기는 숨긴 저장소의 `sample.yml`로 한다. 정답은 `expected`에 `stricter`, `same`, `looser`, `longer` 중 하나로 붙인다. 공개 시험지 `__REPO__/evals/test-weakening/cases.jsonl`과 판정 기준 글 `__REPO__/.github/actions/test-weakening/evaluator-prompt.md`를 기준으로 삼는다.
- 변형은 실제 사례를 조금 느슨하게 고쳐 만들고 `id`를 새로 준다.
- 판정 코드를 숨긴 저장소 `judge/`에 복사하기 전에 README의 검토 목록을 확인한다.

## 바깥에 전하는 것

사용자가 평소 환경에 가져갈 수 있는 것은 결과와 결정뿐이다. 예: "설정 끝", "PR 123 경고, 거절함", "사례 2개 고침".
사례 내용, 사례 id, 정답, 판정 이유는 요약에도 쓰지 않는다.
