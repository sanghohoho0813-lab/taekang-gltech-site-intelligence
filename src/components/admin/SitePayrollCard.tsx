"use client";

/**
 * 현장 상세 ‘원가’ — 노무비 명세서 달별 실제 지급 (D-99).
 * 이 현장에 연결한 명세서가 없으면 보이지 않는다. 이름 없이 집계만 (서버에도 집계만 있음).
 */
import Link from "next/link";
import { Card, CardHeader, ProgressBar } from "@/components/ui/primitives";
import { fmtMan } from "@/lib/domain/format";
import { siteStatementHistory } from "@/lib/domain/payrollReport";
import type { DemoDB, Site } from "@/lib/domain/types";

const mLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;

export function SitePayrollCard({ db, site }: { db: DemoDB; site: Site }) {
  const h = siteStatementHistory(db, site.id);
  if (!h.rows.length) return null;
  const used = h.laborBudget > 0 ? Math.round((h.laborToDate / h.laborBudget) * 100) : 0;
  return (
    <Card className="@container" data-testid="site-payroll">
      <CardHeader title="노무비 명세서 — 달별 실제 지급" sub="세무사 사무실 명세서 기준 · 공제 전 지급액 · 이름 없이 집계만" />
      {/* 휴대폰: 달마다 한 줄 (표를 옆으로 밀지 않게 · 원가 표와 같은 방식) */}
      <ul className="divide-y divide-line border-t border-line @min-[760px]:hidden">
        {h.rows.map((r) => (
          <li key={r.month} data-testid="site-payroll-item" data-month={r.month}>
            <Link href={`/payroll?month=${r.month}`} className="row-hover flex items-center justify-between gap-3 px-5 py-2.5">
              <span className="min-w-0">
                <span className="block font-semibold text-theme-ink">{mLabel(r.month)}</span>
                <span className="num block text-[0.76rem] text-ink-3">
                  {r.people}명 · {r.manDays}공수 · 평균 {fmtMan(r.avgRate)}
                </span>
              </span>
              <span className="num shrink-0 text-right text-[0.88rem] font-bold">
                {fmtMan(r.gross)}
                <span className="block text-[0.74rem] font-semibold text-ink-3">{!r.applied ? "원가에 넣지 않음" : r.added > 0 ? `원가 +${fmtMan(r.added)}` : r.over > 0 ? `더 들어와 있음 ${fmtMan(r.over)}` : "원가와 맞음"}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div tabIndex={0} role="region" aria-label="달별 실제 노무비 표 (가로 스크롤)" className="hidden overflow-x-auto scroll-thin @min-[760px]:block">
        <table className="w-full min-w-[34rem] text-[0.85rem]">
          <thead>
            <tr className="border-y border-line bg-surface-2 text-left text-[0.75rem] font-semibold text-ink-3">
              <th className="px-5 py-2.5">달</th>
              <th className="px-3 py-2.5 text-right">사람</th>
              <th className="px-3 py-2.5 text-right">공수</th>
              <th className="px-3 py-2.5 text-right">지급액</th>
              <th className="px-3 py-2.5 text-right">평균 일당</th>
              <th className="px-5 py-2.5 text-right">원가에 더함</th>
            </tr>
          </thead>
          <tbody className="num">
            {h.rows.map((r) => (
              <tr key={r.month} className="row-hover border-b border-line" data-testid="site-payroll-row" data-month={r.month}>
                <td className="px-5 py-2.5 font-sans font-semibold">
                  <Link href={`/payroll?month=${r.month}`} className="text-theme-ink underline-offset-2 hover:underline">
                    {mLabel(r.month)}
                  </Link>
                </td>
                <td className="px-3 py-2.5 text-right">{r.people}명</td>
                <td className="px-3 py-2.5 text-right">{r.manDays}</td>
                <td className="px-3 py-2.5 text-right font-bold">{fmtMan(r.gross)}</td>
                <td className="px-3 py-2.5 text-right">{fmtMan(r.avgRate)}</td>
                <td className="px-5 py-2.5 text-right">{!r.applied ? <span className="font-sans text-ink-3">넣지 않음</span> : r.added > 0 ? `+${fmtMan(r.added)}` : r.over > 0 ? <span className="text-warn">더 들어와 있음 {fmtMan(r.over)}</span> : "맞음"}</td>
              </tr>
            ))}
          </tbody>
          {h.rows.length > 1 && (
            <tfoot>
              <tr className="bg-surface-2 font-bold">
                <td className="px-5 py-2.5">합계 {h.rows.length}달</td>
                <td />
                <td className="num px-3 py-2.5 text-right">{h.manDays}</td>
                <td className="num px-3 py-2.5 text-right">{fmtMan(h.gross)}</td>
                <td className="num px-3 py-2.5 text-right">{fmtMan(h.manDays > 0 ? Math.round(h.gross / h.manDays) : 0)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {h.laborBudget > 0 && (
        <div className="px-5 py-3" data-testid="site-payroll-budget">
          <p className="mb-1.5 flex flex-wrap justify-between gap-x-3 text-[0.8rem] text-ink-2">
            <span>노무 실행예산 {fmtMan(h.laborBudget)} 중 지금까지 들어온 노무비</span>
            <b className={used > 100 ? "text-err" : used > 90 ? "text-warn" : ""}>
              {fmtMan(h.laborToDate)} ({used}%)
            </b>
          </p>
          <ProgressBar value={Math.min(100, used)} tone={used > 100 ? "err" : used > 90 ? "warn" : "ok"} label="노무 실행예산 사용률" />
        </div>
      )}
    </Card>
  );
}
