"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth, isAdmin, hasMenuPermission } from "@/context/AuthContext";
import { useReloadOnActivate } from "@/context/TabActivationContext";
import { useViewMode } from "@/context/ViewModeContext";
import { supabase } from "@/lib/supabase";
import { fmtNum } from "@/lib/format";
import { useSiteKeywordMap } from "@/lib/useSiteKeywordMap";

const MENU_HREF = "/quotes";

type Status = "작성중" | "발행" | "승인" | "취소";
type StatusFilter = Status | "all";

interface QuoteRow {
  id: number;
  quote_no: string;
  quote_date: string;
  site_name: string | null;
  elevator_name: string | null;
  work_title: string | null;
  customer_name: string | null;
  total_amount: number;
  status: Status;
  created_by_name: string | null;
  created_at: string;
  quote_items?: { material_name: string; spec: string | null; sort_order: number }[];
}

export default function QuotesListClient() {
  const { user } = useAuth();
  const { viewMode } = useViewMode();
  const isMobile = viewMode === "mobile";
  const [rows, setRows] = useState<QuoteRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const siteKeywordMap = useSiteKeywordMap();
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = (() => { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 10); })();
  const [dateFrom, setDateFrom] = useState(monthAgo);
  const [dateTo, setDateTo]     = useState(today);
  const [page, setPage]         = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // 처리 중
  const [actionId, setActionId] = useState<number | null>(null);
  const [showQuoteNo, setShowQuoteNo] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data } = await supabase
      .from("quotes")
      .select("id, quote_no, quote_date, site_name, elevator_name, work_title, customer_name, total_amount, status, created_by_name, created_at, quote_items(material_name, spec, sort_order)")
      .order("quote_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(500);
    setRows((data ?? []) as QuoteRow[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useReloadOnActivate(load);
  useEffect(() => {
    const onChanged = () => { load(); };
    window.addEventListener("ds:quotes_changed", onChanged);
    return () => window.removeEventListener("ds:quotes_changed", onChanged);
  }, [load]);

  if (!user) return <div className="p-8 text-center text-sm text-gray-500">로그인이 필요합니다.</div>;
  const admin = isAdmin(user);
  const canRead = admin || hasMenuPermission(user, MENU_HREF, "read");
  // 견적서 작성 메뉴(/quotes/new) 권한이 있어야 작성 버튼 노출 (없으면 클릭 시 대시보드로 리다이렉트됨)
  const canCreate = admin || hasMenuPermission(user, "/quotes/new", "read");
  // 삭제 권한 — /quotes:create 권한으로 위임. 권한모달 "견적서 목록 > 등록" 체크.
  const canDelete = admin || hasMenuPermission(user, MENU_HREF, "create");
  // 결재 권한(발행·승인·취소) — /quotes:update 권한으로 위임. 권한모달 "견적서 목록 > 수정" 체크.
  const canApprove = admin || hasMenuPermission(user, MENU_HREF, "update");
  if (!canRead) {
    return (
      <div className="p-12 text-center">
        <div className="text-5xl mb-3">🔒</div>
        <div className="text-base font-semibold text-gray-700 dark:text-gray-200">접근 권한이 없습니다</div>
      </div>
    );
  }

  const filtered = rows
    .filter(r => statusFilter === "all" ? true : r.status === statusFilter)
    .filter(r => {
      const d = r.created_at ? r.created_at.slice(0, 10) : "";
      return (!dateFrom || !d || d >= dateFrom) && (!dateTo || !d || d <= dateTo);
    })
    .filter(r => {
      if (!search.trim()) return true;
      const s = search.trim().toLowerCase();
      const siteLc = (r.site_name ?? "").trim().toLowerCase();
      return (r.quote_no?.toLowerCase().includes(s))
        || siteLc.includes(s)
        || (siteKeywordMap.get(siteLc) ?? "").includes(s)
        || ((r.work_title ?? "").toLowerCase().includes(s))
        || ((r.customer_name ?? "").toLowerCase().includes(s));
    });

  const totalPages    = Math.ceil(filtered.length / pageSize) || 1;
  const pagedFiltered = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function deleteQuote(id: number, quoteNo: string) {
    if (!canDelete) return;
    if (!confirm(`견적서 ${quoteNo} 을(를) 삭제하시겠습니까?\n(라인도 함께 삭제됩니다)`)) return;
    setActionId(id);
    try {
      const { error } = await supabase.from("quotes").delete().eq("id", id);
      if (error) throw error;
      await load();
    } catch (e) {
      alert(`삭제 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setActionId(null);
    }
  }

  async function changeStatus(id: number, next: Status) {
    setActionId(id);
    try {
      const { error } = await supabase.from("quotes").update({ status: next, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      await load();
    } catch (e) {
      alert(`상태 변경 실패: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setActionId(null);
    }
  }

  const counts = {
    작성중: rows.filter(r => r.status === "작성중").length,
    발행:   rows.filter(r => r.status === "발행").length,
    승인:   rows.filter(r => r.status === "승인").length,
    취소:   rows.filter(r => r.status === "취소").length,
  };

  const statusBadgeCls = (s: Status) =>
    s === "발행"   ? "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300"
    : s === "승인" ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300"
    : s === "취소" ? "bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-300"
    :                "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300";

  return (
    <div className="min-h-full bg-gray-50 dark:bg-gray-900">
      {/* 헤더 */}
      <div className={`bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 ${isMobile ? "flex flex-col gap-2" : "flex items-center justify-between px-6 py-4"}`}>
        <div>
          <h1 className="text-xl font-bold text-gray-900 dark:text-white">견적서 목록</h1>
          <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mt-0.5">총 {rows.length}건</p>
        </div>
        {canCreate && (
          <Link href="/quotes/new"
            className={`px-4 py-2 rounded bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 ${isMobile ? "text-center" : ""}`}>
            + 견적서 작성
          </Link>
        )}
      </div>

      {/* 필터바 */}
      <div className={`bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 py-3 ${isMobile ? "flex flex-col gap-2" : "px-6 flex flex-wrap items-center gap-3"}`}>
        <div className="flex items-center gap-1.5">
          <input type="date" value={dateFrom} onChange={e => { setDateFrom(e.target.value); setPage(1); }}
            className={`px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-gray-100 ${isMobile ? "flex-1" : ""}`} />
          <span className="text-gray-400 text-xs">~</span>
          <input type="date" value={dateTo} onChange={e => { setDateTo(e.target.value); setPage(1); }}
            className={`px-2 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-gray-100 ${isMobile ? "flex-1" : ""}`} />
        </div>
        <div className="flex gap-1 flex-wrap">
          {(["all","작성중","발행","승인","취소"] as StatusFilter[]).map(f => {
            const active = statusFilter === f;
            const activeCls =
              f === "작성중" ? "bg-gray-600 text-white border-gray-600 shadow-sm" :
              f === "발행"   ? "bg-blue-600 text-white border-blue-600 shadow-sm" :
              f === "승인"   ? "bg-green-600 text-white border-green-600 shadow-sm" :
              f === "취소"   ? "bg-red-500 text-white border-red-500 shadow-sm" :
                                "bg-gray-900 text-white border-gray-900 shadow-sm";
            return (
              <button key={f} type="button" onClick={() => { setStatusFilter(f); setPage(1); }}
                className={`px-3 py-1 text-[11px] font-semibold rounded-full border ${
                  active
                    ? activeCls
                    : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600"
                }`}>
                {f === "all" ? `전체 (${rows.length})` : `${f} (${counts[f as Status]})`}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <input type="text" lang="ko" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}
            placeholder="견적번호·현장·작업명·고객 검색"
            className={`px-3 py-1.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-xs ${isMobile ? "flex-1" : "flex-1 max-w-md"}`} />
        </div>
        <label className="flex items-center gap-1.5 cursor-pointer select-none text-xs text-gray-600 dark:text-gray-300 whitespace-nowrap">
          <input type="checkbox" checked={showQuoteNo} onChange={e => setShowQuoteNo(e.target.checked)} className="w-3.5 h-3.5 accent-blue-600" />
          견적번호 표시
        </label>
        <div className={`flex items-center gap-2 ${isMobile ? "" : "ml-auto"}`}>
          <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
            className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-xs text-gray-900 dark:text-gray-100">
            {[10, 15, 20, 30, 50].map(n => <option key={n} value={n}>{n}개</option>)}
          </select>
          <span className="text-xs text-gray-400 whitespace-nowrap">{filtered.length}건</span>
        </div>
      </div>

      {/* 목록 */}
      <div className={`${isMobile ? "px-3 py-3" : "px-6 py-4"}`}>
        {isMobile ? (
          /* 모바일: 카드 리스트 */
          <div className="space-y-2">
            {loading && <div className="text-center py-8 text-xs text-gray-500">로딩 중...</div>}
            {!loading && filtered.length === 0 && (
              <div className="text-center py-12 text-xs text-gray-500">조건에 맞는 견적서가 없습니다.</div>
            )}
            {!loading && pagedFiltered.map(r => (
              <div key={r.id} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4">
                <div className="flex items-start justify-between gap-2">
                  {showQuoteNo
                    ? <Link href={`/quotes/detail?id=${r.id}`} className="font-mono text-sm font-bold text-blue-600 dark:text-blue-400 hover:underline">{r.quote_no}</Link>
                    : <span />
                  }
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadgeCls(r.status)}`}>{r.status}</span>
                </div>
                <div className="mt-1.5 text-xs text-gray-700 dark:text-gray-300 font-medium truncate">{r.work_title ?? "-"}</div>
                {(() => {
                  const first = r.quote_items?.slice().sort((a, b) => a.sort_order - b.sort_order).find(i => i.material_name?.trim());
                  return first ? <div className="truncate text-[10px] text-gray-400 dark:text-gray-500">{first.material_name}</div> : null;
                })()}
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
                  <span>{r.site_name ?? "-"}{r.elevator_name ? ` (${r.elevator_name})` : ""}</span>
                  <span>견적 {r.quote_date}</span>
                  <span>작성 {r.created_at ? r.created_at.slice(0, 10) : "-"}</span>
                  {r.customer_name && <span>{r.customer_name}</span>}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-sm font-bold tabular-nums text-gray-800 dark:text-gray-100">{fmtNum(r.total_amount)}원</span>
                  <div className="flex gap-1">
                    <Link href={`/quotes/detail?id=${r.id}`}
                      className="px-3 py-1 text-xs rounded bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-semibold">상세</Link>
                    {canApprove && r.status === "작성중" && (
                      <button type="button" disabled={actionId === r.id} onClick={() => changeStatus(r.id, "발행")}
                        className="px-3 py-1 text-xs rounded bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 font-semibold disabled:opacity-50">발행</button>
                    )}
                    {canDelete && (
                      <button type="button" disabled={actionId === r.id} onClick={() => deleteQuote(r.id, r.quote_no)}
                        className="px-3 py-1 text-xs rounded bg-red-50 dark:bg-red-900/40 text-red-700 dark:text-red-300 font-semibold disabled:opacity-50">삭제</button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {!loading && totalPages > 1 && (
              <div className="flex justify-end items-center gap-1 pt-2 text-xs text-gray-600 dark:text-gray-300">
                <button disabled={page <= 1} onClick={() => setPage(1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">«</button>
                <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">‹</button>
                <span className="px-3 py-1">{page} / {totalPages}</span>
                <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">›</button>
                <button disabled={page >= totalPages} onClick={() => setPage(totalPages)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">»</button>
              </div>
            )}
          </div>
        ) : (
          /* PC: 테이블 */
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 dark:bg-gray-700/50 border-b border-gray-200 dark:border-gray-700">
                  <tr className="text-center text-[11px] font-bold text-gray-600 dark:text-gray-300 uppercase tracking-wider">
                    {showQuoteNo && <th className="px-3 py-2.5">견적번호</th>}
                    <th className="px-3 py-2.5">견적일</th>
                    <th className="px-3 py-2.5">작성일</th>
                    <th className="px-3 py-2.5">현장 / 호기</th>
                    <th className="px-3 py-2.5">작업명</th>
                    <th className="px-3 py-2.5">자재명</th>
                    <th className="px-3 py-2.5">고객</th>
                    <th className="px-3 py-2.5">금액</th>
                    <th className="px-3 py-2.5">상태</th>
                    <th className="px-3 py-2.5">작성자</th>
                    <th className="px-3 py-2.5">액션</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {loading && <tr><td colSpan={showQuoteNo ? 11 : 10} className="text-center py-8 text-xs text-gray-500">로딩 중...</td></tr>}
                  {!loading && filtered.length === 0 && (
                    <tr><td colSpan={showQuoteNo ? 11 : 10} className="text-center py-12 text-xs text-gray-500">조건에 맞는 견적서가 없습니다.</td></tr>
                  )}
                  {!loading && pagedFiltered.map(r => (
                    <tr key={r.id} className="text-center hover:bg-gray-50 dark:hover:bg-gray-700/30">
                      {showQuoteNo && (
                        <td className="px-3 py-2.5 font-mono text-xs text-blue-600 dark:text-blue-400">
                          <Link href={`/quotes/detail?id=${r.id}`} className="hover:underline">{r.quote_no}</Link>
                        </td>
                      )}
                      <td className="px-3 py-2.5 text-xs text-gray-600 dark:text-gray-400">{r.quote_date}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-600 dark:text-gray-400">{r.created_at ? r.created_at.slice(0, 10) : "-"}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-700 dark:text-gray-300">
                        {r.site_name ?? "-"}{r.elevator_name && <span className="text-gray-400 ml-1">({r.elevator_name})</span>}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-700 dark:text-gray-300 max-w-[180px] truncate">{r.work_title ?? "-"}</td>
                      <td className="px-3 py-2.5 text-xs text-gray-700 dark:text-gray-300 max-w-[200px]">
                        {(() => {
                          const first = r.quote_items?.slice().sort((a, b) => a.sort_order - b.sort_order).find(i => i.material_name?.trim());
                          if (!first) return "-";
                          return (
                            <>
                              <div className="truncate">{first.material_name}</div>
                              {first.spec?.trim() && <div className="truncate text-[10px]">{first.spec}</div>}
                            </>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-700 dark:text-gray-300">{r.customer_name ?? "-"}</td>
                      <td className="px-3 py-2.5 text-xs font-bold text-gray-800 dark:text-gray-100 tabular-nums">{fmtNum(r.total_amount)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeCls(r.status)}`}>{r.status}</span>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-gray-500 dark:text-gray-400">{r.created_by_name ?? "-"}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex justify-center gap-1">
                          <Link href={`/quotes/detail?id=${r.id}`}
                            className="px-2 py-0.5 text-[11px] rounded bg-blue-50 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100">상세</Link>
                          {canApprove && r.status === "작성중" && (
                            <button type="button" disabled={actionId === r.id} onClick={() => changeStatus(r.id, "발행")}
                              className="px-2 py-0.5 text-[11px] rounded bg-emerald-50 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 disabled:opacity-50">발행</button>
                          )}
                          {canDelete && (
                            <button type="button" disabled={actionId === r.id} onClick={() => deleteQuote(r.id, r.quote_no)}
                              className="px-2 py-0.5 text-[11px] rounded bg-red-50 dark:bg-red-900/40 text-red-700 dark:text-red-300 hover:bg-red-100 disabled:opacity-50">삭제</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!loading && totalPages > 1 && (
              <div className="flex justify-end items-center gap-1 px-4 py-2 border-t border-gray-100 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-300">
                <button disabled={page <= 1} onClick={() => setPage(1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">«</button>
                <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">‹</button>
                <span className="px-3 py-1">{page} / {totalPages}</span>
                <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">›</button>
                <button disabled={page >= totalPages} onClick={() => setPage(totalPages)} className="px-2 py-1 rounded border border-gray-200 dark:border-gray-700 disabled:opacity-30 hover:bg-gray-100 dark:hover:bg-gray-700">»</button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
