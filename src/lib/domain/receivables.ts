/**
 * 입금 차액 정리 (D-89) — 유보금·공제 계산을 한 곳에서.
 *
 *   미수금        = 확정 기성 − 입금 − 공제
 *   그중 유보금    = 아직 안 받은 유보금 (미수 안에 있음 · 받을 날 전에는 ‘오래된 미수’로 세지 않음)
 *   예상이익       = 변경 반영 계약금액 − 공제 − 예상 총원가
 *
 * 공제(지체상금·상계)는 받지 못하는 돈이라 미수와 예상이익을 함께 줄인다. 유보금은 받을 돈이라 숫자는 그대로, 경과일 알림에서만 뺀다.
 * 날짜 기준: ‘upTo’(그날까지)를 주면 발주처가 뗀 날(date)·받은 날(released.date) 기준 — 월 마감 ‘월말 미수’와 같은 규칙.
 */
import type { DeductionType, DemoDB, ReceivableAdjustment } from "./types";

export const DEDUCTION_LABEL: Record<DeductionType, string> = {
  delay_penalty: "지체상금",
  setoff: "상계 (발주처 자재·비용 공제)",
  other: "그 밖의 공제",
};

/** 유보금·공제 기록 (취소한 것은 빼고) */
export function activeAdjustments(db: Pick<DemoDB, "receivableAdjustments">, siteId?: string): ReceivableAdjustment[] {
  return (db.receivableAdjustments ?? []).filter((a) => !a.voidedAt && (!siteId || a.siteId === siteId));
}

/** 공제 누계 (그날까지) */
export function deductedTotal(db: Pick<DemoDB, "receivableAdjustments">, siteId: string, upTo?: string): number {
  return activeAdjustments(db, siteId)
    .filter((a) => a.kind === "deduction" && (!upTo || a.date <= upTo))
    .reduce((s, a) => s + a.amount, 0);
}

/** 유보금 하나의 남은 금액 (그날까지 받은 것을 빼고) */
export function retentionLeft(a: ReceivableAdjustment, upTo?: string): number {
  if (a.kind !== "retention" || a.voidedAt || (upTo && a.date > upTo)) return 0;
  const got = (a.released ?? []).filter((r) => !upTo || r.date <= upTo).reduce((s, r) => s + r.amount, 0);
  return Math.max(0, a.amount - got);
}

/** 아직 안 받은 유보금 합 (그날까지) */
export function retentionOpen(db: Pick<DemoDB, "receivableAdjustments">, siteId: string, upTo?: string): number {
  return activeAdjustments(db, siteId).reduce((s, a) => s + retentionLeft(a, upTo), 0);
}

/** 받을 날이 아직 안 된 유보금 — ‘오래된 미수’ 경과일에서 뺄 금액 (받을 날을 안 적었으면 계속 기다리는 돈으로 본다) */
export function retentionNotDue(db: Pick<DemoDB, "receivableAdjustments">, siteId: string, today: string): number {
  return activeAdjustments(db, siteId)
    .filter((a) => a.kind === "retention" && (!a.dueDate || a.dueDate > today))
    .reduce((s, a) => s + retentionLeft(a), 0);
}

/** 그날까지 미수 (기성 − 입금 − 공제) */
export function outstandingOn(db: DemoDB, siteId: string, day: string): number {
  return (
    db.billings.filter((x) => x.siteId === siteId && x.status === "confirmed" && x.billedDate <= day).reduce((a, x) => a + x.amount, 0) -
    db.payments.filter((x) => x.siteId === siteId && x.receivedDate <= day).reduce((a, x) => a + x.amount, 0) -
    deductedTotal(db, siteId, day)
  );
}

/** 이 기록의 한 줄 설명 */
export function adjustmentLabel(a: Pick<ReceivableAdjustment, "kind" | "deductionType">): string {
  return a.kind === "retention" ? "유보금" : `공제 · ${DEDUCTION_LABEL[a.deductionType ?? "other"]}`;
}

/**
 * 통장 입금액(부가세 포함) → 입금액(부가세 제외 환산) (D-89 사용성 점검)
 * 지체상금은 부가세가 붙지 않는 돈으로 본다(과세표준에서 빼지 않음 — 세무사 확인 권장):
 *   통장 = 1.1 × (입금) + 0.1 × (지체상금)  →  입금 = (통장 − 0.1 × 지체상금) ÷ 1.1
 * 예: 기성 1억(세금계산서 1.1억)에서 지체상금 300만을 떼고 1억 700만이 들어오면 입금 9,700만 + 공제 300만 = 기성 1억.
 */
export function vatExcludedPayment(bank: number, delayPenalty = 0): number {
  return Math.max(0, Math.round((bank - delayPenalty * 0.1) / 1.1));
}

/** 이 입금이 통장에 찍혔을 금액 (부가세 포함 · 계산) — 위 규칙의 거꾸로: 1.1 × 입금 + 0.1 × 함께 뗀 지체상금 (D-110) */
export function bankAmountOf(db: Pick<DemoDB, "receivableAdjustments">, p: { id: string; amount: number }): { bank: number; penalty: number } {
  const penalty = (db.receivableAdjustments ?? []).filter((a) => a.paymentId === p.id && !a.voidedAt && a.kind === "deduction" && a.deductionType === "delay_penalty").reduce((a, x) => a + x.amount, 0);
  // 딱 반(0.5원)이면 두 금액이 모두 될 수 있다 — 통장에는 끝이 0인 금액이 찍히므로 그쪽으로 (1,600만이 16,000,001로 적히던 것 · D-113)
  const tenths = p.amount * 11 + penalty;
  const low = Math.floor(tenths / 10);
  const rest = tenths - low * 10;
  return { bank: rest < 5 || (rest === 5 && low % 10 === 0) ? low : low + 1, penalty };
}
