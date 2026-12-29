"use client";

import Link from "next/link";
import { Suspense, useMemo, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Printer, ArrowRight } from "lucide-react";
import { useMe, useFinancials, usePortfolio, useSignals, userLabel } from "@/lib/data/hooks";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Badge, Button, Card, CardHeader, EmptyState, Notice, PageSkeleton, SeverityBadge, cx } from "@/components/ui/primitives";
import { Delta, MethodChip } from "@/components/domain/Widgets";
import { Clock } from "@/components/shell/Clock";
import { entryEacImpact, simulateApprovedClaims } from "@/lib/domain/calc";
import { ACTION_STATUS_LABEL, CATEGORY_LABEL, CO_STATUS_LABEL, IMPACT_LABEL, REASON_LABEL, RULE_LABEL } from "@/lib/domain/labels";
import { fmtDate, fmtDateTime, fmtEok, fmtMan, fmtPct, fmtPp } from "@/lib/domain/format";
import { receivableAging } from "@/lib/domain/risk";
import { monthOptions, profitEvents } from "@/lib/domain/monthClose";
import { MonthlyReport } from "@/components/admin/MonthlyReport";
import { YearReport } from "@/components/admin/YearReport";
import { ReportPicker } from "@/components/admin/ReportPicker";
import { yearOptions } from "@/lib/domain/yearReport";
import { todayIso } from "@/lib/domain/format";
import { IS_LIVE, BASE_LABEL } from "@/lib/mode";

export default function ReportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReportInner />
    </Suspense>
  );
}

function ReportInner() {
  const { db, userId } = useMe();
  // 달별 보기 (D-83) — ?month=YYYY-MM 이면 그 달 한 장, 아니면 지금까지 누계.
  // 주소를 그대로 따른다 — 뒤로 가기·월 마감의 ‘대표 보고서로’ 링크가 바로 맞는 달을 연다 (D-83 점검)
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("month") ?? "";
  const qYear = params.get("year") ?? "";
  const [picked, setPicked] = useState(false);
  /** "" = 누계 · "2026" = 한 해 (D-107) · "2026-11" = 한 달 */
  const pick = (v: string) => {
    setPicked(true);
    router.push(!v ? "/report" : /^\d{4}$/.test(v) ? `/report?year=${v}` : `/report?month=${v}`, { scroll: false });
  };
  const fin = useFinancials(db);
  const total = usePortfolio(db);
  const signals = useSignals(db);

  const base = useMemo(() => {
    if (!db) return null;
    const b = Object.values(db.baseline);
    const profit = b.reduce((s, x) => s + x.expectedProfit, 0);
    const adj = b.reduce((s, x) => s + x.adjustedContract, 0);
    return { profit, adj, margin: adj ? (profit / adj) * 100 : 0 };
  }, [db]);

  if (!db || !total || !base) return <PageSkeleton />;
  const today = todayIso();
  const months = monthOptions(db, today);
  // 고를 수 있는 달만 — 잘못된 주소(2026-13·앱 쓰기 훨씬 전·미래 달)는 알리고 누계를 보여 준다
  const month = months.includes(q) ? q : "";
  const years = yearOptions(db, today);
  const year = !month && years.includes(Number(qYear)) ? Number(qYear) : 0;
  const badPick = !month && !year ? q || qYear : "";
  if (month) return <MonthlyReport db={db} month={month} months={months} years={years} today={today} onPick={pick} focusSelect={picked} />;
  if (year) return <YearReport db={db} year={year} years={years} months={months} today={today} onPick={pick} focusSelect={picked} userId={userId} />;

  const sessionEntries = db.costEntries.filter((e) => e.source !== "SEED").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sessionReports = db.reports.filter((r) => !r.id.startsWith("rpt-seed") && !r.importBatchId && r.status !== "voided").slice(0, 10);
  const doneActions = db.actions.filter((a) => a.status === "done");
  const openActions = db.actions.filter((a) => ["recommended", "assigned", "in_progress", "on_hold"].includes(a.status));
  const unhandled = signals.filter((s) => !db.actions.some((a) => a.signalKey === s.key && a.status !== "dismissed"));

  // 핵심 요약 — 데이터에서 자동 생성 (사람이 지어낸 문장 아님)
  const bullets: { tone: "err" | "ok" | "warn" | "info"; text: string }[] = [];
  for (const s of db.sites) {
    const f = fin[s.id];
    const b = db.baseline[s.id];
    if (b && Math.abs(f.marginPct - b.marginPct) >= 0.05) {
      // 이유는 월 마감과 같은 ‘이익을 바꾼 일’로 — 추가 원가만 적어 변경공사·재추정·원가 마감이 빠지던 문제 (D-79 대표 점검)
      const since = s.baselineAt ? todayIso(new Date(s.baselineAt)) : "0000-01-01"; // 한국 날짜 (자정~9시 기준선이 전날로 잡히지 않게 · D-103)
      const groups = new Map<string, number>();
      for (const e of profitEvents(db, s.id, since, "9999-12-31")) {
        const k = e.text.split(" — ")[0];
        groups.set(k, (groups.get(k) ?? 0) + e.amount);
      }
      const why = [...groups].filter(([, v]) => v !== 0).map(([k, v]) => `${k} ${v > 0 ? "+" : "−"}${fmtMan(Math.abs(v))}`).join(" · ");
      bullets.push({
        tone: f.marginPct < b.marginPct ? "err" : "ok",
        text: `${s.shortName} 예상이익률 ${fmtPct(b.marginPct)} → ${fmtPct(f.marginPct)} (${fmtPp(f.marginPct - b.marginPct)}), 예상이익 ${fmtEok(b.expectedProfit)} → ${fmtEok(f.expectedProfit)}${why ? ` — ${why}` : ""}`,
      });
    }
  }
  for (const a of doneActions) {
    const s = db.sites.find((x) => x.id === a.siteId);
    bullets.push({ tone: "ok", text: `${s?.shortName} ‘${a.title}’ 완료${a.claimAmount ? ` — 변경공사 청구 검토 ${fmtMan(a.claimAmount)} 등록 (발주처 승인 전, 이익 미반영)` : ""}` });
  }
  for (const a of openActions.slice(0, 3)) {
    const s = db.sites.find((x) => x.id === a.siteId);
    bullets.push({ tone: "warn", text: `${s?.shortName} ‘${a.title}’ ${ACTION_STATUS_LABEL[a.status]} — 담당 ${userLabel(db, a.assigneeUserId)}` });
  }
  if (unhandled.length) bullets.push({ tone: "info", text: `조치가 없는 위험 신호 ${unhandled.length}건 — ${unhandled.slice(0, 2).map((s) => s.title).join(" / ")}${unhandled.length > 2 ? ` 외 ${unhandled.length - 2}건` : ""}` });
  if (!bullets.length) bullets.push({ tone: "info", text: IS_LIVE ? "현장 등록 시점 이후 손익 변화가 없습니다. 현장 보고로 원가가 입력되면 이 보고서가 자동으로 바뀝니다." : "기준(데모 초기) 이후 손익 변화가 없습니다. 모바일 현장보고로 원가를 입력하면 이 보고서가 자동으로 갱신됩니다." });

  return (
    <PageBody className="print-full">
      <PageHeader
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            생성 시각 <Clock />
          </span>
        }
        title="대표 보고서 · 현장 수익 현황"
        desc={IS_LIVE ? "모든 수치는 저장된 원가·계약·기성 데이터에서 자동 계산됩니다. 기준 = 각 현장 등록 시점." : "모든 수치는 저장된 원가·계약·기성 데이터에서 자동 계산됩니다. 기준 = 데모 초기 상태 (가상 시연 데이터 · 실제 실적 아님)."}
        right={
          <div className="no-print flex flex-wrap items-center gap-2">
            <ReportPicker value="" years={years} months={months} today={today} onPick={pick} focus={picked} />
            <Button icon={<Printer size={17} />} onClick={() => window.print()}>
              인쇄·PDF
            </Button>
          </div>
        }
      />

      {badPick && (
        <div data-testid="report-bad-month">
          <Notice tone="warn" title={`‘${badPick}’은 볼 수 없습니다`}>
            고를 수 있는 달·해는 첫 현장 착공 때부터 지금까지입니다. 지금은 누계를 보여 드립니다 — 오른쪽 위 ‘보기’에서 고르세요.
          </Notice>
        </div>
      )}

      <Card className="print-card" data-tour="report-summary" data-testid="report-summary">
        <CardHeader title="1. 요약" sub={`기준(${BASE_LABEL}) 대비 현재`} right={<MethodChip />} />
        <div className="grid grid-cols-2 gap-3 px-5 @min-[900px]:grid-cols-4">
          <Tile label="예상이익 합계" before={fmtEok(base.profit)} after={fmtEok(total.expectedProfit)} delta={<Delta value={total.expectedProfit - base.profit} format={(v) => fmtMan(v)} />} />
          <Tile label="평균 예상이익률" before={fmtPct(base.margin)} after={fmtPct(total.marginPct)} delta={<span className={cx("font-bold num", total.marginPct < base.margin - 0.05 ? "text-err" : "text-ink-3")}>{Math.abs(total.marginPct - base.margin) < 0.05 ? "변동 없음" : fmtPp(total.marginPct - base.margin)}</span>} />
          <Tile label="위험 신호" after={`${signals.length}건`} delta={<span className="text-ink-3">경고 {signals.filter((s) => s.severity === "high").length} · 주의 {signals.filter((s) => s.severity === "medium").length} · 확인 {signals.filter((s) => s.severity === "low").length}</span>} />
          <Tile label="조치 · 성과 기록" after={doneActions.length + openActions.length ? `${doneActions.length}/${doneActions.length + openActions.length} 완료` : "아직 조치 없음"} delta={<span className="text-ink-3">성과 기록 {db.proofEvents.length}건 (확인 {db.proofEvents.filter((p) => p.status === "confirmed").length})</span>} />
        </div>
        <ul className="space-y-1.5 px-5 py-4" data-testid="report-bullets">
          {bullets.map((b, i) => (
            <li key={i} className={cx("flex gap-2 rounded-lg px-3 py-2 text-[0.86rem]", { err: "bg-err-bg", ok: "bg-ok-bg", warn: "bg-warn-bg", info: "bg-info-bg" }[b.tone])}>
              <span aria-hidden>•</span>
              <span className="text-ink">{b.text}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="print-card @container">
        <CardHeader title="2. 현장별 변경 전후 손익" sub={`시작 = ${BASE_LABEL} · 단위 억 원 · 부가세 별도 · 승인 전 변경공사는 이익 미반영`} />
        {/* 휴대폰: 현장마다 카드 (7칸 표는 이익·미수가 화면 밖으로 밀려 안 보였다 · D-66) */}
        <ul className="grid grid-cols-1 divide-y divide-line border-t border-line @min-[40rem]:grid-cols-2 @min-[40rem]:divide-y-0 @min-[40rem]:gap-px @min-[40rem]:bg-line @min-[50rem]:hidden print:hidden" data-testid="report-compare-cards">
          {db.sites.map((s) => {
            const f = fin[s.id];
            const b = db.baseline[s.id];
            const sim = simulateApprovedClaims(f);
            const changed = b && b.eac !== f.eac;
            const row = (k: string, v: ReactNode) => (
              <div className="flex items-baseline justify-between gap-3">
                <dt className="shrink-0 text-[0.78rem] text-ink-3">{k}</dt>
                <dd className="num text-right text-[0.86rem]">{v}</dd>
              </div>
            );
            return (
              <li key={s.id} className={cx("space-y-1.5 bg-surface px-5 py-3.5", changed && "bg-err-bg/40")}>
                <div className="flex items-baseline justify-between gap-2">
                  <Link href={`/sites/${s.id}`} className="min-w-0 font-bold [overflow-wrap:anywhere] hover:text-theme-ink hover:underline">
                    {s.shortName}
                  </Link>
                  <span className="num shrink-0 text-[0.8rem] text-ink-3">계약 {fmtEok(f.adjustedContract, { unit: false, fixed: true })}</span>
                </div>
                <dl className="space-y-1">
                  {row("예상 총원가", <>{fmtEok(b.eac, { unit: false, fixed: true })} → <b>{fmtEok(f.eac, { unit: false, fixed: true })}</b></>)}
                  {row("예상이익", <>{fmtEok(b.expectedProfit, { unit: false, fixed: true })} → <b className={cx(f.expectedProfit < b.expectedProfit && "text-err")}>{fmtEok(f.expectedProfit, { unit: false, fixed: true })}</b></>)}
                  {row("이익률 (시작 → 현재)", <>{fmtPct(b.marginPct)} → <b className={cx(f.marginPct < b.marginPct - 0.05 && "text-err")}>{fmtPct(f.marginPct)}</b></>)}
                  {row("계약 계획 이익률", <span className="text-ink-2">{fmtPct(f.plannedMarginPct)}</span>)}
                  {f.pendingChangeAmount > 0 && row("승인 대기 변경", <>{fmtEok(f.pendingChangeAmount, { unit: false, fixed: true })} <span className="text-[0.72rem] text-ink-3">(승인 시 {fmtPct(sim.marginPct)})</span></>)}
                  {row("미수금", fmtEok(f.outstanding, { unit: false, fixed: true }))}
                </dl>
              </li>
            );
          })}
        </ul>
        <div tabIndex={0} role="region" aria-label="현장별 변경 전후 손익 표 (가로 스크롤)" className="hidden overflow-x-auto scroll-thin @min-[50rem]:block print:block">
          <table className="w-full min-w-[50rem] text-[0.84rem]" data-testid="report-compare">
            <thead>
              <tr className="border-y border-line bg-surface-2 text-left text-[0.74rem] font-semibold text-ink-3">
                <th className="px-5 py-2.5">현장</th>
                <th className="px-3 py-2.5 text-right" title="승인된 변경계약 포함">계약금액</th>
                <th className="px-3 py-2.5 text-right">예상 총원가 (시작 → 현재)</th>
                <th className="px-3 py-2.5 text-right">예상이익 (시작 → 현재)</th>
                <th className="px-3 py-2.5 text-right" title="아래 작은 글씨 = 계약 때 실행예산으로 잡은 이익률 (대시보드 ‘계약 계획’과 같은 값)">이익률 (시작 → 현재)</th>
                <th className="px-3 py-2.5 text-right">승인 대기 변경</th>
                <th className="px-5 py-2.5 text-right">미수금</th>
              </tr>
            </thead>
            <tbody>
              {db.sites.map((s) => {
                const f = fin[s.id];
                const b = db.baseline[s.id];
                const sim = simulateApprovedClaims(f);
                const changed = b && b.eac !== f.eac;
                return (
                  <tr key={s.id} className={cx("border-b border-line", changed && "bg-err-bg/40")}>
                    <td className="px-5 py-2.5 font-bold">
                      <Link href={`/sites/${s.id}`} className="hover:text-theme-ink hover:underline">
                        {s.shortName}
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-right num">{fmtEok(f.adjustedContract, { unit: false, fixed: true })}</td>
                    <td className="px-3 py-2.5 text-right num">
                      {fmtEok(b.eac, { unit: false, fixed: true })} → <b>{fmtEok(f.eac, { unit: false, fixed: true })}</b>
                    </td>
                    <td className="px-3 py-2.5 text-right num">
                      {fmtEok(b.expectedProfit, { unit: false, fixed: true })} → <b className={cx(f.expectedProfit < b.expectedProfit && "text-err")}>{fmtEok(f.expectedProfit, { unit: false, fixed: true })}</b>
                    </td>
                    <td className="px-3 py-2.5 text-right num">
                      {fmtPct(b.marginPct)} → <b className={cx(f.marginPct < b.marginPct - 0.05 && "text-err")}>{fmtPct(f.marginPct)}</b>
                      <span className="block text-[0.72rem] text-ink-3" data-testid="report-plan-margin">계약 계획 {fmtPct(f.plannedMarginPct)}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right num">
                      {f.pendingChangeAmount ? (
                        <>
                          {fmtEok(f.pendingChangeAmount, { unit: false, fixed: true })}
                          <span className="block text-[0.7rem] text-ink-3">승인 시 {fmtPct(sim.marginPct)} (시뮬레이션)</span>
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-right num">{fmtEok(f.outstanding, { unit: false, fixed: true })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 @min-[1000px]:grid-cols-2">
        <Card className="print-card">
          <CardHeader title="3. 관련 현장보고 · 원가 이벤트" sub={`${BASE_LABEL} 이후 입력분`} />
          {sessionEntries.length === 0 && sessionReports.length === 0 ? (
            <EmptyState title="입력된 현장보고가 없습니다." action={<Link href="/orders?tab=reports" className="no-print"><Button size="sm" icon={<ArrowRight size={15} />}>현장 보고 확인</Button></Link>} />
          ) : (
            <ul className="divide-y divide-line px-5 pb-3" data-testid="report-entries">
              {sessionEntries.map((e) => {
                const s = db.sites.find((x) => x.id === e.siteId);
                const report = db.reports.find((r) => r.id === e.reportId);
                const impact = entryEacImpact(db, e);
                return (
                  <li key={e.id} className={cx("py-2.5 text-[0.84rem]", (e.status === "voided" || e.status === "rejected") && "opacity-55")}>
                    <p className="flex flex-wrap items-center gap-1.5">
                      <b>{s?.shortName}</b> {CATEGORY_LABEL[e.category]} <b className="num">{fmtMan(e.amount)}</b>
                      <Badge tone={e.forecastImpact === "additional" ? "err" : "neutral"}>{IMPACT_LABEL[e.forecastImpact]}</Badge>
                      {/* 반려·확인 대기도 상태를 붙인다 — 일반 집행처럼 보이던 문제 (D-78 첫 달 리허설) · ‘변동 없음’은 빨간색이 아니게 */}
                      {e.status === "voided" ? (
                        <Badge>무효</Badge>
                      ) : e.status === "rejected" ? (
                        <Badge>공무 반려 · 손익 미반영</Badge>
                      ) : e.status === "pending" ? (
                        <Badge tone="warn">공무 확인 대기 · 손익 미반영</Badge>
                      ) : impact ? (
                        <span className="text-[0.74rem] font-bold text-err num">예상 총원가 +{fmtMan(impact)}</span>
                      ) : (
                        <span className="text-[0.74rem] text-ink-3">예상 총원가 변동 없음</span>
                      )}
                    </p>
                    <p className="text-[0.75rem] text-ink-3">
                      {/* 엑셀로 옮긴 지난 원가는 가져온 시각이 아니라 발생일로 (D-77 리허설) */}
                      {e.importBatchId ? `${fmtDate(e.date)} 발생 · 자료 이관` : fmtDateTime(e.createdAt)} · {REASON_LABEL[e.reason]} · {userLabel(db, e.createdBy)}
                    </p>
                    {report?.workDone && <p className="mt-0.5 line-clamp-2 text-[0.78rem] text-ink-2">현장보고: {report.workDone}</p>}
                  </li>
                );
              })}
              {sessionReports
                .filter((r) => r.costEntryIds.length === 0)
                .map((r) => (
                  <li key={r.id} className="py-2.5 text-[0.82rem]">
                    <b>{db.sites.find((x) => x.id === r.siteId)?.shortName}</b> 현장보고 (원가 없음) · <span className="text-ink-3">{fmtDateTime(r.createdAt)}</span>
                    <p className="line-clamp-1 text-ink-2">{r.workDone}</p>
                  </li>
                ))}
            </ul>
          )}
        </Card>

        <Card className="print-card">
          <CardHeader title="4. 위험 분석" sub="규칙 기반 진단 — 실제 AI 모델 아님" />
          {signals.length === 0 ? (
            <EmptyState title="위험 신호 없음" />
          ) : (
            <ul className="divide-y divide-line px-5 pb-3">
              {signals.map((s) => (
                <li key={s.key} className="py-2.5 text-[0.84rem]">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <SeverityBadge severity={s.severity} /> <b>{s.title}</b>
                  </p>
                  <p className="text-[0.75rem] text-ink-3">
                    {RULE_LABEL[s.rule]} · 기준: {s.threshold} · 권장: {s.recommendation.actionTitle}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="print-card @container">
        <CardHeader title="5. 조치 상태 · 조치 성과 기록" sub="위험 감지 → 판단 → 사람 승인 → 조치 → 결과 → 지표 전·후" right={<Link href="/evidence" className="no-print"><Button size="sm">실증 기록 전체</Button></Link>} />
        {db.actions.length === 0 ? (
          <EmptyState title="조치가 없습니다." />
        ) : (
          <>
          <ul className="divide-y divide-line border-t border-line @min-[48rem]:hidden print:hidden" data-testid="report-actions-cards">
            {db.actions.map((a) => {
              const p = db.proofEvents.find((x) => x.proof_event_id === a.proofEventId);
              return (
                <li key={a.id} className="space-y-1 px-5 py-3.5 text-[0.84rem]">
                  <div className="flex items-start justify-between gap-2">
                    <b className="min-w-0 [overflow-wrap:anywhere]">{a.title}</b>
                    <Badge tone={a.status === "done" ? "ok" : "theme"}>{ACTION_STATUS_LABEL[a.status]}</Badge>
                  </div>
                  <p className="text-[0.78rem] text-ink-3">
                    {db.sites.find((s) => s.id === a.siteId)?.shortName} · 담당 {userLabel(db, a.assigneeUserId)}
                  </p>
                  {a.result && <p className="text-ink-2">결과: {a.result}</p>}
                  {p && (
                    <p className="text-[0.78rem] text-ink-3">
                      <Badge tone={p.status === "confirmed" ? "ok" : "warn"}>{p.status === "confirmed" ? "결과 확인" : "확인 대기"}</Badge>{" "}
                      <span className="num">
                        {p.kpi_before["청구 검토·승인대기 변경공사"] !== p.kpi_after["청구 검토·승인대기 변경공사"]
                          ? `청구 검토 ${String(p.kpi_before["청구 검토·승인대기 변경공사"])} → ${String(p.kpi_after["청구 검토·승인대기 변경공사"])} (승인 전 · 이익 미반영)`
                          : `이익률 ${String(p.kpi_before["예상이익률"])} → ${String(p.kpi_after["예상이익률"])}`}
                      </span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          <div tabIndex={0} role="region" aria-label="조치 상태 표 (가로 스크롤)" className="hidden overflow-x-auto scroll-thin @min-[48rem]:block print:block">
            <table className="w-full min-w-[48rem] text-[0.83rem]" data-testid="report-actions">
              <thead>
                <tr className="border-y border-line bg-surface-2 text-left text-[0.74rem] font-semibold text-ink-3">
                  <th className="px-5 py-2.5">조치</th>
                  <th className="px-3 py-2.5">현장</th>
                  <th className="px-3 py-2.5">담당</th>
                  <th className="px-3 py-2.5">상태</th>
                  <th className="px-3 py-2.5">결과</th>
                  <th className="px-5 py-2.5">성과 기록</th>
                </tr>
              </thead>
              <tbody>
                {db.actions.map((a) => {
                  const p = db.proofEvents.find((x) => x.proof_event_id === a.proofEventId);
                  return (
                    <tr key={a.id} className="border-b border-line align-top">
                      <td className="px-5 py-2.5 font-semibold">{a.title}</td>
                      <td className="px-3 py-2.5">{db.sites.find((s) => s.id === a.siteId)?.shortName}</td>
                      <td className="px-3 py-2.5">{userLabel(db, a.assigneeUserId)}</td>
                      <td className="px-3 py-2.5">
                        <Badge tone={a.status === "done" ? "ok" : "theme"}>{ACTION_STATUS_LABEL[a.status]}</Badge>
                      </td>
                      <td className="px-3 py-2.5 text-ink-2">{a.result ?? "—"}</td>
                      <td className="px-5 py-2.5 text-[0.76rem]">
                        {p ? (
                          <>
                            <Badge tone={p.status === "confirmed" ? "ok" : "warn"}>{p.status === "confirmed" ? "결과 확인" : "확인 대기"}</Badge>
                            <span className="mt-1 block num text-ink-3">
                              {p.kpi_before["청구 검토·승인대기 변경공사"] !== p.kpi_after["청구 검토·승인대기 변경공사"]
                                ? `청구 검토 ${String(p.kpi_before["청구 검토·승인대기 변경공사"])} → ${String(p.kpi_after["청구 검토·승인대기 변경공사"])} (승인 전 · 이익 미반영)`
                                : `이익률 ${String(p.kpi_before["예상이익률"])} → ${String(p.kpi_after["예상이익률"])}`}
                            </span>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-5 @min-[1000px]:grid-cols-2">
        <Card className="print-card">
          <CardHeader title="6. 미수 · 변경공사" />
          <ul className="divide-y divide-line px-5 pb-3 text-[0.84rem]">
            {db.sites.map((s) => {
              const aging = receivableAging(db, s.id);
              const cos = db.changeOrders.filter((c) => c.siteId === s.id);
              return (
                <li key={s.id} className="py-2.5">
                  <p>
                    <b>{s.shortName}</b> 미수 <b className="num">{fmtEok(fin[s.id].outstanding)}</b>
                    {aging.map((a) => (
                      <span key={a.billingId} className={cx("ml-1.5 text-[0.75rem] num", a.ageDays > db.thresholds.receivableDays ? "font-bold text-err" : "text-ink-3")}>
                        ({a.round}차 {fmtMan(a.unpaid)} · {a.ageDays}일)
                      </span>
                    ))}
                  </p>
                  {cos.map((c) => (
                    <p key={c.id} className="text-[0.76rem] text-ink-3">
                      변경공사 「{c.title}」 {c.status === "approved" ? fmtMan(c.approvedAmount ?? c.amount) : fmtMan(c.amount)} · {CO_STATUS_LABEL[c.status]} · {fmtDate(c.status === "approved" || c.status === "rejected" ? (c.decidedAt ?? c.requestedAt) : c.requestedAt)}
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        </Card>
        <Card className="print-card">
          <CardHeader title="7. 다음 권장 조치 (규칙 기반)" />
          {unhandled.length === 0 ? (
            <EmptyState title={signals.length === 0 ? "감지된 위험 신호가 없습니다." : "모든 위험 신호에 조치가 배정되었습니다."} />
          ) : (
            <ul className="space-y-2 px-5 pb-4">
              {unhandled.map((s) => (
                <li key={s.key} className="rounded-lg bg-surface-2 px-3 py-2 text-[0.84rem]">
                  <b>{s.recommendation.actionTitle}</b> <span className="text-ink-3">— {s.title}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Notice tone="warn" title="보고서 해석 주의">
        {IS_LIVE
          ? "본 보고서는 입력된 원가·계약·기성 데이터의 규칙 기반 계산 결과이며 AI 모델 예측이 아닙니다. 현장 입력이 늦거나 빠지면 숫자도 늦게 바뀝니다."
          : "본 보고서는 DEMO(가상 시연 데이터)와 규칙 기반 계산 결과이며, AI 모델 예측이나 실증 성과가 아닙니다. 실제 개선 효과는 운영을 시작할 때의 기준값을 잡고 12주 동안 비교해야 알 수 있습니다."}
      </Notice>
    </PageBody>
  );
}

function Tile({ label, before, after, delta }: { label: string; before?: string; after: string; delta?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2 p-3">
      <p className="text-[0.75rem] font-semibold text-ink-3">{label}</p>
      {before && <p className="num text-[0.78rem] text-ink-3">기준 {before}</p>}
      <p className="text-[1.35rem] font-extrabold leading-tight num">{after}</p>
      {delta && <p className="mt-0.5 text-[0.76rem]">{delta}</p>}
    </div>
  );
}
