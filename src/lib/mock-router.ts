// Client-side virtual router for static GitHub Pages deployment.
// Maps /api/* URL patterns to mock-*.ts functions directly, bypassing HTTP.

import { supabase } from "./supabase";
import { insertNotification, sendKakao } from "./notify";
import { getNotifyTargetIds } from "./material-managers";
import type { SiteRecord } from "./mock-sites";
import type { ElevatorRecord } from "./mock-elevators";
import type { VendorRecord } from "./mock-vendors";
import type { UserRecord } from "./mock-users";
import type { MaterialRecord } from "./mock-materials";
import type { TransactionRecord } from "./mock-transactions";
import type { CategoryStore } from "./mock-categories";
import { getCategories as getStaticCategories } from "./mock-categories";
import type { MaterialRequestRecord } from "./mock-material-requests";
import type { PurchaseOrderRecord } from "./mock-purchase-orders";
import { DashboardStats, RecentRequest } from "./types";
import { generateMaterialCode } from "./category-codes";

// ── 공사일정 모듈 (In-Memory Mock) ─────────────────────────────────
export interface ConstructionRequest {
  id: number;
  status: "요청" | "접수" | "일정등록됨" | "완료";
  siteName: string;
  elevatorName: string;
  manager: string;
  managerPhone: string;
  requesterName: string;
  requesterUserId: number | null;
  details: string;
  requestedAt: string;
  companyType: "TK" | "DS" | "" | null;
}

export interface NotificationItem {
  id: number;
  userId: number;
  type: string;
  title: string;
  message: string;
  link: string | null;
  refType: string | null;
  refId: number | null;
  isRead: boolean;
  createdAt: string;
}

export interface ConstructionSchedule {
  id: number;
  requestId: number | null;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  siteName: string;
  elevatorName: string;
  details: string;
  workers: string;
  manager: string;
  managerPhone: string;
  companyType: "TK" | "DS" | "" | null;
  progressConfirmed: boolean; // 기성확인
}

// ── construction 헬퍼 ─────────────────────────────────────────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToConstReq(r: any): ConstructionRequest {
  return {
    id:              r.id,
    status:          r.status,
    siteName:        r.site_name         ?? "",
    elevatorName:    r.elevator_name     ?? "",
    manager:         r.manager           ?? "",
    managerPhone:    r.manager_phone     ?? "",
    requesterName:   r.requester_name    ?? "",
    requesterUserId: r.requester_user_id ?? null,
    details:         r.details           ?? "",
    requestedAt:     r.requested_at,
    companyType:     r.company_type      ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToNotification(r: any): NotificationItem {
  return {
    id:        r.id,
    userId:    r.user_id,
    type:      r.type       ?? "info",
    title:     r.title      ?? "",
    message:   r.message    ?? "",
    link:      r.link       ?? null,
    refType:   r.ref_type   ?? null,
    refId:     r.ref_id     ?? null,
    isRead:    !!r.is_read,
    createdAt: r.created_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToConstSched(r: any): ConstructionSchedule {
  return {
    id:                r.id,
    requestId:         r.request_id         ?? null,
    startDate:         r.start_date,
    endDate:           r.end_date,
    startTime:         r.start_time         ?? "",
    siteName:          r.site_name          ?? "",
    elevatorName:      r.elevator_name      ?? "",
    details:           r.details            ?? "",
    workers:           r.workers            ?? "",
    manager:           r.manager            ?? "",
    managerPhone:      r.manager_phone      ?? "",
    companyType:       r.company_type       ?? null,
    progressConfirmed: r.progress_confirmed ?? false,
  };
}

// ── 연간일정 모듈 (In-Memory Mock) ─────────────────────────────────
export interface AnnualEvent {
  id: number;
  year: number;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  type: "연차" | "휴무" | "행사" | "기타";
  title: string;
  note: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToAnnualEvent(r: any): AnnualEvent {
  return {
    id:        r.id,
    year:      r.year,
    startDate: r.start_date,
    endDate:   r.end_date,
    type:      r.type,
    title:     r.title ?? "",
    note:      r.note  ?? "",
  };
}

// ── Supabase 변환 헬퍼 ────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToSite(r: any): SiteRecord {
  return {
    id:                r.id,
    name:              r.site_name,   // managed_sites.site_name
    alias:             r.alias              ?? null,
    search_keywords:   r.search_keywords    ?? null,
    ledgerNo:          r.ledger_no          ?? null,
    siteType:          r.site_type          ?? r.site_kind ?? null,
    companyType:       r.company_type       ?? null,
    contractType:      r.contract_type      ?? null,
    contractDate:      r.contract_date      ?? null,
    contractStart:     r.contract_start     ?? null,
    contractEnd:       r.contract_end       ?? null,
    primaryInspector:  r.main_inspector     ?? null,
    subInspector:      r.sub_inspector      ?? null,
    subInspector2:     r.sub_inspector2     ?? null,
    sitePhone:         r.site_phone         ?? null,
    siteMobile:        r.site_mobile        ?? null,
    fax:               r.fax                ?? null,
    managerPhone:      r.manager_phone      ?? null,
    managerEmail:      r.manager_email      ?? null,
    address:           r.elevator_address   ?? r.address ?? null,
    entryInfo:         r.entry_info         ?? null,
    vendor:            r.vendor             ?? null,
    customerEmail:     r.customer_email     ?? null,
    jobNo:             r.job_no             ?? null,
    note:              r.notes              ?? r.note ?? null,
    emergencyDevice:   r.emergency_device   ?? null,
    emergencyDevices:  r.emergency_devices  ?? [],
    warrantyCount:     r.warranty_count     ?? null,
    warrantyUnits:     r.warranty_units     ?? null,
    warrantyStart:     r.warranty_start     ?? null,
    warrantyEnd:       r.warranty_end       ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function siteToDb(d: any): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (d.name              !== undefined) obj.site_name          = d.name;   // managed_sites.site_name
  if (d.alias             !== undefined) obj.alias              = d.alias;
  if (d.ledgerNo          !== undefined) obj.ledger_no          = d.ledgerNo;
  if (d.siteType          !== undefined) obj.site_type          = d.siteType;
  if (d.companyType       !== undefined) obj.company_type       = d.companyType;
  if (d.contractType      !== undefined) obj.contract_type      = d.contractType;
  if (d.contractDate      !== undefined) obj.contract_date      = d.contractDate;
  if (d.contractStart     !== undefined) obj.contract_start     = d.contractStart;
  if (d.contractEnd       !== undefined) obj.contract_end       = d.contractEnd;
  if (d.primaryInspector  !== undefined) {
    obj.main_inspector    = d.primaryInspector; // 레거시 컬럼 동기화
    obj.primary_inspector = d.primaryInspector; // 현행 컬럼 동기화
  }
  if (d.subInspector      !== undefined) obj.sub_inspector      = d.subInspector;
  if (d.subInspector2     !== undefined) obj.sub_inspector2     = d.subInspector2;
  if (d.sitePhone         !== undefined) obj.site_phone         = d.sitePhone;
  if (d.siteMobile        !== undefined) obj.site_mobile        = d.siteMobile;
  if (d.fax               !== undefined) obj.fax                = d.fax;
  if (d.managerPhone      !== undefined) obj.manager_phone      = d.managerPhone;
  if (d.managerEmail      !== undefined) obj.manager_email      = d.managerEmail;
  if (d.address           !== undefined) {
    obj.address           = d.address; // 도로명주소
    obj.elevator_address  = d.address; // 유지보수 측 주소 컬럼 동기화
  }
  if (d.entryInfo         !== undefined) obj.entry_info         = d.entryInfo;
  if (d.vendor            !== undefined) obj.vendor             = d.vendor;
  if (d.customerEmail     !== undefined) obj.customer_email     = d.customerEmail;
  if (d.jobNo             !== undefined) obj.job_no             = d.jobNo;
  if (d.note              !== undefined) {
    obj.note  = d.note; // 자재관리 컬럼
    obj.notes = d.note; // 유지보수 컬럼 동기화
  }
  if (d.emergencyDevice   !== undefined) obj.emergency_device   = d.emergencyDevice;
  if (d.emergencyDevices  !== undefined) obj.emergency_devices  = d.emergencyDevices;
  if (d.warrantyCount     !== undefined) obj.warranty_count     = d.warrantyCount;
  if (d.warrantyUnits     !== undefined) obj.warranty_units     = d.warrantyUnits;
  if (d.warrantyStart     !== undefined) obj.warranty_start     = d.warrantyStart;
  if (d.warrantyEnd       !== undefined) obj.warranty_end       = d.warrantyEnd;
  return obj;
}

// 전화번호 문자열에서 ???-????-???? 패턴만 추출. "1호: 012-2438-1097" → "012-2438-1097"
function extractPhoneNumber(raw: string | null): string | null {
  if (!raw) return null;
  const m = raw.match(/\d{2,4}-\d{3,4}-\d{4}/);
  return m ? m[0] : null;
}

// managed_sites.emergency_devices 에서 비통번호 조회. 우선순위:
//   1순위: installation_place === unit 정확 일치 항목 (호기별 개별 번호)
//   2순위: unit="" 현장공통 항목 (한 번호가 전 호기에 공유되는 경우)
// slot:99 는 현장 공통 관리자 연락처이므로 제외. 동일 unit 복수 항목은 마지막(최근 추가)을 반환.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveEmergencyFromDevices(installationPlace: string | null, devices: any[] | null): string | null {
  if (!devices?.length) return null;
  const relevant = devices.filter(d => (d.slot ?? 1) !== 99);
  if (!relevant.length) return null;
  // 1순위: 호기별 개별 번호 (installation_place 정확 일치)
  if (installationPlace) {
    const matched = relevant.filter(d => d.unit === installationPlace);
    if (matched.length) return matched[matched.length - 1].number ?? null;
  }
  // 2순위: 현장공통 번호 (unit 비어있는 항목)
  const common = relevant.filter(d => !d.unit || d.unit === "");
  if (common.length) return common[common.length - 1].number ?? null;
  return null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToElevator(r: any, siteName?: string, siteDevices?: any[] | null, sitePhone?: string | null): ElevatorRecord {
  // site_elevators 스키마: site_id(FK), installation_place(호기 식별 기준), unit_name, elevator_number, elevator_model
  // 호기 표시·선택값은 installation_place 를 기준으로 함 (unit_name 은 빈 값일 때만 fallback)
  // 비통번호 우선순위: site_elevators.emergency_phone(호기 단위, 정본) → emergency_devices → managed_sites.emergency_phone(레거시 폴백)
  // extractPhoneNumber 로 "1호: " 같은 접두어를 제거하고 전화번호 패턴만 사용
  const emergencyPhone =
    extractPhoneNumber(r.emergency_phone ?? null) ??
    resolveEmergencyFromDevices(r.installation_place, siteDevices ?? null) ??
    extractPhoneNumber(sitePhone ?? null) ??
    null;
  return {
    id:                   r.id,
    siteName:             siteName ?? r.site_name ?? "",
    unitName:             r.installation_place ?? r.unit_name ?? null,
    elevatorNo:           r.elevator_number     ?? null,
    emergencyPhone,
    modelName:            r.elevator_model      ?? null,
    inspectionDueDate:    r.inspection_due_date ?? null,
    lastInspectionResult: r.last_inspection_result ?? null,
    ledgerNo:             r.ledger_no           ?? null,
    jobNo:                r.job_no              ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function elevatorToDb(d: any): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (d.unitName       !== undefined) obj.installation_place = d.unitName; // 호기 기준 = installation_place
  if (d.elevatorNo     !== undefined) obj.elevator_number = d.elevatorNo;
  if (d.modelName      !== undefined) obj.elevator_model  = d.modelName;
  if (d.emergencyPhone !== undefined) obj.emergency_phone = d.emergencyPhone;
  if (d.ledgerNo       !== undefined) obj.ledger_no       = d.ledgerNo;
  if (d.jobNo          !== undefined) obj.job_no          = d.jobNo;
  // site_id 는 라우트에서 별도 처리
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToVendor(r: any): VendorRecord {
  return {
    id:              r.id,
    vendorCode:      r.vendor_code      ?? null,
    name:            r.name,
    bizNo:           r.biz_no           ?? null,
    representative:  r.representative   ?? null,
    bizType:         r.biz_type         ?? null,
    bizItem:         r.biz_item         ?? null,
    postalCode:      r.postal_code      ?? null,
    address:         r.address          ?? null,
    phone:           r.phone            ?? null,
    fax:             r.fax              ?? null,
    invoiceManager:  r.invoice_manager  ?? null,
    invoiceEmail:    r.invoice_email    ?? null,
    type:            r.type             ?? "매입",
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function vendorToDb(d: any): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (d.vendorCode     !== undefined) obj.vendor_code     = d.vendorCode;
  if (d.name           !== undefined) obj.name            = d.name;
  if (d.bizNo          !== undefined) obj.biz_no          = d.bizNo;
  if (d.representative !== undefined) obj.representative  = d.representative;
  if (d.bizType        !== undefined) obj.biz_type        = d.bizType;
  if (d.bizItem        !== undefined) obj.biz_item        = d.bizItem;
  if (d.postalCode     !== undefined) obj.postal_code     = d.postalCode;
  if (d.address        !== undefined) obj.address         = d.address;
  if (d.phone          !== undefined) obj.phone           = d.phone;
  if (d.fax            !== undefined) obj.fax             = d.fax;
  if (d.invoiceManager !== undefined) obj.invoice_manager = d.invoiceManager;
  if (d.invoiceEmail   !== undefined) obj.invoice_email   = d.invoiceEmail;
  if (d.type           !== undefined) obj.type            = d.type;
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToUser(r: any): UserRecord {
  // 신DB 정본은 accounts. username 이 단일 진리원 (name 컬럼 미사용).
  return {
    id:          r.id,
    name:        r.username,
    dept:        r.dept        ?? null,
    rank:        r.rank        ?? null,
    ssn:         r.ssn         ?? null,
    cert:        r.cert        ?? null,
    hireDate:    r.hire_date   ?? null,
    resignDate:  r.resign_date ?? null,
    phone:       r.phone       ?? null,
    status:      r.status      ?? null,
    address:     r.address     ?? null,
    permissions: r.permissions ?? [],
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function userToDb(d: any): Record<string, unknown> {
  // accounts 테이블로 직접 매핑. username 이 단일 진리원 (name 컬럼 미사용).
  const obj: Record<string, unknown> = {};
  if (d.name        !== undefined) obj.username = d.name;
  if (d.dept        !== undefined) obj.dept        = d.dept;
  if (d.rank        !== undefined) obj.rank        = d.rank;
  if (d.ssn         !== undefined) obj.ssn         = d.ssn;
  if (d.cert        !== undefined) obj.cert        = d.cert;
  if (d.hireDate    !== undefined) obj.hire_date   = d.hireDate;
  if (d.resignDate  !== undefined) obj.resign_date = d.resignDate;
  if (d.phone       !== undefined) obj.phone       = d.phone;
  if (d.status      !== undefined) obj.status      = d.status;
  if (d.address     !== undefined) obj.address     = d.address;
  if (d.permissions !== undefined) obj.permissions = d.permissions;
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToMaterial(r: any): MaterialRecord {
  return {
    id:           r.id,
    categoryCode: r.category_code,
    name:         r.name,
    alias:        r.alias        ?? null,
    modelNo:      r.model_no     ?? null,
    unit:         r.unit         ?? null,
    buyPrice:     r.buy_price    ?? null,
    sellPrice:    r.sell_price   ?? null,
    storageLoc:   r.storage_loc  ?? null,
    stockQty:     r.stock_qty,
    isRepair:     r.is_repair,
    trackSerial:  r.track_serial ?? false,
    eCountCd:     r.e_count_cd   ?? null,
    opinionText:        r.opinion_text         ?? null,
    opinionImageUrl:    r.opinion_image_url    ?? null,
    referenceImageUrl1: r.reference_image_url1 ?? null,
    referenceImageUrl2: r.reference_image_url2 ?? null,
    vendor1Id:    r.vendor1_id  ?? null,
    vendor2Id:    r.vendor2_id  ?? null,
    createdAt:    r.created_at,
    isActive:     r.is_active   ?? true,
    mergedInto:   r.merged_into ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function materialToDb(d: any): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (d.id           !== undefined) obj.id           = d.id;
  if (d.categoryCode !== undefined) obj.category_code = d.categoryCode;
  if (d.name         !== undefined) obj.name         = d.name;
  if (d.alias        !== undefined) obj.alias        = d.alias;
  if (d.modelNo      !== undefined) obj.model_no     = d.modelNo;
  if (d.unit         !== undefined) obj.unit         = d.unit;
  if (d.buyPrice     !== undefined) obj.buy_price    = d.buyPrice;
  if (d.sellPrice    !== undefined) obj.sell_price   = d.sellPrice;
  if (d.storageLoc   !== undefined) obj.storage_loc  = d.storageLoc;
  if (d.stockQty     !== undefined) obj.stock_qty    = d.stockQty;
  if (d.isRepair     !== undefined) obj.is_repair    = d.isRepair;
  if (d.trackSerial  !== undefined) obj.track_serial = d.trackSerial;
  if (d.eCountCd     !== undefined) obj.e_count_cd   = d.eCountCd;
  if (d.vendor1Id    !== undefined) obj.vendor1_id   = d.vendor1Id != null ? Number(d.vendor1Id) : null;
  if (d.vendor2Id    !== undefined) obj.vendor2_id   = d.vendor2Id != null ? Number(d.vendor2Id) : null;
  if (d.createdAt    !== undefined) obj.created_at   = d.createdAt;
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToTransaction(r: any): TransactionRecord {
  return {
    id:                 r.id,
    transactionNo:      r.transaction_no         ?? null,
    type:               r.type,
    materialId:         r.material_id,
    materialName:       r.material_name,
    qty:                r.qty,
    prevStock:          r.prev_stock,
    afterStock:         r.after_stock,
    siteName:           r.site_name              ?? null,
    elevatorName:       r.elevator_name          ?? null,
    serialNo:           r.serial_no              ?? null,
    requiresReturn:     r.requires_return        ?? false,
    returnStatus:       r.return_status          ?? null,
    returnType:         r.return_type            ?? null,
    returnedAt:         r.returned_at            ?? null,
    returnedByUserId:   r.returned_by_user_id    ?? null,
    returnedByUserName: r.returned_by_user_name  ?? null,
    materialUnitId:     r.material_unit_id       ?? null,
    note:               r.note                   ?? null,
    userId:             r.user_id,
    userName:           r.user_name,
    createdAt:          r.created_at,
    batchId:            r.batch_id               ?? null,
    unitPrice:          r.unit_price             ?? 0,
    requesterName:      r.requester_name         ?? null,
    vendorName:         r.vendor_name            ?? null,
  };
}

async function supabaseAddTransaction(data: {
  type: "입고" | "출고";
  materialId: string; materialName: string; qty: number;
  siteName: string | null; note: string | null;
  userId: number; userName: string;
  elevatorName?: string | null;
  serialNos?: string[] | null;
  requiresReturn?: boolean;
  batchId?: string | null;
  unitPrice?: number | null;
  transactionNo?: string | null;
  requesterName?: string | null;
  vendorName?: string | null;
}): Promise<{ records?: TransactionRecord[]; error?: string }> {
  const { data: result, error } = await supabase.rpc("add_transaction", {
    p_type:            data.type,
    p_material_id:     data.materialId,
    p_material_name:   data.materialName,
    p_qty:             data.qty,
    p_site_name:       data.siteName,
    p_note:            data.note,
    p_user_id:         data.userId,
    p_user_name:       data.userName,
    p_elevator_name:   data.elevatorName ?? null,
    p_serial_nos:      data.serialNos && data.serialNos.length > 0 ? data.serialNos : null,
    p_requires_return: data.requiresReturn ?? false,
    p_batch_id:        data.batchId ?? null,
  });
  if (error) return { error: error.message };
  if (result?.error) return { error: result.error };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const records: TransactionRecord[] = (result?.records ?? []).map((r: any) => dbToTransaction(r));
  // RPC가 unit_price·transaction_no 인자를 받지 않으므로(서명 변경 회피), 생성 직후 별도 UPDATE.
  const ids = records.map(r => r.id);
  // unitPrice가 명시적으로 넘어오면(0 포함) UPDATE. undefined/null 이면 RPC가 채운 자재 기본단가(buy_price/sell_price) 유지.
  // ※ 0을 스킵하면 출고 무상저장이 sell_price로 되돌아오는 버그 발생 (2026-08-05 수정)
  if (data.unitPrice != null && records.length > 0) {
    await supabase.from("transactions").update({ unit_price: data.unitPrice }).in("id", ids);
    records.forEach(r => { r.unitPrice = data.unitPrice as number; });
  }
  if (data.transactionNo && records.length > 0) {
    await supabase.from("transactions").update({ transaction_no: data.transactionNo }).in("id", ids);
    records.forEach(r => { r.transactionNo = data.transactionNo as string; });
  }
  if (data.requesterName != null && records.length > 0) {
    const { error: rErr } = await supabase.from("transactions").update({ requester_name: data.requesterName }).in("id", ids);
    if (rErr) {
      console.error("[supabaseAddTransaction] requester_name 저장 실패 — migration-add-transaction-requester.sql 적용 여부 확인:", rErr.message);
    } else {
      records.forEach(r => { r.requesterName = data.requesterName as string; });
    }
  }
  if (data.vendorName != null && records.length > 0) {
    const { error: vErr } = await supabase.from("transactions").update({ vendor_name: data.vendorName }).in("id", ids);
    if (vErr) {
      console.error("[supabaseAddTransaction] vendor_name 저장 실패 — migration-add-transaction-vendor.sql 적용 여부 확인:", vErr.message);
    } else {
      records.forEach(r => { r.vendorName = data.vendorName as string; });
    }
  }
  return { records };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function dbToRequest(r: any): MaterialRequestRecord {
  return {
    id:             r.id,
    status:         r.status,
    requestType:    r.request_type    ?? null,
    siteName:       r.site_name       ?? null,
    items:          r.items           ?? [],
    note:           r.note            ?? null,
    requesterId:    r.requester_id,
    requesterName:  r.requester_name,
    requesterDept:  r.requester_dept,
    requestedAt:    r.requested_at,
    processedAt:    r.processed_at    ?? null,
    processorId:    r.processor_id    ?? null,
    processorName:  r.processor_name  ?? null,
    approvalStatus: r.approval_status ?? null,
    approverName:   r.approver_name   ?? null,
    approvedAt:     r.approved_at     ?? null,
    rejectReason:   r.reject_reason   ?? null,
    photoUrls:      Array.isArray(r.photo_urls) ? r.photo_urls : null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function joinOrderRow(header: any, line: any): PurchaseOrderRecord {
  return {
    id:            line.id,
    orderId:       header.id,
    lineNo:        line.line_no        ?? 1,
    orderNo:       header.order_no     ?? null,
    status:        line.status,
    headerStatus:  header.status,
    materialId:    line.material_id,
    materialName:  line.material_name,
    qty:           line.qty,
    receivedQty:   line.received_qty   ?? 0,
    vendorName:    header.vendor_name  ?? null,
    unitPrice:     line.unit_price     ?? null,
    requestId:     line.request_id     ?? null,
    siteName:      header.site_name    ?? null,
    elevatorName:  line.elevator_name  ?? null,
    requesterName: header.requester_name ?? null,
    note:          line.note           ?? null,
    headerNote:    header.note         ?? null,
    orderRefNo:    header.order_ref_no ?? null,
    formType:      (header.form_type ?? "기본") as "기본" | "긴급" | "수리",
    userId:        header.user_id,
    userName:      header.user_name,
    orderedAt:     header.ordered_at,
    receivedAt:    header.received_at  ?? null,
    shipTo:        header.ship_to      ?? null,
    shipDueDate:   header.ship_due_date ?? null,
    shipReceiver:  header.ship_receiver ?? null,
    shipContact:   header.ship_contact  ?? null,
    shipManager:   header.ship_manager  ?? null,
    shipNote:      header.ship_note     ?? null,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function headerToDb(d: any): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (d.orderNo       !== undefined) obj.order_no       = d.orderNo;
  if (d.status        !== undefined) obj.status         = d.status;
  if (d.vendorName    !== undefined) obj.vendor_name    = d.vendorName;
  if (d.siteName      !== undefined) obj.site_name      = d.siteName;
  if (d.requesterName !== undefined) obj.requester_name = d.requesterName;
  if (d.orderedAt     !== undefined) obj.ordered_at     = d.orderedAt;
  if (d.receivedAt    !== undefined) obj.received_at    = d.receivedAt;
  if (d.orderRefNo    !== undefined) obj.order_ref_no   = d.orderRefNo;
  if (d.formType      !== undefined) obj.form_type      = d.formType;
  if (d.note          !== undefined) obj.note           = d.note;
  if (d.userId        !== undefined) obj.user_id        = d.userId;
  if (d.userName      !== undefined) obj.user_name      = d.userName;
  if (d.shipTo        !== undefined) obj.ship_to        = d.shipTo;
  if (d.shipDueDate   !== undefined) obj.ship_due_date  = d.shipDueDate;
  if (d.shipReceiver  !== undefined) obj.ship_receiver  = d.shipReceiver;
  if (d.shipContact   !== undefined) obj.ship_contact   = d.shipContact;
  if (d.shipManager   !== undefined) obj.ship_manager   = d.shipManager;
  if (d.shipNote      !== undefined) obj.ship_note      = d.shipNote;
  return obj;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lineToDb(d: any, orderId?: number): Record<string, unknown> {
  const obj: Record<string, unknown> = {};
  if (orderId          !== undefined) obj.order_id      = orderId;
  if (d.lineNo         !== undefined) obj.line_no       = d.lineNo;
  if (d.materialId     !== undefined) obj.material_id   = d.materialId;
  if (d.materialName   !== undefined) obj.material_name = d.materialName;
  if (d.qty            !== undefined) obj.qty           = d.qty;
  if (d.receivedQty    !== undefined) obj.received_qty  = d.receivedQty;
  if (d.unitPrice      !== undefined) obj.unit_price    = d.unitPrice;
  if (d.elevatorName   !== undefined) obj.elevator_name = d.elevatorName;
  if (d.requestId      !== undefined) obj.request_id    = d.requestId;
  if (d.note           !== undefined) obj.note          = d.note;
  if (d.status         !== undefined) obj.status        = d.status;
  return obj;
}

// 라인 상태 재계산: received_qty vs qty 관계로 결정
function calcLineStatus(qty: number, receivedQty: number, prev?: string): "발주" | "부분입고" | "입고완료" | "취소" {
  if (prev === "취소") return "취소";
  if (receivedQty <= 0)      return "발주";
  if (receivedQty >= qty)    return "입고완료";
  return "부분입고";
}

// 헤더 상태 재계산: 소속 라인들의 상태 조합으로 결정
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function calcHeaderStatus(lines: any[]): "발주" | "부분입고" | "입고완료" | "취소" {
  if (lines.length === 0) return "발주";
  const cancelled = lines.every(l => l.status === "취소");
  if (cancelled) return "취소";
  const active = lines.filter(l => l.status !== "취소");
  if (active.length === 0) return "취소";
  const allDone = active.every(l => l.status === "입고완료");
  if (allDone) return "입고완료";
  const anyPartial = active.some(l => l.received_qty > 0);
  return anyPartial ? "부분입고" : "발주";
}

// 헤더 id 로 라인 재조회 + 헤더 상태/received_at 재계산 + UPDATE
async function refreshHeaderStatus(orderId: number): Promise<void> {
  const { data: lines } = await supabase.from("purchase_order_lines")
    .select("status, qty, received_qty").eq("order_id", orderId);
  const list = lines ?? [];
  const newStatus = calcHeaderStatus(list);
  const patch: Record<string, unknown> = { status: newStatus, updated_at: new Date().toISOString() };
  if (newStatus === "입고완료") {
    // 이미 received_at 있으면 유지, 없으면 지금 시각으로
    const { data: cur } = await supabase.from("purchase_orders")
      .select("received_at").eq("id", orderId).single();
    if (!cur?.received_at) patch.received_at = new Date().toISOString();
  } else {
    patch.received_at = null;
  }
  await supabase.from("purchase_orders").update(patch).eq("id", orderId);
}

export class MockApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}


function parseUrl(url: string): { path: string; params: URLSearchParams } {
  const [path, qs = ""] = url.split("?");
  return { path, params: new URLSearchParams(qs) };
}

function extractId(path: string, prefix: string): string | null {
  const match = path.match(new RegExp(`^${prefix}/([^/]+)$`));
  return match ? match[1] : null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBody = any;

// PostgREST 기본 max-rows(1000) 회피 — build()로 매 페이지마다 새 쿼리를 만들어 range로 전량 조회
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchAllRows(build: () => any): Promise<any[]> {
  const PAGE = 1000;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all: any[] = [];
  for (let off = 0; ; off += PAGE) {
    const { data, error } = await build().range(off, off + PAGE - 1);
    if (error) throw new MockApiError(error.message, 500);
    const batch = data ?? [];
    all.push(...batch);
    if (batch.length < PAGE) break;
  }
  return all;
}

async function routeGET(path: string, params: URLSearchParams): Promise<unknown> {
  if (path === "/api/dashboard") {
    const today = new Date().toISOString().split("T")[0];

    // PostgREST 기본 row limit(1000)을 우회하기 위해 페이지네이션으로 전체 조회
    async function fetchAll(table: string, columns: string) {
      const PAGE = 1000;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const all: any[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from(table).select(columns).range(from, from + PAGE - 1);
        if (error || !data?.length) break;
        all.push(...data);
        if (data.length < PAGE) break;
      }
      return all;
    }

    const [todayResult, pendingResult, lowStockResult, totalResult, recentResult, allElevators, allSites] = await Promise.all([
      supabase.from("material_requests").select("*", { count: "exact", head: true }).gte("requested_at", `${today}T00:00:00`),
      supabase.from("material_requests").select("*", { count: "exact", head: true }).eq("status", "신청"),
      supabase.from("materials").select("*", { count: "exact", head: true }).lte("stock_qty", 0),
      supabase.from("materials").select("*", { count: "exact", head: true }),
      supabase.from("material_requests").select("*").order("requested_at", { ascending: false }).limit(10),
      fetchAll("site_elevators", "site_id"),
      fetchAll("managed_sites", "id, company_type, site_type, site_kind"),
    ]);

    // "자사" → "DS" 정규화 (SitesClient normalizeCompany와 동일 기준)
    function normalizeType(t: string | null): string {
      if (t === "자사") return "DS";
      return t ?? "";
    }
    // 상실 여부 (site_type 우선, 없으면 site_kind 폴백 — dbToSite와 동일 기준)
    function isSangsil(s: any): boolean {
      const kind = s.site_type ?? s.site_kind ?? null;
      return kind === "상실";
    }

    // 상실 제외 후 집계 (전체·TK·DS·기타 모두)
    const sangsilIds    = new Set<number>(allSites.filter((s: any) => isSangsil(s)).map((s: any) => s.id));
    const activeSites   = allSites.filter((s: any) => !isSangsil(s));
    const activeElevs   = allElevators.filter((e: any) => !sangsilIds.has(e.site_id));
    const totalElevators = activeElevs.length;

    // 신DB: 호기=site_elevators(site_id), 현장 회사구분=managed_sites(id→company_type)
    const siteTypeMap = new Map<number, string>();
    activeSites.forEach((s: any) => siteTypeMap.set(s.id, normalizeType(s.company_type)));

    const tkeSites  = activeSites.filter((s: any) => normalizeType(s.company_type) === "TK").length;
    const dsSites   = activeSites.filter((s: any) => normalizeType(s.company_type) === "DS").length;
    const etcSites  = activeSites.length - tkeSites - dsSites;

    let tkeElevators = 0;
    let dsElevators = 0;
    let otherElevators = 0;

    activeElevs.forEach((e: any) => {
      const type = siteTypeMap.get(e.site_id);
      if (type === "TK") tkeElevators++;
      else if (type === "DS") dsElevators++;
      else otherElevators++;
    });

    const stats: DashboardStats = {
      todayRequests:     todayResult.count     ?? 0,
      pendingRequests:   pendingResult.count   ?? 0,
      lowStockMaterials: lowStockResult.count  ?? 0,
      totalMaterials:    totalResult.count     ?? 0,
      totalSites:        activeSites.length,
      tkeSites,
      dsSites,
      etcSites,
      totalElevators,
      tkeElevators,
      dsElevators,
      otherElevators,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recentRequests: RecentRequest[] = (recentResult.data ?? []).map((r: any) => ({
      id:           String(r.id),
      materialName: r.items?.[0]?.materialName ?? "자재",
      siteName:     r.site_name      ?? "",
      hoGiNo:       r.items?.[0]?.elevatorName ?? "",
      userName:     r.requester_name,
      qty:          r.items?.[0]?.qty ?? 0,
      status:       r.status === "완료" ? "completed" : r.status === "처리중" ? "dispatched" : ("pending" as const),
      requestedAt:  r.requested_at,
    }));
    return { stats, recentRequests };
  }
  if (path === "/api/materials") {
    const q = params.get("q");
    const matType = params.get("matType") as "DS" | "TK" | null;
    const includeInactive = params.get("includeInactive") === "true";
    const PAGE = 1000;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: any[] = [];
    for (let offset = 0; ; offset += PAGE) {
      let query = supabase.from("materials").select("*").order("name").order("id").range(offset, offset + PAGE - 1);
      if (matType === "DS") query = query.like("id", "D%");
      if (matType === "TK") query = query.not("id", "like", "D%");
      if (!includeInactive) query = query.eq("is_active", true);
      const { data, error } = await query;
      if (error) throw new MockApiError(error.message, 500);
      const rows = data ?? [];
      all.push(...rows);
      if (rows.length < PAGE) break;
    }
    let list = all.map(dbToMaterial);
    if (q) {
      const qLower = q.toLowerCase();
      list = list.filter(m =>
        m.name.toLowerCase().includes(qLower) ||
        m.id.toLowerCase().includes(qLower) ||
        (m.alias?.toLowerCase().includes(qLower) ?? false) ||
        (m.modelNo?.toLowerCase().includes(qLower) ?? false) ||
        (m.storageLoc?.toLowerCase().includes(qLower) ?? false)
      );
    }
    return list;
  }
  // GET /api/materials/:id — 단일 자재 조회
  const matIdGet = extractId(path, "/api/materials");
  if (matIdGet) {
    const id = decodeURIComponent(matIdGet);
    const { data, error } = await supabase.from("materials").select("*").eq("id", id).single();
    if (error) throw new MockApiError(error.message, error.code === "PGRST116" ? 404 : 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToMaterial(data);
  }
  if (path === "/api/categories") {
    const { data, error } = await supabase.from("categories").select("*").order("major_code").order("mid_code").order("code");
    if (error) throw new MockApiError(error.message, 500);
    const rows = data ?? [];
    const store: CategoryStore = { major: [], mid: {}, sub: {} };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rows.filter((r: any) => r.level === "major").forEach((r: any) => {
      store.major.push({ code: r.code, label: r.label });
      store.mid[r.code] = [];
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rows.filter((r: any) => r.level === "mid").forEach((r: any) => {
      if (!store.mid[r.major_code]) store.mid[r.major_code] = [];
      store.mid[r.major_code].push({ code: r.code, label: r.label });
      store.sub[`${r.major_code}${r.code}`] = [];
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rows.filter((r: any) => r.level === "sub").forEach((r: any) => {
      const key = `${r.major_code}${r.mid_code}`;
      if (!store.sub[key]) store.sub[key] = [];
      store.sub[key].push({ code: r.code, label: r.label });
    });
    if (store.major.length === 0) return getStaticCategories();
    return store;
  }
  if (path === "/api/sites") {
    const PAGE = 1000;
    const all: SiteRecord[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const { data, error } = await supabase.from("managed_sites").select("*").order("site_name").range(offset, offset + PAGE - 1);
      if (error) throw new MockApiError(error.message, 500);
      const rows = data ?? [];
      all.push(...rows.map(dbToSite));
      if (rows.length < PAGE) break;
    }
    return all;
  }
  if (path === "/api/vendors") {
    const q    = params.get("q")?.toLowerCase();
    const type = params.get("type") as "매입" | "매출" | "공통" | "전체" | null;
    let query = supabase.from("vendors").select("*").order("name");
    if (type && type !== "전체") query = query.in("type", [type, "공통"]);
    const { data, error } = await query;
    if (error) throw new MockApiError(error.message, 500);
    let list = (data ?? []).map(dbToVendor);
    if (q) list = list.filter(v =>
      v.name.toLowerCase().includes(q) ||
      (v.representative?.toLowerCase().includes(q) ?? false) ||
      (v.address?.toLowerCase().includes(q) ?? false) ||
      (v.phone?.toLowerCase().includes(q) ?? false) ||
      (v.bizNo?.toLowerCase().includes(q) ?? false) ||
      (v.vendorCode?.toLowerCase().includes(q) ?? false)
    );
    return list;
  }
  if (path === "/api/elevators") {
    const site = params.get("site");
    // site_elevators 는 site_id(FK→managed_sites.id) 로 연결 → 현장명·비통번호 맵 구성
    // emergency_phone: 유지보수 측 레거시 컬럼. 유지보수 앱과 동일 번호를 표시하기 위해 최우선 사용.
    const { data: msRows } = await supabase.from("managed_sites").select("id, site_name, emergency_phone, emergency_devices");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const idToName = new Map<number, string>((msRows ?? []).map((s: any) => [s.id, s.site_name]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nameToId = new Map<string, number>((msRows ?? []).map((s: any) => [s.site_name, s.id]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const idToDevices = new Map<number, any[]>((msRows ?? []).filter((s: any) => Array.isArray(s.emergency_devices)).map((s: any) => [s.id, s.emergency_devices]));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const idToSitePhone = new Map<number, string>((msRows ?? []).filter((s: any) => s.emergency_phone).map((s: any) => [s.id, s.emergency_phone as string]));
    const siteId = site ? nameToId.get(site) : undefined;
    if (site && siteId === undefined) return []; // 해당 현장 없음

    const PAGE = 1000;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const all: ElevatorRecord[] = [];
    for (let offset = 0; ; offset += PAGE) {
      let query = supabase.from("site_elevators").select("*").order("installation_place").range(offset, offset + PAGE - 1);
      if (siteId !== undefined) query = query.eq("site_id", siteId);
      const { data, error } = await query;
      if (error) throw new MockApiError(error.message, 500);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const rows = (data ?? []) as any[];
      all.push(...rows.map(r => dbToElevator(r, idToName.get(r.site_id), idToDevices.get(r.site_id), idToSitePhone.get(r.site_id))));
      if (rows.length < PAGE) break;
    }
    return all;
  }
  if (path === "/api/material-units") {
    const materialId = params.get("materialId");
    const status     = params.get("status");
    const serialNo   = params.get("serialNo");
    const matQuery   = params.get("matQuery"); // 자재명/코드/규격 검색
    const rows = await fetchAllRows(() => {
      let q = supabase.from("material_units").select("*").order("created_at", { ascending: false });
      if (materialId) q = q.eq("material_id", materialId);
      if (status)     q = q.eq("status", status);
      if (serialNo)   q = q.ilike("serial_no", `%${serialNo}%`);
      return q;
    });

    // 연결된 자재 정보를 한 번에 조회해서 unit에 합쳐 반환
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const matIds = Array.from(new Set(rows.map((r: any) => r.material_id))) as string[];
    let materialsMap = new Map<string, { name: string; modelNo: string | null }>();
    if (matIds.length > 0) {
      const { data: mats, error: matErr } = await supabase.from("materials")
        .select("id, name, model_no").in("id", matIds);
      if (matErr) throw new MockApiError(matErr.message, 500);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      materialsMap = new Map((mats ?? []).map((m: any) => [m.id, { name: m.name, modelNo: m.model_no ?? null }]));
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let mapped = rows.map((r: any) => {
      const meta = materialsMap.get(r.material_id);
      return {
        id:               r.id,
        materialId:       r.material_id,
        materialName:     meta?.name ?? null,
        materialModelNo:  meta?.modelNo ?? null,
        serialNo:         r.serial_no,
        status:           r.status,
        currentSite:      r.current_site     ?? null,
        currentElevator:  r.current_elevator ?? null,
        inboundAt:        r.inbound_at,
        lastEventAt:      r.last_event_at,
        createdAt:        r.created_at,
      };
    });

    // 자재명/코드/규격 부분 일치 필터 (서버측 join 후 클라이언트 필터 형태)
    if (matQuery) {
      const q = matQuery.toLowerCase();
      mapped = mapped.filter(u =>
        u.materialId.toLowerCase().includes(q) ||
        (u.materialName?.toLowerCase().includes(q) ?? false) ||
        (u.materialModelNo?.toLowerCase().includes(q) ?? false)
      );
    }
    return mapped;
  }
  {
    const m = path.match(/^\/api\/material-units\/(\d+)\/history$/);
    if (m) {
      const numId = Number(m[1]);
      const { data, error } = await supabase.from("transactions")
        .select("*").eq("material_unit_id", numId).order("created_at", { ascending: true });
      if (error) throw new MockApiError(error.message, 500);
      return (data ?? []).map(dbToTransaction);
    }
  }
  if (path === "/api/transactions") {
    const type = params.get("type");
    const requiresReturn = params.get("requiresReturn");
    const returnStatus   = params.get("returnStatus");
    const data = await fetchAllRows(() => {
      let q = supabase.from("transactions").select("*").order("created_at", { ascending: false });
      if (type === "입고" || type === "출고") q = q.eq("type", type);
      if (requiresReturn === "true")  q = q.eq("requires_return", true);
      if (requiresReturn === "false") q = q.eq("requires_return", false);
      if (returnStatus === "pending" || returnStatus === "returned") q = q.eq("return_status", returnStatus);
      return q;
    });
    return data.map(dbToTransaction);
  }
  if (path === "/api/material-requests") {
    const status = params.get("status");
    const data = await fetchAllRows(() => {
      let q = supabase.from("material_requests").select("*").order("requested_at", { ascending: false });
      if (status) q = q.eq("status", status);
      return q;
    });
    return data.map(dbToRequest);
  }
  {
    const m = path.match(/^\/api\/material-requests\/(\d+)$/);
    if (m) {
      const id = Number(m[1]);
      const { data, error } = await supabase.from("material_requests").select("*").eq("id", id).single();
      if (error || !data) throw new MockApiError("not found", 404);
      return dbToRequest(data);
    }
  }
  if (path === "/api/purchase-orders") {
    // 라인 단위 flat 목록. status 파라미터는 헤더 상태 필터. 콤마 리스트 지원.
    const status = params.get("status");
    const headers = await fetchAllRows(() => {
      let q = supabase.from("purchase_orders").select("*").order("ordered_at", { ascending: false });
      if (status) {
        const list = status.split(",").map(s => s.trim()).filter(Boolean);
        if (list.length === 1)      q = q.eq("status", list[0]);
        else if (list.length > 1)   q = q.in("status", list);
      }
      return q;
    });
    if (headers.length === 0) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const headerIds = headers.map((h: any) => h.id);
    const lines = await fetchAllRows(() =>
      supabase.from("purchase_order_lines").select("*").in("order_id", headerIds).order("order_id").order("line_no")
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const headerMap = new Map<number, any>(headers.map((h: any) => [h.id, h]));
    const out: PurchaseOrderRecord[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const l of lines as any[]) {
      const h = headerMap.get(l.order_id);
      if (!h) continue;
      out.push(joinOrderRow(h, l));
    }
    // 표시 순서: ordered_at DESC, order_id DESC, line_no ASC
    out.sort((a, b) => {
      if (a.orderedAt !== b.orderedAt) return a.orderedAt < b.orderedAt ? 1 : -1;
      if (a.orderId   !== b.orderId)   return b.orderId - a.orderId;
      return a.lineNo - b.lineNo;
    });
    return out;
  }
  {
    // GET /api/purchase-orders/:orderId — 헤더 + 라인 배열 조회
    const m = path.match(/^\/api\/purchase-orders\/(\d+)$/);
    if (m) {
      const orderId = Number(m[1]);
      const { data: header, error: hErr } = await supabase.from("purchase_orders")
        .select("*").eq("id", orderId).single();
      if (hErr || !header) throw new MockApiError("not found", 404);
      const { data: lines, error: lErr } = await supabase.from("purchase_order_lines")
        .select("*").eq("order_id", orderId).order("line_no");
      if (lErr) throw new MockApiError(lErr.message, 500);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (lines ?? []).map((l: any) => joinOrderRow(header, l));
    }
  }
  if (path === "/api/users") {
    const q = params.get("q")?.toLowerCase();
    const data = await fetchAllRows(() => supabase.from("accounts").select("*").order("username"));
    let list = data.map(dbToUser);
    if (q) list = list.filter(u =>
      u.name.toLowerCase().includes(q) ||
      (u.dept?.toLowerCase().includes(q) ?? false) ||
      (u.rank?.toLowerCase().includes(q) ?? false) ||
      (u.phone?.includes(q) ?? false) ||
      String(u.id).includes(q)
    );
    return list;
  }
  if (path === "/api/construction-requests") {
    const data = await fetchAllRows(() => supabase.from("construction_requests")
      .select("*").order("requested_at", { ascending: false }));
    return data.map(dbToConstReq);
  }
  if (path === "/api/construction-schedules") {
    const data = await fetchAllRows(() => supabase.from("construction_schedules")
      .select("*").order("start_date"));
    return data.map(dbToConstSched);
  }
  if (path === "/api/annual-events") {
    const year = params.get("year");
    let query = supabase.from("annual_events").select("*").order("start_date");
    if (year) query = query.eq("year", Number(year));
    const { data, error } = await query;
    if (error) throw new MockApiError(error.message, 500);
    return (data ?? []).map(dbToAnnualEvent);
  }
  if (path === "/api/notifications") {
    const userId = params.get("userId");
    if (!userId) throw new MockApiError("userId가 필요합니다", 400);
    const limit = Number(params.get("limit") ?? 50);
    const { data, error } = await supabase.from("notifications")
      .select("*").eq("user_id", Number(userId))
      .order("created_at", { ascending: false }).limit(limit);
    if (error) throw new MockApiError(error.message, 500);
    return (data ?? []).map(dbToNotification);
  }
  throw new MockApiError("Not found", 404);
}

async function routePOST(path: string, body: AnyBody): Promise<unknown> {
  if (path === "/api/materials") {
    const { sourceId, directId, isDs, major, mid, sub, isRepair, trackSerial, name, alias, modelNo, unit, buyPrice, sellPrice, storageLoc, stockQty, opinionText, opinionImageUrl, referenceImageUrl1, referenceImageUrl2, vendor1Id, vendor2Id } = body;
    if (!major || !mid || !sub) throw new MockApiError("분류 코드(major/mid/sub)가 누락됐습니다", 400);

    let id: string;
    if (directId) {
      // 직접 입력 코드: 사용자가 자재코드를 수기 입력한 경우
      if (typeof directId !== "string" || !directId.trim()) throw new MockApiError("자재코드가 유효하지 않습니다", 400);
      id = directId.trim();
      const { data: dup } = await supabase.from("materials").select("id").eq("id", id).maybeSingle();
      if (dup) throw new MockApiError(`이미 존재하는 자재코드입니다: ${id}`, 409);
    } else if (sourceId) {
      // 수리품: 원본 자재코드 뒤에 "R"을 붙여 13자리 ID로 사용
      if (typeof sourceId !== "string" || !sourceId) throw new MockApiError("원본 자재코드가 유효하지 않습니다", 400);
      id = `${sourceId}R`;
    } else {
      // 신규 자재: 동일 분류 내 최대 일련번호 조회 후 +1 채번
      // "_" 는 PostgreSQL LIKE 와일드카드이므로 LIKE 대신 범위 비교 사용
      const prefix = isDs ? "D" : "_";
      const catPrefix = `${prefix}${major}${mid}${sub}`;
      const catPrefixNext = `${prefix}${major}${mid}${sub.replace(/.$/, (c: string) => String.fromCharCode(c.charCodeAt(0) + 1))}`;
      let seqQuery = supabase.from("materials").select("id");
      if (isDs) {
        // DS: prefix가 "D"이므로 LIKE 사용 가능
        seqQuery = seqQuery.like("id", `D${major}${mid}${sub}%`);
      } else {
        // TK: "_"가 LIKE 와일드카드이므로 gte/lt 범위로 조회
        seqQuery = seqQuery.gte("id", catPrefix).lt("id", catPrefixNext);
      }
      const { data: existing } = await seqQuery;
      const seqs = (existing ?? [])
        .map((r: { id: string | null }) => {
          const rid = r?.id;
          if (!rid || rid.length !== 12 || rid.slice(0, 7) !== catPrefix) return NaN;
          return parseInt(rid.slice(7, 11), 10);
        })
        .filter((n): n is number => Number.isFinite(n));
      const seq = seqs.length ? Math.max(...seqs) + 1 : 1;
      if (seq > 9999) throw new MockApiError("일련번호 초과 (최대 9999)", 400);
      id = generateMaterialCode({ isDs, major, mid, sub, seq, isRepair });
    }
    const trackSerialFlag = !!trackSerial;
    const row = {
      id,
      category_code: `${major}${mid}${sub}`,
      name,
      alias:        alias      || null,
      model_no:     modelNo    || null,
      unit:         unit       || null,
      buy_price:    buyPrice   !== "" && buyPrice   != null ? Number(buyPrice)  : null,
      sell_price:   sellPrice  !== "" && sellPrice  != null ? Number(sellPrice) : null,
      storage_loc:  storageLoc || null,
      stock_qty:    trackSerialFlag ? 0 : (Number(stockQty) || 0),
      is_repair:    isRepair,
      track_serial: trackSerialFlag,
      opinion_text:          opinionText        || null,
      opinion_image_url:     opinionImageUrl    || null,
      reference_image_url1:  referenceImageUrl1 || null,
      reference_image_url2:  referenceImageUrl2 || null,
      vendor1_id:            vendor1Id != null && vendor1Id !== "" ? Number(vendor1Id) : null,
      vendor2_id:            vendor2Id != null && vendor2Id !== "" ? Number(vendor2Id) : null,
    };
    const { data, error } = await supabase.from("materials").insert(row).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToMaterial(data);
  }

  if (path === "/api/materials/merge") {
    const { sourceId, targetId, userId, userName } = body;
    if (!sourceId || !targetId) throw new MockApiError("sourceId, targetId 필수", 400);
    if (sourceId === targetId) throw new MockApiError("원본과 대상이 동일합니다", 400);
    const { data, error } = await supabase.rpc("merge_materials", {
      p_source_id: sourceId,
      p_target_id: targetId,
      p_user_id:   userId   ?? 0,
      p_user_name: userName ?? "",
    });
    if (error) throw new MockApiError(error.message, 500);
    if (data?.error) throw new MockApiError(data.error, 400);
    return data;
  }

  // 자재실사: S/N 폐기 처리
  {
    const m = path.match(/^\/api\/material-units\/(\d+)\/scrap$/);
    if (m) {
      const numId = Number(m[1]);
      const { userId, userName, note } = body;
      const { data: result, error } = await supabase.rpc("scrap_material_unit", {
        p_unit_id:   numId,
        p_user_id:   userId,
        p_user_name: userName,
        p_note:      note ?? "재고실사 손실",
      });
      if (error) throw new MockApiError(error.message, 500);
      if (result?.error) throw new MockApiError(result.error, 400);
      return dbToTransaction(result.record);
    }
  }

  if (path === "/api/categories") {
    const { level, majorCode, midCode, label } = body;
    // 다음 번호: 99(범용 등 예약)는 제외하고 01-98 범위에서 max+1.
    // 채번 가능한 최댓값은 98 (99 도달 시 error).
    const nextCode = (existing: string[]): string => {
      const nums = existing.map(c => parseInt(c, 10)).filter(n => Number.isFinite(n) && n !== 99);
      const next = (nums.length ? Math.max(...nums) : 0) + 1;
      if (next >= 99) throw new MockApiError("분류 코드가 가득 찼습니다 (최대 98개, 99는 예약).", 400);
      return String(next).padStart(2, "0");
    };

    if (level === "major") {
      const { data: ex } = await supabase.from("categories").select("code").eq("level", "major");
      const code = nextCode((ex ?? []).map((r: {code: string}) => r.code));
      const { data, error } = await supabase.from("categories").insert({ level, code, label, major_code: null, mid_code: null }).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return { code: data.code, label: data.label };
    }
    if (level === "mid") {
      const { data: ex } = await supabase.from("categories").select("code").eq("level", "mid").eq("major_code", majorCode);
      const code = nextCode((ex ?? []).map((r: {code: string}) => r.code));
      const { data, error } = await supabase.from("categories").insert({ level, code, label, major_code: majorCode, mid_code: null }).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return { code: data.code, label: data.label };
    }
    if (level === "sub") {
      const { data: ex } = await supabase.from("categories").select("code").eq("level", "sub").eq("major_code", majorCode).eq("mid_code", midCode);
      const code = nextCode((ex ?? []).map((r: {code: string}) => r.code));
      const { data, error } = await supabase.from("categories").insert({ level, code, label, major_code: majorCode, mid_code: midCode }).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return { code: data.code, label: data.label };
    }
    throw new MockApiError("invalid level", 400);
  }
  if (path === "/api/sites") {
    const { data, error } = await supabase.from("managed_sites").insert(siteToDb(body)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToSite(data);
  }
  if (path === "/api/vendors") {
    const { data, error } = await supabase.from("vendors").insert(vendorToDb(body)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToVendor(data);
  }
  if (path === "/api/elevators") {
    const { siteName, unitName, elevatorNo, emergencyPhone, ledgerNo, jobNo } = body;
    if (!siteName) throw new MockApiError("siteName 필수", 400);
    // 현장명 → site_id 해석 (site_elevators 는 FK 연결)
    const { data: site } = await supabase.from("managed_sites").select("id").eq("site_name", siteName).maybeSingle();
    if (!site) throw new MockApiError("현장을 찾을 수 없습니다", 404);
    const { data, error } = await supabase.from("site_elevators")
      .insert({
        site_id: (site as any).id,
        unit_name:          unitName       || "",   // NOT NULL — 빈 문자열로라도 채움
        installation_place: unitName       || null,
        elevator_number:    elevatorNo     || null,
        emergency_phone:    emergencyPhone || null,
        ledger_no:          ledgerNo       || null,
        job_no:             jobNo          || null,
      })
      .select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToElevator(data, siteName);
  }
  if (path === "/api/transactions") {
    const { records, error } = await supabaseAddTransaction(body);
    if (error) throw new MockApiError(error, 400);
    // createdAt이 지정되면 transactions.created_at 업데이트
    const inputCreatedAt = body.createdAt as string | undefined;
    if (inputCreatedAt && records && records.length > 0) {
      const createdAtIso = /^\d{4}-\d{2}-\d{2}$/.test(inputCreatedAt)
        ? new Date(`${inputCreatedAt}T00:00:00Z`).toISOString()
        : inputCreatedAt;
      await supabase.from("transactions")
        .update({ created_at: createdAtIso }).in("id", records.map(r => r.id));
      records.forEach(r => { r.createdAt = createdAtIso; });
    }
    // 입고 트랜잭션 note 에 '발주 #<line_id>' 패턴이 있으면 라인 received_qty 증분 + 헤더 상태 갱신
    if (body.type === "입고" && typeof body.note === "string") {
      const m = (body.note as string).match(/발주\s*#(\d+)/);
      if (m) {
        const lineId = Number(m[1]);
        const incQty = Number(body.qty ?? 0);
        if (lineId > 0 && incQty > 0) {
          const { data: line } = await supabase.from("purchase_order_lines")
            .select("id, order_id, qty, received_qty, status").eq("id", lineId).maybeSingle();
          if (line) {
            const nextReceived = Math.min(line.qty, (line.received_qty ?? 0) + incQty);
            const nextStatus = line.status === "취소" ? "취소"
              : nextReceived >= line.qty ? "입고완료"
              : nextReceived > 0         ? "부분입고"
              :                            "발주";
            await supabase.from("purchase_order_lines")
              .update({ received_qty: nextReceived, status: nextStatus, updated_at: new Date().toISOString() })
              .eq("id", lineId);
            await refreshHeaderStatus(line.order_id);
          }
        }
      }
    }
    // 단일 트랜잭션이면 record로, 다중이면 records 배열로 반환 (호환성 유지)
    if (records && records.length === 1) return records[0];
    return { records };
  }
  if (path === "/api/material-requests") {
    const requestType = body.requestType ?? null;
    const { data, error } = await supabase.from("material_requests").insert({
      status:          "신청",
      site_name:       body.siteName      ?? null,
      items:           body.items         ?? [],
      note:            body.note          ?? null,
      requester_id:    body.requesterId,
      requester_name:  body.requesterName,
      requester_dept:  body.requesterDept,
      request_type:    requestType,
      approval_status: requestType === "무상신청" ? "pending" : null,
    }).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToRequest(data);
  }
  if (path === "/api/purchase-orders") {
    // 신규 발주서 저장: body = { header: {...}, lines: [{...}, ...] }
    const header = body.header ?? {};
    const lines: unknown[] = Array.isArray(body.lines) ? body.lines : [];
    if (lines.length === 0) throw new MockApiError("최소 1개 라인이 필요합니다", 400);
    const { data: h, error: hErr } = await supabase.from("purchase_orders")
      .insert(headerToDb({ ...header, status: header.status ?? "발주" })).select().single();
    if (hErr || !h) throw new MockApiError(hErr?.message ?? "header insert failed", 500);
    const insertedLines: unknown[] = [];
    for (let i = 0; i < lines.length; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const l = lines[i] as any;
      const payload = lineToDb({
        ...l,
        lineNo: l.lineNo ?? i + 1,
        receivedQty: l.receivedQty ?? 0,
        status: l.status ?? "발주",
      }, h.id);
      const { data: line, error: lErr } = await supabase.from("purchase_order_lines")
        .insert(payload).select().single();
      if (lErr) throw new MockApiError(lErr.message, 500);
      insertedLines.push(line);
    }
    // 신규 저장이므로 헤더 상태는 body의 값 유지 (일반적으로 '발주')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (insertedLines as any[]).map(l => joinOrderRow(h, l));
  }
  if (path === "/api/users") {
    const payload = userToDb(body);
    // accounts NOT NULL 컬럼 기본값 보강 (role). 비밀번호는 password_hash(SHA-256)로 일원화됨.
    if (payload.role === undefined) {
      const perms = Array.isArray(body.permissions) ? body.permissions : [];
      payload.role = perms.includes("admin") ? "관리자" : "직원";
    }
    const { data, error } = await supabase.from("accounts").insert(payload).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToUser(data);
  }
  if (path === "/api/construction-requests") {
    const { data, error } = await supabase.from("construction_requests").insert({
      status:            "요청",
      site_name:         body.siteName      || "",
      elevator_name:     body.elevatorName  || "",
      manager:           body.manager       || "",
      manager_phone:     body.managerPhone  || "",
      requester_name:    body.requesterName || "",
      requester_user_id: body.requesterUserId ?? null,
      details:           body.details       || "",
      company_type:      body.companyType   || null,
    }).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToConstReq(data);
  }
  if (path === "/api/construction-schedules") {
    const { data, error } = await supabase.from("construction_schedules").insert({
      request_id:         body.requestId    || null,
      start_date:         body.startDate,
      end_date:           body.endDate      || body.startDate,
      start_time:         body.startTime    || "",
      site_name:          body.siteName     || "",
      elevator_name:      body.elevatorName || "",
      details:            body.details      || "",
      workers:            body.workers      || "",
      manager:            body.manager      || "",
      manager_phone:      body.managerPhone || "",
      company_type:       body.companyType  || null,
      progress_confirmed: !!body.progressConfirmed,
    }).select().single();
    if (error) throw new MockApiError(error.message, 500);
    const sched = dbToConstSched(data);
    // 연결된 공사요청 상태 업데이트 + 신청자 알림
    if (body.requestId) {
      await supabase.from("construction_requests")
        .update({ status: "일정등록됨" }).eq("id", body.requestId);
      const { data: req } = await supabase.from("construction_requests")
        .select("requester_user_id, site_name, elevator_name")
        .eq("id", body.requestId).single();
      if (req?.requester_user_id) {
        const elev = req.elevator_name ? ` (${req.elevator_name})` : "";
        await insertNotification({
          userId:  req.requester_user_id,
          type:    "schedule_registered",
          title:   "공사요청에 일정이 등록되었습니다",
          message: `${req.site_name}${elev} · ${sched.startDate}${sched.startDate !== sched.endDate ? ` ~ ${sched.endDate}` : ""}${sched.startTime ? ` ${sched.startTime}` : ""}`,
          link:    "/construction/schedule",
          refType: "construction_schedule",
          refId:   sched.id,
        });
      }
    }
    return sched;
  }
  if (path === "/api/annual-events") {
    const { data, error } = await supabase.from("annual_events").insert({
      year:       Number(body.year) || new Date().getFullYear(),
      start_date: body.startDate,
      end_date:   body.endDate || body.startDate,
      type:       body.type  || "기타",
      title:      body.title || "",
      note:       body.note  || "",
    }).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToAnnualEvent(data);
  }
  if (path === "/api/notifications/read-all") {
    if (!body.userId) throw new MockApiError("userId가 필요합니다", 400);
    const { error } = await supabase.from("notifications")
      .update({ is_read: true })
      .eq("user_id", Number(body.userId))
      .eq("is_read", false);
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }
  throw new MockApiError("Not found", 404);
}

async function routePATCH(path: string, body: AnyBody): Promise<unknown> {
  const materialId = extractId(path, "/api/materials");
  if (materialId) {
    const id = decodeURIComponent(materialId);
    const dbId = decodeURIComponent(id);
    if (Object.keys(body).length === 1 && "stockQty" in body) {
      const { data, error } = await supabase.from("materials")
        .update({ stock_qty: Number(body.stockQty) }).eq("id", dbId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      if (!data) throw new MockApiError("not found", 404);
      return dbToMaterial(data);
    }
    const patch: Record<string, unknown> = {};
    const { stockQty, name, alias, modelNo, unit, buyPrice, sellPrice, storageLoc, isRepair, trackSerial, opinionText, opinionImageUrl, referenceImageUrl1, referenceImageUrl2, vendor1Id, vendor2Id } = body;
    if (name        !== undefined) patch.name          = name;
    if (alias       !== undefined) patch.alias         = alias      || null;
    if (modelNo     !== undefined) patch.model_no      = modelNo    || null;
    if (unit        !== undefined) patch.unit          = unit       || null;
    if (buyPrice    !== undefined) patch.buy_price     = buyPrice   !== "" ? Number(buyPrice)  : null;
    if (sellPrice   !== undefined) patch.sell_price    = sellPrice  !== "" ? Number(sellPrice) : null;
    if (storageLoc  !== undefined) patch.storage_loc   = storageLoc || null;
    if (stockQty    !== undefined) patch.stock_qty     = Number(stockQty);
    if (isRepair    !== undefined) patch.is_repair     = isRepair;
    if (trackSerial !== undefined) patch.track_serial  = !!trackSerial;
    if (opinionText        !== undefined) patch.opinion_text         = opinionText        || null;
    if (opinionImageUrl    !== undefined) patch.opinion_image_url    = opinionImageUrl    || null;
    if (referenceImageUrl1 !== undefined) patch.reference_image_url1 = referenceImageUrl1 || null;
    if (referenceImageUrl2 !== undefined) patch.reference_image_url2 = referenceImageUrl2 || null;
    if (vendor1Id !== undefined) patch.vendor1_id = vendor1Id != null && vendor1Id !== "" ? Number(vendor1Id) : null;
    if (vendor2Id !== undefined) patch.vendor2_id = vendor2Id != null && vendor2Id !== "" ? Number(vendor2Id) : null;
    const { data, error } = await supabase.from("materials")
      .update(patch).eq("id", dbId).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToMaterial(data);
  }

  if (path === "/api/categories") {
    const { level, majorCode, midCode, code, label } = body;
    let q = supabase.from("categories").update({ label }).eq("level", level).eq("code", code);
    if (level === "mid" || level === "sub") q = q.eq("major_code", majorCode);
    if (level === "sub") q = q.eq("mid_code", midCode);
    const { error } = await q;
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const siteId = extractId(path, "/api/sites");
  if (siteId) {
    const { data, error } = await supabase.from("managed_sites")
      .update(siteToDb(body)).eq("id", Number(siteId)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToSite(data);
  }

  const vendorId = extractId(path, "/api/vendors");
  if (vendorId) {
    const { data, error } = await supabase.from("vendors")
      .update(vendorToDb(body)).eq("id", Number(vendorId)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToVendor(data);
  }

  const elevatorId = extractId(path, "/api/elevators");
  if (elevatorId) {
    const patch = elevatorToDb(body);
    // 현장 변경 시 site_id 재해석
    if (body.siteName !== undefined) {
      const { data: site } = await supabase.from("managed_sites").select("id").eq("site_name", body.siteName).maybeSingle();
      if (site) patch.site_id = (site as any).id;
    }
    const { data, error } = await supabase.from("site_elevators")
      .update(patch).eq("id", Number(elevatorId)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("Not found", 404);
    // 반환용 현장명 해석
    let siteName: string | undefined = body.siteName;
    if (!siteName) {
      const { data: s } = await supabase.from("managed_sites").select("site_name").eq("id", (data as any).site_id).maybeSingle();
      siteName = (s as any)?.site_name;
    }
    return dbToElevator(data, siteName);
  }

  const reqId = extractId(path, "/api/material-requests");
  if (reqId) {
    const numId = Number(reqId);
    const { action, processorId, processorName } = body;

    // ── 무상신청 승인 ──────────────────────────────────────────────
    if (action === "승인") {
      const { data: existing } = await supabase.from("material_requests")
        .select("requester_id, requester_name, site_name, items").eq("id", numId).maybeSingle();
      // approver_id/approver_name 은 신청 시점에 지정된 값 보존.
      // 실제 승인 처리자는 processor_* 에 기록 (위임 승인 등으로 두 값이 다를 수 있음).
      const { data, error } = await supabase.from("material_requests")
        .update({
          approval_status: "approved",
          approved_at:     new Date().toISOString(),
          processor_id:    processorId,
          processor_name:  processorName,
          processed_at:    new Date().toISOString(),
        }).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      const requesterId = (existing as { requester_id?: number } | null)?.requester_id;
      const items = (((existing as { items?: unknown }) ?? {}).items as Array<{ materialName?: string; materialId?: string }>) ?? [];
      const first = items[0];
      const firstName = first ? (first.materialName?.trim() || first.materialId || "자재") : "";
      const summary = !firstName ? "" : items.length === 1 ? firstName : `${firstName} 외 ${items.length - 1}건`;
      const sitePart = ((existing as { site_name?: string | null })?.site_name ?? null) ? `${(existing as { site_name: string }).site_name} · ` : "";
      const requesterName = (existing as { requester_name?: string | null })?.requester_name ?? "";
      // 신청자에게 승인 알림
      if (requesterId && requesterId !== Number(processorId)) {
        await insertNotification({
          userId:  requesterId,
          type:    "request_status",
          title:   "무상 자재신청이 승인되었습니다",
          message: `${sitePart}${summary}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
        sendKakao("MET_MAT_APPROVED_REQUESTER", requesterId, {
          "#{신청자명}": requesterName,
          "#{승인자명}": processorName ?? "",
          "#{현장명}":  (existing as { site_name?: string | null })?.site_name ?? "",
          "#{자재요약}": summary,
          "#{신청번호}": String(numId),
        }).catch(e => console.warn("[kakao] 무상신청 승인완료(신청자) 실패:", e));
      }
      // 자재담당자에게 알림 — 승인 완료, 출고 처리 필요 (본인·신청자 중복 제외)
      const excludes = [Number(processorId), requesterId].filter(Boolean) as number[];
      const managerIds = await getNotifyTargetIds(excludes);
      const siteNameForKakao = (existing as { site_name?: string | null })?.site_name ?? "";
      await Promise.all(managerIds.map(uid => {
        sendKakao("MET_MAT_APPROVED_MANAGER", uid, {
          "#{신청자명}": requesterName,
          "#{승인자명}": processorName ?? "",
          "#{현장명}":  siteNameForKakao,
          "#{자재요약}": summary,
          "#{신청번호}": String(numId),
        }).catch(e => console.warn("[kakao] 무상신청 승인완료(담당자) 실패:", e));
        return insertNotification({
          userId:  uid,
          type:    "material_request",
          title:   "무상 자재신청 승인 완료 — 출고 처리 필요",
          message: `${sitePart}${summary}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
      }));
      return dbToRequest(data);
    }

    // ── 무상신청 반려 ──────────────────────────────────────────────
    if (action === "반려") {
      const { data: existing } = await supabase.from("material_requests")
        .select("requester_id, requester_name, site_name, items").eq("id", numId).maybeSingle();
      // approver_id/approver_name 은 신청 시점에 지정된 값 보존.
      // 실제 반려 처리자는 processor_* 에 기록.
      const { data, error } = await supabase.from("material_requests")
        .update({
          approval_status: "rejected",
          rejected_at:     new Date().toISOString(),
          reject_reason:   body.rejectReason ?? null,
          processor_id:    processorId,
          processor_name:  processorName,
          processed_at:    new Date().toISOString(),
        }).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      const requesterId = (existing as { requester_id?: number } | null)?.requester_id;
      if (requesterId && requesterId !== Number(processorId)) {
        const items = (((existing as { items?: unknown }) ?? {}).items as Array<{ materialName?: string; materialId?: string }>) ?? [];
        const first = items[0];
        const firstName = first ? (first.materialName?.trim() || first.materialId || "자재") : "";
        const summary = !firstName ? "" : items.length === 1 ? firstName : `${firstName} 외 ${items.length - 1}건`;
        const sitePart = ((existing as { site_name?: string | null })?.site_name ?? null) ? `${(existing as { site_name: string }).site_name} · ` : "";
        await insertNotification({
          userId:  requesterId,
          type:    "request_status",
          title:   "무상 자재신청이 반려되었습니다",
          message: `${sitePart}${summary}${body.rejectReason ? ` — ${body.rejectReason}` : ""}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
        sendKakao("MET_MAT_REJECTED", requesterId, {
          "#{신청자명}": (existing as { requester_name?: string | null })?.requester_name ?? "",
          "#{승인자명}": processorName ?? "",
          "#{현장명}":  (existing as { site_name?: string | null })?.site_name ?? "",
          "#{자재요약}": summary,
          "#{신청번호}": String(numId),
          "#{사유}":    body.rejectReason ?? "",
        }).catch(e => console.warn("[kakao] 무상신청 반려 실패:", e));
      }
      return dbToRequest(data);
    }

    if (action === "처리중") {
      const { data: existing } = await supabase.from("material_requests")
        .select("requester_id, site_name, items").eq("id", numId).maybeSingle();
      const { data, error } = await supabase.from("material_requests")
        .update({ status: "처리중" }).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      // 신청자에게 처리중 알림 (처리자 본인 제외)
      const requesterId = (existing as { requester_id?: number } | null)?.requester_id;
      if (requesterId && requesterId !== Number(processorId)) {
        const items = (((existing as { items?: unknown }) ?? {}).items as Array<{ materialName?: string }>) ?? [];
        const first = items[0];
        const summary = !first?.materialName ? "" : items.length === 1
          ? first.materialName
          : `${first.materialName} 외 ${items.length - 1}건`;
        const siteName = (existing as { site_name?: string | null } | null)?.site_name ?? null;
        const sitePart = siteName ? `${siteName} · ` : "";
        await insertNotification({
          userId:  requesterId,
          type:    "request_status",
          title:   "신청하신 자재가 처리중입니다",
          message: `${sitePart}${summary}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
      }
      return dbToRequest(data);
    }
    if (action === "출고처리") {
      const { data: req, error: fetchErr } = await supabase.from("material_requests")
        .select("*").eq("id", numId).single();
      if (fetchErr || !req) throw new MockApiError("not found", 404);
      const request = dbToRequest(req);
      const records: TransactionRecord[] = [];
      for (const item of request.items) {
        const { records: txs, error } = await supabaseAddTransaction({
          type: "출고",
          materialId: item.materialId,
          materialName: item.materialName,
          qty: item.qty,
          siteName: request.siteName,
          note: `신청 #${numId} 출고처리${item.elevatorName ? ` (${item.elevatorName})` : ""}`,
          userId: processorId,
          userName: processorName,
        });
        if (error) throw new MockApiError(error, 400);
        if (txs) records.push(...txs);
      }
      const { data: updated, error: updateErr } = await supabase.from("material_requests")
        .update({ status: "완료", processed_at: new Date().toISOString(), processor_id: processorId, processor_name: processorName })
        .eq("id", numId).select().single();
      if (updateErr) throw new MockApiError(updateErr.message, 500);
      // 신청자에게 출고 완료 알림 (처리자 본인 제외)
      const requesterId = request.requesterId;
      if (requesterId && requesterId !== Number(processorId)) {
        const first = request.items[0];
        const summary = !first
          ? ""
          : request.items.length === 1
            ? `${first.materialName}${first.qty > 1 ? ` x${first.qty}` : ""}`
            : `${first.materialName} 외 ${request.items.length - 1}건`;
        const sitePart = request.siteName ? `${request.siteName} · ` : "";
        await insertNotification({
          userId:  requesterId,
          type:    "request_outbound",
          title:   "신청하신 자재가 출고되었습니다",
          message: `${sitePart}${summary}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
      }
      return { request: dbToRequest(updated), transactions: records };
    }
    if (action === "취소") {
      const { data: existing } = await supabase.from("material_requests")
        .select("requester_id, site_name, items").eq("id", numId).maybeSingle();
      const { data, error } = await supabase.from("material_requests")
        .update({ status: "취소", processed_at: new Date().toISOString(), processor_id: processorId, processor_name: processorName })
        .eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      // 신청자에게 취소 알림 (처리자 본인 제외)
      const requesterId = (existing as { requester_id?: number } | null)?.requester_id;
      if (requesterId && requesterId !== Number(processorId)) {
        const items = (((existing as { items?: unknown }) ?? {}).items as Array<{ materialName?: string }>) ?? [];
        const first = items[0];
        const summary = !first?.materialName ? "" : items.length === 1
          ? first.materialName
          : `${first.materialName} 외 ${items.length - 1}건`;
        const siteName = (existing as { site_name?: string | null } | null)?.site_name ?? null;
        const sitePart = siteName ? `${siteName} · ` : "";
        await insertNotification({
          userId:  requesterId,
          type:    "request_status",
          title:   "신청하신 자재가 취소되었습니다",
          message: `${sitePart}${summary}`,
          link:    "/requests",
          refType: "material_request",
          refId:   numId,
        });
      }
      return dbToRequest(data);
    }
    if (action === "edit") {
      const patch: Record<string, unknown> = {};
      if (body.siteName !== undefined) patch.site_name = body.siteName || null;
      if (body.items    !== undefined) patch.items     = body.items;
      if (body.note     !== undefined) patch.note      = body.note || null;
      const { data, error } = await supabase.from("material_requests")
        .update(patch).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return dbToRequest(data);
    }
    throw new MockApiError("unknown action", 400);
  }

  // ── PATCH /api/purchase-orders/lines/:lineId ─────────────
  {
    const m = path.match(/^\/api\/purchase-orders\/lines\/(\d+)$/);
    if (m) {
      const lineId = Number(m[1]);
      const { action, userId, userName } = body;
      const { data: line } = await supabase.from("purchase_order_lines")
        .select("*, order_id, qty, received_qty, material_id, material_name, elevator_name, request_id, status")
        .eq("id", lineId).maybeSingle();
      if (!line) throw new MockApiError("line not found", 404);
      const { data: header } = await supabase.from("purchase_orders")
        .select("id, site_name, user_id, requester_name, vendor_name").eq("id", line.order_id).maybeSingle();
      if (!header) throw new MockApiError("header not found", 404);

      if (action === "입고완료") {
        if (line.status === "취소")     throw new MockApiError("취소된 라인은 입고할 수 없습니다", 400);
        if (line.status === "입고완료") throw new MockApiError("이미 전량 입고된 라인입니다", 400);
        const remaining = line.qty - (line.received_qty ?? 0);
        if (remaining <= 0) throw new MockApiError("입고할 잔량이 없습니다", 400);

        const inputReceivedAt = body.receivedAt as string | undefined;
        const receivedAt = inputReceivedAt
          ? new Date(`${inputReceivedAt}T00:00:00Z`).toISOString()
          : new Date().toISOString();

        const { records: txs, error: txErr } = await supabaseAddTransaction({
          type: "입고",
          materialId: line.material_id,
          materialName: line.material_name,
          qty: remaining,
          siteName: header.site_name,
          elevatorName: line.elevator_name,
          note: `발주 #${lineId} 입고완료`,
          userId,
          userName,
          requesterName: header.requester_name ?? null,
          vendorName: header.vendor_name ?? null,
        });
        if (txErr) throw new MockApiError(txErr, 400);
        if (inputReceivedAt && txs && txs.length > 0) {
          await supabase.from("transactions")
            .update({ created_at: receivedAt }).in("id", txs.map(t => t.id));
        }
        // 라인/헤더 상태 재계산은 POST /api/transactions 훅이 처리하지만,
        // 여기서는 명시 UPDATE 로 즉시 반영 후 refresh
        await supabase.from("purchase_order_lines")
          .update({ received_qty: line.qty, status: "입고완료", updated_at: new Date().toISOString() })
          .eq("id", lineId);
        await refreshHeaderStatus(line.order_id);

        // 알림 (신청자 + 발주자)
        const processorUid = Number(userId);
        if (line.request_id) {
          const { data: req } = await supabase.from("material_requests")
            .select("requester_id").eq("id", line.request_id).single();
          const reqUid = req?.requester_id;
          if (reqUid && reqUid !== processorUid) {
            const sitePart = header.site_name
              ? `${header.site_name}${line.elevator_name ? ` (${line.elevator_name})` : ""} · `
              : "";
            await insertNotification({
              userId:  reqUid,
              type:    "request_inbound",
              title:   "신청하신 자재가 입고되었습니다",
              message: `${sitePart}${line.material_name} x${remaining}`,
              link:    "/requests",
              refType: "material_request",
              refId:   line.request_id,
            });
          }
        }
        if (header.user_id && header.user_id !== processorUid) {
          await insertNotification({
            userId:  header.user_id,
            type:    "purchase_received",
            title:   "발주하신 자재가 입고되었습니다",
            message: `${line.material_name} x${remaining}`,
            link:    "/stock/history",
            refType: "purchase_order",
            refId:   line.order_id,
          });
        }
        return { lineId, orderId: line.order_id, transaction: txs?.[0] ?? null };
      }

      if (action === "취소") {
        if (line.received_qty > 0) throw new MockApiError("이미 입고가 시작된 라인은 취소할 수 없습니다", 400);
        await supabase.from("purchase_order_lines")
          .update({ status: "취소", updated_at: new Date().toISOString() })
          .eq("id", lineId);
        await refreshHeaderStatus(line.order_id);
        return { lineId, orderId: line.order_id, status: "취소" };
      }

      throw new MockApiError("unknown action", 400);
    }
  }

  const orderId = extractId(path, "/api/purchase-orders");
  if (orderId) {
    const numId = Number(orderId);
    const { action, userId, userName } = body;

    // === 헤더 단위 액션 ===

    if (action === "입고완료") {
      // 라인 하나 = 발주(레거시). 요청은 라인 id 로 오는 것이 아니라 헤더 id 로 옴.
      // '전량 입고' 처리: 헤더의 모든 라인을 입고완료 처리 + 트랜잭션 발행.
      const { data: header, error: hErr } = await supabase.from("purchase_orders")
        .select("*").eq("id", numId).single();
      if (hErr || !header) throw new MockApiError("not found", 404);
      const { data: lines, error: lErr } = await supabase.from("purchase_order_lines")
        .select("*").eq("order_id", numId).order("line_no");
      if (lErr || !lines) throw new MockApiError(lErr?.message ?? "lines not found", 500);
      const activeLines = lines.filter(l => l.status !== "취소" && l.status !== "입고완료");
      if (activeLines.length === 0) throw new MockApiError("이미 입고 처리된 발주입니다", 400);

      const inputReceivedAt = body.receivedAt as string | undefined;
      const receivedAt = inputReceivedAt
        ? new Date(`${inputReceivedAt}T00:00:00Z`).toISOString()
        : new Date().toISOString();

      const allTxs: TransactionRecord[] = [];
      const processorUid = Number(userId);
      const notified = new Set<number>();

      for (const l of activeLines) {
        const remaining = l.qty - l.received_qty;
        if (remaining <= 0) continue;
        const { records: txs, error: txErr } = await supabaseAddTransaction({
          type: "입고",
          materialId: l.material_id,
          materialName: l.material_name,
          qty: remaining,
          siteName: header.site_name,
          elevatorName: l.elevator_name,
          note: `발주 #${l.id} 입고완료`,
          userId,
          userName,
          requesterName: header.requester_name ?? null,
          vendorName: header.vendor_name ?? null,
        });
        if (txErr) throw new MockApiError(txErr, 400);
        if (inputReceivedAt && txs && txs.length > 0) {
          await supabase.from("transactions")
            .update({ created_at: receivedAt }).in("id", txs.map(t => t.id));
        }
        if (txs) allTxs.push(...txs);

        // 라인 received_qty = qty, status = 입고완료
        await supabase.from("purchase_order_lines")
          .update({ received_qty: l.qty, status: "입고완료", updated_at: new Date().toISOString() })
          .eq("id", l.id);

        // 신청자 알림 (라인의 request_id 로)
        if (l.request_id) {
          const { data: req } = await supabase.from("material_requests")
            .select("requester_id").eq("id", l.request_id).single();
          const reqUid = req?.requester_id;
          if (reqUid && reqUid !== processorUid && !notified.has(reqUid)) {
            const sitePart = header.site_name
              ? `${header.site_name}${l.elevator_name ? ` (${l.elevator_name})` : ""} · `
              : "";
            await insertNotification({
              userId:  reqUid,
              type:    "request_inbound",
              title:   "신청하신 자재가 입고되었습니다",
              message: `${sitePart}${l.material_name} x${remaining}`,
              link:    "/requests",
              refType: "material_request",
              refId:   l.request_id,
            });
            notified.add(reqUid);
          }
        }
      }

      // 헤더 상태 재계산
      await refreshHeaderStatus(numId);

      // 발주 담당자 알림 (헤더 단위 1건)
      if (header.user_id && header.user_id !== processorUid && !notified.has(header.user_id)) {
        const summary = activeLines.length === 1
          ? `${activeLines[0].material_name} x${activeLines[0].qty - activeLines[0].received_qty}`
          : `${activeLines[0].material_name} 외 ${activeLines.length - 1}건`;
        await insertNotification({
          userId:  header.user_id,
          type:    "purchase_received",
          title:   "발주하신 자재가 입고되었습니다",
          message: summary,
          link:    "/stock/history",
          refType: "purchase_order",
          refId:   numId,
        });
      }
      return { orderId: numId, transactions: allTxs };
    }

    if (action === "취소") {
      // 헤더 + 모든 라인 취소 처리
      await supabase.from("purchase_order_lines")
        .update({ status: "취소", updated_at: new Date().toISOString() })
        .eq("order_id", numId);
      const { data, error } = await supabase.from("purchase_orders")
        .update({ status: "취소" }).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return { orderId: numId, status: data.status };
    }

    if (action === "헤더수정") {
      // 헤더 필드만 갱신 (라인은 별도 API)
      const patch = headerToDb(body);
      patch.updated_at = new Date().toISOString();
      const { data, error } = await supabase.from("purchase_orders")
        .update(patch).eq("id", numId).select().single();
      if (error) throw new MockApiError(error.message, 500);
      return { orderId: numId, header: data };
    }

    if (action === "저장") {
      // 발주서 편집 저장: 헤더 수정 + 라인 upsert(id 있으면 UPDATE, 없으면 INSERT) + 삭제(removedLineIds)
      const headerPatch = headerToDb(body.header ?? {});
      headerPatch.updated_at = new Date().toISOString();
      await supabase.from("purchase_orders").update(headerPatch).eq("id", numId);

      const removed: number[] = Array.isArray(body.removedLineIds) ? body.removedLineIds : [];
      if (removed.length > 0) {
        await supabase.from("purchase_order_lines").delete().in("id", removed);
      }

      const lines: unknown[] = Array.isArray(body.lines) ? body.lines : [];
      for (let i = 0; i < lines.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const l = lines[i] as any;
        const payload = lineToDb({ ...l, lineNo: l.lineNo ?? i + 1 }, numId);
        payload.updated_at = new Date().toISOString();
        if (l.id) {
          await supabase.from("purchase_order_lines").update(payload).eq("id", l.id);
        } else {
          payload.received_qty = payload.received_qty ?? 0;
          payload.status = payload.status ?? "발주";
          await supabase.from("purchase_order_lines").insert(payload);
        }
      }
      await refreshHeaderStatus(numId);
      return { orderId: numId };
    }

    throw new MockApiError("unknown action", 400);
  }

  const userId = extractId(path, "/api/users");
  if (userId) {
    const { data, error } = await supabase.from("accounts")
      .update(userToDb(body)).eq("id", Number(userId)).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToUser(data);
  }

  const txId = extractId(path, "/api/transactions");
  if (txId) {
    const numId = Number(txId);
    const { action, qty, siteName, note, userName, userId, serialNo } = body;

    if (action === "반납등록") {
      const { data: result, error } = await supabase.rpc("mark_return_completed", {
        p_transaction_id: numId,
        p_user_id:        userId,
        p_user_name:      userName,
      });
      if (error) throw new MockApiError(error.message, 500);
      if (result?.error) throw new MockApiError(result.error, 400);
      return dbToTransaction(result.record);
    }

    if (action === "미사용반납") {
      const { data: result, error } = await supabase.rpc("mark_unused_return", {
        p_transaction_id: numId,
        p_user_id:        userId,
        p_user_name:      userName,
      });
      if (error) throw new MockApiError(error.message, 500);
      if (result?.error) throw new MockApiError(result.error, 400);
      return { ok: true, restoredStock: result?.restored_stock };
    }

    const { data: tx, error: fetchErr } = await supabase.from("transactions").select("*").eq("id", numId).single();
    if (fetchErr || !tx) throw new MockApiError("not found", 404);

    const patch: Record<string, unknown> = {};
    if (siteName !== undefined) patch.site_name = siteName || null;
    if (note !== undefined) patch.note = note || null;
    if (userName !== undefined) patch.user_name = userName;

    // ── S/N 변경: 출고 트랜잭션은 material_units 동기화 시도 ──
    if (serialNo !== undefined) {
      const newSerial = typeof serialNo === "string" ? serialNo.trim() || null : null;
      const oldSerial = tx.serial_no ?? null;

      if (newSerial === oldSerial) {
        // S/N 변경 없음 — 현장만 바뀌었다면 추적 unit의 current_site 동기화
        if (tx.type === "출고" && tx.material_unit_id != null && siteName !== undefined) {
          await supabase.from("material_units").update({
            current_site: siteName || null,
            last_event_at: new Date().toISOString(),
          }).eq("id", tx.material_unit_id);
        }
      } else if (tx.type !== "출고") {
        // 입고는 단순 텍스트 갱신 (입고 unit 자체 rename은 별도 기능)
        patch.serial_no = newSerial;
      } else {
        if (tx.return_status === "returned") {
          throw new MockApiError("반납 완료된 출고 트랜잭션의 S/N은 수정할 수 없습니다.", 400);
        }
        const { data: mat } = await supabase.from("materials")
          .select("track_serial").eq("id", tx.material_id).single();
        const isTracked = !!mat?.track_serial;

        if (!isTracked) {
          // 비추적 자재: serial_no 텍스트만 갱신 (unit 무관)
          patch.serial_no = newSerial;
        } else {
          // 추적 자재: 원자적 unit 동기화는 RPC 에 위임
          const { data: result, error: rpcErr } = await supabase.rpc("edit_transaction_serial", {
            p_transaction_id: numId,
            p_new_serial:     newSerial,
          });
          if (rpcErr) {
            // RPC 미배포(마이그레이션 미실행)면 안내 메시지
            if (/edit_transaction_serial/i.test(rpcErr.message)) {
              throw new MockApiError(
                "S/N 자동 동기화 RPC가 배포되지 않았습니다. scripts/migration-edit-transaction-serial.sql 실행 필요.",
                500,
              );
            }
            throw new MockApiError(rpcErr.message, 500);
          }
          if (result?.error) throw new MockApiError(result.error, 400);
          // RPC 가 transactions 행을 이미 갱신했으므로 patch 에서 serial_no/material_unit_id 빼고
          // 나머지 필드(site, note, qty)만 이어서 patch
        }
      }
    }

    if (qty !== undefined) {
      const newQty = Number(qty);
      const diff = newQty - tx.qty;
      if (diff !== 0) {
        const { data: mat, error: mErr } = await supabase.from("materials").select("stock_qty").eq("id", tx.material_id).single();
        if (mErr || !mat) throw new MockApiError("material not found", 404);
        
        let newStock = mat.stock_qty;
        if (tx.type === "입고") newStock += diff;
        else if (tx.type === "출고") newStock -= diff;

        await supabase.from("materials").update({ stock_qty: newStock }).eq("id", tx.material_id);
        patch.qty = newQty;
        patch.after_stock = tx.prev_stock + (tx.type === "입고" ? newQty : -newQty);
      }
    }

    const { data, error } = await supabase.from("transactions").update(patch).eq("id", numId).select().single();
    if (error) throw new MockApiError(error.message, 500);
    return dbToTransaction(data);
  }

  const constSchedEditId = extractId(path, "/api/construction-schedules");
  if (constSchedEditId) {
    const numId = Number(constSchedEditId);
    // 변경 전 일정 (알림 의미 있는 변경 비교용)
    const { data: before } = await supabase.from("construction_schedules")
      .select("request_id, start_date, end_date, start_time, site_name, elevator_name, details")
      .eq("id", numId).single();
    const patch: Record<string, unknown> = {};
    if (body.startDate    !== undefined) patch.start_date    = body.startDate;
    if (body.endDate      !== undefined) patch.end_date      = body.endDate;
    if (body.startTime    !== undefined) patch.start_time    = body.startTime;
    if (body.siteName     !== undefined) patch.site_name     = body.siteName;
    if (body.elevatorName !== undefined) patch.elevator_name = body.elevatorName;
    if (body.details      !== undefined) patch.details       = body.details;
    if (body.workers      !== undefined) patch.workers       = body.workers;
    if (body.manager      !== undefined) patch.manager       = body.manager;
    if (body.managerPhone !== undefined) patch.manager_phone = body.managerPhone;
    if (body.companyType  !== undefined) patch.company_type  = body.companyType || null;
    if (body.progressConfirmed !== undefined) patch.progress_confirmed = !!body.progressConfirmed;
    const { data, error } = await supabase.from("construction_schedules")
      .update(patch).eq("id", numId).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    const updated = dbToConstSched(data);
    // 의미 있는 변경(일정/시간/현장/호기/공사내용)이면 신청자에게 알림
    if (before?.request_id) {
      const meaningful =
        (patch.start_date    !== undefined && patch.start_date    !== before.start_date) ||
        (patch.end_date      !== undefined && patch.end_date      !== before.end_date) ||
        (patch.start_time    !== undefined && patch.start_time    !== before.start_time) ||
        (patch.site_name     !== undefined && patch.site_name     !== before.site_name) ||
        (patch.elevator_name !== undefined && patch.elevator_name !== before.elevator_name) ||
        (patch.details       !== undefined && patch.details       !== before.details);
      if (meaningful) {
        const { data: req } = await supabase.from("construction_requests")
          .select("requester_user_id, site_name, elevator_name")
          .eq("id", before.request_id).single();
        if (req?.requester_user_id) {
          const elev = req.elevator_name ? ` (${req.elevator_name})` : "";
          await insertNotification({
            userId:  req.requester_user_id,
            type:    "schedule_updated",
            title:   "공사일정이 수정되었습니다",
            message: `${req.site_name}${elev} · ${updated.startDate}${updated.startDate !== updated.endDate ? ` ~ ${updated.endDate}` : ""}${updated.startTime ? ` ${updated.startTime}` : ""}`,
            link:    "/construction/schedule",
            refType: "construction_schedule",
            refId:   updated.id,
          });
        }
      }
    }
    return updated;
  }

  const constReqEditId = extractId(path, "/api/construction-requests");
  if (constReqEditId) {
    const numId = Number(constReqEditId);
    const patch: Record<string, unknown> = {};
    if (body.siteName     !== undefined) patch.site_name     = body.siteName;
    if (body.elevatorName !== undefined) patch.elevator_name = body.elevatorName;
    if (body.manager      !== undefined) patch.manager       = body.manager;
    if (body.managerPhone !== undefined) patch.manager_phone = body.managerPhone;
    if (body.details      !== undefined) patch.details       = body.details;
    if (body.status       !== undefined) patch.status        = body.status;
    if (body.companyType  !== undefined) patch.company_type  = body.companyType || null;
    const { data, error } = await supabase.from("construction_requests")
      .update(patch).eq("id", numId).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToConstReq(data);
  }

  const annualEventId = extractId(path, "/api/annual-events");
  if (annualEventId) {
    const numId = Number(annualEventId);
    const patch: Record<string, unknown> = {};
    if (body.year      !== undefined) patch.year       = Number(body.year);
    if (body.startDate !== undefined) patch.start_date = body.startDate;
    if (body.endDate   !== undefined) patch.end_date   = body.endDate;
    if (body.type      !== undefined) patch.type       = body.type;
    if (body.title     !== undefined) patch.title      = body.title;
    if (body.note      !== undefined) patch.note       = body.note;
    const { data, error } = await supabase.from("annual_events")
      .update(patch).eq("id", numId).select().single();
    if (error) throw new MockApiError(error.message, 500);
    if (!data) throw new MockApiError("not found", 404);
    return dbToAnnualEvent(data);
  }

  // PATCH /api/notifications/:id/read  → 단건 읽음 처리
  const notifReadMatch = path.match(/^\/api\/notifications\/(\d+)\/read$/);
  if (notifReadMatch) {
    const numId = Number(notifReadMatch[1]);
    const { error } = await supabase.from("notifications")
      .update({ is_read: true }).eq("id", numId);
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  throw new MockApiError("Not found", 404);
}

async function routeDELETE(path: string, body: AnyBody): Promise<unknown> {
  const materialId = extractId(path, "/api/materials");
  if (materialId) {
    const id = decodeURIComponent(materialId);
    const { error } = await supabase.from("materials").delete().eq("id", id);
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  if (path === "/api/categories") {
    const { level, majorCode, midCode, code } = body ?? {};
    if (level === "major") {
      await supabase.from("categories").delete().eq("level", "sub").eq("major_code", code);
      await supabase.from("categories").delete().eq("level", "mid").eq("major_code", code);
      const { error } = await supabase.from("categories").delete().eq("level", "major").eq("code", code);
      if (error) throw new MockApiError(error.message, 500);
    } else if (level === "mid") {
      await supabase.from("categories").delete().eq("level", "sub").eq("major_code", majorCode).eq("mid_code", code);
      const { error } = await supabase.from("categories").delete().eq("level", "mid").eq("major_code", majorCode).eq("code", code);
      if (error) throw new MockApiError(error.message, 500);
    } else if (level === "sub") {
      const { error } = await supabase.from("categories").delete().eq("level", "sub").eq("major_code", majorCode).eq("mid_code", midCode).eq("code", code);
      if (error) throw new MockApiError(error.message, 500);
    } else throw new MockApiError("invalid level", 400);
    return { ok: true };
  }

  const matReqId = extractId(path, "/api/material-requests");
  if (matReqId) {
    const { error } = await supabase.from("material_requests").delete().eq("id", Number(matReqId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  // DELETE /api/purchase-orders/lines/:lineId — 라인 하나만 삭제
  {
    const m = path.match(/^\/api\/purchase-orders\/lines\/(\d+)$/);
    if (m) {
      const lineId = Number(m[1]);
      const { data: line } = await supabase.from("purchase_order_lines")
        .select("order_id").eq("id", lineId).single();
      const { error } = await supabase.from("purchase_order_lines").delete().eq("id", lineId);
      if (error) throw new MockApiError(error.message, 500);
      if (line?.order_id) {
        // 마지막 라인이었으면 헤더도 삭제
        const { data: remaining } = await supabase.from("purchase_order_lines")
          .select("id").eq("order_id", line.order_id).limit(1);
        if (!remaining || remaining.length === 0) {
          await supabase.from("purchase_orders").delete().eq("id", line.order_id);
        } else {
          await refreshHeaderStatus(line.order_id);
        }
      }
      return { ok: true };
    }
  }
  const purchOrdId = extractId(path, "/api/purchase-orders");
  if (purchOrdId) {
    // 헤더 삭제 (CASCADE 로 라인도 삭제됨)
    const { error } = await supabase.from("purchase_orders").delete().eq("id", Number(purchOrdId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const vendorId = extractId(path, "/api/vendors");
  if (vendorId) {
    const { error } = await supabase.from("vendors").delete().eq("id", Number(vendorId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const siteId = extractId(path, "/api/sites");
  if (siteId) {
    const { error } = await supabase.from("managed_sites").delete().eq("id", Number(siteId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const elevatorId = extractId(path, "/api/elevators");
  if (elevatorId) {
    const { error } = await supabase.from("site_elevators").delete().eq("id", Number(elevatorId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const userId = extractId(path, "/api/users");
  if (userId) {
    const { error } = await supabase.from("accounts").delete().eq("id", Number(userId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const txBatchId = extractId(path, "/api/transactions/batch");
  if (txBatchId) {
    const { data: txs, error: fetchErr } = await supabase.from("transactions").select("id").eq("batch_id", txBatchId);
    if (fetchErr) throw new MockApiError(fetchErr.message, 500);
    if (txs) {
      for (const tx of txs) {
        await routeDELETE(`/api/transactions/${tx.id}`, null);
      }
    }
    return { ok: true };
  }

  const txId = extractId(path, "/api/transactions");
  if (txId) {
    const numId = Number(txId);
    const { data: tx, error: fetchErr } = await supabase.from("transactions").select("*").eq("id", numId).single();
    if (fetchErr || !tx) throw new MockApiError("not found", 404);

    // 추적 자재(unit 연결) 트랜잭션은 unit 상태 정합성을 먼저 검증·복구
    if (tx.material_unit_id) {
      const { data: unit, error: uErr } = await supabase.from("material_units")
        .select("*").eq("id", tx.material_unit_id).single();
      if (uErr) throw new MockApiError(uErr.message, 500);

      if (unit) {
        if (tx.type === "입고") {
          // 입고 취소: unit이 아직 '재고' 상태일 때만 허용 (이후 사용된 unit은 차단)
          if (unit.status !== "재고") {
            throw new MockApiError(
              `이 입고는 취소할 수 없습니다 — S/N ${unit.serial_no}이(가) 이미 '${unit.status}' 상태로 사용 중입니다.`,
              400
            );
          }
          const { error: delErr } = await supabase.from("material_units").delete().eq("id", tx.material_unit_id);
          if (delErr) throw new MockApiError(delErr.message, 500);
        } else if (tx.type === "출고") {
          // 출고 취소: 출고/반납대기 상태인 unit을 '재고'로 되돌림
          if (unit.status === "출고" || unit.status === "반납대기") {
            const { error: updErr } = await supabase.from("material_units").update({
              status:           "재고",
              current_site:     null,
              current_elevator: null,
              last_event_at:    new Date().toISOString(),
            }).eq("id", tx.material_unit_id);
            if (updErr) throw new MockApiError(updErr.message, 500);
          }
          // 반납완료/폐기 상태면 사이클 종료된 unit이라 손대지 않음
        }
      }
    }

    // 재고 원복
    const { data: mat, error: mErr } = await supabase.from("materials").select("stock_qty").eq("id", tx.material_id).single();
    if (mErr || !mat) throw new MockApiError("material not found", 404);

    let newStock = mat.stock_qty;
    if (tx.type === "입고") newStock -= tx.qty;
    else if (tx.type === "출고") newStock += tx.qty;
    await supabase.from("materials").update({ stock_qty: newStock }).eq("id", tx.material_id);

    // 발주 라인 상태 원복 — note '발주 #<line_id>' 의 라인에서 received_qty 감산 후 상태 재계산
    if (tx.note) {
      const ordMatch = tx.note.match(/발주\s*#(\d+)/);
      if (ordMatch) {
        const lineId = Number(ordMatch[1]);
        const { data: line } = await supabase.from("purchase_order_lines")
          .select("id, order_id, qty, received_qty, status").eq("id", lineId).single();
        if (line) {
          const nextReceived = Math.max(0, (line.received_qty ?? 0) - tx.qty);
          const nextStatus = line.status === "취소" ? "취소"
            : nextReceived <= 0            ? "발주"
            : nextReceived >= line.qty     ? "입고완료"
            :                                "부분입고";
          await supabase.from("purchase_order_lines")
            .update({ received_qty: nextReceived, status: nextStatus, updated_at: new Date().toISOString() })
            .eq("id", lineId);
          await refreshHeaderStatus(line.order_id);
        }
      }
      const reqMatch = tx.note.match(/신청 #(\d+) 출고처리/);
      if (reqMatch) {
        await supabase.from("material_requests").update({ status: "처리중" }).eq("id", Number(reqMatch[1]));
      }
    }

    const { error } = await supabase.from("transactions").delete().eq("id", numId);
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const constSchedId = extractId(path, "/api/construction-schedules");
  if (constSchedId) {
    const numId = Number(constSchedId);
    // 연결된 공사요청 상태 '요청'으로 복구 + 신청자 알림
    const { data: sched } = await supabase.from("construction_schedules")
      .select("request_id, start_date, end_date, start_time")
      .eq("id", numId).single();
    if (sched?.request_id) {
      await supabase.from("construction_requests")
        .update({ status: "요청" }).eq("id", sched.request_id).eq("status", "일정등록됨");
      const { data: req } = await supabase.from("construction_requests")
        .select("requester_user_id, site_name, elevator_name")
        .eq("id", sched.request_id).single();
      if (req?.requester_user_id) {
        const elev = req.elevator_name ? ` (${req.elevator_name})` : "";
        const dateRange = sched.start_date === sched.end_date
          ? sched.start_date
          : `${sched.start_date} ~ ${sched.end_date}`;
        await insertNotification({
          userId:  req.requester_user_id,
          type:    "schedule_deleted",
          title:   "공사일정이 취소되었습니다",
          message: `${req.site_name}${elev} · ${dateRange}${sched.start_time ? ` ${sched.start_time}` : ""}`,
          link:    "/construction/schedule",
          refType: "construction_request",
          refId:   sched.request_id,
        });
      }
    }
    const { error } = await supabase.from("construction_schedules").delete().eq("id", numId);
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }
  const constReqId = extractId(path, "/api/construction-requests");
  if (constReqId) {
    const { error } = await supabase.from("construction_requests").delete().eq("id", Number(constReqId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  const annualEventDelId = extractId(path, "/api/annual-events");
  if (annualEventDelId) {
    const { error } = await supabase.from("annual_events").delete().eq("id", Number(annualEventDelId));
    if (error) throw new MockApiError(error.message, 500);
    return { ok: true };
  }

  throw new MockApiError("Not found", 404);
}

export const mockRouter = {
  get<T>(url: string): Promise<T> {
    const { path, params } = parseUrl(url);
    return routeGET(path, params) as Promise<T>;
  },
  post<T>(url: string, body: unknown): Promise<T> {
    const { path } = parseUrl(url);
    return routePOST(path, body) as Promise<T>;
  },
  patch<T>(url: string, body: unknown): Promise<T> {
    const { path } = parseUrl(url);
    return routePATCH(path, body) as Promise<T>;
  },
  put<T>(url: string, body: unknown): Promise<T> {
    const { path } = parseUrl(url);
    return routePATCH(path, body) as Promise<T>;
  },
  delete<T>(url: string, body?: unknown): Promise<T> {
    const { path } = parseUrl(url);
    return routeDELETE(path, body) as Promise<T>;
  },
};
