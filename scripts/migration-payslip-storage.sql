-- migration-payslip-storage.sql
-- 급여명세서 예약 발송 — Supabase Storage 버킷 + payslips 컬럼 추가
-- 실행 위치: 메인 프로젝트(bbnmxwpacdfqvicybhau) Dashboard → SQL Editor

-- 1. payslips 에 PDF Storage 경로 컬럼 추가
ALTER TABLE payslips ADD COLUMN IF NOT EXISTS pdf_storage_path TEXT;

-- 2. Storage 버킷 생성 (비공개)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('payslip-pdfs', 'payslip-pdfs', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

-- 3. Storage RLS — 로그인 사용자만 읽기/쓰기
DROP POLICY IF EXISTS "payslip_pdfs_auth_all" ON storage.objects;
CREATE POLICY "payslip_pdfs_auth_all" ON storage.objects
FOR ALL
USING  (bucket_id = 'payslip-pdfs' AND auth.role() = 'authenticated')
WITH CHECK (bucket_id = 'payslip-pdfs' AND auth.role() = 'authenticated');

-- 4. pg_cron 예약 설정
-- 사전 조건: Dashboard → Database → Extensions 에서 pg_cron, pg_net 활성화
-- DS Priject anon key: sb_publishable_hSdTe0z0kKb8_dzDH6p0xQ_EVf0Ya0m
SELECT cron.schedule(
  'payslip-email-cron',
  '* * * * *',
  $$
  SELECT net.http_post(
    url     := 'https://pjfdaextfwlakusziovo.supabase.co/functions/v1/payslip-email-cron',
    headers := '{"Content-Type":"application/json","Authorization":"Bearer sb_publishable_hSdTe0z0kKb8_dzDH6p0xQ_EVf0Ya0m"}'::jsonb,
    body    := '{}'::jsonb
  ) AS request_id
  $$
);

-- 5. 검증
SELECT column_name FROM information_schema.columns
WHERE table_name = 'payslips' AND column_name = 'pdf_storage_path';

SELECT id, name, public FROM storage.buckets WHERE id = 'payslip-pdfs';

SELECT jobid, jobname, schedule FROM cron.job WHERE jobname = 'payslip-email-cron';
