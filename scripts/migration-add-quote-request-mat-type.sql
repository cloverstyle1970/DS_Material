-- quote_requests 에 mat_type 컬럼 추가 (TK/DS 견적요청 구분)
-- 기존 행은 DEFAULT 'DS' 로 채워짐

ALTER TABLE quote_requests
  ADD COLUMN IF NOT EXISTS mat_type TEXT DEFAULT 'DS';

-- 검증
SELECT mat_type, COUNT(*) FROM quote_requests GROUP BY mat_type ORDER BY mat_type;
