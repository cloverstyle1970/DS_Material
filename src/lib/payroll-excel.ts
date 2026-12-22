import * as XLSX from "xlsx";

// ─── 한 시트에 여러 명세서 양식이 세로로 반복되는 형식 ──────────
//
// 블록 구조:
//   [A열 = "no."]                                  ← 명세서 시작 마커
//   D열 = "YY년 MM월분 급여명세서"
//   ...
//   B열 = "회사명:" / "성 명:" / "직 책:" 등 라벨로 인적사항
//   B열 = "월 급 여 지 급 내 역" (병합 셀)         ← 지급/공제 표 시작
//      C/D열 = 지급 항목명, E열 = 지급 금액
//      G/H열 = 공제 항목명, I열 = 공제 금액
//   B열 = "월간 급여 총액"                          ← 표 끝
//      E열 = 지급 합계, I열 = 공제 합계
//   B열 = "실 수령금액:"  F열 = 실수령
//   B열 = "한달동안 수고많으셨습니다..."             ← 명세서 끝
//
// ※ 한 행에 2명 가로 배치(예: A~J열 / K~T열)도 지원.
//   "no." 가 나타나는 모든 열 오프셋을 감지해 각각 파싱.

type CellValue = string | number | boolean | null | undefined;

export interface ParsedItem {
  label: string;
  amount: number | string;  // 숫자이면 금액, 문자이면 엑셀 원본 텍스트
  sort: number;
}

export interface PayrollCalcInfo {
  pay_schedule?: string | null;          // 급여지급일 (예: "매월 10일")
  hourly_wage?: number | null;           // 통상시급
  base_hours?: number | null;            // 기본시간
  overtime_hours?: number | null;        // 당직(가산)
  extra_overtime?: number | null;        // 추가연장근로
  extra_holiday?: number | null;         // 추가휴일근로
  absence_days?: number | null;          // 결근 일수
  tardy_minutes?: number | null;         // 지각 조퇴 시간
  extra_holiday_overtime?: number | null;// 추가휴일연장
}

export interface ParsedPayslip {
  rowIndex: number;
  slipNo: string | null;     // "no." 행의 (1+offset)열 값 (명세서 순번)
  empName: string;
  dept: string | null;       // 이 양식엔 부서 없음 → null
  rank: string | null;
  birthYymmdd: string | null;
  companyName: string | null;
  gross: number;
  deduction: number;
  net: number;
  earnings: ParsedItem[];
  deductions: ParsedItem[];
  calcInfo: PayrollCalcInfo;
  remark: string | null;
  warnings: string[];
}

export interface ParseResult {
  payslips: ParsedPayslip[];
  warnings: string[];
  sheetName: string;
  allSheets: string[];
  detectedYear: number | null;     // 엑셀에서 추출한 귀속년 (YY → 20YY)
  detectedMonth: number | null;    // 엑셀에서 추출한 귀속월
}

function normalize(s: CellValue): string {
  return String(s ?? "").replace(/\s+/g, "");
}

function trimText(s: CellValue): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function toAmount(v: CellValue): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Math.round(v);
  const cleaned = String(v).replace(/[,\s]/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

/** 숫자면 반올림 정수, 문자면 원본 텍스트 그대로 반환 */
function toAmountOrText(v: CellValue): number | string {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return Math.round(v);
  const str = String(v).trim();
  const cleaned = str.replace(/[,\s]/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned) return str;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : str;
}

const START_MARKER_A = /^no\.?$/i;                // "no." 가 있으면 명세서 시작
const END_MARKER_B   = /수고\s*많|감사합니다/;     // 마감 문구

// colOffset: 명세서 블록의 첫 열 위치 (0=A열, 10=K열 등)
function parseBlock(rows: CellValue[][], start: number, end: number, colOffset = 0): ParsedPayslip | null {
  const slipNoRaw = (rows[start] ?? [])[1 + colOffset];
  const slipNo = slipNoRaw == null || String(slipNoRaw).trim() === "" ? null : trimText(slipNoRaw);
  let empName = "";
  let rank: string | null = null;
  let birthYymmdd: string | null = null;
  let companyName: string | null = null;
  let gross = 0, deduction = 0, net = 0;
  let remark: string | null = null;
  const earnings: ParsedItem[] = [];
  const deductions: ParsedItem[] = [];
  const calcInfo: PayrollCalcInfo = {};

  let itemStartRow = -1, itemEndRow = -1;

  const toNum = (v: CellValue): number | null => {
    if (v == null || v === "" || v === "-") return null;
    if (typeof v === "number") return v;
    const cleaned = String(v).replace(/[,\s]/g, "").replace(/[^\d.-]/g, "");
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };

  for (let r = start; r <= end; r++) {
    const row = rows[r] ?? [];
    const o = colOffset;
    const b = normalize(row[1 + o]);  // B
    const d = trimText(row[3 + o]);   // D
    const f = normalize(row[5 + o]);  // F
    const h = trimText(row[7 + o]);   // H

    // 1. 기본 인적사항
    if (/회사명/.test(b)) {
      if (d) companyName = d;
    }
    if (/성\s*명/.test(b) || /성명/.test(b)) {
      if (d) empName = d;
    }
    if (/생년월일/.test(f)) {
      if (h) birthYymmdd = h;
    }
    if (/직\s*책/.test(f) || /직책/.test(f) || /직급/.test(f)) {
      if (h) rank = h;
    }

    // 2. 임금계산 기초사항
    const labelB = b;
    const valD   = row[3 + o];
    const labelE = normalize(row[4 + o]);
    const valF   = row[5 + o];
    const labelH = normalize(row[7 + o]);
    const valI   = row[8 + o];

    if (/급여지급일/.test(labelB))    calcInfo.pay_schedule = trimText(valD);
    if (/당직.*가산/.test(labelB))    calcInfo.overtime_hours = toNum(valD);
    if (/결근/.test(labelB))          calcInfo.absence_days  = toNum(valD);

    if (/통상시급/.test(labelE))      calcInfo.hourly_wage    = toNum(valF);
    if (/추가연장근로/.test(labelE))  calcInfo.extra_overtime = toNum(valF);
    if (/지각.*조퇴/.test(labelE))    calcInfo.tardy_minutes  = toNum(valF);

    if (/기본시간/.test(labelH))       calcInfo.base_hours            = toNum(valI);
    if (/추가휴일근로/.test(labelH))   calcInfo.extra_holiday         = toNum(valI);
    if (/추가휴일연장/.test(labelH))   calcInfo.extra_holiday_overtime = toNum(valI);

    // 3. 임금 지급내역 및 공제내역 범위 마킹
    if (/월급여지급내역/.test(b)) itemStartRow = r;
    if (/월간급여총액|지급총액|급여총액/.test(b)) {
      itemEndRow = r - 1;
      gross     = toAmount(row[4 + o]);
      deduction = toAmount(row[8 + o]);
    }
    if (/실수령금액/.test(b)) {
      net = toAmount(row[5 + o]);
    }
  }

  // 양식 외 부가 안내 (예: "* 4월 추가연장 1HR(25,090원) 지급")
  const remarkSet = new Set<string>();
  for (let r = start; r <= end; r++) {
    const row = rows[r] ?? [];
    for (let c = colOffset; c <= 3 + colOffset; c++) {
      const txt = trimText(row[c]);
      if (txt && /^\*/.test(txt) && !/^\*+\s*$/.test(txt)) {
        remarkSet.add(txt);
      }
    }
  }
  if (remarkSet.size > 0) remark = Array.from(remarkSet).join("\n");

  // 지급/공제 항목 행 추출
  if (itemStartRow >= 0) {
    const ie = itemEndRow >= 0 ? itemEndRow : end;
    let sort = 0;
    for (let r = itemStartRow; r <= ie; r++) {
      const row = rows[r] ?? [];
      const o = colOffset;
      const earnLabel  = trimText(row[2 + o]);
      const earnAmount = toAmountOrText(row[4 + o]);
      const dedLabel   = trimText(row[6 + o]);
      const dedAmount  = toAmountOrText(row[8 + o]);

      if (earnLabel) {
        earnings.push({ label: earnLabel, amount: earnAmount, sort });
      }
      if (dedLabel) {
        deductions.push({ label: dedLabel, amount: dedAmount, sort });
      }
      sort++;
    }
  }

  if (!net) net = gross - deduction;

  if (!empName) return null;

  // 무결성 검증
  const earningSum   = earnings.reduce((s, it) => s + (typeof it.amount === "number" ? it.amount : 0), 0);
  const deductionSum = deductions.reduce((s, it) => s + (typeof it.amount === "number" ? it.amount : 0), 0);
  const warnings: string[] = [];
  if (gross && earningSum !== gross) {
    warnings.push(`지급 항목 합계(${earningSum.toLocaleString()}) ≠ 월간 급여 총액(${gross.toLocaleString()})`);
  }
  if (deduction && deductionSum !== deduction) {
    warnings.push(`공제 항목 합계(${deductionSum.toLocaleString()}) ≠ 공제 금액 합계(${deduction.toLocaleString()})`);
  }
  if (net && gross - deduction !== net) {
    warnings.push(`실수령(${net.toLocaleString()}) ≠ 지급−공제(${(gross - deduction).toLocaleString()})`);
  }

  return {
    rowIndex: start + 1,
    slipNo,
    empName,
    dept: null,
    rank,
    birthYymmdd,
    companyName,
    gross,
    deduction,
    net,
    earnings,
    deductions,
    calcInfo,
    remark,
    warnings,
  };
}

export async function parsePayrollExcel(file: File, preferredSheet?: string): Promise<ParseResult> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array", cellDates: false });
  const sheetNames = wb.SheetNames;
  if (sheetNames.length === 0) throw new Error("엑셀에서 시트를 찾지 못했습니다.");

  // 시트 자동 선택
  let targetSheetName: string | null = null;
  if (preferredSheet && sheetNames.includes(preferredSheet)) {
    targetSheetName = preferredSheet;
  }
  if (!targetSheetName) {
    targetSheetName = sheetNames.find(n => /명세|급여/.test(n)) ?? null;
  }
  if (!targetSheetName) {
    for (const name of sheetNames) {
      const s = wb.Sheets[name];
      const rs = XLSX.utils.sheet_to_json<CellValue[]>(s, { header: 1, defval: null }) as CellValue[][];
      if (rs.some(row => (row ?? []).some(cell => START_MARKER_A.test(normalize(cell))))) {
        targetSheetName = name;
        break;
      }
    }
  }
  if (!targetSheetName) targetSheetName = sheetNames[0];

  const sheet = wb.Sheets[targetSheetName];
  const rows = XLSX.utils.sheet_to_json<CellValue[]>(sheet, { header: 1, defval: null }) as CellValue[][];

  const warnings: string[] = [];
  if (sheetNames.length > 1) {
    warnings.push(`시트 ${sheetNames.length}개 중 '${targetSheetName}' 시트를 파싱했습니다.`);
  }

  // "no." 가 나타나는 모든 (행, 열오프셋) 수집 → 가로 2열 배치 대응
  const colOffsetBlocks = new Map<number, number[]>(); // colOffset → [startRows]
  let detectedYear: number | null = null;
  let detectedMonth: number | null = null;

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      if (row[c] != null && START_MARKER_A.test(normalize(row[c]))) {
        const starts = colOffsetBlocks.get(c) ?? [];
        starts.push(r);
        colOffsetBlocks.set(c, starts);
        // 귀속년월 추출 (최초 1회)
        if (detectedYear == null) {
          const d = trimText((rows[r] ?? [])[3 + c]);
          const m = d.match(/(\d{2,4})\s*년\s*(\d{1,2})\s*월/);
          if (m) {
            const y = Number(m[1]);
            detectedYear = y < 100 ? 2000 + y : y;
            detectedMonth = Number(m[2]);
          }
        }
      }
    }
  }

  if (colOffsetBlocks.size === 0) {
    const preview = rows.slice(0, 50).map((row, i) => {
      const cells = (row ?? []).map((c, ci) => c != null && String(c).trim() ? `[${XLSX.utils.encode_col(ci)}]${String(c).replace(/\s+/g, " ").slice(0, 30)}` : "").filter(Boolean);
      return cells.length > 0 ? `${i + 1}행: ${cells.slice(0, 10).join(" | ")}` : null;
    }).filter(Boolean).join("\n");
    throw new Error(
      `시트 '${targetSheetName}' 에서 명세서 시작 마커("no.")를 찾지 못했습니다.\n` +
      `전체 시트 목록: ${sheetNames.join(" / ")}\n\n` +
      `시트 첫 50행 미리보기:\n${preview}`
    );
  }

  // 열 오프셋별로 블록 범위 계산 후 (행↑, 열 왼쪽→오른쪽) 순서로 정렬
  interface RawBlock { start: number; end: number; colOffset: number; }
  const rawBlocks: RawBlock[] = [];

  for (const [colOffset, starts] of Array.from(colOffsetBlocks.entries()).sort((a, b) => a[0] - b[0])) {
    for (let i = 0; i < starts.length; i++) {
      const start = starts[i];
      let end = (i + 1 < starts.length) ? starts[i + 1] - 1 : rows.length - 1;
      for (let r = start; r <= end; r++) {
        const b = normalize((rows[r] ?? [])[1 + colOffset]);
        if (END_MARKER_B.test(b)) { end = r; break; }
      }
      rawBlocks.push({ start, end, colOffset });
    }
  }
  rawBlocks.sort((a, b) => a.start !== b.start ? a.start - b.start : a.colOffset - b.colOffset);

  const payslips: ParsedPayslip[] = [];
  for (const { start, end, colOffset } of rawBlocks) {
    const parsed = parseBlock(rows, start, end, colOffset);
    if (parsed) payslips.push(parsed);
  }

  return {
    payslips,
    warnings,
    sheetName: targetSheetName,
    allSheets: sheetNames,
    detectedYear,
    detectedMonth,
  };
}
