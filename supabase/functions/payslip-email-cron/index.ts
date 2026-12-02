// Supabase Edge Function: payslip-email-cron
// 예약 발송 시간이 된 급여명세서를 Hanmail SMTP로 자동 발송
// pg_cron 이 매분 호출 — scripts/migration-payslip-storage.sql 참조
//
// 배포: supabase functions deploy payslip-email-cron
// 환경변수 (DS Priject):
//   HANMAIL_USER, HANMAIL_PASSWORD  — SMTP 계정 (HANMAIL_USER는 아이디만, @ 불필요)
//   MAIN_DB_HOST                    — 예: aws-1-ap-northeast-2.pooler.supabase.com
//   MAIN_DB_PORT                    — 예: 5432
//   MAIN_DB_USER                    — 예: postgres.bbnmxwpacdfqvicybhau
//   MAIN_DB_PASSWORD                — 메인 DB 비밀번호
//   MAIN_DB_NAME                    — postgres
// ※ PDF는 payslips.pdf_signed_url 로 저장된 Storage 서명 URL 을 fetch 로 다운로드

import postgres from "npm:postgres@3";
import nodemailer from "npm:nodemailer@6";
import { Buffer } from "node:buffer";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// @ts-expect-error Deno
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // @ts-expect-error Deno
  const DB_HOST = (Deno.env.get("MAIN_DB_HOST")     ?? "").trim();
  // @ts-expect-error Deno
  const DB_PORT = Number((Deno.env.get("MAIN_DB_PORT") ?? "5432").trim());
  // @ts-expect-error Deno
  const DB_USER = (Deno.env.get("MAIN_DB_USER")     ?? "").trim();
  // @ts-expect-error Deno
  const DB_PASS = (Deno.env.get("MAIN_DB_PASSWORD") ?? "").trim();
  // @ts-expect-error Deno
  const DB_NAME = (Deno.env.get("MAIN_DB_NAME")     ?? "postgres").trim();
  // @ts-expect-error Deno
  const HM_USER = (Deno.env.get("HANMAIL_USER")     ?? "").trim();
  // @ts-expect-error Deno
  const HM_PASS = (Deno.env.get("HANMAIL_PASSWORD") ?? "").trim();

  if (!DB_HOST || !DB_USER || !DB_PASS) return json({ error: "MAIN_DB_* 환경변수 미설정" }, 500);
  if (!HM_USER || !HM_PASS)              return json({ error: "HANMAIL_USER / HANMAIL_PASSWORD 미설정" }, 500);

  const FROM_ADDR = HM_USER.includes("@") ? HM_USER : `${HM_USER}@hanmail.net`;

  const sql = postgres({
    host: DB_HOST, port: DB_PORT, user: DB_USER, password: DB_PASS, database: DB_NAME,
    ssl: "require", max: 1, idle_timeout: 5, prepare: false,
  });

  try {
    // 발송 시각이 된 기간 조회
    const periods = await sql`
      SELECT id, year, month, pay_date
      FROM payroll_periods
      WHERE email_scheduled_at IS NOT NULL
        AND email_scheduled_at <= NOW()
    `;

    if (periods.length === 0) {
      await sql.end({ timeout: 5 });
      return json({ ok: true, sent: 0, note: "no due periods" });
    }

    const transporter = nodemailer.createTransport({
      host: "smtp.daum.net", port: 465, secure: true,
      auth: { user: HM_USER, pass: HM_PASS },
    });

    let totalSent = 0;
    const allErrors: string[] = [];

    for (const period of periods) {
      const slips = await sql`
        SELECT ps.id, ps.account_id, ps.emp_name, ps.email_status, ps.pdf_signed_url, a.email
        FROM payslips ps
        LEFT JOIN accounts a ON a.id = ps.account_id
        WHERE ps.period_id = ${period.id}
          AND ps.pdf_signed_url IS NOT NULL
          AND (ps.email_status IS NULL OR ps.email_status <> 'sent')
      `;
      if (slips.length === 0) continue;

      for (const slip of slips) {
        if (!slip.email) continue;

        let pdfBuffer: Buffer;
        try {
          const resp = await fetch(slip.pdf_signed_url);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          pdfBuffer = Buffer.from(await resp.arrayBuffer());
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await sql`UPDATE payslips SET email_status = 'failed' WHERE id = ${slip.id}`;
          allErrors.push(`${slip.emp_name}: PDF 다운로드 실패 (${msg})`);
          continue;
        }

        const filename = `${slip.emp_name}_${period.year}년 ${String(period.month).padStart(2, "0")}월_급여명세서.pdf`;

        try {
          await transporter.sendMail({
            from: `"대솔이엘" <${FROM_ADDR}>`,
            to:   slip.email,
            subject: `[대솔이엘] ${period.year}년 ${String(period.month).padStart(2, "0")}월 급여명세서`,
            html: `
              <p>${slip.emp_name} 님,</p>
              <p>${period.year}년 ${String(period.month).padStart(2, "0")}월 급여명세서를 첨부해 드립니다.</p>
              <p>문의사항은 경리 담당자에게 연락 주세요.</p>
              <br/><p style="color:#888;font-size:12px;">대솔이엘 경리팀</p>
            `,
            attachments: [{ filename, content: pdfBuffer, contentType: "application/pdf" }],
          });
          await sql`UPDATE payslips SET email_status = 'sent', email_sent_at = NOW() WHERE id = ${slip.id}`;
          totalSent++;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          await sql`UPDATE payslips SET email_status = 'failed' WHERE id = ${slip.id}`;
          allErrors.push(`${slip.emp_name}: ${msg}`);
        }
      }
    }

    await sql.end({ timeout: 5 });
    return json({ ok: true, sent: totalSent, errors: allErrors });
  } catch (e) {
    try { await sql.end({ timeout: 5 }); } catch { /* ignore */ }
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, 500);
  }
});
