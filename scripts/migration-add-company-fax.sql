SET client_encoding = 'UTF8';
-- 팩스번호 컬럼 추가
-- 견적서 양식의 "전화번호 / FAX. ..." 표기용.

ALTER TABLE quote_settings
  ADD COLUMN IF NOT EXISTS company_fax TEXT;

-- 검증
SELECT column_name FROM information_schema.columns
WHERE table_name = 'quote_settings' AND column_name = 'company_fax';
