"use client";

/**
 * 거래처 내역서 (D-112) — 기성·입금·공제를 날짜순으로, 남은 금액까지 한 장. 본사가 인쇄·PDF·엑셀로 거래처에 보낸다.
 * 거래처에 나가는 문서라 메모·연락 기록·이익·기성의 받기로 한 날은 없다 (계산과 싣는 것: lib/domain/clientLedger).
 */
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileSpreadsheet, Lock, Printer } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { XLSX_MIME, downloadBytes } from "@/lib/browser/download";
import { useDocTitle } from "@/lib/browser/docTitle";
import { CENTS, centsNote, clientLedger, ledgerClients, ledgerTitle, ledgerWorkbook, type ClientLedger, type LedgerLine } from "@/lib/domain/clientLedger";
import { similarClients } from "@/lib/domain/collections";
import { fmtDate, fmtMan, todayIso } from "@/lib/domain/format";
import { writeXlsx } from "@/lib/domain/xlsx";
import { IS_LIVE } from "@/lib/mode";
import { FitNumber } from "@/components/domain/Widgets";
import { PhoneNote, useRecipient } from "@/components/docs/Recipient";
import { LogoMark } from "@/components/shell/Logo";
import { useToast } from "@/components/ui/Toast";
import { Button, DemoBadge, EmptyState, PageSkeleton, cx, inputCls } from "@/components/ui/primitives";

const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;
const num = (v: number) => Math.round(v).toLocaleString("ko-KR");
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export default function StatementPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Statement />
    </Suspense>
  );
}

function Statement() {
  const { db, role } = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [sign, setSign] = useState(false);
  const today = todayIso();
  const clients = useMemo(() => (db ? ledgerClients(db, today) : []), [db, today]);
  const asked = params.get("client") ?? "";
  const client = clients.find((c) => c.key === asked) ?? clients[0];
  // 없는 날짜(2월 30일)는 받지 않는다 — 이월과 기간에 두 번 세어질 수 있다
  const okDay = (v: string | null) => (v && DAY.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : "");
  // 끝 날짜는 오늘까지 · 시작이 끝보다 늦으면 처음부터
  const to = [okDay(params.get("to")) || today, today].sort()[0];
  const first = client ? (client.since < to ? client.since : to) : today;
  const fromQ = okDay(params.get("from"));
  const from = fromQ && fromQ <= to ? fromQ : first;
  const l = useMemo(() => (db && client ? clientLedger(db, client.key, from, to) : null), [db, client, from, to]);
  const rcpt = useRecipient(client?.key ?? "");
  useDocTitle(l && (role === "ceo" || role === "manager") ? ledgerTitle(l) : null);
  if (!db) return <PageSkeleton />;
  if (role !== "ceo" && role !== "manager")
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState icon={<Lock size={26} />} title="본사만 볼 수 있습니다" desc="거래처 내역서는 본사가 거래처에 내는 문서입니다." />
      </div>
    );
  if (!l || !client)
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState title="아직 기성·입금 기록이 없습니다" desc="기성이나 입금을 넣으면 거래처별 내역서를 만들 수 있습니다." action={<Link href="/finance"><Button>기성·수금으로</Button></Link>} />
      </div>
    );
  const go = (o: { client?: string; from?: string; to?: string }) => {
    const next = new URLSearchParams();
    next.set("client", o.client ?? client.key);
    const f = o.from ?? (o.client ? "" : fromQ);
    // 거래처를 바꾸면 기간도 처음부터 오늘까지 — 앞 거래처에서 고른 끝 날짜가 남아 ‘남은 금액 0’으로 보이지 않게
    const t = o.to ?? (o.client ? "" : okDay(params.get("to")));
    if (f) next.set("from", f);
    if (t && t !== today) next.set("to", t);
    router.replace(`/finance/statement?${next}`, { scroll: false });
  };
  const alike = similarClients(db.sites).find((g) => g.includes(client.key));
  const year = Number(today.slice(0, 4));
  const presets: [string, string, string][] = [
    ["처음부터", "", today],
    [`${year}년`, `${year}-01-01`, today],
    [`${year - 1}년`, `${year - 1}-01-01`, `${year - 1}-12-31`],
  ];
  const excel = () => {
    const f = ledgerWorkbook(db, l, new Date(), rcpt.to);
    if (!f.ok) return toast.push({ tone: "err", title: "엑셀 숫자가 화면과 다릅니다 — 보내지 말고 개발 담당에게 알려 주세요" });
    downloadBytes(f.filename, writeXlsx(f.sheets), XLSX_MIME);
    toast.push({ tone: "ok", title: "거래처 내역서 엑셀을 내려받았습니다", desc: `${l.closing < 0 && !l.settled ? `기성보다 더 받은 금액 ${won(-l.closing)}` : `남은 금액 ${won(l.settled ? 0 : l.closing)}`} — 화면과 같음` });
  };
  return (
    <div className="bg-[#F6F5F3] print:bg-white" data-testid="statement">
      <header className="no-print border-b border-line bg-surface/95">
        <div className="mx-auto flex min-h-16 max-w-[960px] flex-wrap items-center gap-2 px-4 py-2">
          <Link href="/finance#collect" className="press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-[0.9rem] font-bold text-ink-2 hover:bg-surface-3">
            <ArrowLeft size={17} aria-hidden /> 기성·수금
          </Link>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <DemoBadge compact />
            <Button icon={<FileSpreadsheet size={17} />} onClick={excel} data-testid="statement-xlsx">
              엑셀
            </Button>
            <Button variant="cta" icon={<Printer size={17} />} onClick={() => window.print()} data-testid="statement-print">
              인쇄·PDF
            </Button>
          </span>
        </div>
      </header>
      <div className="mx-auto max-w-[960px] space-y-3 px-4 py-5 print:max-w-none print:p-0">
        <div className="no-print rounded-2xl border border-line bg-surface p-4" data-testid="statement-options">
          {/* 주소의 거래처를 찾지 못했을 때 말없이 다른 거래처 문서를 보여 주면 잘못 보낼 수 있다 */}
          {asked && client.key !== asked && (
            <p className="mb-3 rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" role="status" data-testid="statement-other-client">
              ‘{asked}’의 기성·입금 기록이 없어 <b>{client.key}</b> 내역서를 보여 줍니다. 보내기 전에 거래처를 확인하세요.
            </p>
          )}
          <div className="flex flex-wrap items-start gap-3">
            <label className="min-w-0 flex-1 basis-60 text-[0.82rem] font-semibold">
              거래처
              <select className={cx(inputCls, "mt-1")} value={client.key} onChange={(e) => go({ client: e.target.value })} data-testid="statement-client">
                {clients.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.key} — {c.left > CENTS ? `남은 돈 ${fmtMan(c.left)}` : c.left < -CENTS ? `더 받음 ${fmtMan(-c.left)}` : "다 받음"}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[0.82rem] font-semibold">
              시작
              <input type="date" className={cx(inputCls, "mt-1")} value={from} max={to} onChange={(e) => e.target.value && go({ from: e.target.value })} data-testid="statement-from" />
            </label>
            <label className="text-[0.82rem] font-semibold">
              끝
              <input type="date" className={cx(inputCls, "mt-1")} value={to} max={today} onChange={(e) => e.target.value && go({ to: e.target.value })} data-testid="statement-to" />
            </label>
          </div>
          <div className="mt-3">{rcpt.field}</div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {presets.map(([label, f, t]) => {
              const on = to === t && (f ? from === f : !fromQ);
              return (
                <button key={label} type="button" aria-pressed={on} className={cx("press min-h-9 rounded-full border px-3 text-[0.8rem] font-semibold", on ? "border-active bg-active/10 text-ink" : "border-line text-ink-2")} onClick={() => router.replace(`/finance/statement?${new URLSearchParams({ client: client.key, ...(f ? { from: f } : {}), ...(t !== today ? { to: t } : {}) })}`, { scroll: false })}>
                  {label}
                </button>
              );
            })}
            <label className="ml-auto inline-flex min-h-9 items-center gap-2 text-[0.82rem] font-semibold">
              <input type="checkbox" className="size-4" checked={sign} onChange={(e) => setSign(e.target.checked)} data-testid="statement-sign" />
              잔액 확인 서명란 넣기
            </label>
          </div>
          {/* 이름을 조금 다르게 적은 현장은 빠져 있을 수 있다 — 반쪽 내역서를 보내지 않게 (D-113) */}
          {alike && (
            <p className="mt-3 rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" data-testid="statement-alike">
              이름이 비슷한 거래처가 있습니다: {alike.filter((n) => n !== client.key).join(" · ")}. 같은 회사라면 이 내역서에 그 현장이 빠져 있습니다 —{" "}
              <Link href="/admin" className="underline underline-offset-2">운영 관리 → 현장</Link>에서 원청·발주처 이름을 똑같이 맞추세요.
            </p>
          )}
          <p className="mt-3 text-[0.78rem] text-ink-3">
            거래처에 보내는 문서입니다. 연락 기록·메모·이익은 넣지 않습니다. 보내기 전에 기성·입금이 빠짐없이 들어갔는지 확인하세요.
            <PhoneNote phone={db.settings?.publicPhone} />
          </p>
        </div>
        <LedgerDoc l={l} to={rcpt.to} company={db.company.name} phone={db.settings?.publicPhone} today={today} sign={sign} />
      </div>
    </div>
  );
}

function LedgerDoc({ l, to, company, phone, today, sign }: { l: ClientLedger; to: string; company: string; phone?: string; today: string; sign: boolean }) {
  const over = l.closing < 0 && !l.settled;
  const left = l.settled ? 0 : Math.abs(l.closing);
  const leftSub = [
    l.closingWithVat !== undefined && !over && left > 0 ? `부가세 포함 ${num(l.closingWithVat)}` : "",
    l.opening > 0 && !over && left > 0 ? `기간 전 남은 금액 ${num(l.opening)} 포함` : "",
  ].filter(Boolean);
  const four = l.retentionNotDue > 0 && !over;
  return (
    <article className="@container rounded-2xl border border-line bg-surface p-5 shadow-card print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-8" data-testid="statement-doc">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-ink pb-4">
        <div className="flex items-center gap-3">
          <LogoMark size={34} />
          <div>
            <p className="text-[0.8rem] font-extrabold tracking-[0.04em] text-ink-2">{company}</p>
            <h1 className="text-[1.45rem] font-extrabold leading-tight">거래처 내역서</h1>
          </div>
        </div>
        <div className="w-full min-w-0 text-[0.85rem] sm:w-auto sm:max-w-[60%] sm:text-right print:w-auto print:max-w-[60%] print:text-right">
          <p className="font-bold [overflow-wrap:anywhere]" data-testid="statement-to-name">{to}</p>
          {l.sites.length === 1 && <p className="text-ink-2 [overflow-wrap:anywhere]" data-testid="statement-site">현장: {l.sites[0].name}</p>}
          <p className="num text-ink-2">
            {fmtDate(l.from)} ~ {fmtDate(l.to)}
          </p>
          <p className="num text-[0.78rem] text-ink-2">작성일 {fmtDate(today)}</p>
          {!IS_LIVE && <p className="mt-0.5 text-[0.74rem] font-bold text-[#7A5200]">DEMO · 가상 시연 데이터</p>}
        </div>
      </header>

      <section className={cx("mt-5 grid grid-cols-1 gap-3 min-[30rem]:grid-cols-2", four ? "@min-[760px]:grid-cols-4 print:grid-cols-4" : "@min-[600px]:grid-cols-3 print:grid-cols-3")} aria-label="요약">
        <Kpi label="기간 기성" value={num(l.billed)} />
        <Kpi label="기간 입금" value={num(l.received)} sub={l.deducted ? `공제 ${num(l.deducted)}` : undefined} />
        <Kpi label={over ? "기성보다 더 받은 금액" : `남은 금액 (${fmtDate(l.to)})`} value={num(left)} strong testId="statement-closing" sub={leftSub.join(" · ") || undefined} />
        {four && <Kpi label="받을 날 전 유보금을 뺀 금액" value={num(l.payable)} sub={`유보금 ${num(l.retentionNotDue)}`} testId="statement-payable" />}
      </section>
      <p className="mt-2 text-[0.76rem] text-ink-3">단위 원 · 공급가액(부가세 별도). 부가세 포함 금액은 10%로 계산한 값입니다.{over || l.lines.some((x) => x.balance < 0) ? " ‘-’는 기성보다 먼저 받은 금액입니다." : ""}{l.settled && l.closing ? ` ${centsNote(l)}` : ""}</p>

      <h2 className="mt-6 border-b border-line pb-1.5 text-[1.02rem] font-extrabold [break-after:avoid]">날짜순 내역</h2>
      <div className="@container">
        <table className="stack-table stack-inset w-full text-[0.84rem] print:text-[8.5pt]" data-testid="statement-lines">
          <thead>
            <tr className="border-b border-line text-left text-[0.74rem] text-ink-3">
              <th className="py-2 pr-2">날짜</th>
              <th className="py-2 pr-2">현장 · 내용</th>
              <th className="py-2 pl-2 text-right">기성</th>
              <th className="py-2 pl-2 text-right">입금</th>
              <th className="py-2 pl-2 text-right">공제</th>
              <th className="py-2 pl-2 text-right">남은 금액</th>
            </tr>
          </thead>
          <tbody>
            {l.opening !== 0 && (
              <tr className="border-b border-line bg-surface-2 print:bg-white" data-testid="statement-opening">
                <td className="num py-2 pr-2">{fmtDate(l.from)}</td>
                <td className="py-2 pr-2 font-semibold">이월 — 이 날짜 전까지 남은 금액</td>
                <td className="stack-skip" />
                <td className="stack-skip" />
                <td className="stack-skip" />
                <td data-label="남은 금액" className="num py-2 pl-2 text-right font-bold">{num(l.opening)}</td>
              </tr>
            )}
            {l.lines.map((x) => (
              <Line key={`${x.kind}-${x.id}`} x={x} many={l.sites.length > 1} />
            ))}
            {!l.lines.length && (
              <tr>
                <td colSpan={6} className="stack-full py-4 text-ink-3">이 기간에는 기성·입금이 없습니다.</td>
              </tr>
            )}
            {/* 표 꼬리(tfoot)로 두면 인쇄할 때 쪽마다 되풀이되어, 그 쪽 마지막 잔액과 합계가 달라 보인다 */}
            <tr className="border-t-2 border-ink font-bold @max-[759px]:hidden! print:table-row! [break-inside:avoid]" data-testid="statement-total">
              <td className="py-2 pr-2" colSpan={2}>기간 합계</td>
              <td className="num py-2 pl-2 text-right">{num(l.billed)}</td>
              <td className="num py-2 pl-2 text-right">{num(l.received)}</td>
              <td className="num py-2 pl-2 text-right">{l.deducted ? num(l.deducted) : "—"}</td>
              <td className="num py-2 pl-2 text-right">{num(l.closing)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      {l.bySite.length > 1 && (
        <section className="mt-6 [break-inside:avoid]" data-testid="statement-sites">
          <h2 className="border-b border-line pb-1.5 text-[1.02rem] font-extrabold">현장별 남은 금액</h2>
          <ul className="divide-y divide-line text-[0.86rem]">
            {l.bySite.map((s) => (
              <li key={s.site.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">{s.site.name}</span>
                <b className="num">{won(s.left)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      {l.retentions.length > 0 && (
        <section className="mt-6 [break-inside:avoid]" data-testid="statement-retention">
          <h2 className="border-b border-line pb-1.5 text-[1.02rem] font-extrabold">유보금{l.closing >= l.retentionTotal ? " (남은 금액에 들어 있음)" : ""}</h2>
          <ul className="divide-y divide-line text-[0.86rem]">
            {l.retentions.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {l.sites.length > 1 ? `${r.site.name} · ` : ""}
                  <span className="num">{fmtDate(r.date)}</span> 유보 · 받을 예정일 {r.dueDate ? <span className="num">{fmtDate(r.dueDate)}</span> : "미정"}
                </span>
                <b className="num">{won(r.left)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-6 text-[0.8rem] text-ink-2 [break-inside:avoid]">
        <p>저희 장부를 기준으로 정리한 내역이며 세금계산서가 아닙니다. 금액이 다르면 알려 주세요.{phone ? <> 전화 <b className="num whitespace-nowrap">{phone}</b></> : null}</p>
        {sign && (
          <div className="mt-5 rounded-xl border border-line p-4" data-testid="statement-signbox">
            <p className="font-semibold">
              {fmtDate(l.to)} 현재{" "}
              {over
                ? `기성보다 ${won(left)}(부가세 별도)을 더 지급한 상태임을 확인합니다.`
                : left > 0
                  ? `남은 금액이 ${won(left)}(부가세 별도${l.closingWithVat !== undefined ? ` · 부가세 포함 ${won(l.closingWithVat)}` : ""})임을 확인합니다.`
                  : "남은 금액이 없음을 확인합니다."}
            </p>
            <p className="mt-5 flex flex-wrap justify-end gap-x-8 gap-y-3">
              <span>확인일 ________년 ____월 ____일</span>
              <span>거래처 ____________________ (서명 또는 인)</span>
            </p>
          </div>
        )}
      </footer>
    </article>
  );
}

function Line({ x, many }: { x: LedgerLine; many: boolean }) {
  const cell = (label: string, on: boolean, v: number) => (
    <td data-label={label} className={cx("num whitespace-nowrap py-2 pl-2 text-right print:py-1", !on && "stack-skip")}>
      {on ? num(v) : ""}
    </td>
  );
  return (
    <tr className="border-b border-line/70 [break-inside:avoid]" data-testid="statement-line" data-kind={x.kind}>
      <td className="num whitespace-nowrap py-2 pr-2 print:py-1">{fmtDate(x.date)}</td>
      <td className="py-2 pr-2 print:py-1">
        <b>{x.label}</b>
        {many && <span className="block text-[0.76rem] text-ink-3 [overflow-wrap:anywhere] print:text-[7.5pt] print:leading-tight">{x.site.name}</span>}
      </td>
      {cell("기성", x.kind === "billing", x.amount)}
      {cell("입금", x.kind === "payment", x.amount)}
      {cell("공제", x.kind === "deduction", x.amount)}
      <td data-label="남은 금액" className="num whitespace-nowrap py-2 pl-2 text-right font-semibold print:py-1">{num(x.balance)}</td>
    </tr>
  );
}

function Kpi({ label, value, sub, strong, testId }: { label: string; value: string; sub?: string; strong?: boolean; testId?: string }) {
  return (
    <div className={cx("min-w-0 rounded-xl border px-3 py-2.5 print:bg-white", strong ? "border-ink bg-surface" : "border-line bg-surface-2")} data-testid={testId}>
      <p className="text-[0.74rem] font-semibold text-ink-3">{label}</p>
      <p className="num font-extrabold leading-tight">
        <FitNumber rem={1.1}>{value}</FitNumber>
      </p>
      {sub && <p className="num text-[0.74rem] text-ink-2">{sub}</p>}
    </div>
  );
}
