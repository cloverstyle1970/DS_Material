"use client";

import { ReactNode, useLayoutEffect, useRef, useState } from "react";
import { fmtNum } from "@/lib/format";
import { tkPrintTextClass } from "@/lib/material-style";

/**
 * 셀 폭에 맞춰 텍스트를 가로 스트레치/축소 (transform: scaleX).
 * 주소같이 길이 가변 콘텐츠를 셀에 꽉 차게 표시할 때 사용.
 */
function FitWidthText({ children, className }: { children: ReactNode; className?: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [scaleX, setScaleX] = useState(1);
  useLayoutEffect(() => {
    const c = containerRef.current;
    const t = textRef.current;
    if (!c || !t) return;
    const update = () => {
      const cw = c.clientWidth;
      const tw = t.offsetWidth;
      if (tw > 0 && cw > 0) {
        setScaleX(cw / tw);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(c);
    return () => ro.disconnect();
  }, [children]);
  return (
    <div ref={containerRef} className={className} style={{ overflow: "hidden" }}>
      <span
        ref={textRef}
        style={{ display: "inline-block", whiteSpace: "nowrap", transform: `scaleX(${scaleX})`, transformOrigin: "left center" }}
      >
        {children}
      </span>
    </div>
  );
}

export interface QuotePrintCompany {
  company_name:    string | null;
  company_biz_no:  string | null;
  company_address: string | null;
  company_phone:   string | null;
  company_email:   string | null;
  company_ceo:     string | null;
  company_stamp_url?: string | null;
  company_logo_url?: string | null;
  /** 지점(파주) 주소 — 설정에 없으면 비표시 */
  company_address_branch?: string | null;
  /** 팩스번호 — 전화번호 셀에 "/ FAX. ..." 형태로 함께 표시 */
  company_fax?: string | null;
}

export interface QuotePrintItem {
  id?: number | string;
  material_id?: string | null;
  material_name: string;
  spec?: string | null;
  unit?: string | null;
  qty: number;
  unit_price: number;
  amount: number;
  elevator_name?: string | null;   // 비고란 앞에 [호기명] 으로 함께 표시
  remark?: string | null;
  opinion_text?: string | null;
  opinion_image_url?: string | null;
}

export interface QuotePrintHeader {
  quote_no: string;
  quote_date: string;            // YYYY-MM-DD
  site_name: string | null;
  elevator_name: string | null;
  work_title: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  material_subtotal: number;
  direct_labor: number;
  indirect_labor: number;
  indirect_labor_rate: number;
  overhead: number;
  overhead_rate: number;
  profit: number;
  profit_rate: number;
  // 안전관리비 — 자재비+인건비 > 2천만원 시 자동 적용 (인건비 × 3.09% × 1.2)
  safety_management_fee?: number | null;
  truncate_amount: number;
  total_amount: number;
  note: string | null;
  // 인건비 표시 모드 (작업 라인 연동)
  labor_mode?: "공" | "식" | null;
  labor_manhours?: number | null;
  labor_unit_price?: number | null;
  // 부가세 포함 여부 (false=별도 기본)
  vat_included?: boolean | null;
  // 규격 표시 여부 (기본 true)
  show_spec?: boolean | null;
  // 견적 수정 내역 출력 여부 (기본 false)
  show_revisions?: boolean | null;
  // Nego 확정가 (VAT 별도, 0=미사용)
  nego_amount?: number | null;
  // 자재 8개 초과 시 1페이지 요약 행에 사용할 대표 자재명 — "{이름} 외" 로 표시
  representative_material_name?: string | null;
}

export interface QuotePrintLaborLine {
  work_name: string;
  man_days: number;
  unit_price: number;
  amount: number;
}

export interface QuotePrintRevisionNote {
  revised_date: string;
  content: string;
}

interface Props {
  header: QuotePrintHeader;
  items: QuotePrintItem[];
  company: QuotePrintCompany | null;
  /** 교체공사 작업 라인 (있으면 인건비 섹션에 공정별/식 표시) */
  laborLines?: QuotePrintLaborLine[];
  /** 견적 수정 내역 (show_revisions=true 이고 내역 있으면 특기사항 아래 표시) */
  revisionNotes?: QuotePrintRevisionNote[];
  /** 소견 버튼(상세 페이지 전용). 미지정 시 버튼 숨김 */
  onOpenOpinion?: (id: number | string) => void;
  /** 미리보기 모드 — 우상단에 워터마크 뱃지 표시 */
  preview?: boolean;
  /** preview=true 일 때 뱃지 위치에 "인쇄" 버튼으로 전환. 지정 시 클릭하면 호출. */
  onPrint?: () => void;
  /** 푸터 자리에 노출할 보조 콘텐츠 */
  footerExtra?: ReactNode;
}

function fmtDate(iso: string): string {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso ?? "";
  return `${m[1]}년 ${m[2]}월 ${m[3]}일`;
}

// 견적서 표기 전용: DB의 "... 702(풍동 신성프라자)" → 화면에는 "... 702호" 로 표시
// (DB 데이터 자체는 보존)
function formatAddressForPrint(address: string | null | undefined): string {
  if (!address) return "";
  return address.replace(/\s*\([^)]*\)\s*$/, "호");
}

// 1페이지 견적서에 자재 품목을 인라인으로 표시할 최대 건수.
// 초과 시 요약 1행으로 접고 2페이지 내역서에 상세를 작성한다.
const MATERIAL_INLINE_LIMIT = 8;

export default function QuotePrintPaper({ header, items, company, laborLines, revisionNotes, onOpenOpinion, preview, onPrint, footerExtra }: Props) {
  const showRevisions = !!header.show_revisions && !!revisionNotes && revisionNotes.length > 0;
  const hasLaborLines = !!laborLines && laborLines.length > 0;
  const laborAsSik = hasLaborLines && header.labor_mode === "식";
  const vatIncluded = !!header.vat_included;
  const showSpec = header.show_spec !== false;  // 기본 표시
  const itemsOverflow = items.length > MATERIAL_INLINE_LIMIT;  // 자재 8개 초과 → 내역서 분리
  // 절사금액 밑 빈 줄 개수 — 콘텐츠 라인 총수에 반비례해 자동 조정 (1장 수납 목적)
  //   자재 행 + 인건비(공) 라인 수 + 수정내역 수 + 특기사항 줄 수(2줄당 1카운트)
  const noteLineCount = header.note ? Math.ceil(header.note.split("\n").length / 2) : 0;
  const laborLineCount = (laborLines?.filter(l => l.work_name.trim()).length ?? 0);
  const revisionLineCount = (revisionNotes?.filter(n => n.content.trim()).length ?? 0);
  const contentLines = (itemsOverflow ? 1 : items.length) + laborLineCount + revisionLineCount + noteLineCount;
  // 기준값 8 — 콘텐츠가 많으면 공란 0까지 줄여 1장 수납 우선
  const emptyRowCount = Math.max(0, 8 - contentLines);
  // 인건비/요율 적용 여부 — 직접인건비가 0이면 미적용으로 보고 인건비 행 공란
  // (직접만 적용 케이스는 direct>0 이고 나머지(indirect/overhead/profit)는 0 → 행별로 개별 공란 처리)
  const laborApplied = header.direct_labor > 0;
  const fmtOrBlank = (n: number) => (n > 0 ? fmtNum(n) : "");
  const rateOrBlank = (n: number) => (n > 0 ? `${n}%` : "");
  // Nego 확정가가 있으면 부가세·합계는 그 금액 기준
  const negoAmount = header.nego_amount ?? 0;
  const negoActive = negoAmount > 0;
  const supplyAmount = header.total_amount;                    // 원 견적 공급가액
  const effectiveSupply = negoActive ? negoAmount : supplyAmount;
  const vatAmount = Math.round(effectiveSupply * 0.1);         // 실효 공급가액 기준 10%
  const grandTotal = effectiveSupply + vatAmount;

  // 항목표·총액표 컬럼 정렬 공유 (절사금액↔공급가액 사이 여백 분리용)
  const colGroup = (
    <colgroup>
      <col style={{ width: "3rem" }} />{/* NO */}
      <col />{/* 품목 */}
      <col style={{ width: "3.5rem" }} />{/* 단위 */}
      <col style={{ width: "4rem" }} />{/* 수량 */}
      <col style={{ width: "6rem" }} />{/* 단가 */}
      <col style={{ width: "7rem" }} />{/* 금액 */}
      <col style={{ width: "8rem" }} />{/* 비고 */}
    </colgroup>
  );
  return (
    <>
      <div className="quote-paper bg-white text-black mx-auto shadow-lg print:shadow-none relative">
        {preview && (onPrint ? (
          <button type="button" onClick={onPrint}
            className="absolute top-2 right-3 print:hidden text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white border border-blue-700 hover:bg-blue-700 shadow-sm cursor-pointer">
            🖨 인쇄
          </button>
        ) : (
          <div className="absolute top-2 right-3 print:hidden text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-800 border border-amber-400">
            👁 미리보기
          </div>
        ))}

        {/* 제목 — 좌(NO) · 중(見積書 큰 글씨) · 우(로고+회사명+사업자번호) */}
        <div className="border-x border-t border-black grid grid-cols-[96px_1fr_260px] items-stretch">
          <div className="border-r border-black text-[13px] px-3 py-2 flex flex-col justify-center gap-1">
            <div>NO.</div>
            <div className="font-mono">{header.quote_no}</div>
          </div>
          <div className="text-[36px] font-bold text-center py-2 tracking-[0.35em] leading-none flex items-center justify-center">見&nbsp;&nbsp;積&nbsp;&nbsp;書</div>
          <div className="px-3 py-1.5 flex items-center justify-center gap-3">
            {company?.company_logo_url && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={company.company_logo_url} alt="로고" className="h-14 w-auto object-contain shrink-0" style={{ marginLeft: "-40px" }} />
            )}
            <div className="flex flex-col items-start leading-tight">
              <div className="text-[26px] font-bold whitespace-nowrap tracking-wide">{company?.company_name ?? "주식회사 대솔이엘"}</div>
              {company?.company_biz_no && (
                <div className="text-[17px] font-bold font-mono tracking-[0.3em] whitespace-nowrap mt-1 self-stretch text-center">{company.company_biz_no}</div>
              )}
            </div>
          </div>
        </div>

        {/* 견적 메타 + 회사 상세 — PDF 양식: 좌(견적년월일/현장명/합계금액) · 우(대표이사/본사/파주/전화번호/E-MAIL) */}
        <table className="w-full text-[13px] border-collapse table-fixed">
          <colgroup>
            <col style={{ width: "6rem" }} />{/* 좌측 라벨 */}
            <col />{/* 좌측 데이터 */}
            <col style={{ width: "6rem" }} />{/* 우측 라벨 */}
            <col />{/* 우측 데이터 */}
          </colgroup>
          <tbody>
            <tr>
              <td className="border border-black bg-gray-100 px-2 py-1.5 w-24 font-semibold text-center">견적년월일</td>
              <td className="border border-black px-2 py-1.5 tabular-nums">
                {(() => {
                  const m = header.quote_date?.match(/^(\d{4})-(\d{2})-(\d{2})/);
                  const [yyyy, mm, dd] = m ? [m[1], m[2], m[3]] : ["", "", ""];
                  return (
                    <>
                      <span className="inline-block w-12 text-center font-bold">{yyyy}</span>년
                      <span className="inline-block w-8 text-center ml-2 font-bold">{mm}</span>월
                      <span className="inline-block w-8 text-center ml-2 font-bold">{dd}</span>일
                    </>
                  );
                })()}
              </td>
              <td className="border border-black bg-gray-100 px-2 py-1.5 w-24 font-semibold text-center">대표이사</td>
              <td className="border border-black px-2 py-1.5 relative overflow-visible">
                <span className="font-bold tracking-[15px]">{company?.company_ceo ?? ""}</span>
                {company?.company_stamp_url ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={company.company_stamp_url} alt="인"
                    className="absolute h-[65px] w-auto left-[102px] top-1/2 -translate-y-1/2 pointer-events-none z-10" />
                ) : <span className="text-gray-400 ml-2">[인]</span>}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center" rowSpan={2}>현장명</td>
              <td className="border border-black px-2 py-1.5" rowSpan={2}>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center">
                  <span></span>
                  <span className="text-center text-[19px] font-bold">{header.site_name ?? "-"}</span>
                  <span className="text-right text-[13px] font-bold text-gray-800">귀중</span>
                </div>
              </td>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center">본&nbsp;&nbsp;사</td>
              <td className="border border-black px-2 py-1.5">
                <FitWidthText>{company?.company_address ?? ""}</FitWidthText>
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center">파&nbsp;&nbsp;주</td>
              <td className="border border-black px-2 py-1.5">
                {company?.company_address_branch
                  ? <FitWidthText>{company.company_address_branch}</FitWidthText>
                  : <span className="text-gray-300">—</span>}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center">합계금액</td>
              <td className="border border-black px-2 py-1.5 font-bold align-middle text-right">
                <span className="text-[16.57px]">￦ {fmtNum(vatIncluded ? grandTotal : effectiveSupply)} 원정</span>
              </td>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center">전화번호</td>
              <td className="border border-black px-2 py-1.5">
                {company?.company_phone ?? ""}
                {company?.company_fax && <span> / FAX. {company.company_fax}</span>}
              </td>
            </tr>
            <tr>
              <td colSpan={2} className="border border-black px-2 py-1.5 text-right text-[11px] text-gray-600">위 금액은 부가세 {vatIncluded ? "포함" : "별도"} 금액임.</td>
              <td className="border border-black bg-gray-100 px-2 py-1.5 font-semibold text-center">E-MAIL</td>
              <td className="border border-black px-2 py-1.5 font-mono text-[11px]">{company?.company_email ?? ""}</td>
            </tr>
          </tbody>
        </table>

        {/* "아래와 같이 見積 합니다." — PDF 양식: 작업명 위에 별도 행 */}
        <div className="border border-t-0 border-black px-3 py-1.5 text-[13px]">
          아래와 같이 <span className="font-bold">見積</span> 합니다.
        </div>

        {/* 작업명 — PDF 양식: ※ 접두사. 하단 선은 품목 테이블 상단 선이 담당하므로 border-b-0 */}
        <table className="w-full text-[17px] border-collapse">
          <tbody>
            <tr>
              <td className="border border-t-0 border-b-0 border-black bg-gray-100 px-2 py-1.5 w-24 font-semibold text-center">작 업 명</td>
              <td className="border border-t-0 border-b-0 border-black px-3 py-1.5">
                <span className="font-bold mr-1">※</span>
                <span className="font-bold">{header.work_title ?? ""}</span>
              </td>
            </tr>
          </tbody>
        </table>

        {/* 메인 테이블 (항목부: 자재비~절사금액) */}
        <table className="w-full text-[13px] border-collapse table-fixed">
          {colGroup}
          <thead>
            <tr className="bg-gray-100 text-center font-bold tracking-wider">
              <th className="border border-black px-1 py-1.5 w-12">NO</th>
              <th className="border border-black px-2 py-1.5">품&nbsp;&nbsp;&nbsp;&nbsp;목</th>
              <th className="border border-black px-2 py-1.5 w-14">단위</th>
              <th className="border border-black px-2 py-1.5 w-16">수량</th>
              <th className="border border-black px-2 py-1.5 w-24">단&nbsp;가</th>
              <th className="border border-black px-2 py-1.5 w-28">금&nbsp;액</th>
              <th className="border border-black px-2 py-1.5">비&nbsp;고</th>
            </tr>
          </thead>
          <tbody>
            {/* 1. 자재비 */}
            <tr>
              <td className="border border-black px-2 py-1 font-bold text-center">1</td>
              <td colSpan={6} className="border border-black px-2 py-1 font-bold">자 재 비</td>
            </tr>
            {items.length === 0 && (
              <tr><td colSpan={7} className="border border-black px-2 py-3 text-center text-gray-400">자재 라인 없음</td></tr>
            )}
            {itemsOverflow ? (
              /* 자재 8개 초과 — 1행 요약: "{대표자재명} 외", 단위 식, 수량 1, 단가 = 자재비 소계 */
              <tr>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1">
                  <div className="font-medium">
                    {(header.representative_material_name?.trim() || items[0]?.material_name || "자재")} 외
                  </div>
                </td>
                <td className="border border-black px-2 py-1 text-center">식</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">1</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(header.material_subtotal)}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(header.material_subtotal)}</td>
                <td className="border border-black px-2 py-1 text-[10px] text-blue-700">별첨 내역서 참조 ({items.length}건)</td>
              </tr>
            ) : items.map((it, idx) => (
              <tr key={it.id ?? idx} className="hover:bg-yellow-50 print:hover:bg-transparent">
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1">
                  <div className={`font-medium ${tkPrintTextClass(it.material_id)}`}>{it.material_name}</div>
                  {showSpec && it.spec && <div className="text-[10px] text-gray-600">{it.spec}</div>}
                </td>
                <td className="border border-black px-2 py-1 text-center">{it.unit ?? "EA"}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.qty)}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.unit_price)}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.amount)}</td>
                <td className="border border-black px-2 py-1">
                  <div className="flex items-center gap-2">
                    <span className="flex-1">
                      {/* 호기 정보 + 비고 — 호기가 있으면 같은 셀에 "#호기 " 형태로 먼저 표시 */}
                      {it.elevator_name && (
                        <span>#{it.elevator_name} </span>
                      )}
                      {it.remark ?? ""}
                    </span>
                    {(it.opinion_text || it.opinion_image_url) && onOpenOpinion && it.id !== undefined && (
                      <button type="button" onClick={() => onOpenOpinion(it.id!)}
                        className="text-[10px] text-blue-600 underline print:hidden">소견</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            <tr className="font-bold">
              <td colSpan={5} className="border border-black pr-2 py-1.5 text-left" style={{ paddingLeft: "70px" }}>소 계</td>
              <td className="border border-black px-2 py-1.5 text-right tabular-nums">{fmtNum(header.material_subtotal)}</td>
              <td className="border border-black px-2 py-1.5"></td>
            </tr>

            {/* 2. 인건비 */}
            <tr>
              <td className="border border-black px-2 py-1 font-bold text-center">2</td>
              <td colSpan={6} className="border border-black px-2 py-1 font-bold">인 건 비</td>
            </tr>
            {!hasLaborLines && (
              /* 작업 라인 없음 — 기존 단일 직접인건비 행 */
              <tr>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1">직접인건비</td>
                <td className="border border-black px-2 py-1 text-center">{laborApplied ? "공" : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? "1" : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(header.direct_labor) : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(header.direct_labor) : ""}</td>
                <td className="border border-black"></td>
              </tr>
            )}
            {hasLaborLines && laborAsSik && (
              /* "식" 모드 — 전체 공정을 일식 1줄로 묶음 */
              <tr>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1">직접인건비</td>
                <td className="border border-black px-2 py-1 text-center">{laborApplied ? "식" : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? "1" : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(header.direct_labor) : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(header.direct_labor) : ""}</td>
                <td className="border border-black"></td>
              </tr>
            )}
            {hasLaborLines && !laborAsSik && laborLines!.map((l, i) => (
              /* "공" 모드 — 공정별 개별 행 (직접인건비 내역) */
              <tr key={i}>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1">직접인건비({l.work_name.split(" · ")[0]} 작업 및 조정비용)</td>
                <td className="border border-black px-2 py-1 text-center">{laborApplied ? "공" : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(l.man_days) : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(l.unit_price) : ""}</td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{laborApplied ? fmtNum(l.amount) : ""}</td>
                <td className="border border-black"></td>
              </tr>
            ))}
            <tr>
              <td className="border border-black"></td>
              <td className="border border-black px-2 py-1">간접인건비 (직접인건비의 {header.indirect_labor_rate}%)</td>
              <td className="border border-black px-2 py-1 text-center">{header.indirect_labor > 0 ? rateOrBlank(header.indirect_labor_rate) : ""}</td>
              <td className="border border-black"></td>
              <td className="border border-black"></td>
              <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtOrBlank(header.indirect_labor)}</td>
              <td className="border border-black"></td>
            </tr>
            <tr className="font-bold">
              <td colSpan={5} className="border border-black pr-2 py-1.5 text-left" style={{ paddingLeft: "70px" }}>소 계</td>
              <td className="border border-black px-2 py-1.5 text-right tabular-nums">{fmtOrBlank(header.direct_labor + header.indirect_labor)}</td>
              <td className="border border-black px-2 py-1.5"></td>
            </tr>

            {/* 3. 안전관리비 — (자재비+인건비 > 2천만원) 조건 시에만 표시 */}
            {(header.safety_management_fee ?? 0) > 0 && (
              <tr>
                <td className="border border-black px-2 py-1 font-bold text-center">3</td>
                <td className="border border-black px-2 py-1">안전관리비 (인건비×3.09%×1.2)</td>
                <td className="border border-black"></td>
                <td className="border border-black"></td>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(header.safety_management_fee ?? 0)}</td>
                <td className="border border-black"></td>
              </tr>
            )}

            {/* 일반관리비 — 안전관리비 유무에 따라 번호 3/4 */}
            <tr>
              <td className="border border-black px-2 py-1 font-bold text-center">{(header.safety_management_fee ?? 0) > 0 ? 4 : 3}</td>
              <td className="border border-black px-2 py-1">일반관리비 및 제경비 (1+2항)</td>
              <td className="border border-black px-2 py-1 text-center">{header.overhead > 0 ? rateOrBlank(header.overhead_rate) : ""}</td>
              <td className="border border-black"></td>
              <td className="border border-black"></td>
              <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtOrBlank(header.overhead)}</td>
              <td className="border border-black"></td>
            </tr>

            {/* 이윤 */}
            <tr>
              <td className="border border-black px-2 py-1 font-bold text-center">{(header.safety_management_fee ?? 0) > 0 ? 5 : 4}</td>
              <td className="border border-black px-2 py-1">이윤 (2+3항)</td>
              <td className="border border-black px-2 py-1 text-center">{header.profit > 0 ? rateOrBlank(header.profit_rate) : ""}</td>
              <td className="border border-black"></td>
              <td className="border border-black"></td>
              <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtOrBlank(header.profit)}</td>
              <td className="border border-black"></td>
            </tr>

            {/* 절사금액 */}
            <tr>
              <td className="border border-black px-2 py-1 font-bold text-center">{(header.safety_management_fee ?? 0) > 0 ? 6 : 5}</td>
              <td className="border border-black px-2 py-1">절사금액</td>
              <td className="border border-black"></td>
              <td className="border border-black"></td>
              <td className="border border-black"></td>
              <td className="border border-black px-2 py-1 text-right tabular-nums text-red-600">- {fmtNum(header.truncate_amount)}</td>
              <td className="border border-black"></td>
            </tr>
          </tbody>
        </table>

        {/* 절사금액 ↔ 공급가액 사이 빈 줄칸 — 콘텐츠 라인 총수에 따라 자동 조정 (방안 A).
            인접 테이블과 border가 이중선으로 겹치지 않도록 첫/마지막 행 상·하단 테두리를 제거. */}
        {emptyRowCount > 0 && (
          <table className="w-full text-[13px] border-collapse table-fixed empty-rows-table">
            {colGroup}
            <tbody>
              {Array.from({ length: emptyRowCount }).map((_, i) => (
                <tr key={i}>
                  <td className="border border-black px-1 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                  <td className="border border-black px-2 py-1 text-[13px]">&nbsp;</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="flex-grow" />

        {/* 총액부 (공급가액/세액/합계금액) — PDF 양식: 라벨 1/3 회색 배경, 금액 2/3 좌₩·우숫자, 비고 열 없음 */}
        <table className="w-full text-[13px] border-collapse table-fixed total-table">
          {colGroup}
          <tbody>
            {/* Nego 확정가 (입력 시) — 공급가액 바로 위, 빨간색 강조 */}
            {negoActive && (
              <tr className="font-bold text-[15px]">
                <td colSpan={3} className="border border-black bg-gray-100 px-2 py-2 text-center tracking-wider text-red-600">Nego확정가 (VAT별도)</td>
                <td colSpan={4} className="border border-black px-3 py-2">
                  <div className="flex justify-between items-center text-red-600">
                    <span>￦</span>
                    <span className="tabular-nums">{fmtNum(negoAmount)}</span>
                  </div>
                </td>
              </tr>
            )}
            {/* 공급가액 */}
            <tr className="font-bold text-[15px]">
              <td colSpan={3} className="border border-black bg-gray-100 px-2 py-1 text-center tracking-wider">
                공급가액{!vatIncluded && <span className="text-[10px] font-normal text-gray-500 ml-1">(부가세 별도)</span>}
              </td>
              <td colSpan={4} className="border border-black px-3 py-1">
                <div className="flex justify-between items-center">
                  <span>￦</span>
                  <span className="tabular-nums">{fmtNum(supplyAmount)}</span>
                </div>
              </td>
            </tr>
            {/* 세액 (부가세 포함 모드에서만 표시) */}
            {vatIncluded && (
              <tr className="font-bold text-[15px]">
                <td colSpan={3} className="border border-black bg-gray-100 px-2 py-1 text-center tracking-[0.3em]">세&nbsp;&nbsp;액</td>
                <td colSpan={4} className="border border-black px-3 py-1">
                  <div className="flex justify-between items-center">
                    <span>￦</span>
                    <span className="tabular-nums">{fmtNum(vatAmount)}</span>
                  </div>
                </td>
              </tr>
            )}
            {/* 합계금액 (부가세 포함 모드에서만 표시) */}
            {vatIncluded && (
              <tr className="font-bold text-[15px]">
                <td colSpan={3} className="border border-black bg-gray-100 px-2 py-1 text-center tracking-wider">합계금액</td>
                <td colSpan={4} className="border border-black px-3 py-1">
                  <div className="flex justify-between items-center">
                    <span>￦</span>
                    <span className="tabular-nums">{fmtNum(grandTotal)}</span>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* 특기사항 + 고객승인 — 각각 단일 셀로 구성 (내부 섹션은 div로 분리) */}
        <table className="w-full text-[13px] border-collapse mt-2">
          <tbody>
            <tr>
              <td className="border border-black p-0 align-top text-left" style={{ width: "60%" }}>
                <div className="px-2 py-1 font-semibold">※ 특기사항</div>
                <div className="whitespace-pre-wrap min-h-[128px] text-blue-700 leading-relaxed px-2 pb-2">{header.note ?? ""}</div>
              </td>
              <td className="border border-black p-0 align-top">
                <div className="px-3 py-1.5 font-semibold text-left tracking-wider">&lt;고객승인&gt;</div>
                <div className="px-3 py-2">▣ 상기 부품 보완 작업 승인함을 확인합니다.</div>
                <div className="px-3 py-2 text-center whitespace-nowrap tracking-wider">{header.quote_date?.slice(0, 4) ?? "　　　"}년　　　월　　　일</div>
                <div className="px-3 py-2 whitespace-nowrap">고객명 : 　　　　　　　　　 연락처 : </div>
                <div className="px-3 py-2 whitespace-nowrap">승인자 : 　　　　　　(인)　직위 : </div>
              </td>
            </tr>
          </tbody>
        </table>

        {/* 견적 수정 내역 (토글 ON + 내역 있을 때만) */}
        {showRevisions && (
          <table className="w-full text-[13px] border-collapse mt-2">
            <tbody>
              <tr>
                <td colSpan={2} className="border border-black bg-gray-100 px-2 py-1 font-semibold">※ 견적 수정 내역</td>
              </tr>
              {revisionNotes!.map((r, i) => (
                <tr key={i}>
                  <td className="border border-black px-2 py-1 w-32 text-center whitespace-nowrap">{r.revised_date}</td>
                  <td className="border border-black px-2 py-1">{r.content}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {/* 푸터 */}
        <div className="text-right text-[12px] mt-3" style={{ color: "#0033CC", paddingRight: "2px" }}>2025년 승강기안전 국무총리상 수상기업 (주)대솔이엘</div>
        {footerExtra}
      </div>

      {/* 2페이지: 내역서 — 자재 8개 초과 시에만 렌더 */}
      {itemsOverflow && (
        <div className="quote-paper bg-white text-black mx-auto shadow-lg print:shadow-none relative mt-6 print:mt-0">
          {preview && (onPrint ? (
            <button type="button" onClick={onPrint}
              className="absolute top-2 right-3 print:hidden text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-600 text-white border border-blue-700 hover:bg-blue-700 shadow-sm cursor-pointer">
              🖨 인쇄 (내역서)
            </button>
          ) : (
            <div className="absolute top-2 right-3 print:hidden text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-200 text-amber-800 border border-amber-400">
              👁 미리보기 (내역서)
            </div>
          ))}

          {/* 내역서 제목 */}
          <div className="border border-black">
            <div className="text-3xl font-bold text-center py-3 tracking-[0.3em]">내&nbsp;&nbsp;역&nbsp;&nbsp;서</div>
          </div>

          {/* 자재 상세 테이블 — NO 컬럼 없이 품명/단위/수량/단가/금액/비고 */}
          <table className="w-full text-[13px] border-collapse table-fixed border-t-0">
            <colgroup>
              <col />{/* 품명 */}
              <col style={{ width: "3.5rem" }} />{/* 단위 */}
              <col style={{ width: "4rem" }} />{/* 수량 */}
              <col style={{ width: "6rem" }} />{/* 단가 */}
              <col style={{ width: "7rem" }} />{/* 금액 */}
              <col style={{ width: "8rem" }} />{/* 비고 */}
            </colgroup>
            <thead>
              <tr className="bg-gray-100 text-center font-bold">
                <th className="border border-black px-2 py-1.5">품&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;명</th>
                <th className="border border-black px-2 py-1.5">단위</th>
                <th className="border border-black px-2 py-1.5">수량</th>
                <th className="border border-black px-2 py-1.5">단&nbsp;&nbsp;가</th>
                <th className="border border-black px-2 py-1.5">금&nbsp;&nbsp;액</th>
                <th className="border border-black px-2 py-1.5">비&nbsp;&nbsp;고</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={6} className="border border-black bg-gray-100 px-2 py-1 font-bold">1. 자재비</td>
              </tr>
              {items.map((it, idx) => (
                <tr key={it.id ?? idx}>
                  <td className="border border-black px-2 py-1">
                    <div className={`font-medium ${tkPrintTextClass(it.material_id)}`}>{it.material_name}</div>
                    {showSpec && it.spec && <div className="text-[10px] text-gray-600">{it.spec}</div>}
                  </td>
                  <td className="border border-black px-2 py-1 text-center">{it.unit ?? "EA"}</td>
                  <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.qty)}</td>
                  <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.unit_price)}</td>
                  <td className="border border-black px-2 py-1 text-right tabular-nums">{fmtNum(it.amount)}</td>
                  <td className="border border-black px-2 py-1">
                    {it.elevator_name && (
                      <span>#{it.elevator_name} </span>
                    )}
                    {it.remark ?? ""}
                  </td>
                </tr>
              ))}
              <tr className="bg-gray-100 font-bold">
                <td className="border border-black px-2 py-1.5 text-center">총 합 계</td>
                <td className="border border-black"></td>
                <td className="border border-black"></td>
                <td className="border border-black"></td>
                <td className="border border-black px-2 py-1.5 text-right tabular-nums">{fmtNum(header.material_subtotal)}</td>
                <td className="border border-black"></td>
              </tr>
            </tbody>
          </table>

          {/* 신축 여백 */}
          <div className="flex-grow min-h-[8mm]" />

          {/* 특기사항 */}
          <table className="w-full text-[13px] border-collapse mt-2">
            <tbody>
              <tr>
                <td className="border border-black bg-gray-100 px-2 py-1.5 w-28 font-semibold text-center align-top">※ 특기사항</td>
                <td className="border border-black px-2 py-1.5 align-top">
                  <div className="whitespace-pre-wrap min-h-[80px] text-blue-700">{header.note ?? ""}</div>
                </td>
              </tr>
            </tbody>
          </table>

          <div className="text-right text-[12px] mt-3" style={{ color: "#0033CC", paddingRight: "2px" }}>2025년 승강기안전 국무총리상 수상기업 (주)대솔이엘</div>
        </div>
      )}

      {/* 인쇄 스타일 (글로벌) */}
      <style jsx global>{`
        .quote-paper {
          width: 210mm;
          min-height: 297mm;          /* A4 한 장 최소 높이 — 내용 짧아도 하단 승인란 고정 */
          padding: 12mm 10mm;
          box-sizing: border-box;
          display: flex;
          flex-direction: column;
          print-color-adjust: exact;
          -webkit-print-color-adjust: exact;
        }
        /* 2장째(내역서)는 새 페이지에서 시작 */
        .quote-paper + .quote-paper {
          break-before: page;
          page-break-before: always;
        }
        /* 전체 바깥 테두리 — .quote-paper 내부 콘텐츠 영역을 감싸는 외곽선만 1.5px */
        .quote-paper {
          outline: 1.5px solid black;
          outline-offset: -1.5px;
        }
        /* 스크롤 컨테이너에서 각 A4 페이지 상단에 스냅 (scroll-snap-type: y 가 설정된 부모에서만 동작) */
        .quote-paper { scroll-snap-align: start; scroll-snap-stop: always; }
        /* 행이 페이지 경계에서 잘리지 않도록 */
        .quote-paper tr { break-inside: avoid; page-break-inside: avoid; }
        /* 빈 줄칸 테이블: 인접 테이블과 테두리 이중선 방지 */
        .quote-paper .empty-rows-table tr:first-child td { border-top: 0 !important; }
        .quote-paper .empty-rows-table tr:last-child  td { border-bottom: 0 !important; }
        /* 라벨 셀 색상 통일 — Tailwind bg-gray-100 → #C0C0C0 */
        .quote-paper .bg-gray-100 { background-color: #C0C0C0 !important; }
        @media print {
          @page { size: A4; margin: 0; }
          body, html { background: white !important; }
          .quote-paper {
            /* 너비를 210/0.9 로 키운 뒤 zoom 0.9 로 축소 → 시각적으로 A4 폭 꽉 채움.
               동시에 세로 콘텐츠도 10% 축소되어 ~330mm 자연 높이까지 1장에 담긴다. */
            width: 234mm !important;
            min-height: 0 !important;
            box-shadow: none !important;
            outline: none !important;
            zoom: 0.9;
          }
          .quote-paper + .quote-paper { margin-top: 0 !important; }
        }
      `}</style>
    </>
  );
}
