-- 견적 작업 라인에 단위(공/식) 컬럼 추가
-- 직접입력 모드에서 사용자가 공/식 단위를 선택할 수 있도록 함.
-- 기존 라인은 기본값 "공" 으로 설정 (표준 공수 선택은 보통 공 단위).

ALTER TABLE quote_labor_lines
  ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT '공';

COMMENT ON COLUMN quote_labor_lines.unit IS
  '작업 단위(공/식/일/월 등). 직접입력 라인에서 사용자가 선택.';

-- 검증
SELECT column_name, data_type, column_default, is_nullable
FROM information_schema.columns
WHERE table_name = 'quote_labor_lines' AND column_name IN ('unit', 'amount', 'man_days')
ORDER BY column_name;
