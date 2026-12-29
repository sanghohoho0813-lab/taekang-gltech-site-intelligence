"use client";

/**
 * 대표 보고서 — 한 해 보기 (D-107).
 * 숫자는 월 마감과 같은 기준으로 낸 yearReport 하나에서만 온다 (열두 달 합 = 한 해 = 현장별 합).
 * 앱에 들어온 기록만 센 숫자라, 기록이 없는 달·마감 전인 달을 숫자보다 먼저 알린다.
 */
import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import { ArrowRight, FileSpreadsheet, Printer } from "lucide-react";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Badge, Button, Card, CardHeader, EmptyState, cx } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { Clock } from "@/components/shell/Clock";
import { ReportPicker } from "@/components/admin/ReportPicker";
import { downloadBytes, XLSX_MIME } from "@/lib/browser/download";
import type { DemoDB } from "@/lib/domain/types";
import { siteFinancials } from "@/lib/domain/calc";
import { monthRanges, yearReport, type YearMonth, type YearSite } from "@/lib/domain/yearReport";
import { verifyYearFile, yearStateText, yearWorkbook } from "@/lib/domain/yearWorkbook";
import { writeXlsx } from "@/lib/domain/xlsx";
import { CATEGORY_LABEL } from "@/lib/domain/labels";
import { fmtDate, fmtMan, fmtPct } from "@/lib/domain/format";
import { IS_LIVE } from "@/lib/mode";

/** 만 원 단위로 반올림 (달별 보고서와 같은 표기) */
const man = (v: number) => fmtMan(Math.round(v / 10_000) * 10_000);
const zero = (v: number) => Math.round(v / 10_000) === 0;
const dash = (v: number) => (zero(v) ? "—" : man(v));
const signed = (v: number) => (zero(v) ? "0" : `${v > 0 ? "+" : "−"}${man(Math.abs(v))}`);
const tone = (v: number) => (zero(v) ? "text-ink-3" : v < 0 ? "text-err" : "text-ok");
const mNo = (m: string) => `${Number(m.slice(5))}월`;

export function YearReport({ db, year, years, months, today, onPick, focusSelect, userId }: { db: DemoDB; year: number; years: number[]; months: string[]; today: string; onPick: (v: string) => void; focusSelect?: boolean; userId: string }) {
  const toast = useToast();
  // 마감 뒤 바뀐 것까지 달마다 다시 계산하므로 자료가 바뀔 때만 (D-110)
  const r = useMemo(() => yearReport(db, year, today), [db, year, today]);
  const t = r.totals;
  const endLabel = r.ended ? "연말" : "오늘";
  const g = r.gaps;
  const worst = [...r.sites].filter((s) => !zero(s.profitNet)).sort((a, b) => a.profitNet - b.profitNet)[0];
  const laborGross = r.statements.reduce((a, s) => a + s.gross, 0);
  const manDays = Math.round(r.statements.reduce((a, s) => a + s.manDays, 0) * 10) / 10;

  // 숫자를 믿기 전에 볼 것 — 손볼 수 있는 화면으로 바로
  const notes: { text: ReactNode; href?: string; warn?: boolean }[] = [];
  if (g.noData.length) notes.push({ warn: true, text: `${monthRanges(g.noData)}은 앱을 쓰기 전이라 기록이 없습니다 — 그때 기성·입금·원가가 있었다면 한 해 합은 실제보다 적습니다. 지난 자료를 넣으면 채워집니다.`, href: "/data" });
  if (g.changed.length) notes.push({ warn: true, text: `${monthRanges(g.changed)}은 마감·확인 뒤에 숫자가 바뀌었습니다 — 아래는 지금 숫자입니다. 무엇이 바뀌었는지 보고 다시 확인하세요.`, href: `/close?month=${g.changed[0]}#close-changes` });
  if (g.open.length) notes.push({ warn: true, text: `${monthRanges(g.open)} 마감 전 — 숫자가 바뀔 수 있습니다.`, href: `/close?month=${g.open[0]}` });
  if (g.unconfirmed.length) notes.push({ text: `${monthRanges(g.unconfirmed)} 대표 확인 전`, href: `/close?month=${g.unconfirmed[0]}` });
  if (t.pending.n) notes.push({ text: `공무 확인 대기 원가 ${t.pending.n}건 ${man(t.pending.amount)} — 아래 원가에 넣지 않았습니다.`, href: "/admin?tab=review" });
  if (g.contractEdited.length) notes.push({ text: `${g.contractEdited.join(", ")}: ${year}년이 지난 뒤 원 계약금액을 고쳤습니다 — 아래 계약·남은 계약은 고친 뒤 금액이라 ${year}년 말 계약서와 맞춰 보세요.` });
  if (g.noStatement.length) notes.push({ text: `노무비 명세서를 아직 올리지 않은 달: ${monthRanges(g.noStatement)}`, href: `/payroll?month=${g.noStatement[0]}` });

  // 빈 달은 줄로 묶는다 — 앱을 쓰기 전이라 기록이 없는 달과 일한 현장이 없던 달은 뜻이 달라 따로
  const none = r.months.filter((m) => m.state === "none").map((m) => m.month);
  const before = g.noData;
  const excel = async () => {
    // 시트끼리·화면과 맞춰 보고, 실제로 쓴 파일을 다시 읽어 한 번 더 맞춘다 (월 마감 엑셀과 같은 방식 · D-87)
    const w = yearWorkbook(db, r, { by: userId });
    const bytes = writeXlsx(w.sheets);
    const file = await verifyYearFile(bytes, w).catch(() => null);
    downloadBytes(w.filename, bytes, XLSX_MIME);
    const bad = [...w.checks, ...(file ?? [])].filter((c) => !c.ok).length + (file ? 0 : 1);
    if (!bad) toast.push({ tone: "ok", title: `${year}년 정리 엑셀을 내려받았습니다 — 합계 ${w.checks.length + (file?.length ?? 0)}개가 화면과 같음` });
    else toast.push({ tone: "err", title: `엑셀 숫자 ${bad}개가 화면과 다릅니다 — 보내지 말고 개발 담당에게 알려 주세요` });
  };

  return (
    <PageBody className="print-full">
      <PageHeader
        eyebrow={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            생성 시각 <Clock />
          </span>
        }
        title={`대표 보고서 · ${year}년`}
        desc={`${year}년 한 해의 기성·입금·원가·이익을 한 장에. 숫자는 월 마감과 같은 계산입니다.${IS_LIVE ? "" : " (가상 시연 데이터)"}`}
        right={
          <div className="no-print flex flex-wrap items-center gap-2">
            <ReportPicker value={String(year)} years={years} months={months} today={today} onPick={onPick} focus={focusSelect} />
            <Button variant="cta" icon={<FileSpreadsheet size={17} />} onClick={excel} data-testid="year-xlsx">
              엑셀 (세무·실적신고 준비)
            </Button>
            <Button icon={<Printer size={17} />} onClick={() => window.print()}>
              인쇄·PDF
            </Button>
          </div>
        }
      />

      <Card className="print-card px-5 py-4" data-testid="year-headline">
        <p className="num text-[1.02rem] font-bold leading-relaxed text-ink">
          {r.ended ? "" : `${fmtDate(r.to)}까지 · `}기성 {man(t.billed)} · 입금 {man(t.received)} · 원가 {man(t.cost)} · 예상이익 변화 {zero(t.profitNet) ? "없음" : signed(t.profitNet)}
        </p>
        {worst && worst.profitNet < 0 && !zero(worst.profitNet) && (
          <p className="num mt-1 text-[0.86rem] text-ink-2">
            이익이 가장 많이 줄어든 현장: {worst.site.shortName} ({signed(worst.profitNet)})
          </p>
        )}
      </Card>

      {notes.length > 0 && (
        <Card className="print-card" data-testid="year-gaps">
          <CardHeader title="숫자를 보기 전에" sub="앱에 들어온 기록만 센 숫자입니다" subFull />
          <ul className="divide-y divide-line border-t border-line text-[0.86rem]">
            {notes.map((n, i) => (
              <li key={i}>
                <Link href={n.href ?? "#"} className={cx("row-hover flex gap-2 px-5 py-2.5", n.warn && "font-semibold")}>
                  <span className={cx("mt-1.5 size-2 shrink-0 rounded-full", n.warn ? "bg-warn" : "bg-line-strong")} aria-hidden />
                  <span className="min-w-0 flex-1">{n.text}</span>
                  <ArrowRight size={15} className="no-print mt-0.5 shrink-0 text-ink-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* 1. 한 해 요약 */}
      <Card className="print-card" data-testid="year-summary">
        <CardHeader title="1. 한 해 요약" sub="만 원 단위 · 부가세 별도" />
        <div className="grid grid-cols-1 gap-2 px-5 pb-5 @min-[520px]:grid-cols-2 @min-[520px]:gap-2.5 @min-[900px]:grid-cols-3">
          <Tile label="기성" value={man(t.billed)} sub={versus(t.billed, r.prev?.billed, year, r.ended)} testId="year-billed" />
          <Tile label="입금" value={man(t.received)} sub={versus(t.received, r.prev?.received, year, r.ended)} testId="year-received" />
          <Tile label="원가" value={man(t.cost)} sub={versus(t.cost, r.prev?.cost, year, r.ended)} testId="year-cost" />
          <Tile label={`${endLabel} 미수`} value={man(t.outstandingAtEnd)} sub={[t.retentionAtEnd ? `그중 유보금 ${man(t.retentionAtEnd)}` : "", t.deducted ? `${year}년 발주처 공제 ${man(t.deducted)}은 못 받는 돈이라 뺐습니다` : ""].filter(Boolean).join(" · ") || undefined} testId="year-outstanding" />
          <Tile label="예상이익 변화" value={zero(t.profitNet) ? "없음" : signed(t.profitNet)} valueCls={tone(t.profitNet)} sub={`아래 현장의 ${endLabel} 예상이익 합 ${man(r.sites.reduce((a, s) => a + s.profitAtEnd, 0))}`} testId="year-profit" />
          <Tile label="승인된 변경공사" value={man(t.changeApproved)} sub={r.changeOrders.approved.n ? `${r.changeOrders.approved.n}건` : undefined} testId="year-change" />
        </div>
      </Card>

      {/* 2. 달마다 */}
      <Card className="print-card" data-testid="year-months">
        <CardHeader title="2. 달마다" sub="달을 누르면 그 달 보고서가 열립니다" />
        <MonthStrips months={r.months} canOpen={(m) => months.includes(m)} onPick={onPick} />
        <div tabIndex={0} role="region" aria-label="달마다 표" className="overflow-x-auto border-t border-line">
          <table className="stack-table w-full min-w-[40rem] text-[0.84rem]">
            <thead>
              <tr className="text-left text-[0.74rem] text-ink-3">
                {["달", "기성", "입금", "원가", "예상이익 변화", "마감"].map((h, i) => (
                  <th key={h} className={cx("whitespace-nowrap px-3 py-2 font-semibold first:pl-5", i > 0 && i < 5 && "text-right")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="num">
              {before.length > 0 && (
                <tr className="border-t border-line" data-testid="year-month-before">
                  <td colSpan={6} className="stack-full px-3 py-2 pl-5 font-sans text-ink-3">
                    {monthRanges(before)} — 앱을 쓰기 전이라 기록이 없습니다
                  </td>
                </tr>
              )}
              {/* 일한 현장이 없던 달은 한 줄로 묶는다 (휴대폰에서 빈 달이 길게 이어지던 것) */}
              {none.length > 0 && (
                <tr className="border-t border-line" data-testid="year-month-none">
                  <td colSpan={6} className="stack-full px-3 py-2 pl-5 font-sans text-ink-3">
                    {monthRanges(none)} — 일한 현장이 없습니다
                  </td>
                </tr>
              )}
              {r.months
                .filter((m) => m.state !== "future" && m.state !== "none" && !before.includes(m.month))
                .map((m) => (
                  <tr key={m.month} className="border-t border-line" data-testid="year-month-row" data-month={m.month} data-state={m.state}>
                    <td className="stack-full whitespace-nowrap px-3 py-2 pl-5 font-sans font-bold">
                      {months.includes(m.month) ? (
                        <button type="button" className="underline decoration-line-strong underline-offset-4 hover:text-theme-ink" onClick={() => onPick(m.month)}>
                          {mNo(m.month)}
                        </button>
                      ) : (
                        mNo(m.month)
                      )}
                      <span className="ml-2 align-middle print:hidden @min-[760px]:hidden">
                        <StateBadge m={m} />
                      </span>
                    </td>
                    <Money label="기성" v={m.billed} />
                    <Money label="입금" v={m.received} />
                    <Money label="원가" v={m.cost} />
                    <td data-label="예상이익 변화" className={cx("whitespace-nowrap px-3 py-2 text-right font-semibold", tone(m.profitNet), zero(m.profitNet) && "stack-skip")}>
                      {zero(m.profitNet) ? "—" : signed(m.profitNet)}
                    </td>
                    <td data-label="마감" className="stack-skip whitespace-nowrap px-3 py-2 font-sans">
                      <StateBadge m={m} />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 3. 현장별 */}
      <Card data-testid="year-sites">
        <CardHeader title="3. 현장별" sub={`계약은 승인된 변경공사 포함 · 남은 계약 = 계약 − 기성 누계${r.ended ? " · 원 계약금액과 준공 상태는 지금 기준" : ""}`} />
        {r.sites.length ? (
          <div tabIndex={0} role="region" aria-label="현장별 표 (가로 스크롤)" className="overflow-x-auto border-t border-line">
            <table className="stack-table w-full min-w-[50rem] text-[0.84rem]">
              <thead>
                <tr className="text-left text-[0.74rem] text-ink-3">
                  {["현장", "계약 (남은 계약)", `${year}년 기성 (누계)`, `${year}년 입금`, `${endLabel} 미수`, `${year}년 원가`, "예상이익 변화 (지금 이익률)"].map((h, i) => (
                    <th key={h} className={cx("whitespace-nowrap px-3 py-2 font-semibold first:pl-5", i > 0 && "text-right")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="num">
                {r.sites.map((s) => (
                  <SiteRow key={s.site.id} s={s} year={year} endLabel={endLabel} marginPct={siteFinancials(db, s.site.id).marginPct} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-5 pb-5">
            <EmptyState title={`${year}년에 일한 현장이 없습니다`} desc="현장을 등록하거나 다른 해를 고르세요." />
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-5 @min-[900px]:grid-cols-2">
        {/* 4. 원가·노무 */}
        <Card className="print-card" data-testid="year-cost-mix">
          <CardHeader title="4. 원가가 들어간 곳" sub="공무 확인이 끝난 원가" />
          <ul className="space-y-2 px-5 pb-4 text-[0.86rem]">
            {r.costByCategory.map((c) => (
              <li key={c.category} className="grid grid-cols-[3.9rem_1fr_auto] items-center gap-3">
                <span className="whitespace-nowrap font-semibold">{CATEGORY_LABEL[c.category].split(/\s*\(/)[0]}</span>
                <span className="h-2.5 rounded-r bg-surface-3" aria-hidden>
                  <span className="block h-full rounded-r bg-chart-2" style={{ width: `${t.cost > 0 ? Math.max(0, (c.amount / t.cost) * 100) : 0}%` }} />
                </span>
                <span className="num whitespace-nowrap text-right">
                  {man(c.amount)} <span className="block text-[0.76rem] text-ink-3 @min-[520px]:inline-block @min-[520px]:w-9 @min-[520px]:text-[0.86rem]">{t.cost > 0 ? fmtPct((c.amount / t.cost) * 100, 0) : ""}</span>
                </span>
              </li>
            ))}
            {!r.costByCategory.length && <li className="text-ink-3">{year}년에 확정된 원가가 없습니다.</li>}
          </ul>
          {r.statements.length > 0 && (
            <p className="num border-t border-line px-5 py-3 text-[0.84rem] text-ink-2" data-testid="year-statements">
              노무비 지급명세서 {r.statements.length}달치 · 지급액 합 {man(laborGross)} · {manDays}공수
            </p>
          )}
        </Card>

        {/* 5. 이익을 크게 바꾼 일 */}
        <Card className="print-card" data-testid="year-events">
          <CardHeader title="5. 이익을 크게 바꾼 일" sub="금액이 큰 것부터" />
          {r.topEvents.length ? (
            <ul className="divide-y divide-line border-t border-line text-[0.86rem]">
              {r.topEvents.map((e, i) => (
                <li key={i} className="flex items-baseline gap-3 px-5 py-2.5">
                  <span className="num shrink-0 text-ink-3">{`${Number(e.date.slice(5, 7))}/${Number(e.date.slice(8, 10))}`}</span>
                  <span className="min-w-0 flex-1">
                    <b>{e.site.shortName}</b> {e.text}
                  </span>
                  <span className={cx("num shrink-0 font-semibold", tone(e.amount))}>{signed(e.amount)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-5 text-[0.86rem] text-ink-3">예상이익을 바꾼 일이 없습니다.</p>
          )}
        </Card>

        {/* 6. 변경공사·하자 */}
        <Card className="print-card" data-testid="year-co-defect">
          <CardHeader title="6. 변경공사 · 하자" sub={`${year}년에 있었던 일`} />
          <dl className="divide-y divide-line border-t border-line text-[0.86rem]">
            <Line label="변경공사 등록" value={cnt(r.changeOrders.requested)} />
            <Line label="승인" value={cnt(r.changeOrders.approved)} />
            <Line label="반려" value={cnt(r.changeOrders.rejected)} />
            <Line label={`${endLabel} 결정 전`} value={cnt(r.changeOrders.waiting)} />
            <Line label={r.ended ? "하자 접수 (처리는 지금까지)" : "하자 접수"} value={`${r.defects.total}건${r.defects.total ? ` · 보수 끝 ${r.defects.repaired}건${r.defects.avgDays !== null ? ` (평균 ${r.defects.avgDays}일)` : ""} · 남은 것 ${r.defects.open}건` : ""}`} />
          </dl>
        </Card>

        {/* 7. 거래처별 — 세금계산서 합계표와 맞춰 보기 */}
        <Card className="print-card" data-testid="year-clients">
          <CardHeader title="7. 거래처별 기성" sub="세무사 사무실의 매출처별 세금계산서 합계표와 맞춰 보세요" />
          {r.clients.length ? (
            <ul className="divide-y divide-line border-t border-line text-[0.86rem]">
              {r.clients.map((c) => (
                <li key={c.client} className="flex items-baseline justify-between gap-3 px-5 py-2.5">
                  <span className="min-w-0">
                    {c.client} <span className="num text-ink-3">{c.n}건</span>
                  </span>
                  <span className="num shrink-0 font-semibold">{c.billed.toLocaleString("ko-KR")}원</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-5 pb-4 text-[0.86rem] text-ink-3">{year}년 확정 기성이 없습니다.</p>
          )}
          <p className="border-t border-line px-5 py-3 text-[0.78rem] text-ink-3">
            실적신고를 준비할 때는 위 엑셀의 ‘현장별’ 시트를 쓰세요. 협회 신고 서식은 아닙니다 — 신고 항목·기간·증빙은 그해 협회 안내를 확인하세요.
          </p>
        </Card>
      </div>
    </PageBody>
  );
}

const cnt = (x: { n: number; amount: number }) => (x.n ? `${x.n}건 · ${man(x.amount)}` : "0건");

/** 앞 해와 비교 — 앞 해 기록이 있을 때만 */
function versus(v: number, prev: number | undefined, year: number, ended: boolean): string | undefined {
  if (prev === undefined || zero(prev)) return undefined;
  // 진행 중인 해를 앞 해 열두 달과 빼 보이면 크게 줄어든 것처럼 읽힌다 — 앞 해 전체 금액만 적는다 (D-110)
  if (!ended) return `${year - 1}년 한 해 전체 ${man(prev)}`;
  return `${year - 1}년 ${man(prev)} · ${signed(v - prev)}`;
}

function Tile({ label, value, valueCls, sub, testId }: { label: string; value: string; valueCls?: string; sub?: ReactNode; testId?: string }) {
  return (
    // 휴대폰 — 이름 왼쪽·금액 오른쪽 한 줄 (두 칸으로 나누면 ‘18억 9,776만 원’이 칸 밖으로 나갔다)
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl border border-line px-3.5 py-2.5 @min-[520px]:block @min-[520px]:py-3" data-testid={testId}>
      <p className="text-[0.76rem] font-semibold text-ink-3">{label}</p>
      <p className={cx("num whitespace-nowrap text-[1.08rem] font-extrabold @min-[520px]:text-[1.15rem]", valueCls)}>{value}</p>
      {sub && <p className="num w-full text-right text-[0.74rem] text-ink-3 @min-[520px]:text-left">{sub}</p>}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-5 py-2.5">
      <dt className="shrink-0 text-ink-2">{label}</dt>
      <dd className="num text-right font-semibold">{value}</dd>
    </div>
  );
}

const StateBadge = ({ m }: { m: YearMonth }) => <Badge tone={m.changes || m.state === "open" ? "warn" : m.state === "confirmed" ? "ok" : "neutral"}>{yearStateText(m)}</Badge>;

function Money({ label, v, cls }: { label: string; v: number; cls?: string }) {
  return (
    <td data-label={label} className={cx("whitespace-nowrap px-3 py-2 text-right", cls, zero(v) && "stack-skip")}>
      {dash(v)}
    </td>
  );
}

function Pair({ label, main, sub, mainCls, warn }: { label: string; main: string; sub: string; mainCls?: string; warn?: boolean }) {
  return (
    <td data-label={label} className="whitespace-nowrap px-3 py-2.5 text-right">
      <span className={cx("font-semibold", mainCls)}>{main}</span>
      <span className={cx("block text-[0.74rem]", warn ? "font-semibold text-err" : "text-ink-3")}>{sub}</span>
    </td>
  );
}

function SiteRow({ s, year, endLabel, marginPct }: { s: YearSite; year: number; endLabel: string; marginPct: number }) {
  return (
    <tr className="border-t border-line" data-testid="year-site-row" data-site={s.site.id}>
      <td className="stack-full min-w-[8.5rem] px-3 py-2.5 pl-5 font-sans">
        <Link href={`/sites/${s.site.id}`} className="font-bold hover:text-theme-ink">
          {s.site.shortName}
        </Link>
        {s.site.status === "completed" && <span className="ml-1 text-[0.74rem] text-ink-3">준공{s.completedDate ? ` ${fmtDate(s.completedDate)}` : ""}</span>}
        {s.site.clientName && <span className="block text-[0.74rem] text-ink-3">{s.site.clientName}</span>}
        {s.quiet && <span className="block text-[0.74rem] text-ink-3" data-testid="year-site-quiet">{year}년 움직임 없음 — 남은 돈·계약만</span>}
      </td>
      <Pair label="계약 (남은 계약)" main={man(s.adjusted)} sub={`남음 ${zero(s.left) ? "0원" : man(s.left)}`} warn={s.left < 0 && !zero(s.left)} />
      <Pair label={`${year}년 기성 (누계)`} main={dash(s.billed)} sub={`누계 ${man(s.billedTotal)}`} />
      <Money label={`${year}년 입금`} v={s.received} />
      <Money label={`${endLabel} 미수`} v={s.outstandingAtEnd} />
      <Money label={`${year}년 원가`} v={s.costTotal} />
      <Pair label="예상이익 변화 (지금 이익률)" main={zero(s.profitNet) ? "—" : signed(s.profitNet)} mainCls={tone(s.profitNet)} sub={fmtPct(marginPct)} />
    </tr>
  );
}

/**
 * 달마다 막대 — 기성·입금·원가를 같은 눈금으로 세 줄로 나눈다.
 * 한 그래프에 색 세 가지로 겹치면 일부 테마에서 색이 비슷해 구분되지 않아, 줄 이름으로 구분한다. 자세한 숫자는 바로 아래 표.
 */
function MonthStrips({ months, canOpen, onPick }: { months: YearMonth[]; canOpen: (m: string) => boolean; onPick: (m: string) => void }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.billed, m.received, m.cost]));
  const rows = [
    { key: "billed", label: "기성" },
    { key: "received", label: "입금" },
    { key: "cost", label: "원가" },
  ] as const;
  const some = months.some((m) => m.hasMoney);
  if (!some) return null;
  return (
    <div className="px-5 pb-4" data-testid="year-chart">
      {rows.map((row) => {
        const peak = months.reduce((a, m) => (m[row.key] > a[row.key] ? m : a), months[0]);
        return (
          <div key={row.key} className="mb-2 grid grid-cols-[2.4rem_1fr] items-end gap-2">
            <span className="pb-0.5 text-[0.78rem] font-semibold text-ink-2">{row.label}</span>
            <div className="grid h-14 grid-cols-12 items-end gap-[2px] border-b border-line">
              {months.map((m) => {
                const v = m[row.key];
                const future = m.state === "future";
                return (
                  <button
                    key={m.month}
                    type="button"
                    disabled={future || !canOpen(m.month)}
                    onClick={() => onPick(m.month)}
                    title={future ? undefined : `${mNo(m.month)} ${row.label} ${man(v)}`}
                    aria-label={`${mNo(m.month)} ${row.label} ${future ? "아직" : man(v)}`}
                    className="group relative flex h-full flex-col items-center justify-end"
                  >
                    {m === peak && v > 0 && <span className="num absolute top-0 whitespace-nowrap text-[0.66rem] font-semibold text-ink-2">{man(v)}</span>}
                    {v > 0 && <span className="block w-full max-w-6 rounded-t bg-chart-2 group-hover:opacity-75" style={{ height: `${Math.max(3, (v / max) * 72)}%` }} />}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="grid grid-cols-[2.4rem_1fr] gap-2">
        <span />
        <div className="num grid grid-cols-12 gap-[2px] text-center text-[0.7rem] text-ink-3" aria-hidden>
          {months.map((m) => (
            <span key={m.month}>{Number(m.month.slice(5))}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
