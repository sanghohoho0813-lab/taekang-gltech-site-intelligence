/**
 * D-106 해 넘김 — 쉬는 날(일요일·공휴일)과 연도가 다른 짧은 날짜.
 * 2026-12-31(목) · 2027-01-01(금 · 새해 첫날) · 01-02(토) · 01-03(일) · 01-04(월)
 */
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { briefDueToday } from "@/lib/data/dailyJobs";
import { dayFlags } from "@/lib/domain/attendance";
import { briefLookback, briefRestDay, hqBrief } from "@/lib/domain/brief";
import { coStageText } from "@/lib/domain/changeOrders";
import { fmtDateTimeShort, fmtMd } from "@/lib/domain/format";
import { HOLIDAY_LAST_YEAR, holidayName, isRestDay, restDayName } from "@/lib/domain/holidays";
import { monthClose } from "@/lib/domain/monthClose";
import { noAttendanceDays } from "@/lib/domain/schedule";
import { fieldUsage, workdaysBetween } from "@/lib/domain/usage";
import type { DemoDB } from "@/lib/domain/types";

const JAN4 = new Date("2027-01-04T01:00:00Z");
const rec = (id: string, userId: string, siteId: string, d: string) =>
  ({ id, userId, siteId, workDate: d, inAt: `${d}T00:00:00.000Z`, outAt: `${d}T08:00:00.000Z`, inGeo: { status: "inside" }, outGeo: { status: "inside" } }) as unknown as NonNullable<DemoDB["attendance"]>[number];

describe("공휴일 표", () => {
  it("2027년 공휴일 — 월력요항과 같은 날 (대체공휴일 포함)", () => {
    const days = [];
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2028, 0, 1); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (holidayName(d)) days.push(d.slice(5));
    }
    expect(days).toEqual(["01-01", "02-06", "02-07", "02-08", "02-09", "03-01", "05-01", "05-03", "05-05", "05-13", "06-06", "07-17", "07-19", "08-15", "08-16", "09-14", "09-15", "09-16", "10-03", "10-04", "10-09", "10-11", "12-25", "12-27"]);
  });
  it("대체공휴일은 모두 일요일이 아닌 날이고, 표에 없는 해는 일요일만 쉬는 날", () => {
    for (let y = 2026; y <= HOLIDAY_LAST_YEAR; y++)
      for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 86_400_000) {
        const d = new Date(t).toISOString().slice(0, 10);
        if (holidayName(d)?.includes("대체")) expect(new Date(t).getUTCDay(), d).not.toBe(0);
      }
    const after = `${HOLIDAY_LAST_YEAR + 1}-01-01`;
    expect(holidayName(after)).toBeNull();
    expect(isRestDay("2026-12-27")).toBe(true); // 일요일
    expect(restDayName("2026-12-27")).toBe("일요일");
    expect(restDayName("2027-01-01")).toBe("새해 첫날");
    expect(restDayName("2027-01-04")).toBeNull();
  });
});

describe("공휴일을 ‘출근 없는 날’·작업일로 세지 않는다", () => {
  it("공정 일정: 12/25·1/1은 출근 기록이 없어도 경고하지 않고, 평일 공백은 그대로 알린다", () => {
    const db = createSeed(JAN4);
    const a = db.sites.find((s) => s.id === "site-a")!;
    db.attendance = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-30", "2026-12-31", "2027-01-02"].map((d, i) => rec(`r${i}`, "u-field", "site-a", d));
    expect(noAttendanceDays(db, a, "2027-01-04")).toEqual(["2026-12-26", "2026-12-29"]);
  });
  it("사용 현황: 작업일에서 공휴일을 빼고, 공휴일에 일했으면 그날을 더한다", () => {
    expect(workdaysBetween("2026-12-28", "2027-01-03")).toBe(5); // 월화수목 + 토
    const db: DemoDB = { ...createSeed(JAN4), attendance: [], reports: [], crewChecks: [], workOrders: [], attendanceRequests: [], partnerRequests: [] };
    const user = db.users.find((u) => u.id === "u-field")!;
    db.attendance = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-02"].map((d, i) => rec(`u${i}`, "u-field", "site-a", d));
    expect(fieldUsage(db, user, "2026-12-28", "2027-01-03")).toMatchObject({ workdays: 5, attendDays: 5, attendRate: 1 });
    db.attendance.push(rec("u9", "u-field", "site-a", "2027-01-01"));
    expect(fieldUsage(db, user, "2026-12-28", "2027-01-03")).toMatchObject({ workdays: 6, attendDays: 6, attendRate: 1 });
  });
  it("출퇴근 현황: 쉬는 날에는 출근한 사람이 있는 현장만 ‘미출근’을 센다", () => {
    const NEW_YEAR = new Date("2027-01-01T01:00:00Z");
    const db = { ...createSeed(NEW_YEAR), attendance: [] as NonNullable<DemoDB["attendance"]> };
    const missing = (at: Date, d: string) => dayFlags(db, d, at).filter((f) => f.kind === "missing").map((f) => f.siteId);
    expect(missing(NEW_YEAR, "2027-01-01")).toEqual([]);
    expect(missing(JAN4, "2027-01-04").length).toBeGreaterThan(0); // 평일은 그대로
    // 새해 첫날에도 A현장이 일했으면 그 현장에서 안 나온 사람은 표시
    db.attendance = [rec("n1", "u-field2", "site-a", "2027-01-01")];
    expect(missing(NEW_YEAR, "2027-01-01")).toEqual(["site-a"]);
  });
});

describe("아침 알림 — 공휴일에 쉬고, 다음 근무일에 그 사이를 모두 본다", () => {
  it("1월 1일은 쉬고 1월 2일(토)에 12/31·1/1을 함께 본다", () => {
    expect(briefRestDay("2027-01-01")).toBe(true);
    expect(briefDueToday({ settings: undefined }, "2027-01-01")).toBe(false);
    expect(briefDueToday({ settings: undefined }, "2027-01-02")).toBe(true);
    expect(briefLookback("2027-01-02")).toEqual(["2026-12-31", "2027-01-01"]);
    expect(briefLookback("2027-01-04")).toEqual(["2027-01-02", "2027-01-03"]); // 평소 월요일과 같다
    expect(briefLookback("2027-01-05")).toEqual(["2027-01-04"]);
    // 설 연휴(토~화) 다음 날: 금요일부터
    expect(briefLookback("2027-02-10")).toEqual(["2027-02-05", "2027-02-06", "2027-02-07", "2027-02-08", "2027-02-09"]);
  });
  it("알림 글: 공휴일이 끼면 ‘12/31~1/1’, 평소 월요일은 ‘주말(…)’ 그대로", () => {
    const db: DemoDB = { ...createSeed(JAN4), reports: [], crewChecks: [] };
    db.attendance = [rec("b1", "u-field", "site-a", "2026-12-31"), rec("b2", "u-field", "site-a", "2027-01-02")];
    expect(hqBrief(db, "2027-01-02", false).body).toContain("12/31~1/1 보고 없는 현장 1곳(A현장)");
    expect(hqBrief(db, "2027-01-04", false).body).toContain("주말(1/2·1/3) 보고 없는 현장 1곳(A현장)");
  });
  it("어떤 날이든 쉬는 날에 지나간 날을 빠뜨리거나 두 번 보지 않는다 (2027년 전체)", () => {
    const seen: string[] = [];
    for (let t = Date.UTC(2027, 0, 1); t <= Date.UTC(2027, 11, 31); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (!briefRestDay(d)) seen.push(...briefLookback(d));
    }
    expect(new Set(seen).size).toBe(seen.length);
    for (let i = 1; i < seen.length; i++) expect(Date.parse(seen[i]) - Date.parse(seen[i - 1]), seen[i]).toBe(86_400_000);
  });
});

describe("해가 다른 날짜에는 연도를 붙인다", () => {
  it("fmtMd · fmtDateTimeShort", () => {
    expect(fmtMd("2026-11-05", "2026-12-31")).toBe("11/5");
    expect(fmtMd("2026-11-05", "2027-01-04")).toBe("2026.11.5");
    expect(fmtMd("2027-01-05", "2026-12")).toBe("2027.1.5"); // 달(마감 문서) 기준
    expect(fmtDateTimeShort("2026-12-31T15:30:00Z", "2027-01-04")).toBe(fmtDateTimeShort("2026-12-31T15:30:00Z", "2027-06-01")); // 한국 시간으로는 1월 1일
    expect(fmtDateTimeShort("2026-12-31T14:30:00Z", "2027-01-04")).toMatch(/^2026\.12\.31 /);
  });
  it("변경공사: 작년에 청구한 건은 연도까지", () => {
    const db = createSeed(JAN4);
    const c = { ...db.changeOrders[0], status: "submitted" as const, requestedAt: "2025-11-15T00:00:00Z", submittedAt: "2025-11-15T00:00:00Z" };
    expect(coStageText(c, "2027-01-04")).toBe("발주처 청구 415일째 (2025.11.15)");
    expect(coStageText({ ...c, submittedAt: "2027-01-02T00:00:00Z" }, "2027-01-04")).toBe("발주처 청구 2일째 (1/2)");
  });
  it("월 마감 글은 그 달 기준이라 언제 열어도 같다 (12월 마감을 12월·1월에 열어도 같은 날짜 글)", () => {
    const db = createSeed(new Date("2026-12-30T01:00:00Z"));
    db.changeOrders = [{ ...db.changeOrders[0], status: "submitted", requestedAt: "2025-10-08T00:00:00Z" }];
    const text = (today: string) => monthClose(db, "2026-12", today).items.find((i) => i.kind === "change")!.text;
    expect(text("2027-01-05")).toContain("2025.10.8 요청");
    expect(text("2027-01-05")).toBe(text("2026-12-31"));
  });
});
