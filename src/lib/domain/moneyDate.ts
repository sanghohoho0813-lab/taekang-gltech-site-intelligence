/**
 * 돈 날짜가 이상한지 (D-126) — 1월에 작년 연도로 적은 입금이 말없이 저장되고 그해 보고서 숫자까지 바뀌던 문제.
 * 막지는 않는다(착공 전 선급금, 늦게 옮기는 지난 기록이 있다). 사람에게 한 번 묻고, 자료 점검에서도 보여 준다.
 */
import type { DemoDB } from "./types";
import { fmtDate, todayIso } from "./format";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export interface OddDate {
  why: string;
  /** 연도만 바로잡은 날짜 (있을 때만) */
  fix?: string;
}

export function oddMoneyDate(db: DemoDB, siteId: string, kind: "billing" | "payment", date: string, today: string): OddDate | null {
  const site = db.sites.find((s) => s.id === siteId);
  if (!site || !DATE.test(date) || date > today) return null;
  const firstBill = kind === "payment" ? db.billings.filter((b) => b.siteId === siteId).map((b) => b.billedDate).sort()[0] : undefined;
  const why =
    firstBill && date < firstBill
      ? `이 현장의 첫 기성(${fmtDate(firstBill)})보다 앞선 날짜예요`
      : date < site.startDate
        ? `착공일(${fmtDate(site.startDate)})보다 앞선 날짜예요`
        : days(date, today) > 200
          ? `${Math.round(days(date, today) / 30)}달 전 날짜예요`
          : "";
  if (!why) return null;
  const from = firstBill ?? site.startDate;
  // 올해가 아니면 작년 — 연도만 바꿔 앞뒤가 맞는 날짜가 있을 때만 권한다
  const fix = [0, -1].map((n) => `${Number(today.slice(0, 4)) + n}${date.slice(4)}`).find((x) => x !== date && x <= today && x >= from && !Number.isNaN(Date.parse(`${x}T00:00:00Z`)));
  return { why, ...(fix ? { fix } : {}) };
}

/**
 * 연도를 잘못 적은 것 같은 돈 날짜 — 첫 기성보다 앞선 입금, 착공보다 앞선 기성 중에서
 * 연도만 하나 올리면 앞뒤가 맞고, 적은 날보다 반년 넘게 앞선 것만. 제때 적은 선급금을 계속 의심하지 않게.
 */
export function oddMoneyDates(db: DemoDB, today: string): { siteId: string; kind: "billing" | "payment"; date: string; amount: number }[] {
  const start = new Map(db.sites.map((s) => [s.id, s.startDate]));
  const first = new Map<string, string>();
  for (const b of db.billings) if (!first.has(b.siteId) || b.billedDate < first.get(b.siteId)!) first.set(b.siteId, b.billedDate);
  const wrongYear = (date: string, from: string, createdAt?: string) => {
    const wrote = createdAt ? todayIso(new Date(createdAt)) : today;
    const next = `${Number(date.slice(0, 4)) + 1}${date.slice(4)}`;
    return date < from && next >= from && next <= wrote && days(date, wrote) > 180;
  };
  return [
    ...db.billings.filter((b) => start.has(b.siteId) && wrongYear(b.billedDate, start.get(b.siteId)!, b.createdAt)).map((b) => ({ siteId: b.siteId, kind: "billing" as const, date: b.billedDate, amount: b.amount })),
    ...db.payments.filter((p) => first.has(p.siteId) && wrongYear(p.receivedDate, first.get(p.siteId)!, p.createdAt)).map((p) => ({ siteId: p.siteId, kind: "payment" as const, date: p.receivedDate, amount: p.amount })),
  ];
}
