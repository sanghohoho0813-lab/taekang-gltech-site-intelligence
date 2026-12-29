"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Building2, CircleDollarSign, TrendingUp, Receipt, ShieldAlert, ChevronRight, ClipboardPen, ArrowRight, ChartNoAxesColumn } from "lucide-react";
import { useDb, useRole } from "@/lib/data/store";
import { useFinancials, useMe, usePortfolio, useSignals, siteHealth, userLabel } from "@/lib/data/hooks";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Button, Card, CardHeader, CountUp, EmptyState, Fold, PageSkeleton, ProgressBar, SeverityBadge, cx, useOlder } from "@/components/ui/primitives";
import { collectRows, collectSummary } from "@/lib/domain/collections";
import { AiReadyButton, Freshness, HealthPill, MethodChip, ProgressRing, StatCard } from "@/components/domain/Widgets";
import { BillingBars, MarginBars } from "@/components/domain/Charts";
import { fmtEok, fmtMan, fmtPct, fmtPp, fmtRelative, todayIso } from "@/lib/domain/format";
import { CATEGORY_LABEL, RULE_LABEL } from "@/lib/domain/labels";
import { EasyHome } from "@/components/easy/EasyHome";
import { TodayReports } from "@/components/domain/TodayReports";
import { PendingBoard, usePendingItems } from "@/components/domain/PendingBoard";
import { PayrollDashCard } from "@/components/admin/PayrollDashCard";
import { IS_LIVE, BASE_LABEL } from "@/lib/mode";
import { serverStatus } from "@/lib/browser/push";

export default function DashboardPage() {
  const role = useRole();
  if (role === "field") return <EasyHome />;
  return <CeoDashboard />;
}

function CeoDashboard() {
  const db = useDb();
  const role = useRole();
  const fin = useFinancials(db);
  const total = usePortfolio(db);
  const signals = useSignals(db);
  const me = useMe();
  const [tab, setTab] = useState<"all" | "risk" | "ok">("all");

  const baselineProfit = useMemo(() => (db ? Object.values(db.baseline).reduce((s, b) => s + b.expectedProfit, 0) : 0), [db]);
  const baselineAdj = useMemo(() => (db ? Object.values(db.baseline).reduce((s, b) => s + b.adjustedContract, 0) : 0), [db]);

  if (!db || !total) return <PageSkeleton />;
  return <CeoDashboardBody db={db} total={total} fin={fin} signals={signals} me={me} tab={tab} setTab={setTab} baselineProfit={baselineProfit} baselineAdj={baselineAdj} role={role} />;
}

/** 인사 — 이름이 없으면 ‘안녕하세요’만 */
function greetingOf(user: { name: string; title?: string } | undefined) {
  if (!user?.name) return "안녕하세요";
  return `안녕하세요, ${user.name}${user.title ? ` ${user.title}` : ""}님`;
}

/** ‘12월 24일 (목)’ — 한국 날짜 기준 */
function dayLabel(iso: string) {
  const [, m, d] = iso.split("-").map(Number);
  const w = "일월화수목금토"[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  return `${m}월 ${d}일 (${w})`;
}

function CeoDashboardBody({
  db,
  total,
  fin,
  signals,
  me,
  tab,
  setTab,
  baselineProfit,
  baselineAdj,
  role,
}: {
  db: NonNullable<ReturnType<typeof useDb>>;
  total: NonNullable<ReturnType<typeof usePortfolio>>;
  fin: ReturnType<typeof useFinancials>;
  signals: ReturnType<typeof useSignals>;
  me: ReturnType<typeof useMe>;
  tab: "all" | "risk" | "ok";
  setTab: (t: "all" | "risk" | "ok") => void;
  baselineProfit: number;
  baselineAdj: number;
  role: ReturnType<typeof useRole>;
}) {
  // 처리 대기는 한 번만 센다 — 맨 위 숫자와 아래 ‘처리 대기’가 같은 목록 (D-104)
  const pending = usePendingItems(db);
  const todo = pending.reduce((a, b) => a + b.n, 0);

  const high = signals.filter((s) => s.severity === "high").length;
  const medium = signals.filter((s) => s.severity === "medium").length;
  const low = signals.filter((s) => s.severity === "low").length;
  const baseMargin = baselineAdj ? (baselineProfit / baselineAdj) * 100 : 0;

  const sites = db.sites
    .map((s) => ({ s, f: fin[s.id], h: siteHealth(signals, s.id) }))
    .filter(({ h }) => (tab === "all" ? true : tab === "risk" ? h === "high" || h === "medium" : h === "ok" || h === "low"));
  // 휴대폰 목록: 현장이 많으면 앞의 5곳만, 주의·경고 현장은 늘 보인다 (D-105)
  const olderSites = useOlder(sites, { keep: ({ h }) => h === "high" || h === "medium", noun: "곳", testId: "dash-sites-older" });
  // 최근 것부터 (자료를 가져오거나 시연 데이터가 섞여도 순서가 맞게 · D-69 점검 반영)
  const recentReports = db.reports.filter((r) => r.status === "submitted" && !r.importBatchId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4);
  const longReceivable = signals.filter((s) => s.rule === "RECEIVABLE_OVERDUE").length;
  const due = collectSummary(collectRows(db, todayIso()), todayIso());

  return (
    <PageBody>
      {/* 맨 위는 홍보 문구 대신 인사·날짜·오늘 처리할 일 (D-104) — 매일 여는 화면이라 할 일이 먼저 보이게 */}
      <PageHeader
        group={false}
        title={<span data-testid="dash-greeting">{greetingOf(me.user)}</span>}
        sub={
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.92rem] text-ink-2" data-testid="dash-today">
            <span className="font-semibold">{dayLabel(todayIso())}</span>
            <a href="#pending" className={cx("press inline-flex items-center gap-1 rounded-full px-3 py-1 font-bold", todo ? "bg-err-bg text-err" : "bg-ok-bg text-ok")} data-testid="dash-todo">
              {todo ? `오늘 처리할 일 ${todo}건` : "오늘 처리할 일 없음"}
              <ChevronRight size={15} aria-hidden />
            </a>
          </p>
        }
        right={
          <>
            <Link href="/field">
              <Button variant="cta" icon={<ClipboardPen size={18} />}>현장 보고 입력</Button>
            </Link>
          </>
        }
      />
      <Freshness />

      {IS_LIVE && <GettingStarted db={db} role={role} />}

      {/* 할 일이 먼저 (D-105) — 휴대폰에서 두 화면 아래에 있던 것을 맨 위로 */}
      <PendingBoard items={pending} />

      <div className="stagger grid grid-cols-1 gap-3 @min-[1080px]:grid-cols-[minmax(0,1.15fr)_minmax(0,1.6fr)]" data-tour="kpi-strip" data-testid="kpi-strip">
        <ProfitHero
          profit={total.expectedProfit}
          marginPct={total.marginPct}
          diff={total.expectedProfit - baselineProfit}
          rows={db.sites
            .filter((s) => s.status !== "completed" && fin[s.id])
            .map((s) => ({ id: s.id, name: s.shortName, margin: fin[s.id].marginPct, plan: fin[s.id].plannedMarginPct }))}
        />
        <div className="grid grid-cols-2 gap-3 @min-[760px]:grid-cols-4 @min-[1080px]:grid-cols-2">
          <StatCard label="운영 현장" value={`${total.activeCount}곳`} sub={IS_LIVE ? `전체 ${total.siteCount}곳 중 진행 중` : `가상 현장 ${total.siteCount}곳 · 진행 중`} icon={<Building2 size={20} />} href="/sites" />
          <StatCard
            label="총 계약 규모"
            value={<CountUp value={total.adjustedContract} format={(v) => fmtEok(v)} />}
            fit={fmtEok(total.adjustedContract)}
            sub={total.pendingChangeAmount > 0 ? `승인 변경 포함 · 대기 변경공사 ${fmtEok(total.pendingChangeAmount)} 미반영` : "승인 변경 포함 · 부가세 별도"}
            icon={<CircleDollarSign size={20} />}
            group="growth"
            href="/finance"
          />
          <StatCard
            label="미수금"
            value={<CountUp value={total.outstanding} format={(v) => fmtEok(v)} />}
            fit={fmtEok(total.outstanding)}
            sub={
              // 받기로 한 날을 적어 두었으면 이달 들어올 돈부터 (D-126) — 날짜는 사람이 적은 것이고 어림이 아니다
              due.late.n || due.thisMonth.n
                ? [due.thisMonth.n ? `이달 받기로 한 돈 ${fmtEok(due.thisMonth.amount)}` : "", due.late.n ? `약속일 지남 ${fmtEok(due.late.amount)}` : "", longReceivable ? `장기 미수 ${longReceivable}개 현장` : ""].filter(Boolean).join(" · ")
                : `확정 기성 − 수금 · ${longReceivable ? `장기 미수 ${longReceivable}개 현장` : "장기 미수 없음"}`
            }
            icon={<Receipt size={20} />}
            group="growth"
            testId="kpi-outstanding"
            href={due.late.n || due.thisMonth.n ? "/finance#collect" : "/finance"}
          />
          <StatCard label="위험 알림" value={`${signals.length}건`} sub={`규칙 기반 · 경고 ${high} · 주의 ${medium} · 확인 ${low}`} icon={<ShieldAlert size={20} />} group="ax" href="/insights" testId="kpi-risk" />
        </div>
      </div>

      <div className="grid gap-5">
        <Card className="@container">
          <CardHeader
            title="현장별 손익 현황"
            sub={`평균 이익률 ${fmtPct(baseMargin)} → ${fmtPct(total.marginPct)} · 기준 ${BASE_LABEL} · 단위 억 원, 부가세 별도`}
            right={
              <div className="flex gap-1" role="tablist" aria-label="현장 필터">
                {(
                  [
                    ["all", `전체 ${db.sites.length}`],
                    ["risk", "주의·경고"],
                    ["ok", "정상·확인"],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={cx("press rounded-full px-3 py-1 text-[0.78rem] font-bold", tab === k ? "bg-active-soft text-theme-ink ring-1 ring-active/30" : "text-ink-3 hover:bg-surface-3")}
                  >
                    {l}
                  </button>
                ))}
              </div>
            }
          />
          {sites.length === 0 ? (
            db.sites.length === 0 ? <EmptyState title="등록된 현장이 없습니다." desc="운영 관리에서 첫 현장을 등록하면 손익이 계산됩니다." /> : <EmptyState title="해당 조건의 현장이 없습니다." desc="필터를 '전체'로 바꿔보세요." />
          ) : (
            <>
            <ul className="divide-y divide-line border-t border-line @min-[44rem]:hidden" data-testid="site-list-mobile">
              {sites.map(({ s, f, h }, i) => (
                <li key={s.id} className={olderSites.cls(i)}>
                  <Link href={`/sites/${s.id}`} className="row-hover block px-5 py-3.5">
                    <span className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <b className="text-ink">{s.shortName}</b> <span className="text-[0.75rem] text-ink-3">{s.workType}</span>
                      </span>
                      <HealthPill health={h} />
                    </span>
                    <span className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2 text-[0.75rem] text-ink-3">
                      <span>
                        예상 총원가
                        <b className="block text-[0.95rem] text-ink num">
                          <CountUp value={f.eac} format={(v) => fmtEok(v, { unit: false, fixed: true })} />
                        </b>
                      </span>
                      <span>
                        예상이익
                        <b className={cx("block text-[0.95rem] num", f.expectedProfit < 0 ? "text-err" : "text-ink")}>
                          <CountUp value={f.expectedProfit} format={(v) => fmtEok(v, { unit: false, fixed: true })} />
                        </b>
                      </span>
                      <span>
                        이익률
                        <b className={cx("block text-[0.95rem] num", f.marginPct < f.plannedMarginPct - 2.99 ? "text-err" : "text-ink")}>
                          <CountUp value={f.marginPct} format={(v) => fmtPct(v)} />
                        </b>
                      </span>
                      <ProgressRing value={s.progressPct} label={`${s.shortName} 공정률`} size={48} />
                    </span>

                  </Link>
                </li>
              ))}
            </ul>
            {olderSites.button && <div className="border-t border-line pt-3 @min-[44rem]:hidden">{olderSites.button}</div>}
            <div className="hidden overflow-x-auto scroll-thin @min-[44rem]:block">
              <table className="w-full min-w-[44rem] text-[0.86rem]" data-testid="site-table">
                <thead>
                  <tr className="border-y border-line bg-surface-2 text-left text-[0.75rem] font-semibold text-ink-3">
                    <th className="px-5 py-2.5">현장</th>
                    <th className="px-3 py-2.5 text-right" title="승인된 변경계약 포함">계약금액</th>
                    <th className="px-3 py-2.5 text-right">예상 총원가</th>
                    <th className="px-3 py-2.5 text-right">예상이익</th>
                    <th className="whitespace-nowrap px-3 py-2.5 text-right" title="계약 때 실행예산으로 잡은 이익률 → 지금 예상">이익률 (계약 계획 → 현재)</th>
                    <th className="px-3 py-2.5 w-36">공정률</th>
                    <th className="px-5 py-2.5">상태</th>
                  </tr>
                </thead>
                <tbody>
                  {sites.map(({ s, f, h }) => (
                    <tr key={s.id} className="row-hover border-b border-line last:border-0">
                      <td className="px-5 py-3">
                        <Link href={`/sites/${s.id}`} className="group block" data-testid={`site-row-${s.id}`}>
                          <span className="font-bold text-ink group-hover:text-theme-ink">{s.shortName}</span>
                          <span className="ml-1.5 text-[0.75rem] text-ink-3">{s.workType}</span>
                          <span className="block max-w-[13rem] truncate text-[0.75rem] text-ink-3">{s.name}</span>
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right num">{fmtEok(f.adjustedContract, { unit: false, fixed: true })}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right num font-semibold">
                        <CountUp value={f.eac} format={(v) => fmtEok(v, { unit: false, fixed: true })} />
                      </td>
                      <td className={cx("whitespace-nowrap px-3 py-3 text-right num font-bold", f.expectedProfit < 0 ? "text-err" : "text-ink")}>
                        <CountUp value={f.expectedProfit} format={(v) => fmtEok(v, { unit: false, fixed: true })} />
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right num">
                        <span className="text-ink-3">{fmtPct(f.plannedMarginPct)} → </span>
                        <b className={cx(f.marginPct < f.plannedMarginPct - 2.99 ? "text-err" : "text-ink")}>
                          <CountUp value={f.marginPct} format={(v) => fmtPct(v)} />
                        </b>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <ProgressBar value={s.progressPct} label={`${s.shortName} 공정률`} />
                          <span className="w-9 text-right text-[0.78rem] font-semibold num">{s.progressPct}%</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        <HealthPill health={h} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </Card>

      </div>

      <TodayReports db={db} />
      {/* 실제 노무비 (D-99) — 노무비 명세서를 올린 회사에만 보인다 */}
      <PayrollDashCard db={db} />

      <div className="grid grid-cols-1 items-start gap-5 @min-[900px]:grid-cols-2">
        <Card>
          <CardHeader
            title="위험 알림"
            sub="데이터 변경 시 자동 재계산"
            right={
              <Link href="/insights" className="press inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[0.78rem] font-bold text-theme-ink hover:bg-active-soft">
                전체 <ChevronRight size={15} />
              </Link>
            }
          />
          <div className="px-5 pb-2">
            <MethodChip />
          </div>
          {signals.length === 0 ? (
            <EmptyState title="감지된 위험이 없습니다." />
          ) : (
            <ul className="divide-y divide-line px-2 pb-2">
              {signals.slice(0, 5).map((s) => {
                const action = db.actions.find((a) => a.signalKey === s.key && a.status !== "dismissed");
                return (
                  <li key={s.key}>
                    <Link href={action ? "/insights" : `/insights#${encodeURIComponent(s.key)}`} className="row-hover flex items-start gap-3 rounded-xl px-3 py-2.5">
                      <SeverityBadge severity={s.severity} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.85rem] font-semibold leading-snug text-ink">{s.title}</span>
                        <span className="block text-[0.74rem] text-ink-3">
                          {RULE_LABEL[s.rule]} · {fmtRelative(s.detectedAt)}
                          {action && <> · 조치 {action.status === "done" ? "완료" : "진행"}</>}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mx-4 mb-4 rounded-xl bg-surface-2 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[0.82rem] font-bold text-ink">권장 조치 (규칙 기반)</p>
              <AiReadyButton />
            </div>
            {signals[0] ? (
              <p className="mt-1.5 text-[0.82rem] text-ink-2">
                <b>{signals[0].recommendation.actionTitle}</b> — {signals[0].recommendation.description}
              </p>
            ) : (
              <p className="mt-1.5 text-[0.82rem] text-ink-3">현재 권장 조치가 없습니다.</p>
            )}
          </div>
        </Card>
        <Card>
          <CardHeader
            title="최근 현장 보고"
            right={
              <Link href="/field" className="press inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[0.78rem] font-bold text-theme-ink hover:bg-active-soft">
                현장 보고 <ArrowRight size={15} />
              </Link>
            }
          />
          {recentReports.length === 0 && <EmptyState title="아직 들어온 현장 보고가 없습니다" desc="현장 직원이 휴대폰에서 ‘오늘 보고’를 보내면 여기에 최근 보고가 쌓입니다." />}
          <ul className="divide-y divide-line px-2 pb-2">
            {recentReports.map((r) => {
              const site = db.sites.find((s) => s.id === r.siteId)!;
              const costs = db.costEntries.filter((e) => r.costEntryIds.includes(e.id) && e.status === "active");
              const sum = costs.filter((e) => e.forecastImpact === "additional").reduce((a, e) => a + e.amount, 0);
              return (
                <li key={r.id}>
                  <Link href={`/sites/${r.siteId}`} className="row-hover block rounded-xl px-3 py-2.5">
                    <span className="flex items-center gap-2 text-[0.74rem] text-ink-3">
                      <b className="text-ink">{site.shortName}</b> {userLabel(db, r.createdBy)} · {fmtRelative(r.createdAt)}
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[0.84rem] text-ink-2">{r.workDone}</span>
                    {costs.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1.5">
                        {costs.map((e) => (
                          <span key={e.id} className="rounded-md bg-surface-3 px-1.5 py-0.5 text-[0.7rem] font-semibold text-ink-2">
                            {CATEGORY_LABEL[e.category]} {fmtMan(e.amount)}
                          </span>
                        ))}
                        {sum > 0 && <span className="rounded-md bg-err-bg px-1.5 py-0.5 text-[0.7rem] font-bold text-err">예상 총원가 +{fmtMan(sum)}</span>}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      </div>

      {/* 위 표·카드와 같은 숫자의 그림 — 겹쳐 보이던 것을 접었다. 열어 두면 이 기기가 기억한다 (D-105) */}
      <Fold id="charts" title="그래프로 보기" hint="현장별 이익률(계획·현재) · 기성·수금" icon={<ChartNoAxesColumn size={20} />} remember>
        <div className="grid grid-cols-1 gap-5 @min-[760px]:grid-cols-2">
          <Card>
            <CardHeader title="현장별 예상이익률" sub="계획(계약 시 실행예산 기준) vs 현재" />
            <div className="px-5 pb-5">
              {/* 첫날(현장 없음)에는 범례만 남던 빈 그래프 대신 무엇을 하면 채워지는지 (D-77 리허설) */}
              {db.sites.length === 0 ? (
                <EmptyState title="아직 등록한 현장이 없습니다" desc="‘운영 관리 → 현장’에서 계약금액·실행예산을 넣으면 현장별 계획·현재 이익률 막대가 생깁니다." />
              ) : (
                <MarginBars rows={db.sites.map((s) => ({ label: s.shortName, planned: fin[s.id].plannedMarginPct, current: fin[s.id].marginPct }))} target={db.thresholds.targetMarginPct} />
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="기성·수금 현황" sub="확정 기성청구액과 실제 입금액은 다른 개념입니다" />
            <div className="px-5 pb-5">
              {db.sites.every((s) => fin[s.id].billed === 0 && fin[s.id].received === 0) ? (
                <EmptyState
                  title="아직 확정 기성·입금 기록이 없습니다"
                  desc={db.sites.length === 0 ? "현장을 등록한 뒤 ‘기성·수금’에서 기성청구·입금을 넣으면 현장별 막대가 생깁니다." : "‘기성·수금’에서 기성청구·입금을 넣거나, 지난 기록은 ‘자료 이관·점검’에서 엑셀로 가져오면 막대가 생깁니다."}
                />
              ) : (
                <BillingBars rows={db.sites.map((s) => ({ label: s.shortName, billed: fin[s.id].billed, received: fin[s.id].received, outstanding: fin[s.id].outstanding }))} />
              )}
            </div>
          </Card>
        </div>
      </Fold>

      <p className="text-[0.75rem] text-ink-3">
        {IS_LIVE ? (
          <>* 예상이익은 본사 관리비를 빼기 전 현장 이익입니다. 위험 기준(이익률 하락 {fmtPp(-db.thresholds.marginDropPp)}, 목표 이익률 {db.thresholds.targetMarginPct}%)은 설정에서 바꿀 수 있습니다.</>
        ) : (
          <>* 모든 현장·금액·인물은 가상 시연 데이터이며 (주)태강지엘텍의 실제 실적이 아닙니다. 이익률 하락 기준 {fmtPp(-db.thresholds.marginDropPp)}, 목표 이익률 {db.thresholds.targetMarginPct}%는 DEMO 설정값입니다.</>
        )}
      </p>
    </PageBody>
  );
}

/**
 * LIVE 시작하기 (D-96) — 운영을 시작하는 순서를 실제 상태로 보여 준다. 다 끝나면 저절로 사라진다.
 * 1 회사 휴대폰 알림(D-91) → 2 첫 현장 → 3 직원 가입 받기(D-90·D-91) → 4 시범 운영 준비 점검 → 5 현장 직원 첫 보고
 */
function GettingStarted({ db, role }: { db: NonNullable<ReturnType<typeof useDb>>; role: string }) {
  // null = 확인 중 · "error" = 서버에 물어보지 못함
  const [push, setPush] = useState<boolean | null | "error">(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    serverStatus()
      .then((st) => alive && setPush(st.enabled))
      .catch(() => alive && setPush("error"));
    return () => {
      alive = false;
    };
  }, [tick]);
  const ceo = role === "ceo";
  const fieldIds = new Set(db.users.filter((u) => u.role === "field").map((u) => u.id));
  const hasField = db.users.some((u) => u.role === "field" && !u.inactive);
  // 현장 직원이 휴대폰으로 보낸 보고만 — 지운 보고·본사가 대신 넣은 보고·옮겨 온 보고는 세지 않는다 (D-97 점검)
  const firstReport = db.reports.some((r) => !r.importBatchId && r.status !== "voided" && fieldIds.has(r.createdBy));
  const steps = [
    {
      n: 1,
      t: "회사 휴대폰 알림 켜기",
      d: ceo ? "한 번 누르면 작업지시·보완 요청·가입 신청·아침 알림이 휴대폰으로 갑니다. 그다음 각자 ‘알림 켜기’." : "대표 권한 계정이 ‘운영 관리 → 운영 설정’에서 한 번 켭니다. 그다음 각자 ‘알림 켜기’.",
      href: "/admin?tab=settings#company-push",
      done: push === true,
      wait: push === null,
      failed: push === "error",
      cta: ceo ? "운영 설정에서 켜기" : "운영 설정 보기",
      key: "push",
    },
    { n: 2, t: "첫 현장 등록", d: "원 계약금액·실행예산·현장 담당을 넣으면 계획 이익률이 계산됩니다. 진행 중이던 현장은 등록 뒤 ‘자료 이관·점검’에서 지난 기성·변경공사를 옮깁니다.", href: "/admin?tab=sites", done: db.sites.length > 0, cta: "현장 등록", key: "site" },
    { n: 3, t: "직원 가입 받기", d: "‘가입 안내 보내기’에서 카톡에 보낼 글·QR·A4 안내문을 만들어 보내고, 들어온 신청은 가입 승인 담당(대표 권한 또는 지정된 본사관리자)이 승인합니다.", href: "/admin?tab=members", done: hasField, cta: "가입 안내 보내기", key: "staff" },
    { n: 4, t: "시범 운영 준비 점검", d: "현장 위치·담당·직원별 첫 로그인·휴대폰 점검·위치 동의를 한 화면에서 확인합니다. (확인용 — 완료 표시는 없습니다)", href: "/launch", done: false, cta: "준비 점검", key: "launch" },
    { n: 5, t: "현장 직원 첫 보고", d: "현장 직원이 휴대폰으로 출근하고 ‘오늘 보고’를 보내면 여기서 확인하고, 이 화면에 숫자가 채워집니다.", href: "/orders?tab=reports", done: firstReport, cta: "보고 확인", key: "report" },
  ];
  const others = steps.filter((x) => x.key !== "launch" && x.key !== "push");
  // 나머지가 다 끝났으면 알림 상태를 모르는 동안(확인 중·실패)에는 띄우지 않는다 — 들어올 때마다 잠깐 나타났다 사라지던 문제 (D-97 점검)
  if (others.every((x) => x.done) && push !== false) return null;
  return (
    <Card data-testid="getting-started">
      <CardHeader title="시작하기 — 이 순서로 해 주세요" sub="실제 현장 1곳으로 먼저 시작하는 것을 권장합니다 · 끝난 단계는 초록색으로 바뀌고, 다 끝나면 이 안내는 사라집니다" />
      <ol className="grid grid-cols-1 gap-3 px-5 pb-5 @min-[700px]:grid-cols-2 @min-[1100px]:grid-cols-5">
        {steps.map((x) => (
          <li key={x.n} className={cx("flex flex-col rounded-2xl border p-4", x.done ? "border-ok/30 bg-ok-bg" : "border-line bg-surface-2")} data-testid={`start-${x.key}`} data-done={x.done ? "1" : "0"}>
            <p className="text-[0.75rem] font-bold text-theme-ink">{x.done ? "완료" : "wait" in x && x.wait ? "확인 중…" : "failed" in x && x.failed ? "확인하지 못함" : `${x.n}단계`}</p>
            <p className="mt-0.5 font-bold">{x.t}</p>
            <p className="mt-1 flex-1 text-[0.8rem] text-ink-2">{x.d}</p>
            <span className="mt-3 flex flex-wrap gap-2">
              <Link href={x.href} className="inline-block">
                <Button size="sm" variant={x.done ? "ghost" : "cta"}>
                  {x.cta}
                </Button>
              </Link>
              {"failed" in x && x.failed && (
                <Button size="sm" variant="ghost" onClick={() => (setPush(null), setTick((t) => t + 1))} data-testid="start-push-retry">
                  다시 확인
                </Button>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}


/**
 * 대표 카드 (D-60) — 회사 전체 예상이익을 크게, 현장별 이익률을 계획 대비 막대로.
 * 숫자는 손익 엔진 그대로(규칙 기반 계산), 금액 단위 억 원.
 */
function ProfitHero({ profit, marginPct, diff, rows }: { profit: number; marginPct: number; diff: number; rows: { id: string; name: string; margin: number; plan: number }[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.margin, r.plan])) * 1.15;
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
  return (
    <Link href="/report" className="shell-band lift relative flex min-w-0 flex-col gap-3 overflow-hidden rounded-[1.6rem] p-5 shadow-pop @min-[760px]:p-6" data-testid="kpi-profit">
      <span className="flex items-center gap-2 text-[0.84rem] font-semibold text-white/80">
        <TrendingUp size={18} aria-hidden /> 예상이익 합계 · 평균 이익률
      </span>
      <span className="flex flex-wrap items-end gap-x-3 gap-y-1">
        <span className="num text-[2.35rem] font-extrabold leading-none tracking-[-0.02em]">
          <CountUp value={profit} format={(v) => fmtEok(v)} />
        </span>
        <span className="num pb-1 text-[1.05rem] font-bold text-white/90">평균 {fmtPct(marginPct)}</span>
      </span>
      <span className="num text-[0.84rem] text-white/80">
        기준({BASE_LABEL}) 대비 {diff === 0 ? "변동 없음" : `${diff > 0 ? "▲" : "▼"} ${fmtMan(Math.abs(diff))}`}
      </span>
      {rows.length > 0 && (
        <ul className="mt-1 space-y-2" aria-label="현장별 이익률 (계획 대비)">
          {rows.map((r) => {
            const low = r.margin < r.plan - 2.99;
            return (
              <li key={r.id} className="grid grid-cols-[3.6rem_minmax(0,1fr)_3.2rem] items-center gap-2 text-[0.8rem]">
                <span className="truncate font-semibold text-white/90">{r.name}</span>
                <span className="relative h-2.5 rounded-full bg-white/15">
                  <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: w(r.margin), background: low ? "#F6C15B" : "#FFFFFF" }} />
                  <span className="absolute -inset-y-1 w-0.5 rounded bg-white/70" style={{ left: w(r.plan) }} title={`계획 ${fmtPct(r.plan)}`} />
                </span>
                <span className={cx("num text-right font-bold", low ? "text-[#F6C15B]" : "text-white")}>{fmtPct(r.margin)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <span className="mt-auto inline-flex items-center gap-1 text-[0.8rem] font-semibold text-white/80">
        막대 = 현재 이익률 · 세로선 = 계획 · 대표 보고서 보기 <ArrowRight size={14} aria-hidden />
      </span>
    </Link>
  );
}
