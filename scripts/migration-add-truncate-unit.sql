SET client_encoding = 'UTF8';
-- 절사 단위 컬럼 추가
-- 견적서 소계의 절사(끝자리 자르기) 단위를 설정에서 입력받기 위함 (기본 1000원).

ALTER TABLE quote_settings
  ADD COLUMN IF NOT EXISTS truncate_unit INTEGER DEFAULT 1000;

-- 기본값 보정 (기존 레코드가 NULL일 경우)
UPDATE quote_settings SET truncate_unit = 1000 WHERE truncate_unit IS NULL;

-- 검증
SELECT column_name, data_type, column_default FROM information_schema.columns
WHERE table_name = 'quote_settings' AND column_name = 'truncate_unit';
