-- payslip_items 에 amount_text 컬럼 추가
-- 엑셀 금액 셀에 숫자 대신 문자가 들어있을 때 원본 텍스트를 보존하기 위함.
-- amount 는 0 으로 저장되고, amount_text 에 원본 문자열이 저장됨.

ALTER TABLE payslip_items
  ADD COLUMN IF NOT EXISTS amount_text TEXT DEFAULT NULL;

-- 검증
SELECT column_name, data_type FROM information_schema.columns
WHERE table_name = 'payslip_items' AND column_name IN ('amount', 'amount_text');
