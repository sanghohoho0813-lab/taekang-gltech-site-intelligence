"use client";

/**
 * 노무비 속도 (D-100) — 들어온 노무비 ÷ 공정률 = 공정 1%당 노무비 → ‘이 속도면’ 완공 노무비.
 * 현장 상세 ‘원가’ 카드와 ‘투입·인건비’ 표. 단순 비례(참고) · AI 아님 · 바꾸는 것은 사람이 확인하고 저장한다.
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock, Info, TrendingUp } from "lucide-react";
import { MetricTile } from "@/components/domain/Widgets";
import { Button, Card, CardHeader, cx } from "@/components/ui/primitives";
import { ForecastModal, ProgressModal } from "@/components/admin/SitesAdmin";
import { fmtDate, fmtMan, todayIso } from "@/lib/domain/format";
import { laborPace, laborPaceAll, PACE_MIN_PROGRESS, PACE_STALE_DAYS, type LaborPace as Pace, type PaceLevel } from "@/lib/domain/laborPace";
import type { DemoDB, Site } from "@/lib/domain/types";

const CAVEAT = "들어온 직영 노무비 ÷ 전체 공정률 — 단순 비례라 공정마다 노무 강도가 다르면 실제와 다를 수 있습니다 (참고 · AI 아님)";
// ‘만 원’에서 줄이 끊겨 ‘원’만 혼자 내려가지 않게
const plain = (n: number) => fmtMan(Math.round(n / 10_000) * 10_000);
const man = (n: number) => plain(n).replace(/ 원$/, "\u00a0원");
/** 휴대폰 폭에서 큰 금액이 세 줄로 쪼개지지 않게 글자를 조금 줄인다 (D-99 노무비 카드와 같은 방식) */
const Big = ({ children }: { children: ReactNode }) => <span className="text-[1.08rem] [word-break:keep-all] @min-[480px]:text-[1.3rem]">{children}</span>;
const signed = (n: number) => `${n >= 0 ? "+" : "−"}${man(Math.abs(n))}`;
const toneBg: Record<PaceLevel, string> = { over: "bg-warn-bg", under: "bg-surface-2", ok: "bg-ok-bg", stale: "bg-surface-2", na: "bg-surface-2" };

function LevelIcon({ level }: { level: PaceLevel }) {
  if (level === "over") return <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden />;
  if (level === "ok") return <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden />;
  if (level === "stale") return <Clock size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />;
  return <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />;
}

const dateLine = (p: Pace) => (p.progressAt ? `기준일 ${fmtDate(p.progressAt)}${p.staleDays ? ` (${p.staleDays}일 전)` : " (오늘)"}` : "기준일 모름 — 공정률이 최신인지 확인");

/** 현장 상세 ‘원가’ — 이 현장 노무비 속도 */
export function SiteLaborPaceCard({ db, site }: { db: DemoDB; site: Site }) {
  const [forecast, setForecast] = useState(false);
  const [progress, setProgress] = useState(false);
  const p = laborPace(db, site, todayIso());
  // 볼 것이 없으면(노무비도 없음) 카드를 띄우지 않는다
  if (p.level === "na" && p.incurred <= 0) return null;
  const budgetPct = p.budget > 0 ? Math.round((p.incurred / p.budget) * 100) : null;
  const canSee = p.level !== "na";
  return (
    <Card className="@container" data-testid="site-pace" data-level={p.level}>
      <CardHeader title="노무비 속도 — 이 속도면 완공 노무비" sub={CAVEAT} />
      <div className="grid grid-cols-2 gap-2 px-5 pb-3 @min-[760px]:grid-cols-4">
        <MetricTile compact label="공정률" value={<Big>{p.progress}%</Big>} sub={dateLine(p)} tone={p.level === "stale" ? "warn" : undefined} />
        <MetricTile compact label="들어온 노무비" value={<Big>{man(p.incurred)}</Big>} sub={budgetPct === null ? "노무 실행예산 없음" : `노무 실행예산의 ${budgetPct}%`} />
        <MetricTile compact label="공정 1%당 노무비" value={canSee ? <Big>{man(p.perPct)}</Big> : "—"} sub={canSee ? `공정률 ${p.progress}% 기준` : `공정률 ${PACE_MIN_PROGRESS}% 넘으면 계산`} />
        <MetricTile compact label="이 속도면 완공 노무비" value={canSee ? <Big>{man(p.projected)}</Big> : "—"} sub={`지금 잡힌 노무 예상 ${man(p.eac)}`} tone={p.level === "over" ? "warn" : undefined} testId="site-pace-projected" />
      </div>
      <div className={cx("mx-5 mb-5 flex flex-wrap items-start gap-2 rounded-xl px-3.5 py-2.5 text-[0.88rem]", toneBg[p.level])} data-testid="site-pace-text">
        <LevelIcon level={p.level} />
        <span className="min-w-0 flex-1 basis-[15rem]">{p.text}</span>
        {(p.level === "over" || p.level === "under") && (
          <Button size="sm" variant="soft" icon={<TrendingUp size={14} />} onClick={() => setForecast(true)} data-testid="site-pace-forecast">
            노무 잔여예상 다시 잡기
          </Button>
        )}
        {(p.level === "stale" || !p.progressAt) && (
          <Button size="sm" variant="soft" onClick={() => setProgress(true)} data-testid="site-pace-progress">
            공정률 고치기·확인
          </Button>
        )}
      </div>
      {forecast && (
        <ForecastModal
          db={db}
          site={site}
          onClose={() => setForecast(false)}
          suggest={{
            category: "labor",
            remaining: p.suggestRemaining,
            note: `노무비 속도 기준 — 공정 ${p.progress}%에 노무비 ${plain(p.incurred)} (공정 1%당 ${plain(p.perPct)}) → 남은 노무비 ${plain(p.suggestRemaining)}`,
            why: `들어온 노무비 ÷ 공정률로 본 남은 노무비입니다 (이 속도면 완공 노무비 ${plain(p.projected)} − 들어온 노무비 ${plain(p.incurred)}).`,
          }}
        />
      )}
      {progress && <ProgressModal site={site} onClose={() => setProgress(false)} />}
    </Card>
  );
}

/** 투입·인건비 — 진행 중 현장 노무비 속도 한눈에 (기간 선택과 관계없이 지금까지 누계) */
export function LaborPaceBoard({ db }: { db: DemoDB }) {
  const rows = laborPaceAll(db, todayIso());
  if (!rows.some((r) => r.incurred > 0)) return null;
  const head = ["현장", "공정률", "들어온 노무비", "공정 1%당", "이 속도면 완공", "지금 잡힌 노무 예상", "차이"];
  return (
    <Card className="@container" data-testid="labor-pace">
      <CardHeader title="노무비 속도 — 이 속도면 완공 노무비" sub={`기간 선택과 관계없이 지금까지 누계 · ${CAVEAT}`} />
      {/* 휴대폰: 현장마다 한 줄 */}
      <ul className="divide-y divide-line border-t border-line @min-[760px]:hidden">
        {rows.map((r) => (
          <li key={r.site.id} data-testid="labor-pace-item" data-site={r.site.id} data-level={r.level}>
            <Link href={`/sites/${r.site.id}?tab=cost`} className="row-hover block px-5 py-2.5">
              <span className="flex items-baseline justify-between gap-3">
                <b className="min-w-0 truncate">{r.site.shortName}</b>
                <span className={cx("num shrink-0 text-[0.86rem] font-bold", r.level === "over" ? "text-warn" : "text-ink-2")}>{r.level === "na" || r.level === "stale" ? "—" : signed(r.gap)}</span>
              </span>
              <span className="mt-0.5 block text-[0.78rem] text-ink-3">{r.level === "na" || r.level === "stale" ? r.text : `공정 ${r.progress}% · 1%당 ${man(r.perPct)} · 이 속도면 ${man(r.projected)}`}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div tabIndex={0} role="region" aria-label="노무비 속도 표 (가로 스크롤)" className="hidden overflow-x-auto scroll-thin @min-[760px]:block">
        <table className="w-full min-w-[52rem] text-[0.85rem]">
          <thead>
            <tr className="border-y border-line bg-surface-2 text-left text-[0.75rem] font-semibold text-ink-3">
              {head.map((h, i) => (
                <th key={h} className={cx("py-2.5", i === 0 ? "px-5" : "px-3 text-right", i === head.length - 1 && "pr-5")}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => (
              <tr key={r.site.id} className="row-hover border-b border-line" data-testid="labor-pace-row" data-site={r.site.id} data-level={r.level}>
                <td className="px-5 py-2.5 font-sans font-semibold">
                  <Link href={`/sites/${r.site.id}?tab=cost`} className="hover:underline">
                    {r.site.shortName}
                  </Link>
                </td>
                <td className="px-3 py-2.5 text-right">
                  {r.progress}%<span className={cx("block font-sans text-[0.72rem]", r.level === "stale" ? "font-semibold text-warn" : "text-ink-3")}>{r.progressAt ? `${fmtDate(r.progressAt)}${r.staleDays ? ` · ${r.staleDays}일 전` : ""}` : "기준일 모름"}</span>
                </td>
                <td className="px-3 py-2.5 text-right">{man(r.incurred)}</td>
                {r.level === "na" || r.level === "stale" ? (
                  <td colSpan={4} className="px-3 py-2.5 pr-5 text-right font-sans text-[0.8rem] text-ink-3">
                    {r.text}
                  </td>
                ) : (
                  <>
                    <td className="px-3 py-2.5 text-right">{man(r.perPct)}</td>
                    <td className="px-3 py-2.5 text-right font-bold">{man(r.projected)}</td>
                    <td className="px-3 py-2.5 text-right">{man(r.eac)}</td>
                    <td className={cx("px-3 py-2.5 pr-5 text-right font-bold", r.level === "over" ? "text-warn" : r.level === "ok" ? "text-ok" : "text-ink-2")}>
                      {signed(r.gap)}
                      <span className="block font-sans text-[0.72rem] font-semibold">{r.level === "over" ? "많이 듦 — 잔여예상 확인" : r.level === "under" ? "적게 듦" : "비슷함"}</span>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-2.5 text-[0.74rem] text-ink-3">현장을 누르면 그 현장 ‘원가’에서 노무 잔여예상을 다시 잡을 수 있습니다 (미리 채운 값을 보고 저장해야 바뀜) · 공정률을 {PACE_STALE_DAYS}일 넘게 바꾸거나 확인하지 않은 현장은 속도가 부풀어 보여 알리지 않습니다.</p>
    </Card>
  );
}
