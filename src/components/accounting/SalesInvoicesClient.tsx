"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useAuth, isAdmin, hasMenuPermission } from "@/context/AuthContext";
import { useViewMode } from "@/context/ViewModeContext";
import { useReloadOnActivate } from "@/context/TabActivationContext";
import { fmtNum } from "@/lib/format";

const MENU_HREF = "/accounting/sales-invoices";
const PAGE_SIZE = 50;

interface InvoiceRow {
  id: number;
  row_no: number | null;
  category: string | null;       // 보수 / 부품
  tax_div: string | null;
  issue_date: string | null;     // YYYY-MM-DD
  issue_raw: string | null;
  summary: string | null;
  site_name: string | null;
  vendor_name: string | null;
  amount: number | null;
  deposit_date: string | null;
  deposit_raw: string | null;
  deposit_bank: string | null;
  pay_status: string | null;     // 완/미/취/중/대/실
  pay_method: string | null;
  remark: string | null;
  ledger_no: string | null;
  contact: string | null;
  long_overdue: string | null;
}

interface SearchResult {
  total_count: number;
  total_amount: number;
  unpaid_amount: number;
  rows: InvoiceRow[];
}

interface OverdueRow {
  site_name: string | null;
  vendor_name: string | null;
  contact: string | null;
  unpaid_count: number;
  unpaid_amount: number;
  oldest_issue: string | null;
  newest_issue: string | null;
  overdue_days: number;
}
interface OverdueResult {
  site_count: number;
  total_count: number;
  total_amount: number;
  rows: OverdueRow[];
}
interface OverdueDetailRow {
  id: number;
  issue_date: string | null;
  overdue_days: number;
  tax_div: string | null;
  category: string | null;
  summary: string | null;
  amount: number | null;
  deposit_raw: string | null;
  pay_method: string | null;
  ledger_no: string | null;
  remark: string | null;
}
const OVERDUE_DAYS_OPTS = [90, 180, 365] as const;

// 결제상태 코드 → 라벨·색상
const STATUS_META: Record<string, { label: string; cls: string }> = {
  "완": { label: "입금완료", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" },
  "미": { label: "미수",     cls: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300" },
  "취": { label: "취소",     cls: "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300" },
  "중": { label: "수금중",   cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300" },
  "대": { label: "대손",     cls: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300" },
  "실": { label: "실효",     cls: "bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300" },
};
const STATUS_CODES = ["완", "미", "취", "중", "대", "실"];

function statusBadge(code: string | null) {
  const m = code ? STATUS_META[code] : undefined;
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold whitespace-nowrap ${m?.cls ?? "bg-gray-100 text-gray-500"}`}>
      {m?.label ?? (code || "-")}
    </span>
  );
}
function fmtDate(d: string | null) { return d ? d.slice(2).replace(/-/g, ".") : "-"; }  // 2026-06-15 → 26.06.15

// 과세구분 T=TK(파랑) / D=DS(빨강)
function taxBadge(code: string | null) {
  if (code !== "T" && code !== "D") return <span className="text-gray-400">-</span>;
  const isTk = code === "T";
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${isTk
      ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
      : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"}`}>
      {isTk ? "TK" : "DS"}
    </span>
  );
}

// ── 엑셀 파싱 (import 스크립트와 동일 규칙) ──
function parseYmd(raw: unknown): string | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/(\d{2})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (!m) return null;
  const mm = Number(m[2]), dd = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${2000 + Number(m[1])}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}
function parseDeposit(raw: unknown): { date: string | null; bank: string | null } {
  if (!raw) return { date: null, bank: null };
  const s = String(raw).trim();
  const m = s.match(/\d{2}[.\-/]\d{1,2}[.\-/]\d{1,2}\s*(.*)$/);
  return { date: parseYmd(s), bank: m && m[1] ? m[1].trim() || null : null };
}
function parseAmount(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(String(raw).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
}
const TX = (v: unknown): string | null => { const s = (v ?? "").toString().trim(); return s === "" ? null : s; };

// 현재 분기 시작·종료일 (YYYY-MM-DD)
function currentQuarter(): { from: string; to: string } {
  const now = new Date();
  const y = now.getFullYear();
  const startMonth = Math.floor(now.getMonth() / 3) * 3;   // 0,3,6,9
  const pad = (n: number) => String(n).padStart(2, "0");
  const from = `${y}-${pad(startMonth + 1)}-01`;
  const lastDay = new Date(y, startMonth + 3, 0).getDate();
  const to = `${y}-${pad(startMonth + 3)}-${pad(lastDay)}`;
  return { from, to };
}

interface SiteOption { id: number; name: string; search_keywords?: string | null }

export default function SalesInvoicesClient() {
  const { user } = useAuth();
  const { viewMode } = useViewMode();
  const isMobile = viewMode === "mobile";
  const canUpload = !!user && (isAdmin(user) || hasMenuPermission(user, MENU_HREF, "update"));

  // 현장 목록 (자동완성용)
  const [sites, setSites] = useState<SiteOption[]>([]);
  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("managed_sites").select("id, name:site_name, search_keywords").order("site_name");
      setSites(((data ?? []) as SiteOption[]).filter(s => !!s.name));
    })();
  }, []);

  // 필터
  const [q, setQ] = useState("");
  const [category, setCategory] = useState<"" | "보수" | "부품">("부품");   // 기본: 부품교체
  const [taxDiv, setTaxDiv] = useState<"" | "T" | "D">("D");                // 기본: DS
  const [status, setStatus] = useState<string>("완");                       // 기본: 입금완료
  const [from, setFrom] = useState(() => currentQuarter().from);            // 기본: 해당 분기
  const [to, setTo] = useState(() => currentQuarter().to);
  const [page, setPage] = useState(0);
  const [sortKey, setSortKey] = useState<string>("issue_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [result, setResult] = useState<SearchResult>({ total_count: 0, total_amount: 0, unpaid_amount: 0, rows: [] });
  const [loading, setLoading] = useState(false);

  // 뷰 전환 + 장기미수 현장
  const [view, setView] = useState<"list" | "overdue">("list");
  const [overdueDays, setOverdueDays] = useState<number>(90);
  const [overdueQ, setOverdueQ] = useState("");
  const [overdueCategory, setOverdueCategory] = useState<"" | "보수" | "부품">("");
  const [overdueTaxDiv, setOverdueTaxDiv] = useState<"" | "T" | "D">("");
  const [overdue, setOverdue] = useState<OverdueResult>({ site_count: 0, total_count: 0, total_amount: 0, rows: [] });
  const [overdueLoading, setOverdueLoading] = useState(false);
  const [overdueSortKey, setOverdueSortKey] = useState<keyof OverdueRow>("overdue_days");
  const [overdueSortDir, setOverdueSortDir] = useState<"asc" | "desc">("desc");
  // 현장 행 펼침 + 상세 캐시
  const [expandedSite, setExpandedSite] = useState<string | null>(null);
  const [detailMap, setDetailMap] = useState<Record<string, OverdueDetailRow[]>>({});
  const [detailLoadingSite, setDetailLoadingSite] = useState<string | null>(null);

  // 현장 검색 드롭다운
  const [siteDropOpen, setSiteDropOpen] = useState(false);
  const [siteDropPos, setSiteDropPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const siteInputRef = useRef<HTMLInputElement>(null);
  const filteredSites = useMemo(() => {
    const lq = q.trim().toLowerCase();
    if (!lq) return [];
    return sites.filter(s => s.name.toLowerCase().includes(lq) || (s.search_keywords?.toLowerCase().includes(lq) ?? false)).slice(0, 15);
  }, [q, sites]);
  useEffect(() => {
    if (!siteDropOpen) { setSiteDropPos(null); return; }
    const update = () => {
      const el = siteInputRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setSiteDropPos({ top: r.bottom + 2, left: r.left, width: r.width });
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", update, true); window.removeEventListener("resize", update); };
  }, [siteDropOpen]);
  useEffect(() => {
    if (!siteDropOpen) return;
    function handler(e: MouseEvent) {
      const target = e.target as Node;
      if (!siteInputRef.current?.contains(target) && !document.getElementById("site-filter-drop")?.contains(target)) {
        setSiteDropOpen(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [siteDropOpen]);

  // 업로드 상태
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadMsg, setUploadMsg] = useState<{ type: "info" | "success" | "error"; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const hasQ = q.trim().length > 0;
      const { data, error } = await supabase.rpc("sales_invoices_search", {
        p_q: q.trim() || null,
        p_category: category || null,
        p_status: status || null,
        p_from: hasQ ? null : (from || null),
        p_to: hasQ ? null : (to || null),
        p_unpaid_only: false,
        p_limit: PAGE_SIZE,
        p_offset: page * PAGE_SIZE,
        p_tax_div: taxDiv || null,
        p_sort: sortKey,
        p_dir: sortDir,
      });
      if (error) throw error;
      setResult(data as SearchResult);
    } catch (e) {
      console.error("[sales-invoices] 조회 실패:", e);
      setResult({ total_count: 0, total_amount: 0, unpaid_amount: 0, rows: [] });
    } finally {
      setLoading(false);
    }
  }, [q, category, taxDiv, status, from, to, page, sortKey, sortDir]);

  // 필터·정렬 변경 시 1페이지로 리셋 후 조회 (검색어는 디바운스)
  useEffect(() => { setPage(0); }, [q, category, taxDiv, status, from, to, sortKey, sortDir]);
  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 250);
    return () => clearTimeout(t);
  }, [load]);
  useReloadOnActivate(load);

  const loadOverdue = useCallback(async () => {
    setOverdueLoading(true);
    try {
      const { data, error } = await supabase.rpc("sales_invoices_overdue_sites", {
        p_days: overdueDays,
        p_q: overdueQ.trim() || null,
        p_category: overdueCategory || null,
        p_tax_div: overdueTaxDiv || null,
      });
      if (error) throw error;
      setOverdue(data as OverdueResult);
    } catch (e) {
      console.error("[sales-invoices] 장기미수 조회 실패:", e);
      setOverdue({ site_count: 0, total_count: 0, total_amount: 0, rows: [] });
    } finally {
      setOverdueLoading(false);
    }
  }, [overdueDays, overdueQ, overdueCategory, overdueTaxDiv]);

  // 장기미수 탭 활성 시 + 기준 변경 시 조회 (검색어 디바운스). 필터 변경 시 펼침·캐시 초기화
  useEffect(() => {
    if (view !== "overdue") return;
    setExpandedSite(null); setDetailMap({});
    const t = setTimeout(() => { void loadOverdue(); }, 250);
    return () => clearTimeout(t);
  }, [view, loadOverdue]);

  async function toggleSite(site: string | null) {
    if (!site) return;
    if (expandedSite === site) { setExpandedSite(null); return; }
    setExpandedSite(site);
    if (detailMap[site]) return;   // 캐시 사용
    setDetailLoadingSite(site);
    try {
      const { data, error } = await supabase.rpc("sales_invoices_overdue_detail", {
        p_site: site, p_days: overdueDays,
        p_category: overdueCategory || null, p_tax_div: overdueTaxDiv || null,
      });
      if (error) throw error;
      setDetailMap(prev => ({ ...prev, [site]: (data as OverdueDetailRow[]) ?? [] }));
    } catch (e) {
      console.error("[sales-invoices] 장기미수 상세 실패:", e);
      setDetailMap(prev => ({ ...prev, [site]: [] }));
    } finally {
      setDetailLoadingSite(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(result.total_count / PAGE_SIZE));

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (!confirm(`"${file.name}" 의 데이터를 기존 발행내역에 추가합니다.\n기존 데이터는 그대로 보존됩니다. 진행할까요?`)) return;

    setUploading(true);
    setUploadMsg({ type: "info", text: "엑셀을 읽는 중..." });
    try {
      const XLSX = (await import("xlsx")).default;
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" });

      // 추가되는 행이 정렬에서 기존 데이터 뒤로 이어지도록 현재 최대 row_no 뒤부터 채움
      const { data: maxRow } = await supabase.from("sales_invoices")
        .select("row_no").order("row_no", { ascending: false }).limit(1).maybeSingle();
      let nextRowNo = ((maxRow?.row_no as number | null) ?? 0) + 1;

      const records: Record<string, unknown>[] = [];
      for (let i = 3; i < rows.length; i++) {
        const r = rows[i];
        if (!r) continue;
        if (!(TX(r[4]) || TX(r[6]) || TX(r[8]) || TX(r[5]))) continue;
        const dep = parseDeposit(r[9]);
        records.push({
          row_no: nextRowNo++,
          year_label: TX(r[0]), month_label: TX(r[1]),
          category: TX(r[2]), tax_div: TX(r[3]),
          issue_date: parseYmd(r[4]), issue_raw: TX(r[4]),
          summary: TX(r[5]), site_name: TX(r[6]), vendor_name: TX(r[7]),
          amount: parseAmount(r[8]),
          deposit_date: dep.date, deposit_raw: TX(r[9]), deposit_bank: dep.bank,
          pay_status: TX(r[10]), pay_method: TX(r[11]),
          remark: TX(r[12]), ledger_no: TX(r[13]), contact: TX(r[14]),
          etc: TX(r[15]), long_overdue: TX(r[16]),
        });
      }
      if (records.length === 0) { setUploadMsg({ type: "error", text: "유효한 데이터 행이 없습니다. 시트 형식을 확인하세요." }); setUploading(false); return; }

      setUploadMsg({ type: "info", text: `${records.length}건 파싱 완료. 추가 중...` });
      const BATCH = 500;
      for (let i = 0; i < records.length; i += BATCH) {
        const slice = records.slice(i, i + BATCH);
        const { error } = await supabase.from("sales_invoices").insert(slice);
        if (error) throw error;
        setUploadMsg({ type: "info", text: `추가 중... ${Math.min(i + BATCH, records.length)}/${records.length}` });
      }
      setUploadMsg({ type: "success", text: `업로드 완료: ${records.length}건이 추가되었습니다.` });
      setPage(0);
      await load();
    } catch (err) {
      console.error("[sales-invoices] 업로드 실패:", err);
      setUploadMsg({ type: "error", text: `업로드 실패: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setUploading(false);
    }
  }

  const inputCls = "px-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-400";
  const cardCls = "bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700";

  // 컬럼 정렬 클릭 — 같은 컬럼이면 방향 토글, 다른 컬럼이면 그 컬럼 기본 desc
  function clickSort(key: string) {
    if (sortKey === key) setSortDir(d => (d === "asc" ? "desc" : "asc"));
    else { setSortKey(key); setSortDir("desc"); }
  }
  // 정렬 가능한 헤더 (th 내용) — 라벨 + 방향 화살표
  const sortTh = (key: string, label: string, align: "left" | "center" | "right" = "left", extra = "") => (
    <th className={`px-3 py-2 text-${align} cursor-pointer select-none hover:text-indigo-600 dark:hover:text-indigo-300 ${extra}`}
        onClick={() => clickSort(key)}>
      <span className={`inline-flex items-center gap-0.5 ${align === "right" ? "flex-row-reverse" : ""}`}>
        {label}<span className="text-[9px] text-indigo-500">{sortKey === key ? (sortDir === "asc" ? "▲" : "▼") : "↕"}</span>
      </span>
    </th>
  );

  // 장기미수 현장 클라이언트 정렬
  function clickOverdueSort(key: keyof OverdueRow) {
    if (overdueSortKey === key) setOverdueSortDir(d => (d === "asc" ? "desc" : "asc"));
    else { setOverdueSortKey(key); setOverdueSortDir("desc"); }
  }
  const overdueSortTh = (key: keyof OverdueRow, label: string, align: "left" | "center" | "right" = "left", extra = "") => (
    <th className={`px-3 py-2 text-${align} cursor-pointer select-none hover:text-indigo-600 dark:hover:text-indigo-300 ${extra}`}
        onClick={() => clickOverdueSort(key)}>
      <span className={`inline-flex items-center gap-0.5 ${align === "right" ? "flex-row-reverse" : ""}`}>
        {label}<span className="text-[9px] text-indigo-500">{overdueSortKey === key ? (overdueSortDir === "asc" ? "▲" : "▼") : "↕"}</span>
      </span>
    </th>
  );
  const sortedOverdueRows = [...overdue.rows].sort((a, b) => {
    const av = a[overdueSortKey], bv = b[overdueSortKey];
    let cmp: number;
    if (typeof av === "number" && typeof bv === "number") cmp = av - bv;
    else cmp = String(av ?? "").localeCompare(String(bv ?? ""), "ko");
    return overdueSortDir === "asc" ? cmp : -cmp;
  });

  // 현장 미수 상세 (펼침 영역 공용)
  const renderOverdueDetail = (site: string) => {
    if (detailLoadingSite === site) return <div className="px-4 py-3 text-xs text-gray-400">상세 조회 중...</div>;
    const rows = detailMap[site] ?? [];
    if (rows.length === 0) return <div className="px-4 py-3 text-xs text-gray-400">상세 내역이 없습니다.</div>;
    return (
      <table className="w-full text-[11px]">
        <thead className="text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-600">
          <tr>
            <th className="px-2 py-1.5 text-center w-20">발행일</th>
            <th className="px-2 py-1.5 text-center w-16">경과</th>
            <th className="px-2 py-1.5 text-center w-12">TK/DS</th>
            <th className="px-2 py-1.5 text-left">적요</th>
            <th className="px-2 py-1.5 text-right w-24">금액</th>
            <th className="px-2 py-1.5 text-left w-24">원장번호</th>
            <th className="px-2 py-1.5 text-left">비고</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(d => (
            <tr key={d.id} className="border-b border-gray-100 dark:border-gray-700/60 last:border-0">
              <td className="px-2 py-1.5 text-center font-mono tabular-nums whitespace-nowrap text-gray-600 dark:text-gray-300">{fmtDate(d.issue_date)}</td>
              <td className="px-2 py-1.5 text-center tabular-nums text-red-600 dark:text-red-400">{fmtNum(d.overdue_days)}일</td>
              <td className="px-2 py-1.5 text-center">{taxBadge(d.tax_div)}</td>
              <td className="px-2 py-1.5 text-gray-700 dark:text-gray-200">{d.summary ?? "-"}</td>
              <td className="px-2 py-1.5 text-right font-semibold tabular-nums text-gray-900 dark:text-white whitespace-nowrap">{fmtNum(d.amount)}</td>
              <td className="px-2 py-1.5 font-mono text-gray-500 dark:text-gray-400 whitespace-nowrap">{d.ledger_no ?? "-"}</td>
              <td className="px-2 py-1.5 text-gray-500 dark:text-gray-400">{d.remark ?? "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  };

  return (
    <div className="h-full flex flex-col overflow-hidden bg-gray-50 dark:bg-gray-900">
      <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-6 py-4 flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">🧾 계산서 발행내역</h1>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5">매출 세금계산서 발행·입금·미수 현황을 조회합니다.</p>
        </div>
        {canUpload && (
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".xls,.xlsx" onChange={handleFile} className="hidden" />
            <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()}
              className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50">
              {uploading ? "업로드 중..." : "⬆ 엑셀 업로드"}
            </button>
          </div>
        )}
      </div>

      {/* 뷰 탭 */}
      <div className="px-6 pt-4 max-w-[1600px]">
        <div className="inline-flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
          {([["list", "발행내역"], ["overdue", "장기미수 현장"]] as const).map(([v, label]) => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={`px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${
                view === v ? "bg-white dark:bg-gray-800 text-indigo-600 dark:text-indigo-300 shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex flex-col gap-4 p-6 pt-4 max-w-[1600px] w-full">
        {uploadMsg && (
          <div className={`px-4 py-2.5 rounded-lg text-sm ${
            uploadMsg.type === "success" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
            : uploadMsg.type === "error" ? "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300"
            : "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300"}`}>
            {uploadMsg.text}
          </div>
        )}

        {view === "list" && (<>
        {/* 필터 */}
        <div className={`${cardCls} p-4 flex flex-wrap items-end gap-3`}>
          <div className="flex-1 min-w-[220px] relative">
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">검색 (현장·상호·적요·원장번호)</label>
            <div className="relative">
              <input
                ref={siteInputRef}
                type="text"
                value={q}
                onChange={e => { setQ(e.target.value); setSiteDropOpen(true); }}
                onFocus={() => { if (q.trim()) setSiteDropOpen(true); }}
                onKeyDown={e => {
                  if (e.key === "Escape") setSiteDropOpen(false);
                  if (e.key === "Enter" && filteredSites.length > 0 && siteDropOpen) {
                    setQ(filteredSites[0].name); setSiteDropOpen(false);
                  }
                }}
                placeholder="현장명·상호·적요·원장번호"
                autoComplete="off"
                className={inputCls + " w-full pr-7"}
              />
              {q && (
                <button type="button" onClick={() => { setQ(""); setSiteDropOpen(false); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-red-500 text-sm">×</button>
              )}
            </div>
            {siteDropOpen && siteDropPos && filteredSites.length > 0 && (
              <div id="site-filter-drop" style={{ position: "fixed", top: siteDropPos.top, left: siteDropPos.left, width: siteDropPos.width, zIndex: 9999 }}>
                <ul className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-xl overflow-y-auto max-h-60">
                  {filteredSites.map(s => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => { setQ(s.name); setSiteDropOpen(false); }}
                        className={`w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 dark:hover:bg-indigo-900/30 ${
                          s.name === q ? "font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-50/50 dark:bg-indigo-900/20" : "text-gray-800 dark:text-gray-200"
                        }`}
                      >
                        {s.name}
                        {s.search_keywords && (
                          <span className="ml-2 text-[10px] text-gray-400 dark:text-gray-500">{s.search_keywords}</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">TK/DS</label>
            <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
              {([["", "전체", "bg-gray-900 text-white"], ["D", "DS", "bg-red-500 text-white"], ["T", "TK", "bg-blue-600 text-white"]] as const).map(([v, label, activeCls]) => (
                <button key={v} type="button" onClick={() => setTaxDiv(v as "" | "T" | "D")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    taxDiv === v ? `${activeCls} shadow-sm` : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">구분</label>
            <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
              {([["", "전체"], ["보수", "보수료"], ["부품", "부품교체"]] as const).map(([v, label]) => (
                <button key={v} type="button" onClick={() => setCategory(v as "" | "보수" | "부품")}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    category === v ? "bg-indigo-600 text-white shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">결제상태</label>
            <select value={status} onChange={e => setStatus(e.target.value)} className={inputCls}>
              <option value="">전체</option>
              {STATUS_CODES.map(c => <option key={c} value={c}>{STATUS_META[c].label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
              발행일 (시작){q.trim() && <span className="ml-1 text-indigo-500 font-normal">검색 시 무시</span>}
            </label>
            <input type="date" value={from} onChange={e => setFrom(e.target.value)} disabled={!!q.trim()} className={inputCls + (q.trim() ? " opacity-40 cursor-not-allowed" : "")} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
              발행일 (종료){q.trim() && <span className="ml-1 text-indigo-500 font-normal">검색 시 무시</span>}
            </label>
            <input type="date" value={to} onChange={e => setTo(e.target.value)} disabled={!!q.trim()} className={inputCls + (q.trim() ? " opacity-40 cursor-not-allowed" : "")} />
          </div>
          {(q || category || taxDiv || status || from || to) && (
            <button type="button" onClick={() => { setQ(""); setCategory(""); setTaxDiv(""); setStatus(""); setFrom(""); setTo(""); }}
              className="px-3 py-2 text-xs rounded-lg border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">초기화</button>
          )}
        </div>

        {/* 요약 */}
        <div className="grid grid-cols-3 gap-3">
          <div className={`${cardCls} px-4 py-3`}>
            <div className="text-xs text-gray-500 dark:text-gray-400">건수</div>
            <div className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">{fmtNum(result.total_count)}건</div>
          </div>
          <div className={`${cardCls} px-4 py-3`}>
            <div className="text-xs text-gray-500 dark:text-gray-400">청구금액 합계</div>
            <div className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">{fmtNum(result.total_amount)}원</div>
          </div>
          <div className={`${cardCls} px-4 py-3`}>
            <div className="text-xs text-gray-500 dark:text-gray-400">미수 합계</div>
            <div className="text-lg font-bold text-red-600 dark:text-red-400 tabular-nums">{fmtNum(result.unpaid_amount)}원</div>
          </div>
        </div>

        {/* 목록 */}
        <div className={`${cardCls} flex-1 min-h-0 flex flex-col overflow-hidden`}>
          {isMobile && (
            <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 dark:border-gray-700">
              <span className="text-[11px] text-gray-500 dark:text-gray-400">정렬</span>
              <select value={sortKey} onChange={e => setSortKey(e.target.value)} className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100">
                <option value="issue_date">발행일</option>
                <option value="amount">청구금액</option>
                <option value="deposit_date">입금일</option>
                <option value="pay_status">결제상태</option>
                <option value="site_name">현장명</option>
                <option value="vendor_name">상호</option>
              </select>
              <button type="button" onClick={() => setSortDir(d => d === "asc" ? "desc" : "asc")}
                className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300">
                {sortDir === "asc" ? "오름차순 ▲" : "내림차순 ▼"}
              </button>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-auto">
          {isMobile ? (
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {result.rows.map(r => (
                <div key={r.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-gray-500 dark:text-gray-400">{fmtDate(r.issue_date)}</span>
                    <div className="flex items-center gap-1.5">
                      {taxBadge(r.tax_div)}
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">{r.category === "부품" ? "부품교체" : r.category === "보수" ? "보수료" : (r.category ?? "-")}</span>
                      {statusBadge(r.pay_status)}
                    </div>
                  </div>
                  <div className="font-medium text-gray-800 dark:text-gray-100">{r.site_name ?? "-"}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">{r.summary ?? "-"}</div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-gray-600 dark:text-gray-300">{r.vendor_name ?? "-"}</span>
                    <span className="font-bold tabular-nums text-gray-900 dark:text-white">{fmtNum(r.amount)}원</span>
                  </div>
                  <div className="text-[11px] text-gray-400 dark:text-gray-500">입금 {fmtDate(r.deposit_date)}{r.deposit_bank ? ` · ${r.deposit_bank}` : ""}{r.pay_method ? ` · ${r.pay_method}` : ""}</div>
                </div>
              ))}
              {result.rows.length === 0 && !loading && <div className="p-8 text-center text-sm text-gray-400">결과가 없습니다.</div>}
            </div>
          ) : (
              <table className="w-full text-xs">
                <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-600 text-[11px] font-bold text-gray-600 dark:text-gray-300">
                  <tr>
                    {sortTh("issue_date", "발행일", "center", "w-24")}
                    {sortTh("tax_div", "TK/DS", "center", "w-16")}
                    {sortTh("category", "구분", "center", "w-20")}
                    {sortTh("site_name", "현장명", "left")}
                    {sortTh("vendor_name", "상호", "left")}
                    <th className="px-3 py-2 text-left">적요</th>
                    {sortTh("amount", "청구금액", "right", "w-28")}
                    {sortTh("deposit_date", "입금일", "center", "w-24")}
                    {sortTh("pay_status", "결제상태", "center", "w-20")}
                    <th className="px-3 py-2 text-center w-20">결제방식</th>
                    <th className="px-3 py-2 text-left w-24">원장번호</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map(r => (
                    <tr key={r.id} className="border-b border-gray-100 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800/50">
                      <td className="px-3 py-2 text-center font-mono tabular-nums whitespace-nowrap text-gray-600 dark:text-gray-300">{fmtDate(r.issue_date)}</td>
                      <td className="px-3 py-2 text-center">{taxBadge(r.tax_div)}</td>
                      <td className="px-3 py-2 text-center">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 whitespace-nowrap">{r.category === "부품" ? "부품교체" : r.category === "보수" ? "보수료" : (r.category ?? "-")}</span>
                      </td>
                      <td className="px-3 py-2 text-gray-800 dark:text-gray-100 max-w-[200px] truncate" title={r.site_name ?? ""}>{r.site_name ?? "-"}</td>
                      <td className="px-3 py-2 text-gray-600 dark:text-gray-300 max-w-[180px] truncate" title={r.vendor_name ?? ""}>{r.vendor_name ?? "-"}</td>
                      <td className="px-3 py-2 text-gray-600 dark:text-gray-300 max-w-[260px] truncate" title={r.summary ?? ""}>{r.summary ?? "-"}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums text-gray-900 dark:text-white whitespace-nowrap">{fmtNum(r.amount)}</td>
                      <td className="px-3 py-2 text-center font-mono tabular-nums whitespace-nowrap text-gray-600 dark:text-gray-300">{fmtDate(r.deposit_date)}</td>
                      <td className="px-3 py-2 text-center">{statusBadge(r.pay_status)}</td>
                      <td className="px-3 py-2 text-center text-gray-500 dark:text-gray-400 whitespace-nowrap">{r.pay_method ?? "-"}</td>
                      <td className="px-3 py-2 text-gray-500 dark:text-gray-400 font-mono whitespace-nowrap">{r.ledger_no ?? "-"}</td>
                    </tr>
                  ))}
                  {result.rows.length === 0 && !loading && (
                    <tr><td colSpan={11} className="px-3 py-8 text-center text-sm text-gray-400">결과가 없습니다.</td></tr>
                  )}
                </tbody>
              </table>
          )}
          </div>

          {/* 페이지네이션 */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 dark:border-gray-700">
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {loading ? "조회 중..." : `${fmtNum(result.total_count)}건 중 ${result.total_count === 0 ? 0 : page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, result.total_count)}`}
            </span>
            <div className="flex items-center gap-1.5">
              <button type="button" disabled={page === 0} onClick={() => setPage(0)}
                className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700">«</button>
              <button type="button" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))}
                className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700">‹ 이전</button>
              <span className="text-xs text-gray-600 dark:text-gray-300 px-2 tabular-nums">{page + 1} / {totalPages}</span>
              <button type="button" disabled={page + 1 >= totalPages} onClick={() => setPage(p => p + 1)}
                className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700">다음 ›</button>
              <button type="button" disabled={page + 1 >= totalPages} onClick={() => setPage(totalPages - 1)}
                className="px-2 py-1 text-xs rounded border border-gray-300 dark:border-gray-600 disabled:opacity-40 hover:bg-gray-100 dark:hover:bg-gray-700">»</button>
            </div>
          </div>
        </div>
        </>)}

        {view === "overdue" && (<>
          {/* 장기미수 필터 */}
          <div className={`${cardCls} p-4 flex flex-wrap items-end gap-3`}>
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">현장·상호 검색</label>
              <input type="text" value={overdueQ} onChange={e => setOverdueQ(e.target.value)} placeholder="검색어 입력" className={inputCls + " w-full"} />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">TK/DS</label>
              <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
                {([["", "전체", "bg-gray-900 text-white"], ["D", "DS", "bg-red-500 text-white"], ["T", "TK", "bg-blue-600 text-white"]] as const).map(([v, label, activeCls]) => (
                  <button key={v} type="button" onClick={() => setOverdueTaxDiv(v as "" | "T" | "D")}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      overdueTaxDiv === v ? `${activeCls} shadow-sm` : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">구분</label>
              <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
                {([["", "전체"], ["보수", "보수료"], ["부품", "부품교체"]] as const).map(([v, label]) => (
                  <button key={v} type="button" onClick={() => setOverdueCategory(v as "" | "보수" | "부품")}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      overdueCategory === v ? "bg-indigo-600 text-white shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">장기미수 기준 (발행경과)</label>
              <div className="flex gap-0.5 bg-gray-100 dark:bg-gray-700 p-0.5 rounded-lg">
                {OVERDUE_DAYS_OPTS.map(d => (
                  <button key={d} type="button" onClick={() => setOverdueDays(d)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                      overdueDays === d ? "bg-red-500 text-white shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"}`}>
                    {d}일 초과
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 ml-auto">미수(미) + 발행 후 {overdueDays}일 초과 건을 현장별로 집계</p>
          </div>

          {/* 요약 */}
          <div className="grid grid-cols-3 gap-3">
            <div className={`${cardCls} px-4 py-3`}>
              <div className="text-xs text-gray-500 dark:text-gray-400">장기미수 현장수</div>
              <div className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">{fmtNum(overdue.site_count)}곳</div>
            </div>
            <div className={`${cardCls} px-4 py-3`}>
              <div className="text-xs text-gray-500 dark:text-gray-400">미수 건수</div>
              <div className="text-lg font-bold text-gray-900 dark:text-white tabular-nums">{fmtNum(overdue.total_count)}건</div>
            </div>
            <div className={`${cardCls} px-4 py-3`}>
              <div className="text-xs text-gray-500 dark:text-gray-400">미수 합계</div>
              <div className="text-lg font-bold text-red-600 dark:text-red-400 tabular-nums">{fmtNum(overdue.total_amount)}원</div>
            </div>
          </div>

          {/* 현장 목록 */}
          <div className={`${cardCls} flex-1 min-h-0 flex flex-col overflow-hidden`}>
            {isMobile && (
              <div className="flex items-center gap-2 px-3 py-2 border-b border-gray-100 dark:border-gray-700">
                <span className="text-[11px] text-gray-500 dark:text-gray-400">정렬</span>
                <select value={overdueSortKey} onChange={e => setOverdueSortKey(e.target.value as keyof OverdueRow)} className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100">
                  <option value="overdue_days">경과일</option>
                  <option value="unpaid_amount">미수합계</option>
                  <option value="unpaid_count">미수건</option>
                  <option value="oldest_issue">최초 발행일</option>
                  <option value="site_name">현장명</option>
                  <option value="vendor_name">거래처</option>
                </select>
                <button type="button" onClick={() => setOverdueSortDir(d => d === "asc" ? "desc" : "asc")}
                  className="text-xs px-2 py-1 rounded border border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-300">
                  {overdueSortDir === "asc" ? "오름차순 ▲" : "내림차순 ▼"}
                </button>
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-auto">
            {isMobile ? (
              <div className="divide-y divide-gray-100 dark:divide-gray-700">
                {sortedOverdueRows.map((r, i) => {
                  const open = expandedSite === r.site_name;
                  return (
                  <div key={i} className="p-3 space-y-1">
                    <div onClick={() => toggleSite(r.site_name)} className="space-y-1 cursor-pointer">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-gray-800 dark:text-gray-100"><span className="text-gray-400 mr-1">{open ? "▾" : "▸"}</span>{r.site_name ?? "-"}</span>
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 whitespace-nowrap">경과 {fmtNum(r.overdue_days)}일</span>
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">{r.vendor_name ?? "-"}{r.contact ? ` · ☎ ${r.contact}` : ""}</div>
                      <div className="flex items-center justify-between text-sm">
                        <span className="text-gray-600 dark:text-gray-300"><span className="text-indigo-600 dark:text-indigo-300 font-semibold underline underline-offset-2">{r.unpaid_count}건</span> · 최초 {fmtDate(r.oldest_issue)}</span>
                        <span className="font-bold tabular-nums text-red-600 dark:text-red-400">{fmtNum(r.unpaid_amount)}원</span>
                      </div>
                    </div>
                    {open && r.site_name && (
                      <div className="mt-2 rounded-lg border border-gray-200 dark:border-gray-600 overflow-x-auto">
                        {renderOverdueDetail(r.site_name)}
                      </div>
                    )}
                  </div>
                  );
                })}
                {overdue.rows.length === 0 && !overdueLoading && <div className="p-8 text-center text-sm text-gray-400">해당 기준의 장기미수 현장이 없습니다.</div>}
              </div>
            ) : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 z-10 bg-gray-50 dark:bg-gray-700 border-b border-gray-200 dark:border-gray-600 text-[11px] font-bold text-gray-600 dark:text-gray-300">
                    <tr>
                      {overdueSortTh("site_name", "현장명", "left")}
                      {overdueSortTh("vendor_name", "거래처(상호)", "left")}
                      {overdueSortTh("unpaid_count", "미수건", "center", "w-20")}
                      {overdueSortTh("unpaid_amount", "미수합계", "right", "w-28")}
                      {overdueSortTh("oldest_issue", "최초 발행일", "center", "w-24")}
                      {overdueSortTh("overdue_days", "경과일", "center", "w-24")}
                      <th className="px-3 py-2 text-left w-32">연락처</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedOverdueRows.map((r, i) => {
                      const open = expandedSite === r.site_name;
                      return (
                      <React.Fragment key={i}>
                      <tr onClick={() => toggleSite(r.site_name)}
                        className={`border-b border-gray-100 dark:border-gray-700 cursor-pointer ${open ? "bg-indigo-50/50 dark:bg-indigo-900/20" : "hover:bg-gray-50 dark:hover:bg-gray-800/50"}`}>
                        <td className="px-3 py-2 font-medium text-gray-800 dark:text-gray-100 max-w-[220px] truncate" title={r.site_name ?? ""}>
                          <span className="text-gray-400 mr-1">{open ? "▾" : "▸"}</span>{r.site_name ?? "-"}
                        </td>
                        <td className="px-3 py-2 text-gray-600 dark:text-gray-300 max-w-[200px] truncate" title={r.vendor_name ?? ""}>{r.vendor_name ?? "-"}</td>
                        <td className="px-3 py-2 text-center tabular-nums">
                          <span className="text-indigo-600 dark:text-indigo-300 font-semibold underline underline-offset-2">{r.unpaid_count}건</span>
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular-nums text-red-600 dark:text-red-400 whitespace-nowrap">{fmtNum(r.unpaid_amount)}</td>
                        <td className="px-3 py-2 text-center font-mono tabular-nums whitespace-nowrap text-gray-600 dark:text-gray-300">{fmtDate(r.oldest_issue)}</td>
                        <td className="px-3 py-2 text-center">
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 tabular-nums whitespace-nowrap">{fmtNum(r.overdue_days)}일</span>
                        </td>
                        <td className="px-3 py-2 text-gray-500 dark:text-gray-400 whitespace-nowrap">{r.contact ?? "-"}</td>
                      </tr>
                      {open && r.site_name && (
                        <tr className="bg-gray-50/60 dark:bg-gray-900/30">
                          <td colSpan={7} className="px-3 py-2">
                            <div className="rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 overflow-hidden">
                              {renderOverdueDetail(r.site_name)}
                            </div>
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                      );
                    })}
                    {overdue.rows.length === 0 && !overdueLoading && (
                      <tr><td colSpan={7} className="px-3 py-8 text-center text-sm text-gray-400">해당 기준의 장기미수 현장이 없습니다.</td></tr>
                    )}
                  </tbody>
                </table>
            )}
            </div>
            <div className="px-4 py-3 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-500 dark:text-gray-400">
              {overdueLoading ? "조회 중..." : `장기미수 현장 ${fmtNum(overdue.site_count)}곳`}
            </div>
          </div>
        </>)}
      </div>
    </div>
  );
}
