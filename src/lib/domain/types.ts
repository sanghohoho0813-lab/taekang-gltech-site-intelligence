/**
 * TAEKANG SITE INTELLIGENCE — 도메인 타입
 * 모든 금액 단위: 원(KRW), 공급가액 기준(부가세 별도).
 * 이 MVP의 데이터는 전부 DEMO(가상 시연 데이터)이다.
 */
import type { DeviceCheck } from "./device";
import type { Feedback } from "./feedback";

export type RoleId = "ceo" | "manager" | "field" | "partner";

export interface DemoUser {
  id: string;
  role: RoleId;
  name: string;
  title: string;
  /** 파트너 사용자가 볼 수 있는 현장 */
  partnerSiteIds?: string[];
  /** LIVE: 비활성(퇴사·접근 중지) 사용자 — 이력 표시용으로만 남는다 */
  inactive?: boolean;
  /** LIVE: 현장 직원에게 배정된 현장 (본사 화면에서 작업지시 받는 사람을 고를 때 · D-65) */
  siteIds?: string[];
}

/** 이 사람이 이 현장을 맡고 있나 — 현장 담당으로 지정됐거나 배정된 현장 (본사 직원은 항상 가능) */
export function worksOnSite(u: DemoUser, site: Pick<Site, "id" | "fieldUserId">): boolean {
  if (u.role !== "field") return true;
  return site.fieldUserId === u.id || (u.siteIds ?? []).includes(site.id);
}

export type CostCategory = "material" | "labor" | "subcontract" | "equipment" | "overhead";

/**
 * 원가 이벤트가 EAC(예상 총원가)에 반영되는 방식.
 * - baseline: 기준 시점에 이미 잔여예상원가 산정에 반영된 발생원가 (시드)
 * - additional: 예상 외 추가원가 → 발생원가 증가, 잔여예상 유지 → 예상 총원가 증가
 * - within_forecast: 계획 내 집행 → 발생원가 증가, 잔여예상 차감 → 예상 총원가 그대로
 */
export type ForecastImpact = "baseline" | "additional" | "within_forecast";

export type CostReason =
  | "design_change" // 설계변경·발주처 요청
  | "price_increase" // 자재 단가 상승
  | "quantity_increase" // 물량 증가
  | "rework" // 재시공·하자
  | "schedule" // 공기 지연·돌관
  | "planned" // 계획된 집행
  | "other";

export type SiteStatus = "active" | "completed" | "hold";

export interface Site {
  id: string;
  code: string;
  name: string;
  shortName: string;
  workType: string;
  region: string;
  clientId: string;
  clientName: string;
  status: SiteStatus;
  startDate: string; // ISO date
  endDate: string;
  progressPct: number; // 물리적 공정률 (%)
  managerUserId: string;
  fieldUserId: string;
  /** 손익 기준선을 잡은 시각(현장 등록·입력 전 금액 수정) — 위험 감지 시각의 출발점. 없으면 회사 시작 시각 (D-77 리허설) */
  baselineAt?: string;
  /** 본사가 전체 공정률을 단계 가중값과 다르게 직접 정함 — 없으면 전체 공정률은 단계 기간 가중값을 따른다 (D-78) */
  progressManual?: true;
  /** 공정률을 마지막으로 바꾸거나 확인한 시각 (D-100 노무비 속도 — 오래된 공정률로 경고하지 않게) */
  progressAt?: string;
  /** 본사가 공정률 창에서 한 번이라도 저장했는지 — 0%도 기록이다 (D-110) */
  progressSet?: true;
  /** 노무비 속도 알림을 이유를 적고 멈춤 (D-101) — 금액 없이 비율만 · 현장 직원·발주처에게는 보내지 않음 */
  laborPaceAck?: LaborPaceAck;
  stages: SiteStage[];
  illustration: "logistics" | "office" | "civic";
  /** 출퇴근 확인용 현장 위치 (본사가 등록) */
  geo?: SiteGeo;
  /** 수량을 챙길 주요 자재 (본사가 정함 · D-62) — 수량만, 단가·금액 없음 */
  materials?: MaterialItem[];
  /** 하자보증 (D-70) — 계약서 기준 보증 개월과 준공(인도)일. 금액(보증금·증권 금액)은 넣지 않는다 */
  warranty?: SiteWarranty;
}

export interface SiteWarranty {
  /** 보증 기간 (개월, 계약서 기준) */
  months: number;
  /** 준공·인도일 — 보증 시작. 없으면 ‘준공 전’ */
  completedDate?: string;
  /** 본사 메모 (예: 계약서 제12조, 보증증권 번호) — 발주처에는 보내지 않는다 */
  note?: string;
  setAt: string;
  setBy: string;
  /** 보낸 만료 알림 단계 (만료 60·30·7일 전 — 단계마다 한 번 · D-71). 기간·준공일을 고치면 다시 센다 */
  notices?: { days: number; at: string }[];
}

/** 현장 주요 자재 품목 (예: 커튼월 유닛 EA · 로이유리 장) */
export interface MaterialItem {
  id: string;
  name: string;
  /** 단위 (EA · 장 · m · ㎡ · 톤 …) */
  unit: string;
  /** 설계·계약 수량 (0이면 ‘정하지 않음’ — 설치율을 계산하지 않음) */
  plannedQty: number;
  /** 더 쓰지 않는 품목 — 기록이 있으면 지우지 않고 숨긴다 */
  archived?: boolean;
}

/** 자재 반입·설치 기록 (D-62) */
export type MaterialMoveKind = "in" | "install";
export interface MaterialMove {
  id: string;
  siteId: string;
  itemId: string;
  kind: MaterialMoveKind;
  qty: number;
  /** 근무일 (서버 기준, 한국 시간) */
  workDate: string;
  /** 송장·반입 사진 또는 설치 사진 */
  photoId?: string;
  note?: string;
  /** 보낸 시각 (서버) */
  at: string;
  by: string;
  /** 잘못 넣은 기록 — 지우지 않고 취소 표시 (사유·누가·언제) */
  voided?: { at: string; by: string; reason: string };
  /** 통신이 끊겨 휴대폰에 보관했다가 늦게 도착 — 누른 시각(휴대폰 시계)으로 날짜를 정함 (D-63) */
  sentLater?: { pressedAt: string };
  /** 본사가 지난 자재 기록을 엑셀로 가져온 것 (D-63) */
  imported?: boolean;
  importBatchId?: string;
}

/** 현장 위치 + 인정 반경 */
export interface SiteGeo {
  lat: number;
  lng: number;
  /** 이 거리 안이면 '현장 안' (m) */
  radiusM: number;
  setAt: string;
  setBy: string;
}

/**
 * 위치 판정 (서버가 계산 — 화면이 보낸 판정은 믿지 않는다)
 * inside = 현장 안 · outside = 현장 밖 · weak = 위치 정확도가 낮아 판단 어려움 · none = 위치 없음(거부·실패) · nosite = 현장 위치 미등록
 */
export type GeoStatus = "inside" | "outside" | "weak" | "none" | "nosite";

export interface GeoStamp {
  status: GeoStatus;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  /** 현장 중심까지 거리 (m) */
  distanceM?: number;
  /** 위치가 없을 때 이유 */
  reason?: "denied" | "unavailable" | "timeout" | "unsupported" | "skipped";
  /** 보관 기간이 지났거나 본인이 동의를 철회해 좌표를 지움 (판정만 남음 · D-43) */
  purged?: true;
  /** 수집할 때 규칙이 ‘좌표는 대표만’ — 나중에 규칙을 넓혀도 이 좌표는 대표만 본다 (리뷰 반영 D-49) */
  ceoOnly?: true;
  /** 수집할 때 알린 보관 기간 (일) — 나중에 기간을 늘려도 이 좌표는 이 기간이 지나면 지운다 */
  keepDays?: number;
}

/** 출퇴근 기록 — 본인 휴대폰에서 출근·퇴근 버튼을 누를 때 1번씩 위치를 남긴다 (계속 추적하지 않음) */
export interface AttendanceRecord {
  id: string;
  siteId: string;
  userId: string;
  /** 근무일 (서버 기준, 한국 시간) */
  workDate: string;
  /** 출근 시각 (서버 시각) */
  inAt: string;
  inGeo: GeoStamp;
  /** 같은 휴대폰으로 여러 명이 출근하는지 확인용 (기기 무작위 번호) */
  inDevice?: string;
  /** 현장 QR 확인 결과 (현장 태블릿의 30초마다 바뀌는 QR) */
  inQr?: QrStamp;
  outAt?: string;
  outGeo?: GeoStamp;
  outDevice?: string;
  /** 직원 수정 요청을 본사가 승인해 만든 기록 (GPS 없음) */
  fromRequestId?: string;
  /** 본사가 승인한 예외 사유 (GPS 실패 등) — 위치 의심 표시 대신 이 사유를 보여준다 */
  exceptionNote?: string;
  /** 본사 정정 이력 (사유 필수) */
  /** 정정 이력 — before: 고치기 전, after: 고친 뒤 (D-80 · 본인이 나중에 누른 퇴근을 본사 정정으로 보이지 않게) */
  corrections?: { at: string; by: string; note: string; before: { inAt: string; outAt?: string }; after?: { inAt: string; outAt?: string } }[];
  /**
   * 통신이 안 돼 휴대폰에 저장했다가 나중에 보낸 출근·퇴근 (D-55).
   * 기록 시각(inAt·outAt)은 서버가 받은 시각이고, pressedAt은 휴대폰 시계로 누른 시각(믿지 않음 → 본사 승인 요청).
   */
  inSentLater?: { pressedAt: string; requestId?: string };
  outSentLater?: { pressedAt: string; requestId?: string };
}

/** QR 확인 결과 — ok = 방금 그 현장 단말기에 떠 있던 QR */
export interface QrStamp {
  status: "ok" | "expired" | "invalid" | "wrong_site" | "revoked";
  kioskId?: string;
}

/**
 * 현장 QR 단말기 (현장 사무실 태블릿)
 * secret은 서버와 그 태블릿만 안다 — 화면 데이터로는 절대 내려보내지 않는다.
 */
export interface Kiosk {
  id: string;
  siteId: string;
  name: string;
  secret?: string;
  createdAt: string;
  createdBy: string;
  /** 연결 코드(해시) — 태블릿이 한 번 쓰면 지운다 */
  pairHash?: string;
  pairExpiresAt?: string;
  pairedAt?: string;
  revokedAt?: string;
  revokedBy?: string;
  lastUsedAt?: string;
}

/**
 * 작업 인원 확인 (출력) — 현장소장·반장이 팀별 오늘 인원을 단체 사진·위치와 함께 보고
 * 직영이면 급여, 외주면 팀 기성 확인의 근거. 인건비 공수 보고와 자동 대조한다.
 */
export interface CrewCheck {
  id: string;
  siteId: string;
  /** 근무일 (서버 기준, 한국 시간) */
  workDate: string;
  /** 팀·업체 이름 (예: 유리 설치팀 / ○○산업) */
  team: string;
  kind: "direct" | "subcontract";
  headcount: number;
  photoId?: string;
  /** 같은 사진을 다른 날 다시 쓰는지 확인용 (사진 내용의 SHA-256) */
  photoHash?: string;
  geo?: GeoStamp;
  /** 보낸 시각 (서버) */
  at: string;
  by: string;
  /** 같은 날 같은 팀을 다시 보내면 인원이 바뀐 이력 */
  history?: { at: string; by: string; headcount: number }[];
  /** 본사가 출력일보에서 가져온 과거 기록 (사진·위치 확인 대상 아님) */
  imported?: boolean;
  importBatchId?: string;
}

export type ImportKind = "billing" | "change" | "crew" | "rates" | "cost" | "material" | "progress";

/** 자료 가져오기 1회 — 7일 안에는 통째로 취소할 수 있도록 이전 값을 함께 남긴다 */
export interface ImportBatch {
  id: string;
  kind: ImportKind;
  at: string;
  by: string;
  count: number;
  skipped: number;
  siteIds: string[];
  /** 기준선을 다시 잡기 전 값 (취소 시 되돌림) */
  prevBaseline?: Record<string, FinancialSnapshot | null>;
  /** 이 묶음이 손익 기준선에 더한 만큼 (현장별) — 취소하면 이만큼만 뺀다. 그 사이 현장 보고로 생긴 변화는 그대로 남는다 (D-66) */
  baselineDelta?: Record<string, Partial<FinancialSnapshot>>;
  /** 팀 단가 가져오기: 이 묶음이 넣은 팀 이름 — 취소하면 이 팀들만 이전 값으로 (D-66) */
  rateTeams?: string[];
  prevTeamRates?: { team: string; dayRate: number }[];
  /** 공정 진행 이력: 이 묶음이 시작 값을 다시 이은 앞선 이관 기록 (취소하면 old로 되돌림 · D-71) */
  relinked?: { reportId: string; stageId: string | null; old: number; next: number }[];
  undoneAt?: string;
  undoneBy?: string;
}

// ───────────────────────── 노무비 지급명세서 (D-98) ─────────────────────────

/** 공제 합계 (원) */
export interface PayDeductions {
  incomeTax: number;
  localTax: number;
  employment: number;
  pension: number;
  health: number;
  care: number;
  other: number;
  total: number;
}

/** 명세서 검산 한 줄 — ok(맞음) · warn(틀림, 확인 필요) · info(참고 — 세무사 확인) */
export interface PayCheck {
  key: string;
  level: "ok" | "warn" | "info";
  label: string;
  /** 어디인지 (현장 이름 + NO) — 사람 이름은 넣지 않는다 */
  detail?: string;
}

/** 명세서의 현장 시트 하나 — 집계만 (사람별 줄 없음) */
export interface LaborStatementSite {
  /** 명세서의 현장 번호 (예: 00087) */
  code: string;
  name: string;
  client: string;
  /** 명세 줄 수 · 사람 수 */
  rows: number;
  people: number;
  manDays: number;
  dayCount: number;
  /** 지급액 합계 (지급계 · 공제 전) */
  gross: number;
  net: number;
  deductTotal: number;
  /** 날짜별 출역 (일한 날만) */
  days: { d: number; people: number; manDays: number }[];
  jobs: { job: string; people: number; manDays: number; gross: number }[];
  rates: { rate: number; people: number; manDays: number }[];
  weekendManDays: number;
  sundayManDays: number;
  /** 연결한 우리 현장 (없으면 현장 밖 — 본사 등) */
  siteId?: string;
  /** 이 현장 원가에 반영할지 (올릴 때 고름) */
  apply?: boolean;
  /** 반영 결과 — 그때 이미 들어와 있던 노무비(before)와 더한 금액(added) · 명세서보다 더 들어와 있던 금액(over) */
  applied?: { before: number; added: number; over: number; entryId?: string; voided?: string[] };
}

/** 브라우저가 명세서에서 뽑아 서버로 보내는 집계 — 이름·주민번호·계좌·주소·전화 없음 */
export interface LaborStatementDraft {
  /** YYYY-MM */
  month: string;
  from: string;
  to: string;
  fileName: string;
  /** 실인원 · 두 현장 이상 일한 사람 수 · 명세 줄 수 */
  people: number;
  multiSite: number;
  rows: number;
  manDays: number;
  dayCount: number;
  gross: number;
  nontax: number;
  net: number;
  deductions: PayDeductions;
  checks: PayCheck[];
  /** 자료 품질 — 직종 빈칸 줄 · 사회보험 확인 참고 줄 · 현장마다 단가가 다른 사람 */
  quality: { blankJob: number; insuranceHint: number; rateMix: number };
  sites: LaborStatementSite[];
}

/** 올린 노무비 지급명세서 (D-98) — 본사만 */
export interface LaborStatement extends LaborStatementDraft {
  id: string;
  at: string;
  by: string;
  /** 이 명세서로 넣은 노무비 원가 */
  entryIds: string[];
  /** 명세서로 바꾸며 무효로 한 노무 정산(직접 입력) — 명세서를 취소하면 되살린다 */
  voidedSettleIds?: string[];
  /** 같은 달 명세서를 다시 올려 바뀜 */
  replacedAt?: string;
  replacedBy?: string;
  undoneAt?: string;
  undoneBy?: string;
}

/** 위치 기록 동의 (개인위치정보 수집 동의) */
export interface LocationConsent {
  userId: string;
  at: string;
  /** 동의 문구 판 */
  version: number;
  /** 동의할 때 알린 보관 기간 (일, null = 회사가 정하는 기간) — 더 길어지면 다시 동의받음 */
  retentionDays?: number | null;
  /** 동의할 때 알린 볼 수 있는 사람 — 넓어지면 다시 동의받음 */
  viewers?: "ceo" | "hq";
}

/** 개인위치정보 운영 규칙 (대표가 정함 · D-43) */
export interface LocationPolicy {
  /** 좌표 보관 기간 (일). null = 아직 정하지 않음 (자동 삭제 안 함) */
  retentionDays: number | null;
  /** 좌표를 볼 수 있는 사람: ceo = 대표만, hq = 대표·관리자 (직원 본인은 언제나 자기 기록을 봄) */
  viewers: "ceo" | "hq";
  /** 마지막 자동 삭제 날짜 (하루 한 번) */
  purgedOn?: string;
  /** 규칙을 바꾼 시각 */
  updatedAt?: string;
}

export interface SiteStage {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  progressPct: number;
  /** 100%가 된 날 (현장 보고·본사 공정률 수정 어느 쪽이든 · 100% 아래로 내려가면 지움) — 준공 보고서 완료일 (D-72) */
  doneOn?: string;
}

export interface SiteContract {
  siteId: string;
  contractAmount: number; // 원 계약금액 (공급가액)
  signedDate: string;
  /** 계약 시점 계획 이익률 산정의 기준이 된 실행예산 총액 */
  plannedCostTotal: number;
}

export interface CostBudget {
  siteId: string;
  category: CostCategory;
  amount: number;
}

export interface CostForecast {
  siteId: string;
  category: CostCategory;
  /** 기준 시점의 완료까지 잔여 예상원가 */
  remaining: number;
  basisDate: string;
  /** 재추정 시각 (ISO). 있으면 이 시각 이후 등록된 '실행예산 내 집행'만 잔여에서 차감 — 재추정 전 집행분 이중 차감 방지 */
  basisAt?: string;
  note?: string;
}

export interface CostEntry {
  id: string;
  siteId: string;
  category: CostCategory;
  amount: number;
  date: string; // 발생일 (ISO date)
  forecastImpact: ForecastImpact;
  reason: CostReason;
  note: string;
  source: "SEED" | "FIELD" | "PC" | "CSV";
  reportId?: string;
  createdBy: string;
  createdAt: string;
  /** pending = 공무 확인 대기 (손익 미반영), rejected = 공무 반려 */
  status: "active" | "voided" | "pending" | "rejected";
  /** 노무비를 공수 × 일당으로 입력한 경우 */
  qty?: { manDays: number; dayRate: number };
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  editedAt?: string;
  editHistory?: { at: string; by: string; before: { amount: number; category: CostCategory; note: string; team?: string; date?: string; reason?: CostReason } }[];
  /**
   * 잔여예상을 다시 잡기 전에 이 집행이 잔여예상을 넘었던 금액 (D-83 버그 배시) — 재추정 뒤에는 지금 잔여예상 기준으로 0이 되어
   * ‘이익을 바꾼 일’에서 사라지고 합이 실제 변화와 어긋나던 문제. 재추정 때 그대로 남겨 둔다 (예상 총원가 계산에는 쓰지 않음)
   */
  frozenOver?: number;
  /** 변경공사로 청구하지 않기로 정한 추가 원가 (D-84 점검 — 우리 책임·소액 등, 사유와 함께) */
  noClaim?: { at: string; by: string; note: string };
  /** 자료 가져오기 묶음 (가져오기 취소용) */
  importBatchId?: string;
  /** 월 마감 노무 정산 (D-79) — 출력 인원 × 팀 단가 추정과 입력된 노무비의 차액을 본사가 한 번에 넣은 것 · teams: 팀별로 나눈 금액 (D-81) */
  settle?: { month: string; estimate: number; actualBefore: number; teams?: { team: string; amount: number }[]; basis?: "statement"; statementId?: string };
  /** 어느 팀 몫인지 (D-81 · 노무비·외주비) — 작업 인원(출력)의 팀 이름과 같게 쓴다 */
  team?: string;
}

/** 잔여예상원가를 다시 잡은 이력 (D-79) — 월 마감 ‘이달 예상이익을 바꾼 일’에 쓴다. 금액이 들어 있어 본사에만 보낸다 */
export interface ForecastChange {
  id: string;
  siteId: string;
  at: string;
  by: string;
  note: string;
  eacBefore: number;
  eacAfter: number;
  /** 준공 현장 원가 마감으로 잡은 것 */
  closeout?: true;
}

/**
 * 예상이익 조정 기록 (D-85) — 원가 고침·취소, 보고 되돌림, 가져오기 취소, 원 계약 변경처럼
 * 지금 자료로 다시 계산한 ‘이익을 바꾼 일’로는 설명되지 않는 이익 변화를 그 명령을 실행한 때에 남긴다.
 * (예: 재추정 전에 들어온 원가를 재추정 뒤에 고치면 예상 총원가는 바뀌는데 그 원가의 ‘잔여예상을 넘은 집행’은 0이라 사라지던 문제)
 * 그래서 ‘이익을 바꾼 일’의 합 = 현장 등록 기준 대비 예상이익 변화가 언제나 맞는다. 지우지 않는다.
 */
export interface ProfitAdjustment {
  id: string;
  siteId: string;
  at: string;
  by: string;
  /** 예상이익에 미친 금액 (+ 늘어남 · − 줄어듦) */
  amount: number;
  text: string;
  /** 원가 때문이면 그 원가 */
  entryId?: string;
}

/** 월 마감 기록 (D-82) — 공무가 닫을 때의 숫자를 남기고, 대표가 확인한다. 데이터를 잠그지는 않는다 (마감 뒤 바뀐 것은 따로 보여 줌) */
export interface MonthCloseSnapshot {
  totals: { billed: number; received: number; outstandingAtEnd: number; costTotal: number; pending: number };
  sites: { siteId: string; name: string; billed: number; received: number; outstandingAtEnd: number; costTotal: number; pending: number; laborEstimate: number; laborCompared: number; expectedProfit: number; /** 이달 예상이익 변화 (이익을 바꾼 일의 합 · D-83) */ profitNet?: number }[];
  people: { userId: string; name: string; days: number; minutes: number }[];
  /** 마감할 때 남겨 둔 ‘닫기 전에 볼 것’ */
  openItems: string[];
  /** 그 달 원가·기성·입금의 지문 — 마감 뒤에 무엇이 들어오고 바뀌었는지 찾는다 (id|현장|상태|금액|항목|날짜) */
  /** adjustments: 유보금·공제 (D-89 · 그 전 마감에는 없음) */
  keys: { costs: string[]; billings: string[]; payments: string[]; adjustments?: string[] };
}

export interface MonthCloseRecord {
  id: string;
  /** YYYY-MM */
  month: string;
  closedAt: string;
  closedBy: string;
  note?: string;
  snapshot: MonthCloseSnapshot;
  confirmedAt?: string;
  confirmedBy?: string;
  confirmNote?: string;
  /** 대표가 확인할 때의 숫자 (D-82 점검) — 확인 뒤 바뀐 것은 이것과 비교한다. 마감 때 숫자(snapshot)는 화면에 그대로 둔다 */
  confirmSnapshot?: MonthCloseSnapshot;
  /** 대표 확인 이력 — 마감 뒤(또는 지난 확인 뒤) 바뀐 것을 보고 다시 확인할 때마다 한 줄 */
  confirmations?: { at: string; by: string; note?: string; changes: string[] }[];
  /** 다시 열면 이 기록은 끝나고, 다시 마감하면 새 기록이 생긴다 (이력은 남김) */
  reopenedAt?: string;
  reopenedBy?: string;
  reopenReason?: string;
}

export interface FieldReport {
  id: string;
  siteId: string;
  reportDate: string;
  /** 사진만·추가 비용만 보낸 보고 — 없으면 하루 작업 보고 (홈 ‘오늘 보고 보냄’은 작업 보고만 셈 · D-65) */
  kind?: "photo" | "cost";
  workDone: string;
  issues: string;
  tomorrowPlan: string;
  photoIds: string[];
  costEntryIds: string[];
  createdBy: string;
  createdAt: string;
  status: "submitted" | "voided";
  /** 보고를 보낸 곳 (현장 안/밖) */
  geo?: GeoStamp;
  /** 관련 본사 작업지시 */
  workOrderId?: string;
  /** 본사 확인 — confirmed = 확인, returned = 보완 요청 (없으면 확인 전) */
  review?: { status: "confirmed" | "returned"; at: string; by: string; note?: string };
  /** 보완 요청 뒤 현장이 덧붙인 내용 */
  /** 현장이 보완한 것 · ask = 본사가 물은 말 (D-126) */
  supplements?: { at: string; by: string; text: string; photoIds: string[]; ask?: string }[];
  /** 이 보고로 바뀐 공정 단계 진척 (공사일보용) */
  stages?: { stageId: string; name: string; from: number; to: number }[];
  /** 이 보고로 바뀐 현장 공정률 (되돌리기용 · D-65) */
  progress?: { from: number; to: number };
  /** 이 보고로 작업지시가 ‘진행 중’이 됐으면 그 전 상태 (되돌리기용 · D-65) */
  workOrderFrom?: "sent" | "received";
  /** 엑셀로 옮긴 지난 공정 진행 기록 (D-71) — 지금 공정률은 바꾸지 않았고, 활용 통계·검수 근거에는 넣지 않는다 */
  importBatchId?: string;
}

/** 근태 수정 요청 (GPS 실패·출퇴근 누락·잘못 찍힘) — 직원이 사유와 함께 요청, 본사가 승인·반려 */
export interface AttendanceRequest {
  id: string;
  siteId: string;
  userId: string;
  workDate: string;
  kind: "missed_in" | "missed_out" | "gps_issue" | "wrong_time";
  /** 요청하는 출근·퇴근 시각 (한국 시간 HH:MM) */
  inTime?: string;
  outTime?: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNote?: string;
  /** 승인으로 고치거나 만든 출퇴근 기록 */
  attendanceId?: string;
  /** 시스템이 만든 요청 — offline: 통신 불량으로 나중에 보낸 출퇴근의 실제 누른 시각 확인 (D-55) */
  auto?: "offline";
}

/** 본사 → 현장 작업지시: 지시 → 접수 → 진행 → 완료 → 본사 확인 (또는 보완 요청) */
export interface WorkOrder {
  id: string;
  siteId: string;
  title: string;
  detail: string;
  assigneeUserId: string;
  dueDate?: string;
  urgent?: boolean;
  status: "sent" | "received" | "in_progress" | "done" | "confirmed" | "returned";
  createdAt: string;
  createdBy: string;
  doneNote?: string;
  /** 작업량 (예: 유닛 10개) */
  doneQty?: string;
  donePhotoIds?: string[];
  returnNote?: string;
  /** 발주처 하자보수 요청에서 만든 작업지시 (D-68) — 발주처가 보낸 사진을 현장에서 본다 */
  sourcePartnerRequestId?: string;
  refPhotoIds?: string[];
  /** 링크·전화 접수의 접수자 연락처를 보수 담당자에게 보여 준다 (방문 약속용 · 본사가 작업지시를 보낼 때 고른다 · D-74 점검 10차) */
  showContact?: boolean;
  /** 현장 휴대폰 전용(서버가 만들어 보냄): 방문 전 연락할 접수자 — 작업지시가 끝나 본사가 확인하면 보내지 않는다 */
  contactView?: { who: string; phone?: string };
  history: { at: string; by: string; to: WorkOrder["status"]; note?: string }[];
}

export interface SitePhoto {
  id: string;
  siteId: string;
  reportId?: string;
  actionId?: string;
  /** 작업 인원(출력) 단체 사진 */
  crewId?: string;
  /** 자재 반입·설치 사진 (D-62) */
  materialMoveId?: string;
  /** 발주처가 하자보수 요청에 첨부한 사진 (D-68) */
  partnerRequestId?: string;
  dataUrl: string;
  caption: string;
  createdAt: string;
  createdBy: string;
  /** 원본의 SHA-256 (서버가 저장할 때 · D-86) — 백업으로 옮긴 뒤 사진 백업을 올릴 때 같은 원본인지 확인 */
  sha256?: string;
  /** 발주처 포털에 공개 (본사가 골라서 · D-67) — 공개 설명은 내부 설명과 따로 적는다 */
  shared?: { at: string; by: string; caption: string };
  /** 한 번이라도 공개한 적 있음 — 다시 공개할 때는 발주처 알림을 보내지 않는다 */
  sharedOnce?: true;
}

/** 발주처 포털 ‘최근 공정 변화’ 한 줄 (금액 없음) */
export interface PartnerFeedItem {
  date: string;
  stage: string;
  from: number;
  to: number;
}

/**
 * 보고서 링크 (D-73) — 로그인 없이 여는 읽기 전용 주소. 만들 때의 내용으로 고정(snapshot)하고,
 * 주소에 든 비밀값은 저장하지 않는다 (id = 비밀값의 SHA-256). 금액·사람 이름·요청 내용은 넣지 않는다.
 */
export type ShareKind = "monthly" | "completion";
export interface ReportShare {
  /** 주소 비밀값의 SHA-256 (hex) — 이 값으로는 링크를 열 수 없다 */
  id: string;
  kind: ShareKind;
  siteId: string;
  /** 월간 보고서의 달 (YYYY-MM) */
  month?: string;
  title: string;
  createdAt: string;
  createdBy: string;
  /** 닫히는 시각 — 고른 날의 한국 시간 자정 직전 */
  expiresAt: string;
  /** 받는 분 메모 (본사 목록에만 · 링크·보고서에는 없음) */
  to?: string;
  revokedAt?: string;
  revokedBy?: string;
  /** 열어 본 횟수 (한 링크는 5분에 한 번, 같은 곳은 30분에 한 번만 센다 · 본사 미리보기는 세지 않음) */
  views: number;
  firstViewedAt?: string;
  lastViewedAt?: string;
  /** 만들 때의 보고서 내용 — 닫으면 지운다. LIVE 화면 데이터에는 싣지 않는다 (링크를 열 때만 읽음) */
  snapshot?: import("./share").ShareDoc;
}

export type ChangeOrderStatus = "review" | "submitted" | "approved" | "rejected";

export interface ChangeOrder {
  id: string;
  siteId: string;
  title: string;
  amount: number; // 청구(요청) 금액 — approved 전에는 계약금액에 가산하지 않음
  approvedAmount?: number;
  status: ChangeOrderStatus;
  requestedAt: string;
  decidedAt?: string;
  /** 발주처에 청구한 시각 — 승인 대기 일수는 이때부터 센다 (D-66) */
  submittedAt?: string;
  /** 본사가 상태(청구·승인·반려)를 바꾼 마지막 시각 */
  statusChangedAt?: string;
  sourceEntryIds: string[];
  sourceActionId?: string;
  sourcePartnerRequestId?: string;
  note: string;
  /** 자료 가져오기 묶음 (가져오기 취소용) */
  importBatchId?: string;
  /** 승인할 때 넣은 이 공사의 예상 원가 — 잔여예상원가에 더해 이익이 100%로 잡히지 않게 (D-78 첫 달 리허설) */
  addedCost?: { category: CostCategory; amount: number };
  /** 등록한 사람 (D-84 — 본사가 추가 원가에서 바로 만든 건) */
  createdBy?: string;
  /** 청구·확인·답변 기록 (D-84) — 최근 50개 */
  log?: ChangeOrderLog[];
  /** 다음에 발주처에 확인할 날 (YYYY-MM-DD · D-84) — 지나면 처리 대기에 */
  nextFollowUp?: string;
  /** 일부 승인·반려 사유 (D-84) */
  decisionNote?: string;
  /** 반려된 변경공사를 다시 청구한 건이면 이전 건 (D-84) */
  reclaimOf?: string;
  /** 승인 근거 (D-84 대표 점검) — 변경계약서 날인 · 발주처 공문·메일 · 구두(서면 대기) */
  approvalBasis?: "contract" | "letter" | "verbal";
  /** 반려된 건을 다시 청구하지 않기로 정함 (D-84 대표 점검 — 손실로 정리) */
  noReclaim?: { at: string; by: string; note: string };
  /** 서면(변경계약서·공문) 원본을 종이로 보관 중 — 파일은 없음 (D-88 점검: 시스템 전 승인 건) · note = 보관 위치 */
  paperKept?: { at: string; by: string; note: string };
}

/** 변경공사 진행 기록 (D-84) */
export interface ChangeOrderLog {
  id: string;
  /** 기록한 시각 */
  at: string;
  by: string;
  /** 일어난 날 (YYYY-MM-DD) */
  date: string;
  kind: "created" | "submitted" | "follow_up" | "client_reply" | "note" | "approved" | "rejected" | "no_reclaim" | "evidence" | "paper_kept";
  note: string;
}

/** 변경공사 증빙 종류 (D-88) — 변경계약서 날인본 · 발주처 공문·메일 · 견적·내역서 · 그 밖 */
export type EvidenceDocType = "contract" | "letter" | "estimate" | "other";

/**
 * 변경공사 증빙 파일 (D-88) — 날인한 변경계약서·공문·견적서를 사진(JPEG·PNG·WEBP) 또는 PDF로.
 * 돈(계약금액)을 바꾼 근거라 본사만 보고 올린다. 현장 사진(photos)과 따로 두어 공사사진대장·발주처 공개·현장 휴대폰에 섞이지 않게.
 * 원본은 사진과 같은 저장소(photo_blobs)에 두고, 기록에는 주소(/api/photos/{id})만 남긴다.
 */
export interface ChangeOrderEvidence {
  id: string;
  changeOrderId: string;
  siteId: string;
  kind: "image" | "pdf";
  docType: EvidenceDocType;
  /** 올릴 때는 data: 주소 → 서버가 저장하면 /api/photos/{id} */
  dataUrl: string;
  /** 올린 파일 이름 (PDF 내려받기·목록 표시) */
  fileName: string;
  /** 설명 (예: 3층 방수 변경계약서 날인본) */
  caption: string;
  /** 원본 크기 (바이트) */
  size: number;
  createdAt: string;
  createdBy: string;
  /** 원본의 SHA-256 (서버가 저장할 때) — 사진 백업을 다시 올릴 때 같은 파일인지 확인 */
  sha256?: string;
}

/** 받을 돈 연락 기록 (D-111) */
export interface CollectNote {
  id: string;
  at: string;
  by: string;
  /** 내용 (받을 날만 바꿨으면 빈 글) */
  note: string;
  /** 이때 정한 받기로 한 날 · null = 지움 · 없으면 날짜는 그대로 */
  dueDate?: string | null;
}

export interface ProgressBilling {
  id: string;
  siteId: string;
  round: number;
  amount: number;
  billedDate: string;
  status: "confirmed" | "draft";
  /** 발주처와 정한 ‘받기로 한 날’ (선택 · 사람이 적음 · D-111) */
  dueDate?: string;
  /** 연락 기록 (오래된 것부터 · D-111) */
  collect?: CollectNote[];
  /** 자료 가져오기 묶음 (가져오기 취소용) */
  importBatchId?: string;
  /** 넣은 시각·사람 (D-83 — 마감 뒤 바뀐 것·기성 이력에 ‘언제·누가’) · 그 전 기록에는 없음 */
  createdAt?: string;
  createdBy?: string;
}

export interface PaymentReceived {
  id: string;
  siteId: string;
  billingId?: string;
  amount: number;
  receivedDate: string;
  /** 유보금을 받은 입금이면 그 유보금 (D-89 · 이 입금을 취소하면 유보금이 다시 열린다) */
  retentionId?: string;
  /** 자료 가져오기 묶음 (가져오기 취소용) */
  importBatchId?: string;
  /** 넣은 시각·사람 (D-83) · 그 전 기록에는 없음 */
  createdAt?: string;
  createdBy?: string;
}

/**
 * 입금 차액 정리 (D-89) — 발주처가 기성에서 떼고 준 돈.
 * - retention 유보금: 나중에 받을 돈(준공 뒤·하자 기간 뒤). 미수에는 남지만 ‘오래된 미수’(경과일)로 세지 않는다 — 받을 날이 지나면 다시 센다.
 * - deduction 공제: 받지 못하는 돈(지체상금·상계·기타). 미수에서 빼고 예상이익도 그만큼 줄인다(‘이익을 바꾼 일’에 남음).
 * 취소는 지우지 않고 표시한다(이유·누가·언제).
 */
export type DeductionType = "delay_penalty" | "setoff" | "other";
export interface RetentionRelease {
  /** 받은 날 (YYYY-MM-DD) */
  date: string;
  amount: number;
  /** 이 받음으로 만든 입금 */
  paymentId: string;
  at: string;
  by: string;
}
export interface ReceivableAdjustment {
  id: string;
  siteId: string;
  kind: "retention" | "deduction";
  /** 공제 종류 (kind = deduction) */
  deductionType?: DeductionType;
  amount: number;
  /** 발주처가 떼고 준 날 (YYYY-MM-DD) */
  date: string;
  note: string;
  /** 어느 기성 회차에서 뗐는지 (선택) */
  billingId?: string;
  /** 유보금을 받을 예정일 (선택 · 지나면 다시 ‘오래된 미수’로 셈) */
  dueDate?: string;
  /** 유보금 받음 기록 (나눠 받을 수 있음) */
  released?: RetentionRelease[];
  /** 연락 기록 · 받을 예정일을 바꾼 기록 (D-111) */
  collect?: CollectNote[];
  /** 입금 등록과 함께 넣은 것 */
  paymentId?: string;
  createdAt: string;
  createdBy: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
}

/** 취소한 기성·입금 (D-89) — 숫자에서는 빠지고, 무엇을 왜 취소했는지 남긴다 */
export interface VoidedMoney {
  id: string;
  kind: "billing" | "payment";
  siteId: string;
  /** 취소한 기록 그대로 */
  record: ProgressBilling | PaymentReceived;
  voidedAt: string;
  voidedBy: string;
  reason: string;
}

export type PartnerRequestStatus = "received" | "reviewing" | "answered";

export interface PartnerRequest {
  id: string;
  siteId: string;
  partnerUserId: string;
  /** quote 견적 문의 · order 주문 요청 (계약 모듈 06·검수 S7) */
  type: "quote" | "order" | "change_review" | "schedule" | "defect" | "other";
  title: string;
  description: string;
  /** 견적·주문: 품목·사양 / 수량 (자유 입력 — 예: “12장”, “약 40㎡”) */
  item?: string;
  qty?: string;
  desiredDate?: string;
  status: PartnerRequestStatus;
  createdAt: string;
  updatedAt: string;
  reply?: string;
  repliedBy?: string;
  linkedChangeOrderId?: string;
  /** 하자보수 (D-68): 하자 위치 · 발주처가 첨부한 사진 · 보수 작업지시 · 회신과 함께 보낸 보수 완료 사진 · 발주처 확인 */
  location?: string;
  photoIds?: string[];
  linkedWorkOrderId?: string;
  replyPhotoIds?: string[];
  confirmedAt?: string;
  confirmNote?: string;
  /** ‘아직 문제가 있어요’로 다시 보낸 요청이면 원래 요청 (D-68 점검 반영) */
  reopenedFrom?: string;
  /** 하자보수를 작업지시 없이 끝냄 (하자 아님·전화로 처리 등) — 본사가 회신하며 명시 (D-69 점검 반영) */
  closedWithoutRepair?: true;
  /**
   * 하자 접수 링크로 들어온 요청 (D-74) — 계정이 없는 사람이 보냈으므로 partnerUserId는 ""이다.
   * 접수자 이름·연락처는 본사(대표·공무)만 본다. 처리 끝난 뒤 90일이 지나면 이름·연락처를 지운다(purgedAt).
   */
  intake?: IntakeContact;
  /** 진행 확인 주소(/r/s/…)의 비밀값 SHA-256 — 서버가 주소로 찾을 때 쓴다. 누구에게도 보내지 않는다 */
  statusKey?: string;
  /**
   * 진행 확인 주소의 비밀값 — 본사(대표·공무)만 본다. 회신한 뒤 접수자에게 문자로 다시 알려 줄 수 있게 저장한다 (점검 10차).
   * 이 주소로 보이는 것은 그 접수 한 건의 내용·진행·회신뿐이고(이름·전화 없음), 백업 파일에는 넣지 않는다.
   */
  statusToken?: string;
  /** 접수 화면이 만든 번호(난수)의 SHA-256 — 같은 접수를 다시 보냈는지 알아보는 데만 쓴다. 누구에게도 보내지 않는다 */
  intakeKey?: string;
  /** 접수한 곳의 표시 (그날·그 링크에서만 통하는 해시 — 주소 자체는 저장하지 않는다). 한 곳이 하루 한도를 다 쓰지 못하게. 누구에게도 보내지 않는다 */
  intakeSrc?: string;
  history: { at: string; status: PartnerRequestStatus; by: string; note?: string }[];
}

/** 접수 링크로 하자를 접수한 사람 (D-74) */
export interface IntakeContact {
  /** 어느 접수 링크로 들어왔는지 — 본사가 전화로 받아 등록한 것은 "phone" */
  id: string;
  /** 접수 번호 (예: 1112-1 — 그날 그 현장의 몇 번째 접수) — 전화로 말하기 쉬운 번호 */
  no: string;
  /** 소속 (예: 관리사무소) */
  org?: string;
  /** 이름 — 보관 기간이 지나면 지운다 */
  name?: string;
  /** 연락처 — 보관 기간이 지나면 지운다 */
  phone?: string;
  /** 연락처 제공에 동의한 시각 */
  consentAt: string;
  /** 이름·연락처를 지운 시각 */
  purgedAt?: string;
}

/**
 * 하자 접수 링크 (D-74) — 계정이 없는 발주처·관리사무소가 주소·QR로 하자를 접수한다.
 * 이 주소로는 접수만 할 수 있고 아무것도 볼 수 없다. 그래서 QR을 다시 인쇄할 수 있게 주소(token)를 저장해 둔다
 * (보고서 링크와 다르다 — 그쪽은 내용을 볼 수 있는 주소라 저장하지 않는다).
 */
export interface DefectIntake {
  /** 주소 비밀값의 SHA-256 (hex) — 서버가 주소로 찾을 때 쓴다 */
  id: string;
  /** 주소 비밀값 — 본사에게만 보낸다 */
  token: string;
  siteId: string;
  /** 어디에 둔 링크인지 (예: 관리사무소용) */
  label: string;
  /** 접수 화면·안내문에 보일 건물 이름 (비우면 현장 이름) — 내부 공사명이 밖으로 나가지 않게 */
  place?: string;
  createdAt: string;
  createdBy: string;
  closedAt?: string;
  closedBy?: string;
  /** 이 링크로 들어온 접수 수 */
  count: number;
  lastAt?: string;
  /** 본사가 버린 접수 수 (장난·중복·오접수 — 접수 자체는 지운다) */
  voided?: number;
  /** 하루 한도에 닿은 날 (한국 날짜) — 본사에 한 번만 알리려고 */
  fullOn?: string;
}

/** 발주처 화면 전용(서버가 만들어 보냄): 하자보수 진행 — 작업지시의 담당자·메모 없이 단계·기한만 (D-68) */
export interface PartnerRepairView {
  /** checking = 현장은 끝냈다고 보고, 태강지엘텍 확인 전 (발주처에는 ‘보수 중 · 마무리 확인 중’) */
  stage: "assigned" | "in_progress" | "checking" | "done";
  dueDate?: string;
  at: string;
  /** 보수 완료 뒤 태강지엘텍이 회신했음 — 이때부터 ‘잘 고쳐졌습니다’로 확인할 수 있다 (점검 11차) */
  replied?: true;
}

export type SignalRule =
  | "MARGIN_DROP"
  | "COST_OVERRUN"
  | "COST_VS_PROGRESS"
  | "UNBILLED_CHANGE"
  | "RECEIVABLE_OVERDUE"
  | "PENDING_CHANGE_ORDER"
  | "BELOW_TARGET_MARGIN"
  | "BILLING_LAG";

export type Severity = "high" | "medium" | "low";

export interface RiskSignal {
  key: string; // 안정 식별자: RULE:siteId[:detail]
  rule: SignalRule;
  siteId: string;
  severity: Severity;
  title: string;
  summary: string;
  why: string[]; // 근거 2~4개
  dataUsed: string[];
  threshold: string;
  metric: { label: string; before?: string; current: string };
  recommendation: { actionTitle: string; description: string };
  detectedAt: string;
  causeEntryIds: string[];
  amountAtRisk?: number;
}

export type ActionStatus = "recommended" | "assigned" | "in_progress" | "done" | "on_hold" | "dismissed";

export interface ActionKpiSnapshot {
  at: string;
  eac: number;
  expectedProfit: number;
  marginPct: number;
  adjustedContract: number;
  pendingClaimAmount: number;
}

export interface ActionItem {
  id: string;
  signalKey: string;
  rule: SignalRule;
  siteId: string;
  title: string;
  description: string;
  /** 조치 생성 당시 위험 신호의 제목·근거·감지 시각 (신호는 파생값이므로 사본 보관) */
  signalTitle: string;
  signalWhy: string[];
  signalDetectedAt: string;
  causeEntryIds: string[];
  assigneeUserId?: string;
  dueDate?: string;
  status: ActionStatus;
  createdAt: string;
  createdBy: string;
  approvedBy: string; // 사람 승인(조치 생성 = 관리자 승인)
  kpiBefore: ActionKpiSnapshot;
  notes: { at: string; by: string; text: string; photoId?: string }[];
  history: { at: string; by: string; from?: ActionStatus; to: ActionStatus; note?: string }[];
  result?: string;
  claimAmount?: number;
  changeOrderId?: string;
  completedAt?: string;
  completedBy?: string;
  proofEventId?: string;
}

export type ProofEventStatus = "recorded" | "confirmed";

export interface ProofEvent {
  proof_event_id: string;
  event_type: "RISK_RESPONSE" | "PARTNER_REQUEST";
  site_id: string;
  trigger: string;
  decision: string;
  decision_method: string;
  why: string[];
  human_approval: { by: string; at: string };
  action: string;
  action_id: string;
  result: string;
  kpi_before: Record<string, string | number>;
  kpi_after: Record<string, string | number>;
  data_source: "DEMO_LOCAL" | "LIVE";
  user_id: string;
  created_at: string;
  result_confirmed_at?: string;
  confirmed_by?: string;
  evidence_link: string;
  status: ProofEventStatus;
  response_minutes?: number;
}

/** 노무비 속도 ‘이유 적고 그대로 두기’ (D-101) */
export interface LaborPaceAck {
  at: string;
  by: string;
  note: string;
  level: "over" | "under";
  /** 멈출 때의 차이 ÷ 노무 예상 (%, 소수 한 자리) — 이보다 더 나빠지면 다시 알린다 */
  gapPct: number;
}

export interface ActivityLog {
  id: string;
  at: string;
  by: string;
  type: string;
  siteId?: string;
  summary: string;
  link?: string;
}

export interface SignalState {
  status: "open" | "acknowledged";
  updatedAt: string;
  by: string;
}

export interface FinancialSnapshot {
  contractAmount: number;
  approvedChange: number;
  adjustedContract: number;
  incurred: number;
  remaining: number;
  eac: number;
  expectedProfit: number;
  marginPct: number;
  /** 발주처 공제 누계 (D-89 · 그 전 기준선에는 없음 = 0) */
  deducted?: number;
}

export interface RiskThresholds {
  targetMarginPct: number;
  marginDropPp: number;
  overrunPct: number;
  costProgressGapPp: number;
  receivableDays: number;
  changeOrderPendingDays: number;
  /** 공정률 − 확정 기성률이 이만큼(%p) 넘으면 ‘기성 청구 지연’ (D-62 · 이전 저장분에는 없을 수 있어 기본 10) */
  billingLagPp?: number;
}

/** 회사 운영 설정 (LIVE 운영에서 대표·관리자가 변경) */
export interface CompanySettings {
  /** 현장 입력 원가 반영 방식: immediate = 저장 즉시 손익 반영, review = 본사 공무 확인 후 반영 */
  costApproval: "immediate" | "review";
  /** 노무 공수 입력 시 기본 일당 (원) */
  laborDayRate: number;
  /** 최초 설정 때 '가상 현장으로 시작'을 고른 회사 — 화면에 가상 데이터 표시를 계속 띄운다 (운영 설정으로 끌 수 없음) */
  sampleData?: boolean;
  /** 현장 직원 화면의 '본사에 전화하기' 번호 (비우면 버튼 숨김) */
  helpPhone?: string;
  /** 출근 방식: gps = GPS만 / qr = 현장 QR + GPS (현장 태블릿 필요) */
  attendanceMode?: "gps" | "qr";
  /** 작업 인원(출력) 팀별 기준 단가 (1인 1일, 원) — 인건비 추정용 */
  teamRates?: { team: string; dayRate: number }[];
  /** 개인위치정보 보관 기간·볼 수 있는 사람 (없으면 기간 미정·대표와 관리자) */
  location?: LocationPolicy;
  /** 아침 알림 (본사 요약·현장 오늘 할 일) — false면 끔, 없으면 켬 (D-72) */
  morningBrief?: boolean;
  /** 아침 알림을 마지막으로 보낸 날 (한국 날짜 · 같은 날 두 번 안 보내게) */
  briefSentOn?: string;
  /** 하자 접수 화면·안내문에 보일 회사 전화번호 (D-74 점검 10차) — 계정 없는 사람이 전화할 곳. 비우면 ‘시공사에 전화’로만 안내한다 */
  publicPhone?: string;
  /** 접수 번호의 그날 일련번호 (한국 날짜 · 버린 접수의 번호를 다시 쓰지 않게) — 화면에서 바꾸지 않는다 */
  intakeSeq?: { day: string; n: number };
  /** DB 요금제 (D-121) — 저장 공간 한도를 셀 때만 쓴다. 없으면 무료로 보고 센다 */
  dbPlan?: "free" | "pro";
}

export const DEFAULT_SETTINGS: CompanySettings = { costApproval: "immediate", laborDayRate: 300_000 };

export interface DemoDB {
  version: 1;
  rev: number;
  seededAt: string;
  updatedAt: string;
  company: { name: string; product: string; tagline: string };
  users: DemoUser[];
  sites: Site[];
  contracts: SiteContract[];
  budgets: CostBudget[];
  forecasts: CostForecast[];
  /** 잔여예상 재추정 이력 (D-79 · 최근 1,000건) */
  forecastChanges?: ForecastChange[];
  /** 예상이익 조정 기록 (D-85) */
  profitAdjustments?: ProfitAdjustment[];
  /** 월 마감 기록 (D-82) */
  monthCloses?: MonthCloseRecord[];
  costEntries: CostEntry[];
  reports: FieldReport[];
  photos: SitePhoto[];
  /** 발주처 화면 전용(서버가 만들어 보냄): 현장별 최근 공정 변화 — 보고 원문 없이 공정·진척만 */
  partnerFeed?: Record<string, PartnerFeedItem[]>;
  /** 발주처 화면 전용(서버가 만들어 보냄): 요청별 하자보수 진행 (D-68) */
  partnerRepairs?: Record<string, PartnerRepairView>;
  changeOrders: ChangeOrder[];
  /** 변경공사 증빙 파일 (D-88) — 본사만 */
  coEvidence?: ChangeOrderEvidence[];
  billings: ProgressBilling[];
  payments: PaymentReceived[];
  /** 유보금·공제 (D-89) — 본사만 */
  receivableAdjustments?: ReceivableAdjustment[];
  /** 취소한 기성·입금 (D-89) — 본사만 */
  voidedMoney?: VoidedMoney[];
  partnerRequests: PartnerRequest[];
  signalStates: Record<string, SignalState>;
  actions: ActionItem[];
  proofEvents: ProofEvent[];
  activityLogs: ActivityLog[];
  baseline: Record<string, FinancialSnapshot>;
  thresholds: RiskThresholds;
  idempotencyKeys: string[];
  settings?: CompanySettings;
  /** 출퇴근 기록 (이전 버전 DEMO 저장분에는 없을 수 있음) */
  attendance?: AttendanceRecord[];
  consents?: LocationConsent[];
  /** 휴대폰 점검 결과 — 사람마다 마지막 1개 (D-46) */
  deviceChecks?: DeviceCheck[];
  /** 현장·본사 앱 의견 (D-47) */
  feedback?: Feedback[];
  kiosks?: Kiosk[];
  crewChecks?: CrewCheck[];
  attendanceRequests?: AttendanceRequest[];
  workOrders?: WorkOrder[];
  importBatches?: ImportBatch[];
  /** 노무비 지급명세서 (D-98) — 본사만 · 집계만 (개인정보 없음) */
  laborStatements?: LaborStatement[];
  /** 자재 반입·설치 기록 (D-62) */
  materialMoves?: MaterialMove[];
  /** 발주처에 보낸 보고서 링크 (D-73) — 주소의 비밀값은 저장하지 않고 해시(id)만 */
  shares?: ReportShare[];
  /** 하자 접수 링크 (D-74) — 본사만 */
  intakes?: DefectIntake[];
  /** LIVE: 현재 로그인 사용자 id (서버가 채움). DEMO에서는 없음 */
  me?: string;
  /** LIVE: 서버가 역할별로 걸러 보낸 데이터인지 */
  scope?: "full" | "field" | "partner";
  /** LIVE 본사: 회원가입 승인 대기 수 · 내가 승인할 수 있는지 (D-90 · 서버가 채움) */
  signup?: { pending: number; canApprove: boolean };
  /** LIVE 대표 화면: 마지막 전체 자료 백업 시각 (D-96 · 서버가 채움 · 없으면 아직 안 함) */
  backup?: { lastAt: string | null };
  /** LIVE 본사: DB가 얼마나 찼는지 (D-121 · 서버가 채움 · 바이트). recent = 최근 90일에 쌓인 사진, since = 첫 사진이 들어온 날 */
  storage?: { total: number; photos: number; count: number; recent: number; since: string | null };
}
