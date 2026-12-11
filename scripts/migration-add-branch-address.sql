SET client_encoding = 'UTF8';
-- 지점 주소(파주) 컬럼 추가
-- 견적서 양식의 "본사 / 파주" 행에서 파주 지점 주소를 설정에서 입력받기 위함.
-- Supabase Dashboard > SQL Editor 에서 1회 실행 (idempotent)

ALTER TABLE quote_settings
  ADD COLUMN IF NOT EXISTS company_address_branch TEXT;

-- 검증
SELECT column_name FROM information_schema.columns
WHERE table_name = 'quote_settings' AND column_name = 'company_address_branch';
