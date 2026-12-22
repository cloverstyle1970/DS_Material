"use client";

import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useReloadOnActivate, useTabIsActive } from "@/context/TabActivationContext";
import { useAuth, isAdmin, hasMenuPermission } from "@/context/AuthContext";
import { useViewMode } from "@/context/ViewModeContext";
import { supabase } from "@/lib/supabase";
import { notifyLeaveApprovalRequest, notifyLeaveApproved, notifyLeaveApprovedToManager, notifyLeaveRejected } from "./leaveNotify";

export const LR_LEDGER_MENU_HREF = "/hr/leave-ledger";

const LEAVE_TYPES = ["조퇴", "결근", "경조", "연차", "훈련", "교육", "휴가", "대체휴무", "기타"] as const;
type LeaveType = typeof LEAVE_TYPES[number];

interface Account {
  id: number;
  username: string;
  dept: string | null;
  team: string | null;
  status: string | null;
  signature_url: string | null;
}
interface PrintLog { id: number; doc_type: string; doc_id: number; printed_by: number | null; printed_at: string; }
interface LeaveRequest {
  id: number;
  request_no: string;
  author_id: number;
  leave_type: string;
  s_yr: string | null; s_mo: string | null; s_dy: string | null; s_hr: string | null; s_mi: string | null;
  e_yr: string | null; e_mo: string | null; e_dy: string | null; e_hr: string | null; e_mi: string | null;
  duration_days: number | null;
  reason: string | null;
  sub_yr: string | null; sub_mo: string | null; sub_dy: string | null;
  approver_id: number | null;
  approval_status: string;
  approver_signature: string | null;
  author_signature: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  reject_reason: string | null;
  created_at: string;
}
interface FormState {
  leave_type: LeaveType;
  s_yr: string; s_mo: string; s_dy: string; s_hr: string; s_mi: string;
  e_yr: string; e_mo: string; e_dy: string; e_hr: string; e_mi: string;
  duration_days: string;
  reason: string;
  sub_yr: string; sub_mo: string; sub_dy: string;
  approver_id: number | null;
}

function makeEmptyForm(): FormState {
  const n = new Date();
  const yr = String(n.getFullYear()).slice(2);
  const mo = String(n.getMonth() + 1).padStart(2, "0");
  const dy = String(n.getDate()).padStart(2, "0");
  return {
    leave_type: "연차",
    s_yr: yr, s_mo: mo, s_dy: dy, s_hr: "", s_mi: "",
    e_yr: yr, e_mo: mo, e_dy: dy, e_hr: "", e_mi: "",
    duration_days: "",
    reason: "",
    sub_yr: yr, sub_mo: mo, sub_dy: dy,
    approver_id: null,
  };
}

function recordToForm(r: LeaveRequest): FormState {
  return {
    leave_type: (LEAVE_TYPES.includes(r.leave_type as LeaveType) ? r.leave_type : "연차") as LeaveType,
    s_yr: r.s_yr ?? "", s_mo: r.s_mo ?? "", s_dy: r.s_dy ?? "", s_hr: r.s_hr ?? "", s_mi: r.s_mi ?? "",
    e_yr: r.e_yr ?? "", e_mo: r.e_mo ?? "", e_dy: r.e_dy ?? "", e_hr: r.e_hr ?? "", e_mi: r.e_mi ?? "",
    duration_days: r.duration_days != null ? String(r.duration_days) : "",
    reason: r.reason ?? "",
    sub_yr: r.sub_yr ?? "", sub_mo: r.sub_mo ?? "", sub_dy: r.sub_dy ?? "",
    approver_id: r.approver_id,
  };
}

function dowKr(yr: string, mo: string, dy: string) {
  if (!yr || !mo || !dy) return "";
  const d = new Date(`20${yr.padStart(2, "0")}-${mo.padStart(2, "0")}-${dy.padStart(2, "0")}`);
  if (isNaN(d.getTime())) return "";
  return ["일", "월", "화", "수", "목", "금", "토"][d.getDay()];
}

// 표준 근무시간: 08:30~17:30 = 9시간 (4시간마다 30분 휴게 포함)
const WORK_START_MINUTES = 8 * 60 + 30;   // 510분 (08:30)
const WORK_END_MINUTES   = 17 * 60 + 30;  // 1050분 (17:30)
const WORK_SLOT_MINUTES  = WORK_END_MINUTES - WORK_START_MINUTES; // 540분

function calcDurationDays(
  sYr: string, sMo: string, sDy: string, sHr: string, sMi: string,
  eYr: string, eMo: string, eDy: string, eHr: string, eMi: string,
  holidays: Set<string>,
): string {
  if (!sYr || !sMo || !sDy || !eYr || !eMo || !eDy) return "";
  const pad = (v: string) => v.padStart(2, "0");
  const sDateStr = `20${pad(sYr)}-${pad(sMo)}-${pad(sDy)}`;
  const eDateStr = `20${pad(eYr)}-${pad(eMo)}-${pad(eDy)}`;
  const sDate = new Date(sDateStr);
  const eDate = new Date(eDateStr);
  if (isNaN(sDate.getTime()) || isNaN(eDate.getTime()) || eDate < sDate) return "";

  const diffDays = Math.round((eDate.getTime() - sDate.getTime()) / (1000 * 60 * 60 * 24));

  // 날짜 문자열 헬퍼 (로컬 기준)
  const toDateStr = (base: Date, offsetDays: number) => {
    const d = new Date(base.getTime() + offsetDays * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const isOffDay = (base: Date, offsetDays: number) => {
    const d = new Date(base.getTime() + offsetDays * 86400000);
    const dow = d.getDay(); // 0=일, 6=토
    return dow === 0 || dow === 6 || holidays.has(toDateStr(base, offsetDays));
  };

  if (sHr !== "" && sMi !== "" && eHr !== "" && eMi !== "") {
    // 시분 입력 시: 날짜별로 근무슬롯(08:30~17:30)과 겹치는 분 합산, 주말·공휴일 제외, 0.5일 단위 반올림
    const sTimeMi = parseInt(sHr, 10) * 60 + parseInt(sMi, 10);
    const eTimeMi = parseInt(eHr, 10) * 60 + parseInt(eMi, 10);
    let totalDays = 0;
    for (let d = 0; d <= diffDays; d++) {
      if (isOffDay(sDate, d)) continue;
      const dayStartMi = d === 0        ? sTimeMi          : WORK_START_MINUTES;
      const dayEndMi   = d === diffDays ? eTimeMi          : WORK_END_MINUTES;
      const effStart   = Math.max(dayStartMi, WORK_START_MINUTES);
      const effEnd     = Math.min(dayEndMi,   WORK_END_MINUTES);
      if (effEnd > effStart) totalDays += (effEnd - effStart) / WORK_SLOT_MINUTES;
    }
    const rounded = Math.round(totalDays * 2) / 2;
    return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1);
  }

  // 날짜만 입력 시: 주말·공휴일 제외한 영업일 수 (종료일 포함)
  let count = 0;
  for (let d = 0; d <= diffDays; d++) {
    if (!isOffDay(sDate, d)) count++;
  }
  return count > 0 ? String(count) : "0";
}

// ── 승인자 검색 인풋 ──────────────────────────────────────────
function AccountSearchInput({ accountId, onSelect, accounts, placeholder, style, className }: {
  accountId: number | null;
  onSelect: (id: number | null) => void;
  accounts: Account[];
  placeholder?: string;
  style?: React.CSSProperties;
  className?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [dropRect, setDropRect] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    const acc = accounts.find(a => a.id === accountId);
    setText(acc?.username ?? "");
  }, [accountId, accounts]);

  const suggestions = useMemo(() => {
    const q = text.trim();
    if (!q) return accounts.slice(0, 15);
    return accounts.filter(a => a.username.includes(q) || (a.dept ?? "").includes(q)).slice(0, 15);
  }, [text, accounts]);

  function pick(a: Account) { onSelect(a.id); setText(a.username); setOpen(false); }
  function updatePos() {
    if (ref.current) {
      const r = ref.current.getBoundingClientRect();
      setDropRect({ top: r.bottom + 2, left: r.left });
    }
  }
  function handleBlur() {
    setTimeout(() => {
      const q = text.trim();
      if (!q) { onSelect(null); setOpen(false); return; }
      const exact = accounts.find(a => a.username === q);
      if (exact) { onSelect(exact.id); }
      else {
        const prev = accountId ? (accounts.find(a => a.id === accountId)?.username ?? "") : "";
        setText(prev);
        if (!prev) onSelect(null);
      }
      setOpen(false);
    }, 150);
  }

  return (
    <>
      <input ref={ref} value={text}
        onChange={e => { setText(e.target.value); if (!e.target.value) onSelect(null); }}
        onFocus={() => { updatePos(); setOpen(true); }}
        onBlur={handleBlur}
        onKeyDown={e => { if (e.key === "Enter" && suggestions.length === 1) { e.preventDefault(); pick(suggestions[0]); } }}
        placeholder={placeholder} style={style} className={className}
      />
      {open && dropRect && typeof document !== "undefined" && createPortal(
        <div style={{ position: "fixed", top: dropRect.top, left: dropRect.left, minWidth: 200, zIndex: 9999, background: "white", color: "#111", border: "1px solid #bbb", borderRadius: 4, boxShadow: "0 6px 18px rgba(0,0,0,0.15)", maxHeight: 220, overflowY: "auto", fontSize: "9pt", fontFamily: "'Malgun Gothic','맑은 고딕',sans-serif" }}>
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
        </div>, document.body
      )}
    </>
  );
}

function StatusBadge({ status }: { status: string }) {
  const m: Record<string, [string, string]> = {
    draft: ["작성중", "bg-gray-100 text-gray-600"],
    pending: ["승인 요청", "bg-blue-100 text-blue-700"],
    approved: ["승인완료", "bg-green-100 text-green-700"],
    rejected: ["반려", "bg-red-100 text-red-600"],
  };
  const [label, cls] = m[status] ?? [status, "bg-gray-100 text-gray-500"];
  return <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${cls}`}>{label}</span>;
}

// ── 공통 스타일 ──
const bdr = "1px solid #444";
const iPart: React.CSSProperties = { border: "none", borderBottom: "1px solid #444", background: "transparent", fontSize: "10pt", textAlign: "center", outline: "none", fontFamily: "inherit" };
const iLine: React.CSSProperties = { border: "none", borderBottom: "1px solid #444", background: "transparent", fontSize: "10pt", outline: "none", fontFamily: "inherit", width: "100%" };

type StatusFilter = "all" | "draft" | "pending" | "approved" | "rejected";

export default function LeaveLedgerClient() {
  const { user } = useAuth();
  const { viewMode } = useViewMode();
  const isMobile = viewMode === "mobile";
  const canCreate = user ? (isAdmin(user) || hasMenuPermission(user, LR_LEDGER_MENU_HREF, "create")) : false;
  const isManager = user ? (isAdmin(user) || hasMenuPermission(user, LR_LEDGER_MENU_HREF, "update")) : false;

  const [accounts, setAccounts]   = useState<Account[]>([]);
  const [records, setRecords]     = useState<LeaveRequest[]>([]);
  const [printLogs, setPrintLogs] = useState<PrintLog[]>([]);
  const [editingId, setEditingId] = useState<number | "new" | null>(null);
  const [form, setForm]           = useState<FormState>(makeEmptyForm());
  const [saving, setSaving]       = useState(false);
  const [printPending, setPrintPending]     = useState(false);
  const [rejectModal, setRejectModal]       = useState<{ id: number; no: string } | null>(null);
  const [rejectReason, setRejectReason]     = useState("");
  const [signModal, setSignModal]           = useState<LeaveRequest | null>(null);
  const [authorSignPending, setAuthorSignPending] = useState(false);
  const signCanvasRef = useRef<HTMLCanvasElement>(null);
  const signIsDrawing = useRef(false);
  const [listDateFrom, setListDateFrom]     = useState(() => { const t = new Date(), f = new Date(t); f.setMonth(f.getMonth() - 1); return `${f.getFullYear()}-${String(f.getMonth()+1).padStart(2,"0")}-${String(f.getDate()).padStart(2,"0")}`; });
  const [listDateTo, setListDateTo]         = useState(() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`; });
  const [appliedFrom, setAppliedFrom]       = useState(() => { const t = new Date(), f = new Date(t); f.setMonth(f.getMonth() - 1); return `${f.getFullYear()}-${String(f.getMonth()+1).padStart(2,"0")}-${String(f.getDate()).padStart(2,"0")}`; });
  const [appliedTo, setAppliedTo]           = useState(() => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}-${String(t.getDate()).padStart(2,"0")}`; });
  const [dateMode, setDateMode]             = useState<"created" | "leave">("created");
  const [pageSize, setPageSize]             = useState(15);
  const [page, setPage]                     = useState(1);
  const [leaveTypeFilter, setLeaveTypeFilter] = useState("");
  const [authorFilter, setAuthorFilter]     = useState("");
  const [statusFilter, setStatusFilter]     = useState<StatusFilter>("all");
  const pendingAutoFiltered = useRef(false);
  const [defaultApproverId, setDefaultApproverId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen]     = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [holidays, setHolidays]             = useState<Map<string, string>>(new Map());

  const f  = form;
  const sf = (p: Partial<FormState>) => setForm(prev => ({ ...prev, ...p }));

  const load = useCallback(async () => {
    if (!user) return;
    let loaded: LeaveRequest[] = [];
    if (isManager) {
      const { data } = await supabase.from("leave_requests").select("*").order("created_at", { ascending: false });
      loaded = (data as LeaveRequest[] | null) ?? [];
      setRecords(loaded);
    } else {
      const [{ data: asAuthor }, { data: asApprover }] = await Promise.all([
        supabase.from("leave_requests").select("*").eq("author_id", user.id).order("created_at", { ascending: false }),
        supabase.from("leave_requests").select("*").eq("approver_id", user.id).order("created_at", { ascending: false }),
      ]);
      const merged = [...(asAuthor ?? []), ...(asApprover ?? [])];
      const seen = new Set<number>();
      loaded = (merged as LeaveRequest[])
        .filter(r => { if (seen.has(r.id)) return false; seen.add(r.id); return true; })
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setRecords(loaded);
    }
    const ids = loaded.map(r => r.id);
    if (ids.length > 0) {
      const { data: logs } = await supabase.from("print_logs")
        .select("id,doc_type,doc_id,printed_by,printed_at")
        .eq("doc_type", "leave")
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

  useEffect(() => {
    supabase.from("system_settings").select("value").eq("key", "leave_default_approver_id").maybeSingle()
      .then(({ data }) => {
        if (data?.value) setDefaultApproverId(Number(data.value));
      });
  }, []);

  useEffect(() => {
    supabase.from("public_holidays").select("date,name")
      .then(({ data }) => {
        if (data) setHolidays(new Map(data.map((r: { date: string; name: string }) => [r.date, r.name])));
      });
  }, []);

  async function saveDefaultApprover() {
    setSettingsSaving(true);
    try {
      if (defaultApproverId == null) {
        await supabase.from("system_settings").delete().eq("key", "leave_default_approver_id");
      } else {
        await supabase.from("system_settings").upsert(
          { key: "leave_default_approver_id", value: String(defaultApproverId), updated_at: new Date().toISOString() },
          { onConflict: "key" }
        );
      }
      setSettingsOpen(false);
    } catch (e: unknown) {
      alert("저장 실패: " + (e instanceof Error ? e.message : String(e)));
    } finally {
      setSettingsSaving(false);
    }
  }

  // 순수 승인자(관리자 아님)로 첫 진입 시 승인 대기 탭 자동 선택
  useEffect(() => {
    if (pendingAutoFiltered.current || isManager || records.length === 0 || !user) return;
    if (records.some(r => r.approver_id === user.id && r.approval_status === "pending")) {
      setStatusFilter("pending");
    }
    pendingAutoFiltered.current = true;
  }, [records, isManager, user]);

  const isTabActive = useTabIsActive();
  useEffect(() => {
    if (!isTabActive) { setSignModal(null); setRejectModal(null); setAuthorSignPending(false); }
  }, [isTabActive]);

  const activeAccounts = useMemo(() => accounts.filter(a => a.status !== "퇴직"), [accounts]);
  const printCountMap  = useMemo(() => {
    const m: Record<number, number> = {};
    for (const l of printLogs) m[l.doc_id] = (m[l.doc_id] ?? 0) + 1;
    return m;
  }, [printLogs]);
  const approverAcc    = accounts.find(a => a.id === f.approver_id);
  const authorAcc      = accounts.find(a => a.id === user?.id);  // 현재 로그인 사용자 (알림용)
  const editingRecord  = records.find(r => r.id === editingId);
  const documentAuthorAcc = editingRecord
    ? accounts.find(a => a.id === editingRecord.author_id)
    : authorAcc;
  const isApproved     = editingRecord?.approval_status === "approved";
  const approvedAtStr  = isApproved && editingRecord?.approved_at
    ? new Date(editingRecord.approved_at).toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" }).replace(". ", "\/").replace(".", "")
    : null;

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
      .insert({ doc_type: "leave", doc_id: docId, printed_by: user.id })
      .select("id,doc_type,doc_id,printed_by,printed_at")
      .single();
    if (data) setPrintLogs(prev => [data as PrintLog, ...prev]);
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

  function openNew() {
    setForm({ ...makeEmptyForm(), approver_id: defaultApproverId });
    setEditingId("new");
  }
  async function openEdit(r: LeaveRequest, andPrint = false) {
    setForm(recordToForm(r));
    setEditingId(r.id);
    if (!andPrint) return;
    if (!confirmReprint(r.id)) return;
    setPrintPending(true);
  }

  async function save(submitForApproval: boolean, authorSig?: string) {
    if (!user) return;
    if (!f.s_yr || !f.s_mo || !f.s_dy) { alert("시작 날짜를 입력해주세요."); return; }
    if (!f.s_hr || !f.s_mi) { alert("시작 시간을 입력해주세요."); return; }
    if (!f.e_yr || !f.e_mo || !f.e_dy) { alert("종료 날짜를 입력해주세요."); return; }
    if (!f.e_hr || !f.e_mi) { alert("종료 시간을 입력해주세요."); return; }
    { const p = (v: string) => v.padStart(2, "0");
      if (`${p(f.e_yr)}${p(f.e_mo)}${p(f.e_dy)}${p(f.e_hr)}${p(f.e_mi)}` < `${p(f.s_yr)}${p(f.s_mo)}${p(f.s_dy)}${p(f.s_hr)}${p(f.s_mi)}`)
        { alert("종료 일시가 시작 일시보다 이전입니다."); return; } }
    if (!f.reason.trim()) { alert("사유를 입력해주세요."); return; }
    if (submitForApproval && !f.approver_id) { alert("승인자를 지정해주세요."); return; }
    setSaving(true);
    try {
      const corePayload = {
        author_id: editingId === "new" ? user.id : (editingRecord?.author_id ?? user.id),
        leave_type: f.leave_type,
        s_yr: f.s_yr, s_mo: f.s_mo, s_dy: f.s_dy, s_hr: f.s_hr, s_mi: f.s_mi,
        e_yr: f.e_yr, e_mo: f.e_mo, e_dy: f.e_dy, e_hr: f.e_hr, e_mi: f.e_mi,
        duration_days: f.duration_days ? parseFloat(f.duration_days) : null,
        reason: f.reason.trim() || null,
        sub_yr: f.sub_yr, sub_mo: f.sub_mo, sub_dy: f.sub_dy,
        approver_id: f.approver_id,
        approval_status: submitForApproval ? "pending" : "draft",
        submitted_at: submitForApproval ? new Date().toISOString() : null,
      };
      if (editingId === "new") {
        const { data: no, error: ne } = await supabase.rpc("next_doc_no", { p_prefix: "LR" });
        if (ne) throw new Error("문서번호 채번 실패: " + ne.message);
        const { data: inserted, error: ie } = await supabase
          .from("leave_requests")
          .insert({ ...corePayload, request_no: no, author_signature: authorSig ?? null })
          .select("id")
          .single();
        if (ie) throw new Error(ie.message);
        const newRecId = (inserted as { id: number } | null)?.id ?? 0;
        if (submitForApproval && f.approver_id)
          notifyLeaveApprovalRequest({ approverId: f.approver_id, authorId: user.id, authorName: authorAcc?.username || user.name, requestNo: no, requestId: newRecId, leaveType: f.leave_type, period: `${f.s_yr}.${f.s_mo}.${f.s_dy} ~ ${f.e_yr}.${f.e_mo}.${f.e_dy}` }).catch(console.warn);
      } else {
        const updatePayload = authorSig ? { ...corePayload, author_signature: authorSig } : corePayload;
        const { error } = await supabase.from("leave_requests").update(updatePayload).eq("id", editingId!);
        if (error) throw new Error(error.message);
        const rec = records.find(r => r.id === editingId);
        if (submitForApproval && f.approver_id && rec)
          notifyLeaveApprovalRequest({ approverId: f.approver_id, authorId: editingRecord?.author_id ?? user.id, authorName: authorAcc?.username || user.name, requestNo: rec.request_no, requestId: rec.id, leaveType: f.leave_type, period: `${f.s_yr}.${f.s_mo}.${f.s_dy} ~ ${f.e_yr}.${f.e_mo}.${f.e_dy}` }).catch(console.warn);
      }
      await load(); setEditingId(null);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message
        : (e != null && typeof e === "object" && "message" in e) ? String((e as { message: unknown }).message)
        : String(e);
      alert("저장 실패: " + msg);
    } finally { setSaving(false); }
  }

  function handleApprovalRequest() {
    if (!f.s_yr || !f.s_mo || !f.s_dy) { alert("시작 날짜를 입력해주세요."); return; }
    if (!f.s_hr || !f.s_mi) { alert("시작 시간을 입력해주세요."); return; }
    if (!f.e_yr || !f.e_mo || !f.e_dy) { alert("종료 날짜를 입력해주세요."); return; }
    if (!f.e_hr || !f.e_mi) { alert("종료 시간을 입력해주세요."); return; }
    { const p = (v: string) => v.padStart(2, "0");
      if (`${p(f.e_yr)}${p(f.e_mo)}${p(f.e_dy)}${p(f.e_hr)}${p(f.e_mi)}` < `${p(f.s_yr)}${p(f.s_mo)}${p(f.s_dy)}${p(f.s_hr)}${p(f.s_mi)}`)
        { alert("종료 일시가 시작 일시보다 이전입니다."); return; } }
    if (!f.reason.trim()) { alert("사유를 입력해주세요."); return; }
    if (!f.approver_id) { alert("승인자를 지정해주세요."); return; }
    setAuthorSignPending(true);
  }
  async function confirmAuthorSign() {
    if (!signCanvasRef.current) return;
    const sig = signCanvasRef.current.toDataURL("image/png");
    setAuthorSignPending(false);
    await save(true, sig);
  }
  async function authorSignWithRegistered() {
    const mySig = accounts.find(a => a.id === user?.id)?.signature_url;
    if (!mySig) return;
    setAuthorSignPending(false);
    await save(true, mySig);
  }

  async function deleteRecord(id: number, no: string) {
    if (!confirm(`${no} 문서를 삭제하시겠습니까?`)) return;
    const { error } = await supabase.from("leave_requests").delete().eq("id", id);
    if (error) { alert("삭제 실패: " + error.message); return; }
    load();
  }

  useEffect(() => {
    if ((!signModal && !authorSignPending) || !signCanvasRef.current) return;
    const ctx = signCanvasRef.current.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, signCanvasRef.current.width, signCanvasRef.current.height);
  }, [signModal, authorSignPending]);

  function signGetPos(e: React.MouseEvent | React.TouchEvent, canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height;
    if ("touches" in e) return { x: (e.touches[0].clientX - rect.left) * sx, y: (e.touches[0].clientY - rect.top) * sy };
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  }
  function signStart(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    e.preventDefault(); signIsDrawing.current = true;
    const canvas = signCanvasRef.current!;
    const { x, y } = signGetPos(e, canvas);
    canvas.getContext("2d")!.beginPath(); canvas.getContext("2d")!.moveTo(x, y);
  }
  function signMove(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    e.preventDefault();
    if (!signIsDrawing.current || !signCanvasRef.current) return;
    const canvas = signCanvasRef.current;
    const ctx = canvas.getContext("2d")!;
    const { x, y } = signGetPos(e, canvas);
    ctx.lineTo(x, y); ctx.strokeStyle = "#111"; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.stroke();
  }
  function signEnd() { signIsDrawing.current = false; }
  function signClear() {
    if (!signCanvasRef.current) return;
    signCanvasRef.current.getContext("2d")!.clearRect(0, 0, signCanvasRef.current.width, signCanvasRef.current.height);
  }

  async function approveWithSig(sig: string) {
    if (!signModal || !user) return;
    const target = signModal;
    const { error } = await supabase.from("leave_requests")
      .update({ approval_status: "approved", approved_at: new Date().toISOString(), approver_signature: sig })
      .eq("id", target.id);
    if (error) { alert("오류: " + error.message); return; }
    const approverName = authorAcc?.username ?? user.name;
    const authorName   = accounts.find(a => a.id === target.author_id)?.username ?? "";
    notifyLeaveApproved({ authorId: target.author_id, authorName, approverName, requestNo: target.request_no, requestId: target.id, leaveType: target.leave_type }).catch(console.warn);
    if (defaultApproverId && defaultApproverId !== user.id) {
      notifyLeaveApprovedToManager({
        managerId:    defaultApproverId,
        authorName,
        approverName,
        requestNo:    target.request_no,
        requestId:    target.id,
        leaveType:    target.leave_type,
      }).catch(console.warn);
    }
    setSignModal(null); await load();
    if (editingId === target.id) setForm(prev => ({ ...prev }));
  }
  function confirmApprove() {
    if (!signCanvasRef.current) return;
    void approveWithSig(signCanvasRef.current.toDataURL("image/png"));
  }
  function approveWithRegistered() {
    const mySig = accounts.find(a => a.id === user?.id)?.signature_url;
    if (!mySig) return;
    void approveWithSig(mySig);
  }
  async function rejectRecord() {
    if (!rejectModal || !user) return;
    if (!rejectReason.trim()) { alert("반려 사유를 입력해주세요."); return; }
    const { error } = await supabase.from("leave_requests").update({ approval_status: "rejected", rejected_at: new Date().toISOString(), reject_reason: rejectReason.trim() }).eq("id", rejectModal.id);
    if (error) { alert("오류: " + error.message); return; }
    const rec = records.find(r => r.id === rejectModal.id);
    if (rec) notifyLeaveRejected({ authorId: rec.author_id, authorName: accounts.find(a => a.id === rec.author_id)?.username ?? "", approverName: authorAcc?.username ?? user.name, requestNo: rec.request_no, requestId: rec.id, leaveType: rec.leave_type, reason: rejectReason.trim() }).catch(console.warn);
    setRejectModal(null); setRejectReason(""); await load();
  }

  const isApproverOfAny = !!user && records.some(r => r.approver_id === user.id);
  const showAuthorCol   = isManager || isApproverOfAny;

  const canEdit = (r: LeaveRequest) => {
    if (!user) return false;
    if (isAdmin(user)) return true;
    return r.author_id === user.id && r.approval_status !== "approved";
  };
  const canDelete  = (r: LeaveRequest) => canEdit(r);
  const canApprove = (r: LeaveRequest) => !!user && r.approver_id === user.id && r.approval_status === "pending";

  const isReadOnly = !!(editingRecord && !canEdit(editingRecord));

  useEffect(() => {
    const calc = calcDurationDays(f.s_yr, f.s_mo, f.s_dy, f.s_hr, f.s_mi, f.e_yr, f.e_mo, f.e_dy, f.e_hr, f.e_mi, new Set(holidays.keys()));
    sf({ duration_days: calc });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.s_yr, f.s_mo, f.s_dy, f.s_hr, f.s_mi, f.e_yr, f.e_mo, f.e_dy, f.e_hr, f.e_mi, holidays]);

  const sDow = dowKr(f.s_yr, f.s_mo, f.s_dy);
  const eDow = dowKr(f.e_yr, f.e_mo, f.e_dy);

  // 선택 기간 내 공휴일 목록
  const holidaysInRange = useMemo(() => {
    const pad = (v: string) => v.padStart(2, "0");
    if (!f.s_yr || !f.s_mo || !f.s_dy || !f.e_yr || !f.e_mo || !f.e_dy) return [];
    const from = `20${pad(f.s_yr)}-${pad(f.s_mo)}-${pad(f.s_dy)}`;
    const to   = `20${pad(f.e_yr)}-${pad(f.e_mo)}-${pad(f.e_dy)}`;
    const result: { date: string; name: string }[] = [];
    holidays.forEach((name, date) => {
      if (date >= from && date <= to) result.push({ date, name });
    });
    return result.sort((a, b) => a.date.localeCompare(b.date));
  }, [f.s_yr, f.s_mo, f.s_dy, f.e_yr, f.e_mo, f.e_dy, holidays]);

  // 상태 탭 건수
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: records.length, draft: 0, pending: 0, approved: 0, rejected: 0 };
    records.forEach(r => { if (r.approval_status in counts) counts[r.approval_status]++; });
    return counts;
  }, [records]);

  const filtered = useMemo(() => records.filter(r => {
    if (statusFilter !== "all" && r.approval_status !== statusFilter) return false;
    const pad = (v: string | null) => (v ?? "").padStart(2, "0");
    const targetDate = dateMode === "leave"
      ? (r.s_yr ? `20${pad(r.s_yr)}-${pad(r.s_mo)}-${pad(r.s_dy)}` : "")
      : (r.created_at ? r.created_at.slice(0, 10) : "");
    if (appliedFrom && targetDate && targetDate < appliedFrom) return false;
    if (appliedTo   && targetDate && targetDate > appliedTo)   return false;
    if (leaveTypeFilter && r.leave_type !== leaveTypeFilter) return false;
    if (authorFilter.trim()) {
      const author = accounts.find(a => a.id === r.author_id);
      if (!(author?.username ?? "").includes(authorFilter.trim())) return false;
    }
    return true;
  }), [records, statusFilter, appliedFrom, appliedTo, leaveTypeFilter, authorFilter, accounts, dateMode]);

  const totalPages    = Math.ceil(filtered.length / pageSize);
  const pagedFiltered = useMemo(() => filtered.slice((page - 1) * pageSize, page * pageSize), [filtered, page, pageSize]);

  const totalDays = useMemo(() =>
    filtered.filter(r => r.approval_status === "approved").reduce((s, r) => s + (r.duration_days ?? 0), 0),
    [filtered]);

  const sigCol = 1; // 팀장 결재란 고정

  const STATUS_TABS: { key: StatusFilter; label: string }[] = [
    { key: "all",      label: "전체" },
    { key: "draft",    label: "작성중" },
    { key: "pending",  label: "승인요청" },
    { key: "approved", label: "승인완료" },
    { key: "rejected", label: "반려" },
  ];

  return (
    <div className="flex flex-col h-full bg-gray-300 dark:bg-gray-900 text-sm print:block print:bg-white print:h-auto">
      {/* ── 인쇄 CSS ── */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page { size: A4 portrait; margin: 0; }
          .lr-print-hide { display: none !important; }
          #lr-scroll-wrap { overflow: visible !important; height: auto !important; background: white !important; }
          #lr-scroll-wrap > div { overflow: visible !important; min-width: 0 !important; }
          #lr-scroll-wrap > div > div { padding: 0 !important; }
          #lr-print-doc {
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
          #lr-print-doc * {
            color: black !important; background: transparent !important;
            -webkit-text-fill-color: black !important;
          }
          #lr-print-doc input, #lr-print-doc select, #lr-print-doc textarea {
            border: none !important; border-bottom: 1px solid #444 !important;
            outline: none !important; box-shadow: none !important;
          }
          #lr-print-doc input::placeholder, #lr-print-doc textarea::placeholder {
            color: transparent !important; -webkit-text-fill-color: transparent !important;
          }
          #lr-print-doc th, #lr-print-doc td[data-label="true"] {
            background-color: #f0f0f0 !important;
            -webkit-print-color-adjust: exact; print-color-adjust: exact;
          }
          #lr-print-doc input[type="checkbox"] { width: 3.5mm !important; height: 3.5mm !important; }
        }
      ` }} />

      {/* ── 상단 툴바 ── */}
      <div className="lr-print-hide flex items-center justify-between px-4 py-2 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shrink-0">
        <div className="flex items-center gap-2">
          <h1 className="text-sm font-bold text-gray-800 dark:text-gray-100">연차계</h1>
          {user && isAdmin(user) && editingId === null && (
            <button onClick={() => setSettingsOpen(v => !v)}
              title="담당자 설정"
              className="p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded transition-colors">
              ⚙
            </button>
          )}
        </div>
        <div className="flex gap-2">
          {editingId !== null ? (
            <>
              {!isReadOnly && (
                <>
                  <button onClick={handleApprovalRequest} disabled={saving}
                    className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium disabled:opacity-50">
                    {saving ? "제출중…" : "승인 요청"}
                  </button>
                </>
              )}
              {editingRecord && canApprove(editingRecord) && (
                <>
                  <button onClick={() => setSignModal(editingRecord)}
                    className="px-3 py-1.5 text-xs bg-green-600 hover:bg-green-700 text-white rounded font-medium">
                    승인
                  </button>
                  <button onClick={() => { setRejectModal({ id: editingRecord.id, no: editingRecord.request_no }); setRejectReason(""); }}
                    className="px-3 py-1.5 text-xs bg-red-500 hover:bg-red-600 text-white rounded font-medium">
                    반려
                  </button>
                </>
              )}
              <button onClick={async () => {
                if (typeof editingId === "number") {
                  if (!confirmReprint(editingId)) return;
                  window.print();
                  await recordPrint(editingId);
                } else { window.print(); }
              }} className="px-3 py-1.5 text-xs bg-gray-700 hover:bg-gray-900 text-white rounded font-medium">
                🖨️ 인쇄
              </button>
              <button onClick={() => setEditingId(null)}
                className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">
                목록으로
              </button>
            </>
          ) : canCreate && (
            <button onClick={openNew}
              className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium">
              + 새 문서
            </button>
          )}
        </div>
      </div>

      {/* ── 담당자 설정 패널 (관리자 전용) ── */}
      {settingsOpen && user && isAdmin(user) && editingId === null && (
        <div className="lr-print-hide flex items-center gap-3 px-4 py-2.5 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-800 text-xs shrink-0">
          <span className="font-medium text-amber-800 dark:text-amber-300 whitespace-nowrap">기본 담당자</span>
          <AccountSearchInput
            accountId={defaultApproverId}
            onSelect={setDefaultApproverId}
            accounts={activeAccounts}
            placeholder="— 담당자 선택 —"
            className="border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400 w-40"
          />
          <button onClick={saveDefaultApprover} disabled={settingsSaving}
            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded font-medium disabled:opacity-50">
            {settingsSaving ? "저장중…" : "저장"}
          </button>
          <button onClick={() => setSettingsOpen(false)}
            className="px-3 py-1 bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">
            닫기
          </button>
          <span className="text-gray-400 dark:text-gray-500">새 문서 작성 시 승인자 기본값으로 적용됩니다.</span>
        </div>
      )}

      <div id="lr-scroll-wrap" className="flex-1 overflow-auto">

        {/* ════════════════════════════
            문서 뷰 (A4)
        ════════════════════════════ */}
        {editingId !== null && (
          <>
            {/* 보조 바 */}
            <div className="lr-print-hide sticky top-0 z-10 bg-blue-50 dark:bg-blue-950/30 border-b border-blue-200 dark:border-blue-800 text-xs">
              {/* 승인자 행 */}
              <div className="flex flex-wrap items-center gap-3 px-4 py-2">
                <span className="text-gray-500 font-medium whitespace-nowrap">승인자</span>
                {isReadOnly ? (
                  <span className="px-2 py-1 text-gray-700 dark:text-gray-200 font-medium">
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
                {isReadOnly && editingRecord && (
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    editingRecord.approval_status === "pending"  ? "bg-blue-100 text-blue-700" :
                    editingRecord.approval_status === "approved" ? "bg-green-100 text-green-700" :
                    editingRecord.approval_status === "rejected" ? "bg-red-100 text-red-600" :
                    "bg-gray-100 text-gray-600"
                  }`}>
                    {{ draft: "작성중", pending: "승인 요청", approved: "승인완료", rejected: "반려" }[editingRecord.approval_status] ?? editingRecord.approval_status}
                  </span>
                )}
                {editingRecord?.approval_status === "rejected" && editingRecord.reject_reason && (
                  <span className="text-red-600 dark:text-red-400 font-medium">반려 사유: {editingRecord.reject_reason}</span>
                )}
              </div>
              {/* 기간 내 공휴일 행 */}
              {holidaysInRange.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
                  <span className="text-red-600 dark:text-red-400 font-medium whitespace-nowrap">🎌 기간 내 공휴일</span>
                  <span className="text-gray-400 dark:text-gray-500 text-[10px]">(주말·공휴일 자동계산 제외)</span>
                  <div className="flex flex-wrap gap-1.5">
                    {holidaysInRange.map(h => {
                      const [, m, d] = h.date.split("-");
                      return (
                        <span key={h.date}
                          className="px-2 py-0.5 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 rounded-full text-[10px] font-medium whitespace-nowrap">
                          {parseInt(m)}/{parseInt(d)} {h.name}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* A4 문서 */}
            <div className="overflow-x-auto">
              <div className="flex justify-center py-8 print:py-0" style={{ minWidth: "210mm" }}>
                <div id="lr-print-doc" style={{
                  width: "210mm", height: "297mm",
                  overflow: "hidden",
                  boxSizing: "border-box",
                  padding: "18mm 20mm",
                  background: "white", color: "#111",
                  fontFamily: "'Malgun Gothic','맑은 고딕',sans-serif",
                  fontSize: "10pt",
                  display: "flex", flexDirection: "column",
                  boxShadow: "0 4px 24px rgba(0,0,0,0.18)",
                }}>
                  {/* ── 외곽 테두리 박스 ── */}
                  <div style={{ border: "2px solid #333", flex: 1, padding: "12mm 14mm", display: "flex", flexDirection: "column" }}>

                    {/* ── 제목 + 결재란 ── */}
                    <div style={{ display: "flex", alignItems: "flex-start", marginBottom: "12mm" }}>
                      {/* 제목 */}
                      <div style={{ flex: 1, display: "flex", alignItems: "center" }}>
                        <div style={{ fontSize: "40pt", fontWeight: 900, letterSpacing: "4px", lineHeight: 1 }}>
                          <span>(</span>
                          <span style={{ display: "inline-block", minWidth: "80px", textAlign: "center" }}>{f.leave_type}</span>
                          <span>)계</span>
                        </div>
                      </div>

                      {/* 결재란 */}
                      <table style={{ borderCollapse: "collapse", border: bdr }}>
                        <tbody>
                          <tr>
                            <td rowSpan={3} style={{ border: bdr, width: "6mm", fontSize: "9pt", fontWeight: "bold", background: "#f0f0f0", textAlign: "center", verticalAlign: "middle", writingMode: "vertical-rl", letterSpacing: "2px", padding: 0 }}>결재</td>
                            {["담당", "팀장", "임원", "대표", "대표"].map((lbl, i) => (
                              <th key={i} style={{ border: bdr, width: "14mm", height: "7mm", textAlign: "center", fontSize: "8pt", fontWeight: "bold", background: "#f0f0f0", padding: 0 }}>{lbl}</th>
                            ))}
                          </tr>
                          <tr>
                            {[0, 1, 2, 3, 4].map(i => (
                              <td key={i} style={{ border: bdr, width: "14mm", height: "18mm", textAlign: "center", verticalAlign: "middle", padding: "1mm" }}>
                                {i === sigCol && isApproved && editingRecord?.approver_signature && (
                                  <img src={editingRecord.approver_signature} alt="서명" style={{ maxWidth: "100%", maxHeight: "15mm", objectFit: "contain" }} />
                                )}
                              </td>
                            ))}
                          </tr>
                          <tr>
                            {[0, 1, 2, 3, 4].map(i => (
                              <td key={i} style={{ border: bdr, textAlign: "center", fontSize: "9pt", height: "6mm", padding: 0 }}>
                                {i === sigCol && approvedAtStr ? approvedAtStr : "/"}
                              </td>
                            ))}
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* ── 성명 ── */}
                    <div style={{ marginBottom: "8mm", fontSize: "11pt" }}>
                      <span style={{ fontWeight: "bold", marginRight: "6mm" }}>성 명 :</span>
                      <span style={{ borderBottom: "1px solid #444", display: "inline-block", minWidth: "16mm", fontSize: "11pt", paddingBottom: "1mm" }}>
                        {documentAuthorAcc?.username ?? user?.name ?? ""}
                      </span>
                    </div>

                    {/* ── 본문 ── */}
                    <div style={{ marginBottom: "10mm", fontSize: "10.5pt", lineHeight: 1.8 }}>
                      상기 본인은 아래와 같은 사유로 인하여 (
                      <span style={{ fontWeight: "bold", margin: "0 2mm" }}>{f.leave_type}</span>
                      )계를 제출하오니 재가 바랍니다.
                    </div>

                    {/* ── 기간 박스 ── */}
                    <div style={{ border: bdr, padding: "5mm 6mm", marginBottom: "10mm", display: "flex", alignItems: "center", gap: "3mm" }}>
                      <span style={{ fontWeight: "bold", fontSize: "11pt", whiteSpace: "nowrap" }}>기 간 :</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {/* 시작 행 */}
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "nowrap", gap: "0.8mm", fontSize: "10pt", marginBottom: "3mm" }}>
                          <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.s_yr} placeholder="YY" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ s_yr: e.target.value })} />
                          <span>년</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.s_mo} placeholder="MM" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ s_mo: e.target.value })} />
                          <span>월</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.s_dy} placeholder="DD" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ s_dy: e.target.value })} />
                          <span>일(</span>
                          {sDow ? <span style={{ width: "4mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>{sDow}</span>
                                : <span className="lr-print-hide" style={{ width: "4mm", textAlign: "center", color: "#aaa" }}>?</span>}
                          <span>요일)</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.s_hr} placeholder="HH" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ s_hr: e.target.value })} />
                          <span>시</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.s_mi} placeholder="MM" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ s_mi: e.target.value })} />
                          <span>분부터</span>
                        </div>
                        {/* 종료 행 */}
                        <div style={{ display: "flex", alignItems: "center", flexWrap: "nowrap", gap: "0.8mm", fontSize: "10pt" }}>
                          <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.e_yr} placeholder="YY" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ e_yr: e.target.value })} />
                          <span>년</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.e_mo} placeholder="MM" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ e_mo: e.target.value })} />
                          <span>월</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.e_dy} placeholder="DD" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ e_dy: e.target.value })} />
                          <span>일(</span>
                          {eDow ? <span style={{ width: "4mm", textAlign: "center", fontWeight: "bold", color: "#1d4ed8" }}>{eDow}</span>
                                : <span className="lr-print-hide" style={{ width: "4mm", textAlign: "center", color: "#aaa" }}>?</span>}
                          <span>요일)</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.e_hr} placeholder="HH" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ e_hr: e.target.value })} />
                          <span>시</span>
                          <input style={{ ...iPart, width: "6mm" }} maxLength={2} value={f.e_mi} placeholder="MM" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ e_mi: e.target.value })} />
                          <span>분까지</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.8mm", fontSize: "10pt", whiteSpace: "nowrap" }}>
                        <span>(</span>
                        <input style={{ ...iPart, width: "10mm", textAlign: "center", cursor: "default" }} value={f.duration_days} readOnly placeholder="자동" />
                        <span>)일간</span>
                      </div>
                    </div>

                    {/* ── 사유 ── */}
                    <div style={{ marginBottom: "8mm", paddingLeft: "10mm", display: "flex", alignItems: "center", gap: "4mm" }}>
                      <span style={{ fontSize: "11pt", fontWeight: "bold", whiteSpace: "nowrap" }}>사 유 :</span>
                      <input style={{ ...iLine }} value={f.reason} readOnly={isReadOnly} onChange={e => sf({ reason: e.target.value })} placeholder="사유를 입력하세요" />
                    </div>

                    {/* ── 제출일 ── */}
                    <div style={{ marginBottom: "14mm", paddingLeft: "10mm" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "2mm", fontSize: "11pt" }}>
                        <span style={{ fontWeight: "bold" }}>제출일 :</span>
                        <input style={{ ...iPart, width: "8mm" }} maxLength={2} value={f.sub_yr} placeholder="YY" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ sub_yr: e.target.value })} />
                        <span>년</span>
                        <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.sub_mo} placeholder="MM" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ sub_mo: e.target.value })} />
                        <span>월</span>
                        <input style={{ ...iPart, width: "7mm" }} maxLength={2} value={f.sub_dy} placeholder="DD" readOnly={isReadOnly} onFocus={e => e.target.select()} onChange={e => sf({ sub_dy: e.target.value })} />
                        <span>일</span>
                      </div>
                    </div>

                    {/* ── 작성자 + 서명 ── */}
                    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: "10mm", gap: "2mm" }}>
                      <span style={{ fontSize: "11pt", fontWeight: "bold", whiteSpace: "nowrap" }}>작성자 :</span>
                      <span style={{ borderBottom: "1px solid #444", minWidth: "36mm", fontSize: "11pt", paddingBottom: "1mm", display: "inline-block", textAlign: "center" }}>
                        {documentAuthorAcc?.username ?? user?.name ?? ""}
                      </span>
                      <div style={{ width: "14mm", height: "14mm", border: bdr, display: "flex", alignItems: "center", justifyContent: "center", position: "relative", marginLeft: "1mm" }}>
                        <span style={{ fontSize: "8pt", color: "#999" }} className="lr-print-hide">(인)</span>
                        {editingRecord?.author_signature && (
                          <img src={editingRecord.author_signature} alt="작성자 서명" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" }} />
                        )}
                      </div>
                    </div>

                    {/* ── 구분 체크박스 ── */}
                    <div style={{ flex: 1 }} />
                    <div style={{ display: "flex", justifyContent: "center", gap: "4mm", flexWrap: "nowrap", whiteSpace: "nowrap", marginBottom: "4mm", fontSize: "10pt" }}>
                      {LEAVE_TYPES.map(t => (
                        <label key={t} style={{ display: "flex", alignItems: "center", gap: "1.5mm", flexShrink: 0, cursor: isReadOnly ? "default" : "pointer", userSelect: "none" }}>
                          <input
                            type="checkbox"
                            checked={f.leave_type === t}
                            readOnly={isReadOnly}
                            onChange={() => { if (!isReadOnly) sf({ leave_type: t }); }}
                            style={{ width: "3.5mm", height: "3.5mm", accentColor: "#333", cursor: isReadOnly ? "default" : "pointer" }}
                          />
                          <span style={{ fontWeight: f.leave_type === t ? "bold" : "normal" }}>{t}</span>
                        </label>
                      ))}
                    </div>

                  </div>

                  {/* ── 회사명 (테두리 박스 아래) ── */}
                  <div style={{ textAlign: "right", fontSize: "11pt", fontWeight: "bold", marginTop: "5mm" }}>
                    주식회사 대솔E/L
                  </div>
                </div>
              </div>
            </div>
          </>
        )}

        {/* ════════════════════════════
            목록 뷰
        ════════════════════════════ */}
        {editingId === null && (
          <div className="lr-print-hide p-4 space-y-3">

            {/* 상태 탭 */}
            <div className="flex gap-1 flex-wrap">
              {STATUS_TABS.map(tab => (
                <button key={tab.key}
                  onClick={() => { setStatusFilter(tab.key); setPage(1); }}
                  className={`px-3 py-1.5 text-xs rounded-full font-medium transition-colors ${
                    statusFilter === tab.key
                      ? "bg-blue-600 text-white"
                      : "bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700"
                  }`}>
                  {tab.label}
                  <span className={`ml-1.5 text-[10px] ${statusFilter === tab.key ? "text-blue-200" : "text-gray-400"}`}>
                    {statusCounts[tab.key] ?? 0}
                  </span>
                </button>
              ))}
            </div>

            {/* 검색 필터 */}
            <div className="flex flex-wrap items-center gap-2 p-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
              <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">작성일</span>
              <input type="date" value={listDateFrom} onChange={e => setListDateFrom(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { setAppliedFrom(listDateFrom); setAppliedTo(listDateTo); } }}
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400" />
              <span className="text-xs text-gray-400">~</span>
              <input type="date" value={listDateTo} onChange={e => setListDateTo(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { setAppliedFrom(listDateFrom); setAppliedTo(listDateTo); } }}
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400" />
              <button onClick={() => { setAppliedFrom(listDateFrom); setAppliedTo(listDateTo); setPage(1); }}
                className="text-xs px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium whitespace-nowrap">검색</button>
              <label className="flex items-center gap-1 cursor-pointer select-none text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
                <input type="checkbox" checked={dateMode === "created"} onChange={() => { setDateMode("created"); setPage(1); }}
                  className="accent-blue-600" />
                작성일
              </label>
              <label className="flex items-center gap-1 cursor-pointer select-none text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
                <input type="checkbox" checked={dateMode === "leave"} onChange={() => { setDateMode("leave"); setPage(1); }}
                  className="accent-blue-600" />
                연차일
              </label>
              <button onClick={() => {
                const d = new Date();
                const from = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-01`;
                const last = new Date(d.getFullYear(), d.getMonth()+1, 0);
                const to = `${last.getFullYear()}-${String(last.getMonth()+1).padStart(2,"0")}-${String(last.getDate()).padStart(2,"0")}`;
                setListDateFrom(from); setListDateTo(to); setAppliedFrom(from); setAppliedTo(to); setPage(1);
              }} className="text-xs text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap">이번달</button>
              <button onClick={() => {
                const y = new Date().getFullYear();
                setListDateFrom(`${y}-01-01`); setListDateTo(`${y}-12-31`);
                setAppliedFrom(`${y}-01-01`); setAppliedTo(`${y}-12-31`); setPage(1);
              }} className="text-xs text-gray-500 dark:text-gray-400 hover:underline whitespace-nowrap">올해</button>
              <button onClick={() => { setListDateFrom(""); setListDateTo(""); setAppliedFrom(""); setAppliedTo(""); setPage(1); }}
                className="text-xs text-gray-400 dark:text-gray-500 hover:underline whitespace-nowrap">전체</button>
              <div className="w-px h-4 bg-gray-200 dark:bg-gray-600" />
              <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">유형</span>
              <select value={leaveTypeFilter} onChange={e => { setLeaveTypeFilter(e.target.value); setPage(1); }}
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400">
                <option value="">전체</option>
                {LEAVE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              <div className="w-px h-4 bg-gray-200 dark:bg-gray-600" />
              <span className="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">작성자</span>
              <input value={authorFilter} onChange={e => { setAuthorFilter(e.target.value); setPage(1); }}
                placeholder="이름 입력"
                className="text-xs border border-gray-300 dark:border-gray-600 rounded px-2 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400 w-28" />
              <div className="flex items-center gap-1.5 ml-auto text-xs text-gray-500 dark:text-gray-400">
                <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
                  className="border border-gray-300 dark:border-gray-600 rounded px-1.5 py-1 bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 focus:outline-none focus:border-blue-400">
                  {[10, 15, 20, 30, 50].map(n => <option key={n} value={n}>{n}개</option>)}
                </select>
                <span className="text-gray-400">{filtered.length}건</span>
              </div>
            </div>

            {/* 합계 바 (승인완료 탭에서만) */}
            {statusFilter === "approved" && filtered.length > 0 && (
              <div className="flex gap-4 px-4 py-2 bg-blue-50 dark:bg-blue-950/20 border border-blue-100 dark:border-blue-900 rounded-lg text-xs">
                <span>총 일수: <b className="text-blue-700 dark:text-blue-300">{totalDays % 1 === 0 ? totalDays : totalDays.toFixed(1)}일</b></span>
                <span className="text-gray-400">({filtered.length}건)</span>
              </div>
            )}

            {/* 목록: 모바일=카드 / PC=테이블 */}
            {isMobile ? (
              filtered.length === 0 ? (
                <div className="text-center text-sm text-gray-400 py-16">문서가 없습니다.</div>
              ) : (
                <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
                  <div className="divide-y divide-gray-100 dark:divide-gray-700">
                    {pagedFiltered.map(r => {
                      const author = accounts.find(a => a.id === r.author_id);
                      const pad = (v: string | null) => (v ?? "").padStart(2, "0");
                      const sDate = r.s_yr ? `20${r.s_yr}-${pad(r.s_mo)}-${pad(r.s_dy)}` : "—";
                      const eDate = r.e_yr ? `20${r.e_yr}-${pad(r.e_mo)}-${pad(r.e_dy)}` : "";
                      const period = eDate && eDate !== sDate ? `${sDate} ~ ${eDate}` : sDate;
                      const createdDateStr = r.created_at ? r.created_at.slice(0, 10) : "";
                      return (
                        <div key={r.id} className="p-4">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500">{r.request_no}</span>
                              <StatusBadge status={r.approval_status} />
                              <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">{r.leave_type}</span>
                              {(printCountMap[r.id] ?? 0) > 0 && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">🖨️ {printCountMap[r.id]}회</span>
                              )}
                            </div>
                            {createdDateStr && (
                              <span className="text-xs text-gray-400 dark:text-gray-500 whitespace-nowrap shrink-0 tabular-nums">작성 {createdDateStr}</span>
                            )}
                          </div>
                          <p className="font-medium text-gray-800 dark:text-gray-100 mt-1.5">{period}</p>
                          {r.reason && <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5 truncate">{r.reason}</p>}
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
                                <button onClick={() => setSignModal(r)} className="text-xs px-2 py-1 rounded-lg bg-green-50 text-green-600 hover:bg-green-100 dark:bg-green-900/30 dark:text-green-400 font-semibold">승인</button>
                                <button onClick={() => { setRejectModal({ id: r.id, no: r.request_no }); setRejectReason(""); }} className="text-xs px-2 py-1 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400">반려</button>
                              </>
                            )}
                            {canDelete(r) && (
                              <button onClick={() => deleteRecord(r.id, r.request_no)} className="text-xs px-2 py-1 rounded-lg bg-red-50 text-red-500 hover:bg-red-100 dark:bg-red-900/30 dark:text-red-400">삭제</button>
                            )}
                            <button onClick={() => openEdit(r, true)} className="text-xs px-2 py-1 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-300 ml-auto">🖨️ 인쇄</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )
            ) : (
            <div className="bg-white dark:bg-gray-800 rounded border border-gray-200 dark:border-gray-700 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                    <th className="px-3 py-2 text-left font-medium">문서번호</th>
                    <th className="px-3 py-2 text-left font-medium">유형</th>
                    {showAuthorCol && <th className="px-3 py-2 text-left font-medium">작성자</th>}
                    <th className="px-3 py-2 text-left font-medium">작성일</th>
                    <th className="px-3 py-2 text-left font-medium">연차기간</th>
                    <th className="px-3 py-2 text-left font-medium">사유</th>
                    <th className="px-3 py-2 text-center font-medium">상태</th>
                    <th className="px-3 py-2 text-center font-medium">작업</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {filtered.length === 0 && (
                    <tr><td colSpan={showAuthorCol ? 8 : 7} className="text-center py-8 text-gray-400">문서가 없습니다.</td></tr>
                  )}
                  {pagedFiltered.map(r => {
                    const author = accounts.find(a => a.id === r.author_id);
                    const createdDateStr = r.created_at ? r.created_at.slice(0, 10) : "—";
                    const period = r.s_yr ? `20${r.s_yr}/${r.s_mo}/${r.s_dy}` : "—";
                    return (
                      <tr key={r.id} className="hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200">
                        <td className="px-3 py-2 font-mono text-blue-600 dark:text-blue-400">{r.request_no}</td>
                        <td className="px-3 py-2">{r.leave_type}</td>
                        {showAuthorCol && <td className="px-3 py-2">{author?.username ?? "—"}</td>}
                        <td className="px-3 py-2 tabular-nums text-gray-500 dark:text-gray-400">{createdDateStr}</td>
                        <td className="px-3 py-2">{period}</td>
                        <td className="px-3 py-2 max-w-[120px] truncate">{r.reason ?? "—"}</td>
                        <td className="px-3 py-2 text-center">
                          <div className="inline-flex items-center gap-1 flex-wrap justify-center">
                            <StatusBadge status={r.approval_status} />
                            {(printCountMap[r.id] ?? 0) > 0 && (
                              <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">🖨️ {printCountMap[r.id]}회</span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1 justify-center flex-wrap">
                            {canApprove(r) ? (
                              <button onClick={() => openEdit(r)}
                                className="px-2 py-0.5 text-xs bg-indigo-600 hover:bg-indigo-700 text-white rounded font-medium">보기</button>
                            ) : canEdit(r) ? (
                              <button onClick={() => openEdit(r)}
                                className="px-2 py-0.5 text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 dark:bg-gray-600 dark:hover:bg-gray-500 dark:text-gray-200 rounded">수정</button>
                            ) : (
                              <button onClick={() => openEdit(r)}
                                className="px-2 py-0.5 text-xs bg-blue-50 hover:bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:hover:bg-blue-900/50 dark:text-blue-300 rounded">내용 확인</button>
                            )}
                            <button onClick={() => openEdit(r, true)}
                              className="px-2 py-0.5 text-xs bg-gray-100 hover:bg-gray-200 text-gray-700 dark:bg-gray-700 dark:hover:bg-gray-600 dark:text-gray-200 rounded">인쇄</button>
                            {canApprove(r) && (
                              <>
                                <button onClick={() => setSignModal(r)}
                                  className="px-2 py-0.5 text-xs bg-green-100 hover:bg-green-200 text-green-700 rounded">승인</button>
                                <button onClick={() => { setRejectModal({ id: r.id, no: r.request_no }); setRejectReason(""); }}
                                  className="px-2 py-0.5 text-xs bg-red-100 hover:bg-red-200 text-red-700 rounded">반려</button>
                              </>
                            )}
                            {canDelete(r) && (
                              <button onClick={() => deleteRecord(r.id, r.request_no)}
                                className="px-2 py-0.5 text-xs text-red-500 hover:text-red-700">삭제</button>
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
              <div className="flex items-center justify-end gap-2 text-xs">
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
        )}
      </div>

      {/* ── 서명 모달 ── */}
      {signModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setSignModal(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-2xl w-80" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold mb-3 text-gray-800 dark:text-gray-100">승인 서명</h3>
            <canvas ref={signCanvasRef} width={280} height={140}
              className="border border-gray-300 rounded w-full touch-none cursor-crosshair bg-white"
              onMouseDown={signStart} onMouseMove={signMove} onMouseUp={signEnd} onMouseLeave={signEnd}
              onTouchStart={signStart} onTouchMove={signMove} onTouchEnd={signEnd}
            />
            <div className="flex gap-2 mt-3">
              <button onClick={signClear} className="flex-1 px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 rounded">지우기</button>
              {accounts.find(a => a.id === user?.id)?.signature_url && (
                <button onClick={approveWithRegistered} className="flex-1 px-3 py-1.5 text-xs bg-purple-100 hover:bg-purple-200 text-purple-700 rounded">등록 서명 사용</button>
              )}
              <button onClick={confirmApprove} className="flex-1 px-3 py-1.5 text-xs bg-green-600 hover:bg-green-700 text-white rounded font-medium">승인 확정</button>
            </div>
          </div>
        </div>
      )}

      {/* ── 작성자 서명 모달 (승인 요청 시) ── */}
      {authorSignPending && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setAuthorSignPending(false)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-2xl w-80" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold mb-1 text-gray-800 dark:text-gray-100">승인 요청 — 작성자 서명</h3>
            <p className="text-xs text-gray-400 mb-3">서명 후 승인자에게 전달됩니다.</p>
            {accounts.find(a => a.id === user?.id)?.signature_url && (
              <button onClick={authorSignWithRegistered}
                className="w-full mb-3 py-2 text-xs bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded-lg border border-blue-200 dark:border-blue-700 font-semibold">
                ✅ 등록된 서명으로 바로 제출
              </button>
            )}
            <div className="relative border-2 border-gray-300 rounded-lg overflow-hidden bg-white" style={{ touchAction: "none" }}>
              <canvas ref={signCanvasRef} width={280} height={140}
                className="w-full touch-none cursor-crosshair block"
                style={{ height: "110px" }}
                onMouseDown={signStart} onMouseMove={signMove} onMouseUp={signEnd} onMouseLeave={signEnd}
                onTouchStart={signStart} onTouchMove={signMove} onTouchEnd={signEnd}
              />
              <span className="absolute bottom-1 right-2 text-[10px] text-gray-300 pointer-events-none select-none">서명란</span>
            </div>
            <div className="flex gap-2 mt-3">
              <button onClick={signClear} className="px-3 py-1.5 text-xs bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 rounded border border-gray-300">지우기</button>
              <button onClick={confirmAuthorSign} className="flex-1 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded font-medium">서명 후 제출</button>
              <button onClick={() => setAuthorSignPending(false)} className="px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">취소</button>
            </div>
          </div>
        </div>
      )}

      {/* ── 반려 모달 ── */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center" onClick={() => setRejectModal(null)}>
          <div className="bg-white dark:bg-gray-800 rounded-xl p-6 shadow-2xl w-80" onClick={e => e.stopPropagation()}>
            <h3 className="text-sm font-bold mb-3 text-gray-800 dark:text-gray-100">반려 사유</h3>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3}
              placeholder="반려 사유를 입력하세요"
              className="w-full border border-gray-300 dark:border-gray-600 rounded px-2 py-1.5 text-xs bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 resize-none" />
            <div className="flex gap-2 mt-3">
              <button onClick={() => setRejectModal(null)} className="flex-1 px-3 py-1.5 text-xs bg-gray-200 hover:bg-gray-300 dark:bg-gray-600 dark:hover:bg-gray-500 text-gray-700 dark:text-gray-200 rounded font-medium">취소</button>
              <button onClick={rejectRecord} className="flex-1 px-3 py-1.5 text-xs bg-red-600 hover:bg-red-700 text-white rounded font-medium">반려</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
