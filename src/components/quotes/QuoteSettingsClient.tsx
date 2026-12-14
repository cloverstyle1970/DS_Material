"use client";

import { useEffect, useState } from "react";
import { useAuth, isAdmin, hasMenuPermission } from "@/context/AuthContext";
import { useViewMode } from "@/context/ViewModeContext";
import { supabase } from "@/lib/supabase";
import { fmtNum, parseNum } from "@/lib/format";

const MENU_HREF = "/quotes/settings";

interface Settings {
  default_direct_labor: number;
  indirect_labor_rate: number;
  overhead_rate: number;
  profit_rate: number;
  truncate_unit: number;
  safety_management_rate: number;       // 안전관리비 요율 (%) — 예: 3.09
  safety_management_multiplier: number; // 가산 배수 — 예: 1.2
  safety_management_threshold: number;  // 적용 기준 금액 (자재+인건 > 이 금액 시 적용)
}

const EMPTY: Settings = {
  default_direct_labor: 0,
  indirect_labor_rate: 8,
  overhead_rate: 10,
  profit_rate: 8,
  truncate_unit: 1000,
  safety_management_rate: 3.09,
  safety_management_multiplier: 1.2,
  safety_management_threshold: 20_000_000,
};

export default function QuoteSettingsClient() {
  const { user } = useAuth();
  const [s, setS] = useState<Settings>(EMPTY);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase
        .from("quote_settings")
        .select("default_direct_labor, indirect_labor_rate, overhead_rate, profit_rate, truncate_unit, safety_management_rate, safety_management_multiplier, safety_management_threshold")
        .eq("id", 1).single();
      if (data) {
        setS({
          default_direct_labor: data.default_direct_labor ?? 0,
          indirect_labor_rate:  Number(data.indirect_labor_rate ?? 8),
          overhead_rate:        Number(data.overhead_rate ?? 10),
          profit_rate:          Number(data.profit_rate ?? 8),
          truncate_unit:        Number(data.truncate_unit ?? 1000),
          safety_management_rate:       Number(data.safety_management_rate ?? 3.09),
          safety_management_multiplier: Number(data.safety_management_multiplier ?? 1.2),
          safety_management_threshold:  Number(data.safety_management_threshold ?? 20_000_000),
        });
      } else if (error) {
        setMessage({ type: "error", text: `로드 실패: ${error.message}` });
      }
      setLoaded(true);
    })();
  }, []);

  const { viewMode } = useViewMode();
  const isMobile = viewMode === "mobile";

  if (!user) return <div className="p-8 text-center text-sm text-gray-500">로그인이 필요합니다.</div>;
  const admin = isAdmin(user);
  const canRead   = admin || hasMenuPermission(user, MENU_HREF, "read");
  const canUpdate = admin || hasMenuPermission(user, MENU_HREF, "update");
  if (!canRead) {
    return (
      <div className="p-12 text-center">
        <div className="text-5xl mb-3">🔒</div>
        <div className="text-base font-semibold text-gray-700 dark:text-gray-200">접근 권한이 없습니다</div>
      </div>
    );
  }

  function patch(p: Partial<Settings>) {
    setS(prev => ({ ...prev, ...p }));
  }

  async function save() {
    setMessage(null);
    if (!canUpdate) { setMessage({ type: "error", text: "수정 권한이 없습니다." }); return; }
    setSaving(true);
    try {
      const { error } = await supabase.from("quote_settings").update({
        default_direct_labor: s.default_direct_labor,
        indirect_labor_rate:  s.indirect_labor_rate,
        overhead_rate:        s.overhead_rate,
        profit_rate:          s.profit_rate,
        truncate_unit:        s.truncate_unit,
        safety_management_rate:       s.safety_management_rate,
        safety_management_multiplier: s.safety_management_multiplier,
        safety_management_threshold:  s.safety_management_threshold,
        updated_at: new Date().toISOString(),
      }).eq("id", 1);
      if (error) throw error;
      setMessage({ type: "success", text: "설정이 저장되었습니다." });
    } catch (e) {
      setMessage({ type: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setSaving(false);
    }
  }

  const sectionCls = "bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5";
  const labelCls   = "block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1";
  const inputCls   = "w-full px-3 py-2 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-sm text-gray-900 dark:text-gray-100";

  return (
    <div className="min-h-full bg-gray-50 dark:bg-gray-900">
      <div className={`bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 ${isMobile ? "px-4 py-3" : "px-6 py-4"}`}>
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">견적 기본 설정</h1>
        <p className="text-sm font-medium text-gray-700 dark:text-gray-300 mt-1">기본 인건비·요율·회사 정보 (견적서 작성 시 자동 적용)</p>
      </div>

      <div className={`space-y-4 max-w-3xl ${isMobile ? "p-3" : "p-6"}`}>
        {!loaded ? (
          <div className="text-center py-12 text-sm text-gray-500">로딩 중...</div>
        ) : (
          <>
            {/* 인건비/요율 */}
            <div className={sectionCls}>
              <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-3">💰 인건비 · 요율 기본값</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>기본 직접인건비 (원)</label>
                  <input type="text" inputMode="numeric"
                    value={s.default_direct_labor === 0 ? "" : fmtNum(s.default_direct_labor)}
                    onChange={e => patch({ default_direct_labor: parseNum(e.target.value) })}
                    placeholder="0" className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">견적서 작성 시 직접인건비 칸에 자동 입력</div>
                </div>
                <div></div>
                <div>
                  <label className={labelCls}>간접인건비율 (%)</label>
                  <input type="text" inputMode="decimal" value={s.indirect_labor_rate}
                    onChange={e => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      patch({ indirect_labor_rate: v === "" ? 0 : Number(v) });
                    }}
                    className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">간접 = 직접인건비 × 이 비율</div>
                </div>
                <div>
                  <label className={labelCls}>일반관리비율 (%)</label>
                  <input type="text" inputMode="decimal" value={s.overhead_rate}
                    onChange={e => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      patch({ overhead_rate: v === "" ? 0 : Number(v) });
                    }}
                    className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">(자재비 + 인건비) × 이 비율</div>
                </div>
                <div>
                  <label className={labelCls}>이윤율 (%)</label>
                  <input type="text" inputMode="decimal" value={s.profit_rate}
                    onChange={e => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      patch({ profit_rate: v === "" ? 0 : Number(v) });
                    }}
                    className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">(인건비 + 일반관리비) × 이 비율</div>
                </div>
                <div>
                  <label className={labelCls}>절사 단위 (원)</label>
                  <input type="text" inputMode="numeric"
                    value={s.truncate_unit === 0 ? "" : fmtNum(s.truncate_unit)}
                    onChange={e => patch({ truncate_unit: parseNum(e.target.value) })}
                    placeholder="1000" className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">합계 소수단위 절사. 예: 1000 → 끝 3자리 절사, 100 → 끝 2자리 절사</div>
                </div>
              </div>
            </div>

            {/* 안전관리비 */}
            <div className={sectionCls}>
              <h2 className="text-sm font-bold text-gray-800 dark:text-gray-100 mb-3">🦺 안전관리비 자동 적용</h2>
              <div className="text-[11px] text-gray-500 dark:text-gray-400 mb-3">
                자재비+인건비 합계가 기준 금액을 넘으면 <b>안전관리비 = 인건비 × 요율(%) × 가산배수</b>로 자동 산출돼 견적서에 표시됩니다.
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>적용 기준 금액 (원)</label>
                  <input type="text" inputMode="numeric"
                    value={s.safety_management_threshold === 0 ? "" : fmtNum(s.safety_management_threshold)}
                    onChange={e => patch({ safety_management_threshold: parseNum(e.target.value) })}
                    placeholder="20,000,000" className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">자재비+인건비 &gt; 이 금액 시 자동 적용</div>
                </div>
                <div>
                  <label className={labelCls}>안전관리비 요율 (%)</label>
                  <input type="text" inputMode="decimal" value={s.safety_management_rate}
                    onChange={e => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      patch({ safety_management_rate: v === "" ? 0 : Number(v) });
                    }}
                    className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">법정 요율 (예: 3.09)</div>
                </div>
                <div>
                  <label className={labelCls}>가산 배수</label>
                  <input type="text" inputMode="decimal" value={s.safety_management_multiplier}
                    onChange={e => {
                      const v = e.target.value.replace(/[^0-9.]/g, "");
                      patch({ safety_management_multiplier: v === "" ? 0 : Number(v) });
                    }}
                    className={inputCls + " text-right tabular-nums"} />
                  <div className="text-[11px] text-gray-500 mt-1">관리자 가산율 (예: 1.2)</div>
                </div>
              </div>
            </div>

            {/* 안내 */}
            <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl px-4 py-3 text-xs text-blue-700 dark:text-blue-300">
              💡 회사 정보(상호·사업자번호·주소·연락처·대표자)는 <span className="font-semibold">데이터관리 → 회사 정보 관리</span> 메뉴에서 수정합니다.
            </div>

            {/* 저장 */}
            <div className={sectionCls}>
              {message && (
                <div className={`mb-3 text-xs px-3 py-2 rounded ${
                  message.type === "success" ? "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300"
                                             : "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300"
                }`}>{message.text}</div>
              )}
              <div className={`flex ${isMobile ? "" : "justify-end"}`}>
                <button type="button" onClick={save} disabled={saving || !canUpdate}
                  className={`px-5 py-2 rounded bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 ${isMobile ? "w-full" : ""}`}>
                  {saving ? "저장 중..." : "저장"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
