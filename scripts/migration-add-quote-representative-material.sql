-- 견적서 자재가 8건 초과(내역서 별첨)일 때 1페이지 자재 요약행에 표시할 대표 자재명
-- "{representative_material_name} 외" 형태로 렌더, 단위 식, 수량 1, 단가 = material_subtotal

ALTER TABLE quotes
  ADD COLUMN IF NOT EXISTS representative_material_name TEXT;

COMMENT ON COLUMN quotes.representative_material_name IS
  '자재 8건 초과(내역서 별첨) 시 1페이지 요약행에 표시할 대표 자재명. "{name} 외" 로 렌더.';

-- 검증
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_name = 'quotes' AND column_name = 'representative_material_name';
