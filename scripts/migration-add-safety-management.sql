-- 안전관리비 자동 적용 설정 (quote_settings) + 견적 저장용 컬럼 (quotes)
-- 자재비+인건비 합계 > safety_management_threshold 일 때
-- 안전관리비 = 인건비 × safety_management_rate(%) × safety_management_multiplier
-- 로 자동 산출돼 견적서 3번 항목으로 표시됨.

-- 1) 설정 테이블 - 요율/배수/기준금액
ALTER TABLE quote_settings
  ADD COLUMN IF NOT EXISTS safety_management_rate       NUMERIC(5,2) NOT NULL DEFAULT 3.09,
  ADD COLUMN IF NOT EXISTS safety_management_multiplier NUMERIC(5,2) NOT NULL DEFAULT 1.2,
  ADD COLUMN IF NOT EXISTS safety_management_threshold  BIGINT       NOT NULL DEFAULT 20000000;

COMMENT ON COLUMN quote_settings.safety_management_rate       IS '안전관리비 법정 요율(%) — 기본 3.09';
COMMENT ON COLUMN quote_settings.safety_management_multiplier IS '안전관리자 가산 배수 — 기본 1.2';
COMMENT ON COLUMN quote_settings.safety_management_threshold  IS '적용 기준 금액(원) — 자재비+인건비가 이 금액 초과 시 적용. 기본 20,000,000';

-- 2) 견적 본문 - 저장된 안전관리비 스냅샷
ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS safety_management_fee INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN quotes.safety_management_fee IS '안전관리비 = 인건비 × 요율(%) × 가산배수 (적용 시점 스냅샷)';

-- 검증
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE (table_name = 'quote_settings' AND column_name LIKE 'safety_%')
   OR (table_name = 'quotes' AND column_name = 'safety_management_fee')
ORDER BY table_name, column_name;
