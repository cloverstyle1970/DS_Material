-- incentive_records 테이블에 호기 컬럼 추가
ALTER TABLE incentive_records
  ADD COLUMN IF NOT EXISTS elevator TEXT NOT NULL DEFAULT '';

-- 검증
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_name = 'incentive_records' AND column_name = 'elevator';
