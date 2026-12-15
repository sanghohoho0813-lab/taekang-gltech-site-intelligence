/**
 * 시연용 노무비 명세서 (D-98 · DEMO) — 가상 인물로 세무사 프로그램과 같은 모양(2행)의 명세서를 만든다.
 * 현장소장 작업 인원(직영) 알림이 있으면 그 인원에 맞추고(날짜 대조 시연을 위해 하루는 1명 더, 하루는 빠뜨림), 없으면 평일 위주로 만든다.
 * 실제 사람·실제 금액과 무관하다.
 */
import type { DemoDB } from "./types";
import { buildSamplePayrollXml, daysInMonth, SAMPLE_NAMES, weekdayOf, type SampleSheet, type SampleWorker } from "./payroll";
import { activeStatement, enteredLabor, statementMonthBounds } from "./payrollApply";
import { previousMonth } from "./monthClose";

const JOBS = ["용접공", "철공", "보통인부", "", "형틀목공", "도장공", "", "비계공"];
const RATE: Record<string, number> = { 용접공: 260_000, 철공: 240_000, 보통인부: 170_000, 형틀목공: 250_000, 도장공: 230_000, 비계공: 250_000, "": 200_000 };

const pad = (n: number) => String(n).padStart(2, "0");

export function demoSampleSheets(db: DemoDB, month: string): SampleSheet[] {
  const { from, to } = statementMonthBounds(month);
  const n = daysInMonth(month);
  const sites = db.sites.filter((s) => s.startDate <= to && (s.status === "active" || (db.crewChecks ?? []).some((c) => c.siteId === s.id && c.workDate >= from && c.workDate <= to))).slice(0, 4);
  let nameIdx = 0;
  const nextName = () => {
    const name = SAMPLE_NAMES[nameIdx] ?? `가상${nameIdx + 1}`;
    nameIdx++;
    return name;
  };
  const sheets: SampleSheet[] = [];
  const directSites = new Set<number>();
  sites.forEach((site, si) => {
    const direct = (db.crewChecks ?? []).filter((c) => c.siteId === site.id && c.kind === "direct" && c.workDate >= from && c.workDate <= to);
    const head = (d: number) => {
      const date = `${month}-${pad(d)}`;
      if (direct.length) return direct.filter((c) => c.workDate === date).reduce((a, c) => a + c.headcount, 0);
      const w = weekdayOf(month, d);
      if (w === 0) return si === 0 && d > 20 ? 2 : 0;
      return Math.max(1, 3 + si - (w === 6 ? 1 : 0) - (d % 5 === 0 ? 1 : 0));
    };
    // 이미 들어와 있는 노무비보다 조금 많게 (실제로 흔한 모양: 현장 보고·공무 입력에서 빠진 날이 있음)
    const target = Math.round(enteredLabor(db, site.id, month).before * (1.06 + 0.05 * si));
    const workdays = Array.from({ length: n }, (_, i) => weekdayOf(month, i + 1)).filter((w) => w !== 0).length;
    const baseHead = target > 0 && !direct.length ? Math.min(8, Math.max(2, Math.round(target / (240_000 * workdays)))) : 3 + si;
    const head2 = (d: number) => (direct.length ? head(d) : weekdayOf(month, d) === 0 ? (si === 0 && d > 20 ? 2 : 0) : Math.max(1, baseHead - (weekdayOf(month, d) === 6 ? 1 : 0) - (d % 5 === 0 ? 1 : 0)));
    const heads = Array.from({ length: n }, (_, i) => head2(i + 1));
    if (direct.length) directSites.add(si);
    // 날짜 대조 시연 — 알림이 있으면 하루는 1명 더, 하루는 지급 없음
    if (direct.length) {
      const worked = heads.map((h, i) => (h > 0 ? i : -1)).filter((i) => i >= 0);
      if (worked.length > 2) {
        heads[worked[1]] += 1;
        heads[worked[worked.length - 1]] = 0;
      }
    }
    const pool = Math.max(1, ...heads) + 1;
    const workers: SampleWorker[] = Array.from({ length: pool }, (_, k) => {
      const job = JOBS[(k + si) % JOBS.length];
      return { name: nextName(), job, birth: `${70 + ((k * 3 + si) % 25)}0${1 + (k % 9)}1${k % 2}-${k % 2 ? 2 : 1}`, rate: RATE[job] + (k % 3) * 10_000, days: {} };
    });
    heads.forEach((h, i) => {
      const d = i + 1;
      for (let k = 0; k < h; k++) workers[(k + d) % pool].days[d] = 1;
    });
    // 반 공수 하루
    const half = workers.find((w) => Object.keys(w.days).length > 3);
    if (half) half.days[Number(Object.keys(half.days)[2])] = 0.5;
    // 지급액이 목표 근처가 되도록 단가를 맞춘다 (직종 간 차이는 그대로 · 1만 원 단위)
    if (target > 0) {
      const weighted = workers.reduce((a, w) => a + Object.values(w.days).reduce((x, y) => x + y, 0) * w.rate, 0);
      const k = weighted > 0 ? target / weighted : 1;
      for (const w of workers) w.rate = Math.min(400_000, Math.max(150_000, Math.round((w.rate * k) / 10_000) * 10_000));
    }
    sheets.push({ code: `0010${si + 1}`, client: site.clientName.replace(/[/_]/g, " "), name: site.name.replace(/[/_]/g, " "), workers: workers.filter((w) => Object.keys(w.days).length > 0) });
  });
  // 두 현장에서 일한 사람 — 첫 현장에서 일하지 않은 날만 둘째 현장에 (같은 단가)
  //   직영 작업 인원 알림이 있는 현장은 피한다 (날짜 대조 시연이 ‘1명 더·하루 빠짐’ 두 가지만 보이게)
  const second = sheets.findIndex((sh, i) => i > 0 && !directSites.has(i));
  if (sheets.length >= 2 && sheets[0].workers.length) {
    const to2 = sheets[second > 0 ? second : 1];
    const p = sheets[0].workers[sheets[0].workers.length - 1];
    const off: Record<number, number> = {};
    for (let d = 1; d <= n && Object.keys(off).length < 4; d++) if (!p.days[d] && weekdayOf(month, d) !== 0) off[d] = 1;
    if (to2.workers.length) to2.workers.push({ ...p, days: off });
  }
  // 본사 일용직 1명
  sheets.push({ code: "00001", client: "", name: "본사", workers: [{ name: nextName(), job: "", birth: "650303-2", rate: 200_000, days: { 3: 1, 4: 1 } }] });
  return sheets;
}

/** 시연용 명세서 파일 내용 (엑셀 2003 XML) */
export function demoSampleXml(db: DemoDB, month: string): string {
  return buildSamplePayrollXml({ month, company: db.company.name, sheets: demoSampleSheets(db, month), withTotal: true });
}

/** 시연 명세서를 만들 달 — 지난 달부터 거꾸로, 아직 명세서가 없는 달 (6개월 안) */
export function nextSampleMonth(db: DemoDB, today: string): string {
  let m = previousMonth(today);
  for (let i = 0; i < 6; i++) {
    if (!activeStatement(db, m)) return m;
    m = previousMonth(`${m}-15`);
  }
  return previousMonth(today);
}
