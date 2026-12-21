# 합성 사용 집계의 활성화와 정리

이 마이그레이션은 5개 측정 테이블과 관측 트리거·정리 함수를 추가한다. 첫 관측은 활성화 이후 쓰기부터 시작한다. 연결 수령, 구독 변경, 작업 실행 생성과 회원 생성의 관측은 허용된 합성 DB의 쓰기 트랜잭션에서 `SET LOCAL stagekeeper.capture_usage = 'on'`을 실행한 뒤에만 기록한다. 원본이 롤백되면 관측도 롤백된다.

웹 수집은 `STAGEKEEPER_LOCAL_USAGE=1`과 `ADMIN_REALM=local`을 함께 두고, `ADMIN_SERVICE_ORIGIN`에 본체의 명시적 HTTP 루프백 출처를 지정해야 켜진다. `DATABASE_URL`이 가리키는 루프백 PostgreSQL과 실제 접속 DB가 `stagekeeper_test_suite`, `stagekeeper_test_ci`, `stagekeeper_test_members` 중 지정한 이름인지 확인한다.

합성 DB에서 수집 중단과 보존 만료를 대조할 때 `SELECT * FROM prune_usage_measurements();`를 실행한다. 함수는 만료된 해시, 한국 날짜 기준 13개월 이전 익명 합계, 90일이 지난 회원 날짜·플랜 변경·실행 플랜 근거를 테이블별로 정리하고 행 수를 반환한다. 해시의 만료 시각은 처음 수락 시점부터 최대 24시간이다. 정리 함수는 로컬 실험 담당자가 실행한다. 실험은 첫 해시의 만료 전 종료할 수 있는 시간으로 한정한다. 웹 수집을 중단한 뒤 실험 전용 DB에서 `DELETE FROM "UsageReceipt" WHERE usage_measurement_database();`를 실행하여 남은 해시를 폐기한다.

실험 종료 시 웹 스위치를 해제하고 관측 트랜잭션의 설정을 제거한다. 만료 전 파생 자료도 폐기할 경우, 실험 전용으로 사용한 허용 DB인지 확인하고 승인된 범위의 측정 테이블만 정리한다. 회원 연결 자료는 계정 삭제 시 연쇄 삭제된다. 익명 날짜 합계의 키는 날짜·이벤트명·화면·세부 코드다.
