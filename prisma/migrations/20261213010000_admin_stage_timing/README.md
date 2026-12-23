# 합성 DB의 파이프라인 단계 관측 정리

관측은 `stagekeeper_test_suite`, `stagekeeper_test_ci`, `stagekeeper_test_members`에서 DB 세션의 `stagekeeper.capture_pipeline` 값이 `on`인 쓰기에만 활성화된다. 임시 검증에서는 쓰기 전에 `SET LOCAL stagekeeper.capture_pipeline = 'on'`을 실행한다. 설정은 해당 트랜잭션에 적용된다.

격리 합성 DB에 접속한 운영자는 아래 SQL로 90일을 초과한 관측 자료를 정리할 수 있다. 접속 대상과 삭제 건수를 확인한 후 `COMMIT`으로 확정한다. 확인 중 중단하려면 `ROLLBACK`으로 취소한다.

```sql
BEGIN;
SELECT current_database();
SELECT prune_pipeline_stage_observations() AS removed_observations;
COMMIT;
```

정리 기준은 트랜잭션 시작 시각의 UTC 기준 90일 전이다. 시작 시각이 이 기준보다 앞선 구간을 삭제하며, 열린 구간에도 같은 기준을 적용한다. 보유한 구간의 최초 시작 시각은 이 정리와 원본 삭제에 따라 달라질 수 있다.
