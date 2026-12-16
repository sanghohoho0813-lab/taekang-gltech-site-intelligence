"use client";

/**
 * 대시보드 — 실제 노무비 (D-99): 가장 최근 노무비 명세서를 한 장으로.
 * 명세서를 한 번도 올리지 않은 회사에는 보이지 않는다 (기존 대시보드 그대로).
 * 숫자는 노무비 명세서 화면과 같은 계산(statementReport) — 결정론적 계산, AI 아님.
 */
import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import { ChevronRight, Upload } from "lucide-react";
import { MetricTile } from "@/components/domain/Widgets";
import { Card, CardHeader } from "@/components/ui/primitives";
import { fmtMan, todayIso } from "@/lib/domain/format";
import { activeStatements, statementDue } from "@/lib/domain/payrollApply";
import { statementReport } from "@/lib/domain/payrollReport";
import { laborPace } from "@/lib/domain/laborPace";
import type { DemoDB } from "@/lib/domain/types";

const mLabel = (m: string) => `${Number(m.slice(5))}월`;
const signedMan = (n: number) => `${n >= 0 ? "+" : "−"}${fmtMan(Math.abs(n))}`;
/** 카드 숫자는 만 원 단위로 반올림 · 한 줄 (휴대폰에서 ‘7,949.5만 / 원’처럼 꺾이지 않게) — 정확한 금액은 ‘자세히’ */
const man0 = (n: number) => fmtMan(Math.round(n / 10_000) * 10_000);
const Big = ({ children }: { children: ReactNode }) => <span className="whitespace-nowrap text-[1.12rem] @min-[400px]:text-[1.3rem]">{children}</span>;

export function PayrollDashCard({ db }: { db: DemoDB }) {
  const st = activeStatements(db)[0];
  const r = useMemo(() => (st ? statementReport(db, st) : null), [db, st]);
  if (!st || !r) return null;
  const due = statementDue(db, todayIso());
  const linked = r.sites.filter((x) => x.site).sort((a, b) => b.s.gross - a.s.gross);
  const outside = r.sites.filter((x) => !x.site).reduce((a, x) => a + x.s.gross, 0);
  const max = Math.max(1, ...linked.map((x) => x.s.gross));
  const prevGross = r.prev ? st.gross - r.prev.gross : null;
  const share = r.applied.gross > 0 ? Math.round((r.applied.before / r.applied.gross) * 100) : 0;
  const rateOff = r.dayRate > 0 && Math.abs(r.avgRate - r.dayRate) / r.dayRate >= 0.1;
  return (
    <Card className="@container" data-testid="dash-payroll" data-month={st.month}>
      <CardHeader
        title={`${mLabel(st.month)} 실제 노무비`}
        sub="세무사 사무실 노무비 명세서 기준 · 공제 전 지급액 · 이름 없이 현장별 집계만"
        right={
          <Link href={`/payroll?month=${st.month}`} className="press inline-flex items-center gap-0.5 rounded-lg px-2 py-1 text-[0.78rem] font-bold text-theme-ink hover:bg-active-soft" data-testid="dash-payroll-open">
            자세히 <ChevronRight size={15} />
          </Link>
        }
      />
      {due && (
        <Link href={`/payroll?month=${due}`} className="press mx-5 mb-3 flex items-center gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-[0.86rem] font-semibold text-ink-2" data-testid="dash-payroll-due">
          <Upload size={16} className="shrink-0 text-warn" aria-hidden />
          <span className="min-w-0 flex-1">{mLabel(due)} 노무비 명세서는 아직 올리지 않았습니다 — 세무사 사무실에서 받으면 올려 주세요</span>
          <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden />
        </Link>
      )}
      <div className="grid gap-5 px-5 pb-5 @min-[760px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="grid content-start grid-cols-2 gap-2">
          <MetricTile compact label="지급액" value={<Big>{man0(st.gross)}</Big>} sub={prevGross === null ? `실수령 ${man0(st.net)}` : `지난 명세서보다 ${signedMan(Math.round(prevGross / 10_000) * 10_000)}`} testId="dash-payroll-gross" />
          <MetricTile compact label="공수 · 사람" value={<Big>{st.manDays}공수</Big>} sub={`${st.people}명${st.multiSite ? ` · 두 현장 이상 ${st.multiSite}명` : ""}`} />
          <MetricTile compact label="평균 일당" value={<Big>{fmtMan(r.avgRate)}</Big>} sub={`회사 기본 일당 ${fmtMan(r.dayRate)}`} tone={rateOff ? "warn" : undefined} />
          <MetricTile
            compact
            label="원가에 맞춘 금액"
            value={r.applied.n ? <Big>{r.applied.added > 0 ? `+${man0(r.applied.added)}` : "0원"}</Big> : "—"}
            sub={r.applied.n ? (r.applied.added > 0 ? `올리기 전엔 실제 지급액의 ${share}%만 원가에 있었음` : `현장 ${r.applied.n}곳 이미 맞음`) : "원가에 넣은 현장 없음"}
            tone={r.applied.added > 0 ? "warn" : undefined}
            testId="dash-payroll-added"
          />
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 text-[0.78rem] font-semibold text-ink-3">현장별 지급액</p>
          <ul className="space-y-1" data-testid="dash-payroll-sites">
            {linked.map((x) => {
              const flags = x.cross?.hasCrew ? x.cross.flags.length : 0;
              // 노무비 속도 (D-100) — 이 속도면 노무 예상보다 많이 드는 현장
              const pace = x.site!.status === "active" ? laborPace(db, x.site!, todayIso()) : null;
              const fast = pace?.level === "over" ? pace.gap : 0;
              return (
                <li key={x.s.code} data-testid="dash-payroll-site" data-site={x.site!.id}>
                  <Link href={`/sites/${x.site!.id}?tab=cost`} className="row-hover block rounded-xl px-2 py-1.5">
                    <span className="flex items-baseline justify-between gap-3 text-[0.85rem]">
                      <b className="min-w-0 truncate">{x.site!.shortName}</b>
                      <span className="num shrink-0 text-ink-2">
                        {man0(x.s.gross)} · {x.s.manDays}공수
                      </span>
                    </span>
                    <span className="mt-1 block h-2 overflow-hidden rounded-full bg-surface-3" aria-hidden>
                      <span className="block h-full rounded-full bg-active" style={{ width: `${Math.max(2, (x.s.gross / max) * 100)}%` }} />
                    </span>
                    {(flags > 0 || fast > 0 || (x.s.applied?.added ?? 0) > 0) && (
                      <span className="mt-1 flex flex-wrap gap-x-3 text-[0.74rem] font-semibold">
                        {(x.s.applied?.added ?? 0) > 0 && <span className="text-ink-3">원가 +{man0(x.s.applied!.added)}</span>}
                        {flags > 0 && <span className="text-warn">작업 인원 알림과 다른 날 {flags}일</span>}
                        {fast > 0 && (
                          <span className={pace?.ack ? "text-ink-3" : "text-warn"} data-testid="dash-payroll-pace">
                            이 속도면 노무 예상보다 +{man0(fast)}
                            {pace?.ack ? " · 그대로 두기로 함" : ""}
                          </span>
                        )}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          {outside > 0 && <p className="mt-1.5 px-2 text-[0.76rem] text-ink-3">현장 밖(본사 등) {man0(outside)} — 현장 원가에 넣지 않음</p>}
          {!linked.length && <p className="px-2 text-[0.82rem] text-ink-3">우리 현장에 연결한 명세서 현장이 없습니다.</p>}
        </div>
      </div>
    </Card>
  );
}
