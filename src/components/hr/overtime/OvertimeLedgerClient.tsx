"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useReloadOnActivate, useTabIsActive } from "@/context/TabActivationContext";
import { useAuth, isAdmin, hasMenuPermission } from "@/context/AuthContext";
import { useViewMode } from "@/context/ViewModeContext";
import { supabase } from "@/lib/supabase";
import { useSiteKeywordMap } from "@/lib/useSiteKeywordMap";
import SiteAutocompleteInput from "@/components/common/SiteAutocompleteInput";
import { calcOvertimeResult, detectHoliday, dayOfWeekKr, OvertimeResult } from "./overtimeCalc";
import { notifyOvertimeApprovalRequest, notifyOvertimeApproved, notifyOvertimeRejected } from "./overtimeNotify";

export const OT_LEDGER_MENU_HREF = "/hr/overtime-ledger";
const WORK_REASONS = ["점검", "야간점검", "공사", "수리·부품교체", "상주", "조출", "기타"] as const;

interface Account {
  id: number;
  username: string;
  dept: string | null;
  team: string | null;
  status: string | null;
  signature_url: string | null;
}
interface PrintLog { id: number; doc_type: string; doc_id: number; printed_by: number | null; printed_at: string; }

interface OvertimeReport {
  id: number; report_no: string; author_id: number; site_name: string;
  work_instructor: string | null; work_instructor_id: number | null;
  work_reasons: string[]; work_reason_etc: string | null; work_elevator: string | null;
  start_at: string; end_at: string; is_holiday: boolean; holiday_type: string | null;
  work_hours: number | null; holiday_hours: number | null; overtime_hours: number | null;
  workers: string[]; worker_notes: string[]; worker_holiday_types: string[]; work_content: string | null; work_result: string | null; note: string | null;
  approver_id: number | null; approval_status: string; approver_signature: string | null;
  submitted_at: string | null; approved_at: string | null; rejected_at: string | null; reject_reason: string | null;
  created_at: string; updated_at: string;
}

interface FormState {
  site_name: string; work_instructor: string; work_instructor_id: number | null;
  work_reasons: string[]; work_reason_etc: string; work_elevator: string;
  s_yr: string; s_mo: string; s_dy: string; s_hr: string; s_mi: string;
  e_yr: string; e_mo: string; e_dy: string; e_hr: string; e_mi: string;
  is_holiday: boolean; holiday_type: string;
  workers: string[]; worker_notes: string[]; worker_holiday_types: string[]; work_content: string; work_result: string; note: string;
  approver_id: number | null;
  work_hours: number | null; holiday_hours: number | null; overtime_hours: number | null;
  written_at: string;
  author_id: number | null;
}

// ── 유틸 함수들 ──────────────────────────────────────────────

function parseDT(val: string) {
  if (!val) return { yr: "", mo: "", dy: "", hr: "", mi: "" };
  const d = new Date(val);
  if (isNaN(d.getTime())) return { yr: "", mo: "", dy: "", hr: "", mi: "" };
  return {
    yr: String(d.getFullYear()).slice(2),
    mo: String(d.getMonth() + 1).padStart(2, "0"),
    dy: String(d.getDate()).padStart(2, "0"),
    hr: String(d.getHours()).padStart(2, "0"),
    mi: String(d.getMinutes()).padStart(2, "0"),
  };
}

function buildDT(yr: string, mo: string, dy: string, hr: string, mi: string): string {
  if (!yr || !mo || !dy || !hr || !mi) return "";
  const s = `20${yr.padStart(2, "0")}-${mo.padStart(2, "0")}-${dy.padStart(2, "0")}T${hr.padStart(2, "0")}:${mi.padStart(2, "0")}`;
  return isNaN(new Date(s).getTime()) ? "" : s;
}

function makeEmptyForm(): FormState {
  const n = new Date();
  return {
    site_name: "", work_instructor: "", work_instructor_id: null,
    work_reasons: [], work_reason_etc: "", work_elevator: "",
    s_yr: String(n.getFullYear()).slice(2), s_mo: String(n.getMonth() + 1).padStart(2, "0"), s_dy: String(n.getDate()).padStart(2, "0"), s_hr: "", s_mi: "",
    e_yr: String(n.getFullYear()).slice(2), e_mo: String(n.getMonth() + 1).padStart(2, "0"), e_dy: String(n.getDate()).padStart(2, "0"), e_hr: "", e_mi: "",
    is_holiday: false, holiday_type: "",
    workers: Array(10).fill(""), worker_notes: Array(10).fill(""), worker_holiday_types: Array(10).fill(""), work_content: "", work_result: "", note: "",
    approver_id: null, work_hours: null, holiday_hours: null, overtime_hours: null,
    written_at: new Date().toISOString(),
    author_id: null,
  };
}

function reportToForm(r: OvertimeReport): FormState {
  const sp = parseDT(r.start_at ?? "");
  const ep = parseDT(r.end_at ?? "");
  const ws = [...r.workers];
  const targetLen = Math.max(10, Math.ceil(ws.length / 10) * 10);
  while (ws.length < targetLen) ws.push("");
  return {
    site_name: r.site_name, work_instructor: r.work_instructor ?? "", work_instructor_id: r.work_instructor_id,
    work_reasons: r.work_reasons, work_reason_etc: r.work_reason_etc ?? "", work_elevator: r.work_elevator ?? "",
    s_yr: sp.yr, s_mo: sp.mo, s_dy: sp.dy, s_hr: sp.hr, s_mi: sp.mi,
    e_yr: ep.yr, e_mo: ep.mo, e_dy: ep.dy, e_hr: ep.hr, e_mi: ep.mi,
    is_holiday: r.is_holiday, holiday_type: r.holiday_type ?? "",
    workers: ws,
    worker_notes: (() => { const ns = [...(r.worker_notes ?? [])]; while (ns.length < targetLen) ns.push(""); return ns; })(),
    worker_holiday_types: (() => { const h = [...(r.worker_holiday_types ?? [])]; while (h.length < targetLen) h.push(""); return h; })(),
    work_content: r.work_content ?? "", work_result: r.work_result ?? "", note: r.note ?? "",
    approver_id: r.approver_id, work_hours: r.work_hours, holiday_hours: r.holiday_hours, overtime_hours: r.overtime_hours,
    written_at: r.created_at,
    author_id: r.author_id,
  };
}

/** UTC ISO 문자열을 datetime-local input용 로컬 시간 문자열로 변환 */
function toLocalDTInput(utcIso: string): string {
  const d = new Date(utcIso);
  if (isNaN(d.getTime())) return "";
  const yr = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const dy = String(d.getDate()).padStart(2, "0");
  const hr = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yr}-${mo}-${dy}T${hr}:${mi}`;
}

// ── 작업자 검색 인풋 ──────────────────────────────────────────────
function WorkerSearchInput({ value, onChange, accounts, placeholder, cellStyle }: {
  value: string;
  onChange: (v: string) => void;
  accounts: Account[];
  placeholder?: string;
  cellStyle?: React.CSSProperties;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const [dropRect, setDropRect] = useState<{ top: number; left: number } | null>(null);

  const suggestions = useMemo(() => {
    const q = value.trim();
    const list = q
      ? accounts.filter(a => a.username.includes(q) || (a.dept ?? "").includes(q))
      : accounts;
    return list.slice(0, 10);
  }, [value, accounts]);

  function updatePos() {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect();
      setDropRect({ top: r.bottom + 2, left: r.left });
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && suggestions.length === 1) {
      e.preventDefault();
      onChange(suggestions[0].username);
      setOpen(false);
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={() => { updatePos(); setOpen(true); }}
        onBlur={() => setTimeout(() => {
          setOpen(false);
          const q = value.trim();
          if (!q) return;
          if (!accounts.some(a => a.username === q)) {
            const hasSuggestions = accounts.some(
              a => a.username.includes(q) || (a.dept ?? "").includes(q)
            );
            if (!hasSuggestions) alert(`'${q}'에 대한 검색 결과가 없습니다.`);
            onChange("");
          }
        }, 150)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        style={cellStyle}
      />
      {open && dropRect && typeof document !== "undefined" && createPortal(
        <div style={{
          position: "fixed",
          top: dropRect.top,
          left: dropRect.left,
          minWidth: 160,
          zIndex: 9999,
          background: "white",
          color: "#111",
          border: "1px solid #bbb",
          borderRadius: 4,
          boxShadow: "0 6px 18px rgba(0,0,0,0.15)",
          maxHeight: 220,
          overflowY: "auto",
          fontSize: "9pt",
          fontFamily: "'Malgun Gothic','맑은 고딕',sans-serif",
        }}>
          {suggestions.length === 0 ? (
            <div style={{ padding: "6px 10px", color: "#999" }}>검색 결과 없음</div>
          ) : suggestions.map(a => (
            <div key={a.id}
              onMouseDown={e => { e.preventDefault(); onChange(a.username); setOpen(false); }}
              style={{ padding: "5px 10px", cursor: "pointer", borderBottom: "1px solid #f0f0f0" }}
              onMouseEnter={e => (e.currentTarget.style.background = "#eff6ff")}
              onMouseLeave={e => (e.currentTarget.style.background = "")}>
              {a.username}
              {a.dept ? <span style={{ color: "#888", marginLeft: 4 }}>({a.dept})</span> : null}
            </div>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

/** 계정 검색 입력 — 승인자·작업지시자 공용.
 *  allowFreeText=true 이면 목록에 없는 이름도 허용(작업지시자).
 *  false 이면 blur 시 미매칭 입력을 마지막 유효값으로 되돌림(승인자). */
function AccountSearchInput({ accountId, freeText = "", onSelect, accounts, placeholder, style, className, allowFreeText = false }: {
  accountId: number | null;
  freeText?: string;
  onSelect: (id: number | null, name: string) => void;
  accounts: Account[];
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
  allowFreeText?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [dropRect, setDropRect] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (accountId) {
      const acc = accounts.find(a => a.id === accountId);
      setText(acc?.username ?? "");
    } else {
      setText(freeText);
    }
  }, [accountId, freeText, accounts]);

  const suggestions = useMemo(() => {
    const q = text.trim();
    if (!q) return accounts.slice(0, 15);
    return accounts.filter(a => a.username.includes(q) || (a.dept ?? "").includes(q)).slice(0, 15);
  }, [text, accounts]);

  function pick(a: Account) {
    onSelect(a.id, a.username);
    setText(a.username);
    setOpen(false);
  }

  function updatePos() {
    if (inputRef.current) {
      const r = inputRef.current.getBoundingClientRect();
      setDropRect({ top: r.bottom + 2, left: r.left });
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLInputElement>) {
    setText(e.target.value);
    if (!e.target.value.trim()) onSelect(null, "");
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && suggestions.length === 1) {
      e.preventDefault(); pick(suggestions[0]);
    }
    if (e.key === "Escape") setOpen(false);
  }

  function handleBlur() {
    setTimeout(() => {
      const q = text.trim();
      if (!q) { onSelect(null, ""); setOpen(false); return; }
      const exact = accounts.find(a => a.username === q);
      if (exact) { onSelect(exact.id, exact.username); }
      else if (allowFreeText) { onSelect(null, q); }
      else {
        const prev = accountId ? (accounts.find(a => a.id === accountId)?.username ?? "") : "";
        setText(prev);
        if (!prev) onSelect(null, "");
      }
      setOpen(false);
    }, 150);
  }

  return (
    <>
      <input ref={inputRef} value={text}
        onChange={handleChange}
        onFocus={() => { updatePos(); setOpen(true); }}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        style={style} className={className}
      />
      {open && dropRect && typeof document !== "undefined" && createPortal(
        <div style={{
          position: "fixed", top: dropRect.top, left: dropRect.left,
          minWidth: 200, zIndex: 9999,
          background: "white", color: "#111", border: "1px solid #bbb",
          borderRadius: 4, boxShadow: "0 6px 18px rgba(0,0,0,0.15)",
          maxHeight: 220, overflowY: "auto",
          fontSize: "9pt", fontFamily: "'Malgun Gothic','맑은 고딕',sans-serif",
        }}>
          {suggestions.length === 0
            ? <div style={{ padding: "6px 10px", color: "#999" }}>검색 결과 없음</div>
            : suggestions.map(a => (
              <div key={a.id}
                onMouseDown={e => { e.preventDefault(); pick(a); }}
                style={{ padding: "5px 10px", cursor: "pointer", borderBottom: "1px solid #f0f0f0" }}
                onMouseEnter={e => (e.currentTarget.style.background = "#eff6ff")}
                onMouseLeave={e => (e.currentTarget.style.background = "")}>
                {a.username}
                {a.dept ? <span style={{ color: "#888", marginLeft: 4 }}>({a.dept})</span> : null}
              </div>
            ))}
        </div>,
        document.body
      )}
    </>
  );
}

function StatusBadge({ status }: { status: string }) {
  const m: Record<string, [string, string]> = {
    draft: ["작성중", "bg-gray-100 text-gray-600"], pending: ["승인 요청", "bg-blue-100 text-blue-700"],
    approved: ["승인완료", "bg-green-100 text-green-700"], rejected: ["반려", "bg-red-100 text-red-600"],
  };
  const [label, cls] = m[status] ?? [status, "bg-gray-100 text-gray-500"];
  return <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${cls}`}>{label}</span>;
}

// ── 공통 인라인 입력 스타일 ──
const iCell: React.CSSProperties = { width: "100%", border: "none", background: "transparent", fontSize: "10pt", color: "inherit", padding: "1mm 2mm", outline: "none", fontFamily: "inherit" };
const iTArea: React.CSSProperties = { ...iCell, resize: "none", display: "block" };
const iPart: React.CSSProperties = { border: "none", borderBottom: "1px solid #444", background: "transparent", fontSize: "10pt", textAlign: "center", outline: "none", fontFamily: "inherit" };
const bdr = "1px solid #444";

// 상태 탭 타입
type StatusFilter = "all" | "draft" | "pending" | "approved" | "rejected";
type SortKey = "report_no" | "site_name" | "start_at" | "work_hours" | "overtime_hours" | "approval_status" | "author";
type SortDir = "asc" | "desc";

export default function OvertimeLedgerClient() {
  const { user } = useAuth();
  const siteKeywordMap = useSiteKeywordMap();
  const canCreate = user ? (isAdmin(user) || hasMenuPermission(user, OT_LEDGER_MENU_HREF, "create")) : false;
  const isManager = user ? (isAdmin(user) || hasMenuPermission(user, OT_LEDGER_MENU_HREF, "update")) : false;

  // ── 목록 상태 ──
  const [reports, setReports] = useState<OvertimeReport[]>([]);
  const [printLogs, setPrintLogs] = useState<PrintLog[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);

  // ── 필터 ──
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("start_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const pendingAutoFiltered = useRef(false);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(), f = new Date(d); f.setMonth(f.getMonth() - 1);
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
  });
  const [dateTo, setDateTo] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [appliedFrom, setAppliedFrom] = useState(() => {
    const d = new Date(), f = new Date(d); f.setMonth(f.getMonth() - 1);
    return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(f.getDate()).padStart(2, "0")}`;
  });
  const [appliedTo, setAppliedTo] = useState(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [listQuery, setListQuery] = useState("");
  const [dateMode, setDateMode]   = useState<"created" | "start">("created");
  const [pageSize, setPageSize]   = useState(15);
  const [page, setPage]           = useState(1);

  // ── 폼 상태 ──
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm] = useState<FormState>(makeEmptyForm());
  const [otResult, setOtResult] = useState<OvertimeResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [printPending, setPrintPending] = useState(false);

  // ── 모달 ──
  const [signModal, setSignModal] = useState<OvertimeReport | null>(null);
  const [rejectModal, setRejectModal] = useState<{ id: number; reportNo: string } | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const signCanvasRef = useRef<HTMLCanvasElement>(null);
  const signIsDrawing = useRef(false);

  // ── 반응형: 전역 ViewMode 사용 ──
  const { viewMode } = useViewMode();
  const isMobile = viewMode === "mobile";
  const [mobileStep, setMobileStep] = useState(0);

  // ── 데이터 로드 ──
  const load = useCallback(async () => {
    if (!user) return;
    let loaded: OvertimeReport[] = [];
    if (isManager) {
      // 관리자: 전체 조회 (모든 상태)
      const all: OvertimeReport[] = [];
      for (let off = 0; ; off += 500) {
        const { data } = await supabase
          .from("overtime_reports")
          .select("*")
          .order("created_at", { ascending: false })
          .range(off, off + 499);
        const batch = (data as OvertimeReport[] | null) ?? [];
        all.push(...batch);
        if (batch.length < 500) break;
      }
      setReports(all);
      loaded = all;
    } else {
      // 일반 사용자: 작성자이거나 승인자인 레코드 (두 쿼리 병렬 → merge+dedupe)
      const [{ data: asAuthor }, { data: asApprover }] = await Promise.all([
        supabase.from("overtime_reports").select("*")
          .eq("author_id", user.id)
          .order("created_at", { ascending: false }),
        supabase.from("overtime_reports").select("*")
          .eq("approver_id", user.id)
          .order("created_at", { ascending: false }),
      ]);
      const merged = [...(asAuthor ?? []), ...(asApprover ?? [])];
      const seen = new Set<number>();
      const unique = (merged as OvertimeReport[])
        .filter(r => { if (seen.has(r.id)) return false; seen.add(r.id); return true; })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setReports(unique);
      loaded = unique;
    }
    const ids = loaded.map(r => r.id);
    if (ids.length > 0) {
      const { data: logs } = await supabase.from("print_logs")
        .select("id,doc_type,doc_id,printed_by,printed_at")
        .eq("doc_type", "overtime")
        .in("doc_id", ids)
        .order("printed_at", { ascending: false });
      setPrintLogs((logs as PrintLog[] | null) ?? []);
    } else { setPrintLogs([]); }
  }, [user, isManager]);

  useEffect(() => {
    supabase.from("accounts").select("id,username,dept,team,status,signature_url").order("username")
      .then(({ data }) => setAccounts((data as Account[] | null) ?? []));
  }, []);

  useEffect(() => { load(); }, [load]);
  useReloadOnActivate(load);

  // 순수 승인자(관리자 아님)로 첫 진입 시 승인 대기 탭 자동 선택
  useEffect(() => {
    if (pendingAutoFiltered.current || isManager || reports.length === 0 || !user) return;
    if (reports.some(r => r.approver_id === user.id && r.approval_status === "pending")) {
      setStatusFilter("pending");
    }
    pendingAutoFiltered.current = true;
  }, [reports, isManager, user]);

  // 탭이 비활성화될 때 서명/반려 모달 닫기
  const isTabActive = useTabIsActive();
  useEffect(() => {
    if (!isTabActive) { setSignModal(null); setRejectModal(null); }
  }, [isTabActive]);

  // ── 폼 헬퍼 ──
  const f = form;
  const sf = (p: Partial<FormState>) => setForm(prev => ({ ...prev, ...p }));

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortKey(key); setSortDir("asc"); }
    setPage(1);
  }

  const startDT = buildDT(f.s_yr, f.s_mo, f.s_dy, f.s_hr, f.s_mi);
  const endDT = buildDT(f.e_yr, f.e_mo, f.e_dy, f.e_hr, f.e_mi);
  const effectiveIsHoliday = f.is_holiday;

  useEffect(() => {
    if (!startDT || !endDT) { setOtResult(null); return; }
    const s = new Date(startDT), e = new Date(endDT);
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= s) { setOtResult(null); return; }
    const r = calcOvertimeResult(s, e, effectiveIsHoliday);
    setOtResult(r);
    sf({ work_hours: r.workHours, holiday_hours: r.holidayHours, overtime_hours: r.overtimeHours });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDT, endDT, effectiveIsHoliday, editingId]);

  function detectFromStart(yr: string, mo: string, dy: string) {
    const d = new Date(`20${yr}-${mo}-${dy}`);
    if (!isNaN(d.getTime())) {
      const { isHoliday, holidayType } = detectHoliday(d);
      sf({ is_holiday: isHoliday, holiday_type: holidayType });
    }
  }

  function dowFromParts(yr: string, mo: string, dy: string) {
    if (!yr || !mo || !dy) return "";
    const d = new Date(`20${yr.padStart(2, "0")}-${mo.padStart(2, "0")}-${dy.padStart(2, "0")}`);
    return isNaN(d.getTime()) ? "" : dayOfWeekKr(d);
  }
  const startDow = dowFromParts(f.s_yr, f.s_mo, f.s_dy);
  const endDow = dowFromParts(f.e_yr, f.e_mo, f.e_dy);

  const activeAccounts = useMemo(() => accounts.filter(a => a.status !== "퇴직"), [accounts]);
  const printCountMap  = useMemo(() => {
    const m: Record<number, number> = {};
    for (const l of printLogs) m[l.doc_id] = (m[l.doc_id] ?? 0) + 1;
    return m;
  }, [printLogs]);
  const approverAcc = accounts.find(a => a.id === f.approver_id);
  const authorAcc = accounts.find(a => a.id === user?.id);
  const writtenDateStr = new Date(f.written_at).toLocaleDateString("ko-KR");
  const editingReport = reports.find(r => r.id === editingId);
  const isApproved = editingReport?.approval_status === "approved";
  const approvedAtStr = isApproved && editingReport?.approved_at
    ? new Date(editingReport.approved_at).toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" }).replace(". ", "/").replace(".", "")
    : null;

  // 승인자이면 작성자 컬럼도 표시
  const isApproverOfAny = !!user && reports.some(r => r.approver_id === user.id);
  const showAuthorCol = isManager || isApproverOfAny;

  // ── 권한 헬퍼 ──
  const canEdit = (r: OvertimeReport) => {
    if (!user) return false;
    if (isAdmin(user)) return true;
    return r.author_id === user.id && r.approval_status !== "approved";
  };
  const canDelete = (r: OvertimeReport) => {
    if (!user) return false;
    if (isAdmin(user)) return true;
    return r.author_id === user.id && r.approval_status !== "approved";
  };
  const canApprove = (r: OvertimeReport) => !!user && r.approver_id === user.id && r.approval_status === "pending";
  const isReadOnly = !!(editingReport && !canEdit(editingReport));

  // ── 필터링된 목록 ──
  const filtered = useMemo(() => {
    return reports.filter(r => {
      const targetDate = dateMode === "start"
        ? new Date(r.start_at).toISOString().slice(0, 10)
        : (r.created_at ? r.created_at.slice(0, 10) : "");
      if (appliedFrom && targetDate && targetDate < appliedFrom) return false;
      if (appliedTo && targetDate && targetDate > appliedTo) return false;
      if (statusFilter !== "all" && r.approval_status !== statusFilter) return false;
      if (listQuery) {
        const q = listQuery.toLowerCase();
        const author = accounts.find(a => a.id === r.author_id);
        const siteLc = r.site_name.trim().toLowerCase();
        if (
          !siteLc.includes(q) &&
          !(siteKeywordMap.get(siteLc) ?? "").includes(q) &&
          !r.report_no.toLowerCase().includes(q) &&
          !(author?.username ?? "").toLowerCase().includes(q) &&
          !(r.work_instructor ?? "").toLowerCase().includes(q)
        ) return false;
      }
      return true;
    });
  }, [reports, appliedFrom, appliedTo, statusFilter, listQuery, accounts, siteKeywordMap, dateMode]);

  const sortedFiltered = useMemo(() => {
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "report_no": cmp = a.report_no.localeCompare(b.report_no); break;
        case "site_name": cmp = a.site_name.localeCompare(b.site_name, "ko"); break;
        case "start_at": cmp = new Date(a.start_at).getTime() - new Date(b.start_at).getTime(); break;
        case "work_hours": cmp = (a.work_hours ?? 0) - (b.work_hours ?? 0); break;
        case "overtime_hours": cmp = (a.overtime_hours ?? 0) - (b.overtime_hours ?? 0); break;
        case "approval_status": cmp = a.approval_status.localeCompare(b.approval_status); break;
        case "author": {
          const na = accounts.find(acc => acc.id === a.author_id)?.username ?? "";
          const nb = accounts.find(acc => acc.id === b.author_id)?.username ?? "";
          cmp = na.localeCompare(nb, "ko");
          break;
        }
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir, accounts]);

  const totalPages  = Math.ceil(filtered.length / pageSize);
  const pagedSorted = useMemo(() => sortedFiltered.slice((page - 1) * pageSize, page * pageSize), [sortedFiltered, page, pageSize]);

  // 상태별 건수
  const statusCounts = useMemo(() => {
    const base = reports.filter(r => {
      const targetDate = dateMode === "start"
        ? new Date(r.start_at).toISOString().slice(0, 10)
        : (r.created_at ? r.created_at.slice(0, 10) : "");
      if (appliedFrom && targetDate && targetDate < appliedFrom) return false;
      if (appliedTo && targetDate && targetDate > appliedTo) return false;
      if (listQuery) {
        const q = listQuery.toLowerCase();
        const author = accounts.find(a => a.id === r.author_id);
        const siteLc = r.site_name.trim().toLowerCase();
        if (
          !siteLc.includes(q) &&
          !(siteKeywordMap.get(siteLc) ?? "").includes(q) &&
          !r.report_no.toLowerCase().includes(q) &&
          !(author?.username ?? "").toLowerCase().includes(q) &&
          !(r.work_instructor ?? "").toLowerCase().includes(q)
        ) return false;
      }
      return true;
    });
    return {
      all: base.length,
      draft: base.filter(r => r.approval_status === "draft").length,
      pending: base.filter(r => r.approval_status === "pending").length,
      approved: base.filter(r => r.approval_status === "approved").length,
      rejected: base.filter(r => r.approval_status === "rejected").length,
    };
  }, [reports, appliedFrom, appliedTo, listQuery, accounts, siteKeywordMap, dateMode]);

  // 합계 (승인완료 기준)
  const approvedFiltered = filtered.filter(r => r.approval_status === "approved");
  const totalWork = approvedFiltered.reduce((s, r) => s + (r.work_hours ?? 0), 0);
  const totalHoliday = approvedFiltered.reduce((s, r) => s + (r.holiday_hours ?? 0), 0);
  const totalOvertime = approvedFiltered.reduce((s, r) => s + (r.overtime_hours ?? 0), 0);
  function fmt(h: number) { return h % 1 === 0 ? `${h}H` : `${h.toFixed(1)}H`; }

  async function loadPrintLogs(ids: number[]) {
    if (ids.length === 0) { setPrintLogs([]); return; }
    const { data: logs } = await supabase.from("print_logs")
      .select("id,doc_type,doc_id,printed_by,printed_at")
      .eq("doc_type", "overtime")
      .in("doc_id", ids)
      .order("printed_at", { ascending: false });
    setPrintLogs((logs as PrintLog[] | null) ?? []);
  }
  function confirmReprint(docId: number): boolean {
    const existing = printLogs.filter(l => l.doc_id === docId);
    if (existing.length === 0) return true;
    const last = existing[0];
    const printerName = accounts.find(a => a.id === last.printed_by)?.username ?? "알 수 없음";
    const lastDate = new Date(last.printed_at).toLocaleString("ko-KR");
    return window.confirm(
      `이미 ${existing.length}회 출력된 문서입니다.\n마지막 출력: ${lastDate} (${printerName})\n\n재출력하시겠습니까?`
    );
  }
  async function recordPrint(docId: number) {
    if (!user) return;
    const { data } = await supabase.from("print_logs")
      .insert({ doc_type: "overtime", doc_id: docId, printed_by: user.id })
      .select("id,doc_type,doc_id,printed_by,printed_at")
      .single();
    if (data) setPrintLogs(prev => [data as PrintLog, ...prev]);
  }

  // ── 폼 열기 ──
  function openNew() {
    const now = new Date();
    const { isHoliday, holidayType } = detectHoliday(now);
    const myAccount = accounts.find(a => a.id === user?.id);
    const isConstructionTeam = myAccount?.team === "공사팀";
    const hjhAccount = isConstructionTeam ? accounts.find(a => a.username === "황진한") : undefined;
    setForm({ ...makeEmptyForm(), is_holiday: isHoliday, holiday_type: holidayType, approver_id: hjhAccount?.id ?? null });
    setOtResult(null); setEditingId("new"); setMobileStep(0);
  }

  async function openEdit(r: OvertimeReport, andPrint = false) {
    setForm(reportToForm(r)); setOtResult(null); setEditingId(r.id); setMobileStep(0);
    if (!andPrint) return;
    if (!confirmReprint(r.id)) return;
    setPrintPending(true);
  }

  useEffect(() => {
    if (!printPending || editingId === null) return;
    const id = typeof editingId === "number" ? editingId : null;
    const t = setTimeout(() => {
      window.print();
      setPrintPending(false);
      if (id !== null) recordPrint(id).catch(console.warn);
    }, 350);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printPending, editingId]);

  // ── 저장 ──
  async function save(submitForApproval: boolean) {
    if (!user) return;
    if (!f.site_name.trim()) { alert("현장명을 입력해주세요."); return; }
    if (submitForApproval) {
      if (!f.work_instructor.trim()) { alert("작업지시자를 입력해주세요."); return; }
      if (!startDT || !endDT) { alert("작업일시를 입력해주세요."); return; }
      if (endDT <= startDT)   { alert("종료 일시가 시작 일시보다 이전이거나 같습니다."); return; }
      if (!f.work_content.trim()) { alert("작업일지(작업내용)를 입력해주세요."); return; }
      if (!f.approver_id) { alert("잔업 승인자를 지정해주세요."); return; }
    }
    setSaving(true);
    try {
      const instructorName = f.work_instructor_id
        ? (accounts.find(a => a.id === f.work_instructor_id)?.username ?? f.work_instructor.trim())
        : f.work_instructor.trim() || null;
      const authorId = editingId === "new" ? user.id : (editingReport?.author_id ?? user.id);
      const payload = {
        author_id: authorId, site_name: f.site_name.trim(),
        work_instructor: instructorName, work_instructor_id: f.work_instructor_id,
        work_reasons: f.work_reasons, work_reason_etc: f.work_reason_etc.trim() || null,
        work_elevator: f.work_elevator.trim() || null,
        start_at: new Date(startDT).toISOString(), end_at: new Date(endDT).toISOString(),
        is_holiday: f.is_holiday, holiday_type: f.holiday_type || null,
        work_hours: f.work_hours, holiday_hours: f.holiday_hours, overtime_hours: f.overtime_hours,
        workers: f.workers.filter(w => w.trim()),
        worker_notes: f.worker_notes,
        worker_holiday_types: f.worker_holiday_types,
        work_content: f.work_content.trim() || null, work_result: f.work_result.trim() || null,
        note: f.note.trim() || null, approver_id: f.approver_id,
        approval_status: submitForApproval ? "pending" : "draft",
        submitted_at: submitForApproval ? new Date().toISOString() : null,
      };
      if (editingId === "new") {
        const { data: no, error: ne } = await supabase.rpc("next_ot_no");
        if (ne) throw new Error("문서번호 채번 실패: " + ne.message);
        const { data: ins, error: ie } = await supabase.from("overtime_reports").insert({ ...payload, report_no: no }).select("id,report_no").single();
        if (ie) throw new Error(ie.message);
        if (submitForApproval && f.approver_id)
          notifyOvertimeApprovalRequest({ approverId: f.approver_id, authorName: authorAcc?.username ?? user.name, reportNo: no, reportId: (ins as { id: number }).id, siteName: f.site_name, startAt: startDT }).catch(console.warn);
      } else {
        const { error } = await supabase.from("overtime_reports").update(payload).eq("id", editingId!);
        if (error) throw new Error(error.message);
        const rep = reports.find(r => r.id === editingId);
        if (submitForApproval && f.approver_id && rep)
          notifyOvertimeApprovalRequest({ approverId: f.approver_id, authorName: authorAcc?.username ?? user.name, reportNo: rep.report_no, reportId: rep.id, siteName: f.site_name, startAt: startDT }).catch(console.warn);
      }
      await load(); setEditingId(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message
        : (e != null && typeof e === "object" && "message" in e) ? String((e as { message: unknown }).message)
        : String(e);
      alert("저장 실패: " + msg);
    } finally { setSaving(false); }
  }

  // ── 삭제 ──
  async function deleteReport(id: number, reportNo: string) {
    if (!confirm(`보고서 ${reportNo}을(를) 삭제하시겠습니까?`)) return;
    const { error } = await supabase.from("overtime_reports").delete().eq("id", id);
    if (error) { alert("삭제 실패: " + error.message); return; }
    load();
  }

  // ── 승인 ──
  function approve(r: OvertimeReport) {
    setSignModal(r);
  }

  useEffect(() => {
    if (!signModal || !signCanvasRef.current) return;
    const ctx = signCanvasRef.current.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, signCanvasRef.current.width, signCanvasRef.current.height);
  }, [signModal]);

  function signGetPos(e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ("touches" in e) {
      return { x: (e.touches[0].clientX - rect.left) * scaleX, y: (e.touches[0].clientY - rect.top) * scaleY };
    }
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }
  function signStart(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    e.preventDefault();
    signIsDrawing.current = true;
    const canvas = signCanvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const { x, y } = signGetPos(e, canvas);
    ctx.beginPath(); ctx.moveTo(x, y);
  }
  function signMove(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    e.preventDefault();
    if (!signIsDrawing.current || !signCanvasRef.current) return;
    const canvas = signCanvasRef.current;
    const ctx = canvas.getContext("2d")!;
    const { x, y } = signGetPos(e, canvas);
    ctx.lineTo(x, y);
    ctx.strokeStyle = "#111"; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.stroke();
  }
  function signEnd() { signIsDrawing.current = false; }
  function signClear() {
    if (!signCanvasRef.current) return;
    const ctx = signCanvasRef.current.getContext("2d")!;
    ctx.clearRect(0, 0, signCanvasRef.current.width, signCanvasRef.current.height);
  }

  async function approveWithSignature(sig: string) {
    if (!signModal || !user) return;
    const { error } = await supabase.from("overtime_reports")
      .update({ approval_status: "approved", approved_at: new Date().toISOString(), approver_signature: sig })
      .eq("id", signModal.id);
    if (error) { alert("오류: " + error.message); return; }
    notifyOvertimeApproved({ authorId: signModal.author_id, authorName: accounts.find(a => a.id === signModal.author_id)?.username ?? "", approverName: authorAcc?.username ?? user.name, reportNo: signModal.report_no, reportId: signModal.id, startAt: signModal.start_at, siteName: signModal.site_name }).catch(console.warn);
    setSignModal(null); await load();
  }

  function confirmApprove() {
    if (!signCanvasRef.current) return;
    void approveWithSignature(signCanvasRef.current.toDataURL("image/png"));
  }

  function approveWithRegisteredSignature() {
    const mySig = accounts.find(a => a.id === user?.id)?.signature_url;
    if (!mySig) return;
    void approveWithSignature(mySig);
  }

  // ── 반려 ──
  async function reject() {
    if (!rejectModal || !user) return;
    if (!rejectReason.trim()) { alert("반려 사유를 입력해주세요."); return; }
    const { error } = await supabase.from("overtime_reports").update({
      approval_status: "rejected", rejected_at: new Date().toISOString(), reject_reason: rejectReason.trim()
    }).eq("id", rejectModal.id);
    if (error) { alert("오류: " + error.message); return; }
    const rep = reports.find(r => r.id === rejectModal.id);
    if (rep) notifyOvertimeRejected({ authorId: rep.author_id, authorName: accounts.find(a => a.id === rep.author_id)?.username ?? "", approverName: authorAcc?.username ?? user.name, reportNo: rep.report_no, reportId: rep.id, startAt: rep.start_at, siteName: rep.site_name, reason: rejectReason.trim() }).catch(console.warn);
    setRejectModal(null); setRejectReason(""); await load();
  }

  // ── 셀 배경 스타일 (라벨) ──
  const labelCell: React.CSSProperties = {
    background: "#f5f5f5", fontWeight: "bold", textAlign: "center",
    fontSize: "9pt", borderRight: bdr, whiteSpace: "nowrap", padding: "0 2mm", verticalAlign: "middle",
  };

  // ── 탭 버튼 ──
  const STATUS_TABS: { key: StatusFilter; label: string }[] = [
    { key: "all", label: "전체" },
    { key: "draft", label: "작성중" },
    { key: "pending", label: "승인 요청" },
    { key: "approved", label: "승인완료" },
    { key: "rejected", label: "반려" },
  ];

  // ── 렌더 ──
  return (
    <div className="flex flex-col h-full bg-gray-300 dark:bg-gray-900 text-sm print:block print:bg-white print:h-auto">
      {/* ── 인쇄 전용 CSS ── */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 0; }
          .ot-print-hide { display: none !important; }
          #ot-scroll-wrap {
            overflow: visible !important;
            height: auto !important;
            background: white !important;
          }
          #ot-scroll-wrap > div { overflow: visible !important; min-width: 0 !important; }
          #ot-scroll-wrap > div > div { padding: 0 !important; }
          #ot-print-doc {
            box-shadow: none !important;
            width: 210mm !important;
            height: 297mm !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
            margin: 0 auto !important;
            color: black !important;
            background: white !important;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          #ot-print-doc * {
            color: black !important;
            background: transparent !important;
            -webkit-text-fill-color: black !important;
          }
          #ot-print-doc input:not([type="checkbox"]), #ot-print-doc select {
            border: none !important;
            border-bottom: 1px solid #888 !important;
            -webkit-appearance: none !important;
            appearance: none !important;
            outline: none !important; box-shadow: none !important;
          }
          /* 체크박스(작업사유): 기본 모양 유지해 체크 상태 인쇄 */
          #ot-print-doc input[type="checkbox"] {
            -webkit-appearance: auto !important;
            appearance: auto !important;
            accent-color: #444 !important;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          #ot-print-doc textarea {
            border: none !important;
            outline: none !important; box-shadow: none !important;
            resize: none !important;
          }
          #ot-print-doc input::placeholder, #ot-print-doc textarea::placeholder {
            color: transparent !important;
            -webkit-text-fill-color: transparent !important;
          }
          #ot-print-doc th, #ot-print-doc td[data-label="true"] {
            background-color: #f0f0f0 !important;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          #ot-print-doc table input:not([type="checkbox"]), #ot-print-doc table select {
            border-bottom: none !important;
          }
        }
      ` }} />

      {/* ── 상단 툴바 (인쇄 시 숨김) ── */}
      <div className="print:hidden flex items-center justify-between px-4 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0">
        <h1 className="text-sm font-bold text-gray-800 dark:text-gray-100">잔업보고서</h1>
        <div className="flex gap-2">
          {editingId !== null ? (
            <>
              {!isReadOnly && (
                <>
                  <button onClick={() => save(false)} disabled={saving}
                    className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 rounded font-medium disabled:opacity-50">
                    {saving ? "저장중…" : "임시저장"}
                  </button>
                  <button onClick={() => save(true)} disabled={saving}
                    className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium disabled:opacity-50">
                    {saving ? "제출중…" : "승인 요청"}
                  </button>
                </>
              )}
              {editingReport && canApprove(editingReport) && (
                <>
                  <button onClick={() => approve(editingReport)}
                    className="px-3 py-1.5 text-xs bg-green-600 hover:bg-green-700 text-white rounded font-medium">
                    승인
                  </button>
                  <button onClick={() => { setRejectModal({ id: editingReport.id, reportNo: editingReport.report_no }); setRejectReason(""); }}
                    className="px-3 py-1.5 text-xs bg-red-600 hover:bg-red-700 text-white rounded font-medium">
                    반려
                  </button>
                </>
              )}
              {!isMobile && (
                <button onClick={async () => {
                  if (typeof editingId === "number") {
                    if (!confirmReprint(editingId)) return;
                    window.print();
                    await recordPrint(editingId);
                  } else { window.print(); }
                }} className="px-3 py-1.5 text-xs bg-gray-700 hover:bg-gray-900 text-white rounded font-medium">
                  인쇄
                </button>
              )}
              <button onClick={() => setEditingId(null)}
                className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">
                목록으로
              </button>
            </>
          ) : canCreate && (
            <button onClick={openNew}
              className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium">
              + 새 보고서
            </button>
          )}
        </div>
      </div>

      <div id="ot-scroll-wrap" className="flex-1 overflow-auto">

        {/* ════════════════════════════════
            A4 폼 뷰
        ════════════════════════════════ */}
        {editingId !== null && (
          <>
            {/* 보조 바: 잔업 승인자 + 상태 (인쇄 시 숨김) */}
            <div className="print:hidden sticky top-0 z-10 flex flex-wrap items-center gap-3 px-4 py-2 bg-blue-50 dark:bg-blue-950/30 border-b border-blue-200 dark:border-blue-800 text-xs">
              <span className="text-gray-500 whitespace-nowrap font-medium">잔업 승인자</span>
              {isReadOnly ? (
                <span className="font-medium text-gray-800 dark:text-gray-200">
                  {approverAcc?.username ?? "—"}
                </span>
              ) : (
                <AccountSearchInput
                  accountId={f.approver_id}
                  onSelect={id => sf({ approver_id: id })}
                  accounts={activeAccounts}
                  placeholder="— 승인자 검색 —"
                  className="border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400 w-40"
                />
              )}
              {otResult && (
                <span className="font-semibold text-blue-700 dark:text-blue-300">{otResult.display}</span>
              )}
              {editingReport && (
                <StatusBadge status={editingReport.approval_status} />
              )}
              {editingReport?.approval_status === "rejected" && editingReport.reject_reason && (
                <span className="text-red-600 dark:text-red-400 font-medium">반려 사유: {editingReport.reject_reason}</span>
              )}
              {isReadOnly && (
                <span className="text-orange-600 dark:text-orange-400 font-medium">읽기 전용</span>
              )}
            </div>

            {/* A4 문서 */}
            <div className="overflow-x-auto">
              <div className="flex justify-center py-8 print:py-0" style={{ minWidth: "210mm" }}>
                <div id="ot-print-doc" style={{
                  width: "210mm", height: "297mm",
                  overflow: "visible",
                  padding: "12mm 14mm",
                  background: "white", color: "#111",
                  fontFamily: "'Malgun Gothic','맑은 고딕',sans-serif",
                  fontSize: "10pt",
                  display: "flex", flexDirection: "column",
                  boxShadow: "0 4px 24px rgba(0,0,0,0.18)",
                  boxSizing: "border-box",
                }}>

                  {/* ── 제목 + 결재란 ── */}
                  <div style={{ display: "flex", alignItems: "stretch", marginBottom: "4mm" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: "30pt", fontWeight: 900, textDecoration: "underline", letterSpacing: "10px", lineHeight: 1 }}>
                        잔업보고서
                      </div>
                      <div style={{ marginTop: "3mm", fontSize: "8.5pt" }}>
                        아래와 같이 시간외 근로(잔업) 사유가 발생하였기에 보고서를 제출합니다.
                      </div>
                    </div>

                    {/* 결재란 — 6열 */}
                    <table style={{ borderCollapse: "collapse", border: bdr, marginLeft: "4mm", alignSelf: "flex-start" }}>
                      <thead>
                        <tr>
                          {["회계", "담당", "팀장", "임원", "대표", "대표"].map((r, i) => (
                            <th key={i} style={{
                              border: bdr, width: "16mm", height: "7mm",
                              textAlign: "center", fontSize: "9pt", fontWeight: "bold",
                              background: "#f0f0f0", padding: 0,
                            }}>{r}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const sigCol = approverAcc?.username === "황진한" ? 1 : 2;
                          return (
                            <tr>
                              {[0, 1, 2, 3, 4, 5].map(i => (
                                <td key={i} style={{
                                  border: bdr, width: "16mm", height: "20mm",
                                  textAlign: "center", verticalAlign: "middle", fontSize: "8pt", color: "#444",
                                  padding: "1mm",
                                }}>
                                  {i === sigCol && isApproved && editingReport?.approver_signature && (
                                    <img src={editingReport.approver_signature}
                                      alt="서명"
                                      style={{ maxWidth: "100%", maxHeight: "17mm", objectFit: "contain" }} />
                                  )}
                                </td>
                              ))}
                            </tr>
                          );
                        })()}
                        {(() => {
                          const sigCol = approverAcc?.username === "황진한" ? 1 : 2;
                          return (
                            <tr>
                              {[0, 1, 2, 3, 4, 5].map(i => (
                                <td key={i} style={{
                                  border: bdr, textAlign: "center", fontSize: "9pt",
                                  color: "#555", height: "6mm", padding: 0,
                                }}>
                                  {i === sigCol && approvedAtStr ? approvedAtStr : "/"}
                                </td>
                              ))}
                            </tr>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>

                  {/* ── 본문 표 ── */}
                  <table style={{ width: "100%", borderCollapse: "collapse", border: bdr, tableLayout: "fixed" }}>
                    <colgroup>
                      <col style={{ width: "22mm" }} />
                      <col />
                      <col style={{ width: "22mm" }} />
                      <col />
                    </colgroup>
                    <tbody>

                      {/* 현장명 / 작업지시자 */}
                      <tr style={{ borderBottom: bdr }}>
                        <td data-label="true" style={{ ...labelCell, borderBottom: "none", height: "10mm" }}>현 장 명</td>
                        <td style={{ borderRight: bdr, padding: "0 2mm", verticalAlign: "middle" }}>
                          <SiteAutocompleteInput
                            style={iCell}
                            value={f.site_name}
                            readOnly={isReadOnly}
                            onChange={v => sf({ site_name: v })}
                            placeholder="현장명 입력"
                          />
                        </td>
                        <td data-label="true" style={{ ...labelCell, borderBottom: "none" }}>작업지시자</td>
                        <td style={{ verticalAlign: "middle", padding: "0 2mm" }}>
                          {isReadOnly ? (
                            <span style={iCell}>{f.work_instructor}</span>
                          ) : (
                            <AccountSearchInput
                              accountId={f.work_instructor_id}
                              freeText={f.work_instructor}
                              allowFreeText
                              onSelect={(id, name) => sf({ work_instructor_id: id, work_instructor: name })}
                              accounts={activeAccounts}
                              placeholder="이름 검색 또는 직접 입력"
                              style={{ ...iCell }}
                            />
                          )}
                        </td>
                      </tr>

                      {/* 작업사유 */}
                      <tr style={{ borderBottom: bdr }}>
                        <td data-label="true" style={{ ...labelCell, height: "10mm" }}>작업사유</td>
                        <td colSpan={3} style={{ padding: "2mm 3mm", verticalAlign: "middle" }}>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "0 4.5mm", fontSize: "10pt", alignItems: "center" }}>
                            {WORK_REASONS.map(r => (
                              <label key={r} style={{ display: "flex", alignItems: "center", gap: "1mm", cursor: isReadOnly ? "default" : "pointer", whiteSpace: "nowrap" }}>
                                <input type="checkbox" checked={f.work_reasons.includes(r)}
                                  readOnly={isReadOnly}
                                  onChange={e => !isReadOnly && sf({ work_reasons: e.target.checked ? [...f.work_reasons, r] : f.work_reasons.filter(x => x !== r) })}
                                  style={{ accentColor: "#444" }} />
                                {r}
                              </label>
                            ))}
                            {f.work_reasons.includes("기타") && (
                              <input style={{ ...iPart, width: "28mm", marginLeft: "1mm" }} value={f.work_reason_etc}
                                readOnly={isReadOnly}
                                onChange={e => sf({ work_reason_etc: e.target.value })} placeholder="기타 내용" />
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* 작업호기 */}
                      <tr style={{ borderBottom: bdr }}>
                        <td data-label="true" style={{ ...labelCell, height: "9mm" }}>작업호기</td>
                        <td colSpan={3} style={{ padding: "0 2mm", verticalAlign: "middle" }}>
                          <input style={iCell} value={f.work_elevator}
                            readOnly={isReadOnly}
                            onChange={e => sf({ work_elevator: e.target.value })} placeholder="예: 1호기, 2·3호기" />
                        </td>
                      </tr>

                      {/* 작업일시 */}
                      <tr style={{ borderBottom: bdr }}>
                        <td data-label="true" style={{ ...labelCell, borderBottom: "none" }}>작업일시</td>
                        <td colSpan={3} style={{ padding: 0 }}>
                          <table style={{ width: "100%", borderCollapse: "collapse" }}>
                            <colgroup>
                              <col style={{ width: "12mm" }} />
                              <col />
                              <col style={{ width: "39.6mm" }} />
                            </colgroup>
                            <tbody>
                              {/* 시작 행 */}
                              <tr style={{ borderBottom: "1px solid #ccc" }}>
                                <td style={{ borderRight: bdr, textAlign: "center", fontSize: "9pt", fontWeight: "bold", padding: "1.5mm 0", verticalAlign: "middle" }}>시 작</td>
                                <td style={{ padding: "1.5mm 3mm", verticalAlign: "middle" }}>
                                  <div style={{ display: "flex", alignItems: "center", flexWrap: "nowrap", gap: "0.8mm", fontSize: "10pt" }}>
                                    <span>20</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_yr} placeholder="YY"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => { sf({ s_yr: e.target.value }); detectFromStart(e.target.value, f.s_mo, f.s_dy); }} />
                                    <span>년</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_mo} placeholder="MM"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => { sf({ s_mo: e.target.value }); detectFromStart(f.s_yr, e.target.value, f.s_dy); }} />
                                    <span>월</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_dy} placeholder="DD"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => { sf({ s_dy: e.target.value }); detectFromStart(f.s_yr, f.s_mo, e.target.value); }} />
                                    <span>일(</span>
                                    {startDow
                                      ? <span style={{ width: "5mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>{startDow}</span>
                                      : <span className="ot-print-hide" style={{ width: "5mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>??</span>}
                                    <span>요일)</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_hr} placeholder="HH"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ s_hr: e.target.value })} />
                                    <span>시</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_mi} placeholder="MM"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ s_mi: e.target.value })} />
                                    <span>분부터</span>
                                  </div>
                                </td>
                                <td style={{ borderLeft: bdr, textAlign: "center", fontWeight: "bold", fontSize: "10pt", verticalAlign: "middle", padding: "1.5mm 2mm" }}>
                                  {otResult
                                    ? <span style={{ color: "#1d4ed8" }}>{otResult.display}</span>
                                    : <span className="ot-print-hide" style={{ color: "#aaa" }}>—— HR</span>}
                                </td>
                              </tr>
                              {/* 종료 행 */}
                              <tr>
                                <td style={{ borderRight: bdr, textAlign: "center", fontSize: "9pt", fontWeight: "bold", padding: "1.5mm 0", verticalAlign: "middle" }}>종 료</td>
                                <td style={{ padding: "1.5mm 3mm", verticalAlign: "middle" }}>
                                  <div style={{ display: "flex", alignItems: "center", flexWrap: "nowrap", gap: "0.8mm", fontSize: "10pt" }}>
                                    <span>20</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_yr} placeholder="YY"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ e_yr: e.target.value })} />
                                    <span>년</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_mo} placeholder="MM"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ e_mo: e.target.value })} />
                                    <span>월</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_dy} placeholder="DD"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ e_dy: e.target.value })} />
                                    <span>일(</span>
                                    {endDow
                                      ? <span style={{ width: "5mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>{endDow}</span>
                                      : <span className="ot-print-hide" style={{ width: "5mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>??</span>}
                                    <span>요일)</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_hr} placeholder="HH"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ e_hr: e.target.value })} />
                                    <span>시</span>
                                    <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_mi} placeholder="MM"
                                      readOnly={isReadOnly}
                                      onFocus={e => e.target.select()}
                                      onChange={e => sf({ e_mi: e.target.value })} />
                                    <span>분까지</span>
                                  </div>
                                </td>
                                <td style={{ borderLeft: bdr, padding: "1.5mm 2mm", verticalAlign: "middle" }}>
                                  <input
                                    style={{ ...iCell, fontSize: "9pt" }}
                                    value={f.note}
                                    readOnly={isReadOnly}
                                    onChange={e => sf({ note: e.target.value })}
                                  />
                                </td>
                              </tr>
                            </tbody>
                          </table>
                        </td>
                      </tr>

                      {/* 작업자명 + 비고 — 10명씩 행 반복 */}
                      {Array.from({ length: Math.ceil(f.workers.length / 10) }).map((_, rowIdx) => {
                        const start = rowIdx * 10;
                        const isLast = rowIdx === Math.ceil(f.workers.length / 10) - 1;
                        return (
                          <tr key={rowIdx} style={{ borderBottom: bdr }}>
                            <td data-label="true" style={{ ...labelCell, padding: 0, verticalAlign: "top" }}>
                              <div style={{ height: "9mm", display: "flex", alignItems: "center", justifyContent: "center", borderBottom: bdr }}>작업자명</div>
                              <div style={{ height: "7mm", display: "flex", alignItems: "center", justifyContent: "center", borderBottom: bdr, fontSize: "8pt" }}>휴일구분</div>
                              <div style={{ height: "11.44mm", display: "flex", alignItems: "center", justifyContent: "center" }}>비 고</div>
                            </td>
                            <td colSpan={3} style={{ padding: 0, verticalAlign: "top", overflow: "visible" }}>
                              <div style={{ position: "relative" }}>
                                <table style={{ width: "100%", borderCollapse: "collapse", height: "100%" }}>
                                  <tbody>
                                    <tr style={{ borderBottom: bdr }}>
                                      {f.workers.slice(start, start + 10).map((w, i) => (
                                        <td key={i} style={{
                                          borderLeft: i === 0 ? "none" : bdr, width: "10%", height: "9mm",
                                          textAlign: "center", verticalAlign: "middle", overflow: "visible",
                                          padding: "0.5mm 0.5mm",
                                        }}>
                                          {isReadOnly ? (
                                            <span style={{ ...iCell, textAlign: "center", padding: "0", fontSize: "8.5pt" }}>{w}</span>
                                          ) : (
                                            <WorkerSearchInput
                                              value={w}
                                              placeholder={`작업자${start + i + 1}`}
                                              accounts={activeAccounts}
                                              cellStyle={{ ...iCell, textAlign: "center", padding: "0", fontSize: "8.5pt", width: "100%" }}
                                              onChange={v => {
                                                if (v && f.workers.some((existing, j) => j !== start + i && existing === v)) {
                                                  alert(`'${v}'은(는) 이미 등록된 작업자입니다.`); return;
                                                }
                                                const ws = [...f.workers]; ws[start + i] = v; sf({ workers: ws });
                                              }}
                                            />
                                          )}
                                        </td>
                                      ))}
                                    </tr>
                                    {/* 휴일구분 행 */}
                                    <tr style={{ borderBottom: bdr }}>
                                      {f.worker_holiday_types.slice(start, start + 10).map((ht, i) => (
                                        <td key={i} style={{
                                          borderLeft: i === 0 ? "none" : bdr, width: "10%", height: "7mm",
                                          textAlign: "center", verticalAlign: "middle", padding: "0.5mm",
                                        }}>
                                          <select
                                            value={ht}
                                            disabled={isReadOnly}
                                            onChange={e => { const h = [...f.worker_holiday_types]; h[start + i] = e.target.value; sf({ worker_holiday_types: h }); }}
                                            style={{ ...iCell, textAlign: "center", padding: "0", fontSize: "7.5pt", cursor: isReadOnly ? "default" : "pointer" }}
                                          >
                                            <option value=""></option>
                                            <option value="휴무">휴무</option>
                                            <option value="연차">연차</option>
                                            <option value="대체휴무">대체휴무</option>
                                            <option value="기타">기타</option>
                                          </select>
                                        </td>
                                      ))}
                                    </tr>
                                    <tr>
                                      {f.worker_notes.slice(start, start + 10).map((n, i) => (
                                        <td key={i} style={{
                                          borderLeft: i === 0 ? "none" : bdr, width: "10%", height: "11.44mm",
                                          textAlign: "center", verticalAlign: "middle",
                                          padding: "1mm 0.5mm",
                                        }}>
                                          <input
                                            style={{ ...iCell, textAlign: "center", padding: "0", fontSize: "8.5pt" }}
                                            value={n}
                                            readOnly={isReadOnly}
                                            onChange={e => { const ns = [...f.worker_notes]; ns[start + i] = e.target.value; sf({ worker_notes: ns }); }}
                                          />
                                        </td>
                                      ))}
                                    </tr>
                                  </tbody>
                                </table>
                                {!isReadOnly && isLast && (
                                  <div
                                    className="ot-print-hide"
                                    style={{ position: "absolute", top: 0, left: "100%", marginLeft: "2mm", display: "flex", flexDirection: "column", gap: "1mm" }}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => sf({ workers: [...f.workers, ...Array(10).fill("")], worker_notes: [...f.worker_notes, ...Array(10).fill("")], worker_holiday_types: [...f.worker_holiday_types, ...Array(10).fill("")] })}
                                      style={{ height: "9mm", fontSize: "8pt", padding: "0 2mm", cursor: "pointer", border: "1px solid #aaa", borderRadius: "2px", background: "#f9f9f9", whiteSpace: "nowrap" }}
                                    >
                                      + 추가
                                    </button>
                                    {f.workers.length > 10 && (
                                      <button
                                        type="button"
                                        onClick={() => sf({ workers: f.workers.slice(0, -10), worker_notes: f.worker_notes.slice(0, -10), worker_holiday_types: f.worker_holiday_types.slice(0, -10) })}
                                        style={{ height: "11.44mm", fontSize: "8pt", padding: "0 2mm", cursor: "pointer", border: "1px solid #f99", borderRadius: "2px", background: "#fff5f5", whiteSpace: "nowrap", color: "#c00" }}
                                      >
                                        - 삭제
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}

                      {/* 작성자 / 작성일자 */}
                      <tr>
                        <td data-label="true" style={{ ...labelCell, borderBottom: "none", height: "9mm" }}>작 성 자</td>
                        <td style={{ borderRight: bdr, padding: "0 3mm", verticalAlign: "middle", fontWeight: "bold" }}>
                          {accounts.find(a => a.id === (f.author_id ?? user?.id))?.username ?? user?.name ?? ""}
                        </td>
                        <td data-label="true" style={{ ...labelCell, borderBottom: "none" }}>작성일자</td>
                        <td style={{ padding: "0 3mm", verticalAlign: "middle", color: "#444" }}>{writtenDateStr}</td>
                      </tr>

                    </tbody>
                  </table>

                  {/* ── 작업내용 ── */}
                  <div style={{ border: bdr, borderTop: "none", padding: "2mm 3mm", flex: 1, display: "flex", flexDirection: "column" }}>
                    <div style={{ fontSize: "9pt", fontWeight: "bold", marginBottom: "1mm", flexShrink: 0 }}>
                      ※ 작업내용(점검 및 수리 경우 호기별 기록)
                    </div>
                    <textarea style={{ ...iTArea, flex: "1 1 0", minHeight: "60mm" }} value={f.work_content}
                      readOnly={isReadOnly}
                      onChange={e => sf({ work_content: e.target.value })} placeholder="작업내용을 입력하세요…" />
                  </div>

                  {/* ── 작업결과 ── */}
                  <div style={{ border: bdr, borderTop: "none", padding: "2mm 3mm", display: "flex", flexDirection: "column", height: "44mm" }}>
                    <div style={{ fontSize: "9pt", fontWeight: "bold", marginBottom: "1mm", flexShrink: 0 }}>※ 작업결과</div>
                    <textarea style={{ ...iTArea, flex: "1 1 0" }} value={f.work_result}
                      readOnly={isReadOnly}
                      onChange={e => sf({ work_result: e.target.value })} placeholder="작업결과를 입력하세요…" />
                  </div>

                  {/* ── 회사명 ── */}
                  <div style={{ textAlign: "right", marginTop: "2mm", fontSize: "10pt", fontWeight: "bold", color: "#333", flexShrink: 0 }}>
                    주식회사 대솔E/L
                  </div>

                </div>{/* /ot-print-doc */}
              </div>
            </div>{/* /overflow-x-auto */}
          </>
        )}

        {/* ════════════════════════════════
            목록 뷰
        ════════════════════════════════ */}
        {editingId === null && (
          <div className="flex flex-col h-full">
            {/* 필터 바 */}
            <div className="print:hidden flex flex-wrap items-center gap-2 px-4 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0">
              <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">작성일</span>
              <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { setAppliedFrom(dateFrom); setAppliedTo(dateTo); setPage(1); } }}
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400" />
              <span className="text-xs text-gray-400">~</span>
              <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { setAppliedFrom(dateFrom); setAppliedTo(dateTo); setPage(1); } }}
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400" />
              <button onClick={() => { setAppliedFrom(dateFrom); setAppliedTo(dateTo); setPage(1); }}
                className="text-xs px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium whitespace-nowrap">검색</button>
              <label className="flex items-center gap-1 cursor-pointer select-none text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
                <input type="checkbox" checked={dateMode === "created"} onChange={() => { setDateMode("created"); setPage(1); }}
                  className="accent-blue-600" />
                작성일
              </label>
              <label className="flex items-center gap-1 cursor-pointer select-none text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
                <input type="checkbox" checked={dateMode === "start"} onChange={() => { setDateMode("start"); setPage(1); }}
                  className="accent-blue-600" />
                잔업일
              </label>
              <button onClick={() => {
                const d = new Date();
                const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
                const to = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                setDateFrom(from); setDateTo(to); setAppliedFrom(from); setAppliedTo(to); setPage(1);
              }} className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap">이번달</button>
              <button onClick={() => {
                const d = new Date();
                const from = `${d.getFullYear()}-01-01`;
                const to = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                setDateFrom(from); setDateTo(to); setAppliedFrom(from); setAppliedTo(to); setPage(1);
              }} className="text-xs text-gray-500 dark:text-gray-400 hover:underline whitespace-nowrap">올해</button>
              <button onClick={() => { setDateFrom(""); setDateTo(""); setAppliedFrom(""); setAppliedTo(""); setPage(1); }}
                className="text-xs text-gray-400 dark:text-gray-500 hover:underline whitespace-nowrap">전체</button>
              <div className="w-px h-4 bg-gray-200 dark:bg-gray-600" />
              <input type="text" value={listQuery} onChange={e => { setListQuery(e.target.value); setPage(1); }}
                placeholder="현장명 / 보고서번호 / 작성자 / 작업지시자"
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 focus:outline-none focus:border-blue-400 w-52" />
              <div className="flex items-center gap-1.5 ml-auto text-xs text-gray-500 dark:text-gray-400">
                <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
                  className="border border-gray-300 dark:border-gray-600 rounded px-1.5 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400">
                  {[10, 15, 20, 30, 50].map(n => <option key={n} value={n}>{n}개</option>)}
                </select>
                <span className="text-gray-400">{filtered.length}건</span>
              </div>
            </div>

            {/* 상태 탭 */}
            <div className="print:hidden flex items-center gap-1 px-4 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0 overflow-x-auto">
              {STATUS_TABS.map(tab => (
                <button
                  key={tab.key}
                  onClick={() => { setStatusFilter(tab.key); setPage(1); }}
                  className={`shrink-0 px-3 py-1.5 text-xs rounded-full font-medium transition-colors ${
                    statusFilter === tab.key
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
                  }`}
                >
                  {tab.label}
                  <span className="ml-1 opacity-70">({statusCounts[tab.key]})</span>
                </button>
              ))}
            </div>

            {/* 승인완료 합계 바 */}
            {statusFilter === "approved" && approvedFiltered.length > 0 && (
              <div className="flex gap-4 px-4 py-2 bg-blue-50 dark:bg-blue-950/20 border-b border-blue-100 dark:border-blue-900 text-xs shrink-0">
                <span>총 근무: <b className="text-blue-700 dark:text-blue-300">{fmt(totalWork)}</b></span>
                <span>휴일근무: <b className="text-orange-600 dark:text-orange-300">{fmt(totalHoliday)}</b></span>
                <span>잔업: <b className="text-purple-600 dark:text-purple-300">{fmt(totalOvertime)}</b></span>
              </div>
            )}

            {/* 목록: 모바일=카드 / PC=테이블 */}
            <div className="flex-1 overflow-auto p-4">
              {filtered.length === 0 ? (
                <div className="text-center text-sm text-gray-400 py-16">
                  {reports.length === 0 ? "등록된 잔업보고서가 없습니다." : "검색 결과가 없습니다."}
                </div>
              ) : isMobile ? (
                <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                  <div className="divide-y divide-gray-100 dark:divide-gray-700">
                    {pagedSorted.map(r => {
                      const author = accounts.find(a => a.id === r.author_id);
                      const s = new Date(r.start_at);
                      const e = new Date(r.end_at);
                      const createdDateStr = r.created_at ? r.created_at.slice(0, 10) : "";
                      return (
                        <div key={r.id} className="p-4">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500">{r.report_no}</span>
                              <StatusBadge status={r.approval_status} />
                              {r.is_holiday && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300">
                                  {r.holiday_type ?? "휴일"}
                                </span>
                              )}
                              {(printCountMap[r.id] ?? 0) > 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">🖨️ {printCountMap[r.id]}회</span>
                              )}
                            </div>
                            {createdDateStr && (
                              <span className="text-xs text-gray-400 dark:text-gray-500 whitespace-nowrap shrink-0 tabular-nums">작성 {createdDateStr}</span>
                            )}
                          </div>
                          <p className="font-medium text-gray-800 dark:text-gray-100 mt-1.5">{r.site_name}</p>
                          <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5">
                            {s.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}~{e.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                            {r.work_hours != null && <span className="ml-1.5 text-blue-600 dark:text-blue-400 font-semibold">근무 {fmt(r.work_hours)}</span>}
                            {r.overtime_hours != null && r.overtime_hours > 0 && <span className="ml-1.5 text-purple-600 dark:text-purple-400 font-semibold">잔업 {fmt(r.overtime_hours)}</span>}
                          </p>
                          {showAuthorCol && author && (
                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">{author.username}</p>
                          )}
                          {r.approval_status === "rejected" && r.reject_reason && (
                            <p className="text-xs text-red-500 dark:text-red-400 mt-1 font-medium">반려: {r.reject_reason}</p>
                          )}
                          <div className="mt-2 flex flex-wrap gap-1">
                            {canApprove(r) ? (
                              <button onClick={() => openEdit(r)} className="text-xs px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium">보기</button>
                            ) : canEdit(r) ? (
                              <button onClick={() => openEdit(r)} className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400">수정</button>
                            ) : (
                              <button onClick={() => openEdit(r)} className="text-xs px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">내용 확인</button>
                            )}
                            {canApprove(r) && (
                              <>
                                <button onClick={() => approve(r)} className="text-xs px-2 py-1 rounded-lg bg-green-50 text-green-600 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-400 font-semibold">승인</button>
                                <button onClick={() => { setRejectModal({ id: r.id, reportNo: r.report_no }); setRejectReason(""); }} className="text-xs px-2 py-1 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400">반려</button>
                              </>
                            )}
                            {canDelete(r) && (
                              <button onClick={() => deleteReport(r.id, r.report_no)} className="text-xs px-2 py-1 rounded-lg bg-red-50 text-red-500 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400">삭제</button>
                            )}
                            <button onClick={() => openEdit(r, true)} className="text-xs px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-300 ml-auto">🖨️ 인쇄</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-x-auto">
                  <table className="w-full text-xs min-w-[600px]">
                    <thead className="bg-gray-50 dark:bg-gray-700/50 text-gray-500 dark:text-gray-400 uppercase text-[11px]">
                      <tr>
                        {(["report_no", "site_name", "start_at"] as const).map((col, i) => {
                          const labels = ["보고서번호", "현장명", "작업일시"];
                          return (
                            <th key={col} onClick={() => toggleSort(col)}
                              className="px-3 py-2 text-left cursor-pointer select-none hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
                              {labels[i]}{sortKey === col ? (sortDir === "asc" ? " ▲" : " ▼") : " ⇅"}
                            </th>
                          );
                        })}
                        <th className="px-3 py-2 text-left whitespace-nowrap">작성일</th>
                        <th className="px-3 py-2 text-center">휴일</th>
                        {(["work_hours", "overtime_hours"] as const).map((col, i) => {
                          const labels = ["근무H", "잔업H"];
                          return (
                            <th key={col} onClick={() => toggleSort(col)}
                              className="px-3 py-2 text-center cursor-pointer select-none hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
                              {labels[i]}{sortKey === col ? (sortDir === "asc" ? " ▲" : " ▼") : " ⇅"}
                            </th>
                          );
                        })}
                        <th onClick={() => toggleSort("approval_status")}
                          className="px-3 py-2 text-left cursor-pointer select-none hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
                          상태{sortKey === "approval_status" ? (sortDir === "asc" ? " ▲" : " ▼") : " ⇅"}
                        </th>
                        {showAuthorCol && (
                          <th onClick={() => toggleSort("author")}
                            className="px-3 py-2 text-left cursor-pointer select-none hover:bg-gray-100 dark:hover:bg-gray-600 whitespace-nowrap">
                            작성자{sortKey === "author" ? (sortDir === "asc" ? " ▲" : " ▼") : " ⇅"}
                          </th>
                        )}
                        <th className="px-3 py-2 text-center">작업</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                      {pagedSorted.map(r => {
                        const s = new Date(r.start_at);
                        const e = new Date(r.end_at);
                        const author = accounts.find(a => a.id === r.author_id);
                        const createdDateStr = r.created_at ? r.created_at.slice(0, 10) : "—";
                        return (
                          <tr key={r.id} className="hover:bg-gray-50 dark:hover:bg-gray-700/40 transition-colors">
                            <td className="px-3 py-2 font-mono text-gray-800 dark:text-gray-200">{r.report_no}</td>
                            <td className="px-3 py-2 font-medium">{r.site_name}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div>{s.toLocaleDateString("ko-KR")}</div>
                              <div className="text-gray-400">
                                {s.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                                {" ~ "}
                                {e.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                              </div>
                            </td>
                            <td className="px-3 py-2 tabular-nums text-gray-500 dark:text-gray-400 whitespace-nowrap">{createdDateStr}</td>
                            <td className="px-3 py-2 text-center">
                              {r.is_holiday
                                ? <span className="text-orange-500 font-medium">{r.holiday_type ?? "휴일"}</span>
                                : <span className="text-gray-300 dark:text-gray-600">—</span>}
                            </td>
                            <td className="px-3 py-2 text-center font-medium text-blue-600 dark:text-blue-400">
                              {r.work_hours != null ? fmt(r.work_hours) : "-"}
                            </td>
                            <td className="px-3 py-2 text-center font-medium text-purple-600 dark:text-purple-400">
                              {r.overtime_hours != null ? fmt(r.overtime_hours) : "-"}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-1 flex-wrap">
                                <StatusBadge status={r.approval_status} />
                                {(printCountMap[r.id] ?? 0) > 0 && (
                                  <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">🖨️ {printCountMap[r.id]}회</span>
                                )}
                              </div>
                              {r.approval_status === "rejected" && r.reject_reason && (
                                <div className="mt-0.5 text-[10px] text-red-500 max-w-[120px] truncate" title={r.reject_reason}>
                                  {r.reject_reason}
                                </div>
                              )}
                            </td>
                            {showAuthorCol && (
                              <td className="px-3 py-2">{author?.username ?? "-"}</td>
                            )}
                            <td className="px-3 py-2">
                              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                {canApprove(r) ? (
                                  <button onClick={() => openEdit(r)}
                                    className="px-2 py-1 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded font-medium">
                                    보기
                                  </button>
                                ) : canEdit(r) ? (
                                  <button onClick={() => openEdit(r)}
                                    className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 rounded">
                                    수정
                                  </button>
                                ) : (
                                  <button onClick={() => openEdit(r)}
                                    className="px-2 py-1 text-xs text-blue-600 hover:underline dark:text-blue-400">
                                    내용 확인
                                  </button>
                                )}
                                <button onClick={() => openEdit(r, true)}
                                  className="px-2 py-1 text-xs bg-gray-700 hover:bg-gray-900 text-white rounded">
                                  인쇄
                                </button>
                                {canApprove(r) && (
                                  <>
                                    <button onClick={() => approve(r)}
                                      className="px-2 py-1 text-xs bg-green-600 hover:bg-green-700 text-white rounded">
                                      승인
                                    </button>
                                    <button onClick={() => { setRejectModal({ id: r.id, reportNo: r.report_no }); setRejectReason(""); }}
                                      className="px-2 py-1 text-xs bg-red-600 hover:bg-red-700 text-white rounded">
                                      반려
                                    </button>
                                  </>
                                )}
                                {canDelete(r) && (
                                  <button onClick={() => deleteReport(r.id, r.report_no)}
                                    className="px-2 py-1 text-xs bg-red-50 hover:bg-red-100 text-red-600 dark:bg-red-900/30 dark:hover:bg-red-900/50 dark:text-red-400 rounded">
                                    삭제
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 페이지네이션 */}
              {filtered.length > 0 && (
                <div className="flex items-center justify-end gap-2 mt-3 text-xs">
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1">
                      <button onClick={() => setPage(1)} disabled={page === 1}
                        className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">«</button>
                      <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
                        className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">‹</button>
                      <span className="px-2 text-gray-600 dark:text-gray-300">{page} / {totalPages}</span>
                      <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}
                        className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">›</button>
                      <button onClick={() => setPage(totalPages)} disabled={page === totalPages}
                        className="px-1.5 py-0.5 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">»</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

      </div>{/* /ot-scroll-wrap */}

      {/* ── 반려 모달 ── */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl p-5 w-80">
            <h3 className="text-sm font-bold mb-2">반려 사유 입력</h3>
            <p className="text-xs text-gray-400 mb-2">{rejectModal.reportNo}</p>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)}
              rows={4} placeholder="반려 사유를 입력하세요"
              className="w-full border border-gray-300 dark:border-gray-600 rounded px-2 py-1.5 text-xs text-gray-900 dark:text-gray-100 bg-white dark:bg-gray-700 focus:outline-none resize-none placeholder:text-gray-400 dark:placeholder:text-gray-500" />
            <div className="flex gap-2 mt-3">
              <button onClick={reject} className="flex-1 py-1.5 text-xs bg-red-600 hover:bg-red-700 text-white rounded font-medium">반려 처리</button>
              <button onClick={() => setRejectModal(null)} className="flex-1 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">취소</button>
            </div>
          </div>
        </div>
      )}

      {/* ── 서명 모달 ── */}
      {signModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-800 rounded-xl shadow-2xl p-5 w-[340px]">
            <h3 className="text-sm font-bold mb-1">잔업보고서 승인 — 서명 입력</h3>
            <p className="text-xs text-gray-400 mb-3">{signModal.report_no} · 아래 영역에 서명해주세요</p>
            {(() => {
              const mySig = accounts.find(a => a.id === user?.id)?.signature_url;
              if (!mySig) return null;
              return (
                <button onClick={approveWithRegisteredSignature}
                  className="w-full mb-3 py-2 text-xs bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded-lg border border-blue-200 dark:border-blue-700 font-semibold">
                  등록된 서명으로 바로 승인
                </button>
              );
            })()}
            <div className="relative border-2 border-gray-300 rounded-lg overflow-hidden bg-white"
              style={{ touchAction: "none" }}>
              <canvas ref={signCanvasRef} width={600} height={220}
                style={{ width: "100%", height: "110px", display: "block", cursor: "crosshair" }}
                onMouseDown={signStart} onMouseMove={signMove} onMouseUp={signEnd} onMouseLeave={signEnd}
                onTouchStart={signStart} onTouchMove={signMove} onTouchEnd={signEnd} />
              <span className="absolute bottom-1 right-2 text-[10px] text-gray-300 pointer-events-none select-none">서명란</span>
            </div>
            <div className="flex gap-2 mt-3">
              <button onClick={signClear}
                className="px-3 py-1.5 text-xs bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 rounded border border-gray-300">
                지우기
              </button>
              <button onClick={confirmApprove}
                className="flex-1 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium">
                승인 완료
              </button>
              <button onClick={() => setSignModal(null)}
                className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">
                취소
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// toLocalDTInput 유지 (외부 참조 대비)
export { toLocalDTInput };
