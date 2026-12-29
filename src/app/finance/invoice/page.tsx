"use client";

/**
 * 기성 청구서 (D-114) — 기성 하나를 발주처에 내는 한 장. 인쇄·PDF·엑셀.
 * 거래처에 나가는 문서라 이익·원가·공정률·메모는 없다. 보내기 전에 볼 것(승인 전 변경공사 등)은 본사 화면에만 (계산: lib/domain/billInvoice).
 */
import Link from "next/link";
import { Fragment, Suspense, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, FileSpreadsheet, Lock, Printer } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { XLSX_MIME, downloadBytes } from "@/lib/browser/download";
import { useDocTitle } from "@/lib/browser/docTitle";
import { billInvoice, invoiceFileTitle, invoiceTitle, invoiceVat, invoiceWorkbook, koreanAmount, type BillInvoice, type VatMode } from "@/lib/domain/billInvoice";
import { clientAddress } from "@/lib/domain/collections";
import { fmtDate, fmtMan } from "@/lib/domain/format";
import { writeXlsx } from "@/lib/domain/xlsx";
import { IS_LIVE } from "@/lib/mode";
import { LogoMark } from "@/components/shell/Logo";
import { useToast } from "@/components/ui/Toast";
import { Button, DemoBadge, EmptyState, PageSkeleton, Segmented, cx, inputCls } from "@/components/ui/primitives";

const num = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString("ko-KR")}`;
/** 입금 계좌는 이 기기에만 기억한다 — 서버·백업에 넣지 않는다 */
const BANK_KEY = "tk-site-intel:invoice-bank";

export default function InvoicePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Invoice />
    </Suspense>
  );
}

function Invoice() {
  const { db, role } = useMe();
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  const [mode, setMode] = useState<VatMode>("taxed");
  const [bank, setBank] = useState("");
  // 고친 차수 — 그 기성에만, 저장하지 않는다
  const [typed, setTyped] = useState<{ id: string; round: string } | null>(null);
  useEffect(() => {
    try {
      setBank(localStorage.getItem(BANK_KEY) ?? "");
    } catch {
      /* 저장소를 못 쓰면 매번 적는다 */
    }
  }, []);
  // 청구일 뒤에 승인된 변경공사 넣기 — 그 기성에만
  const [later, setLater] = useState<string | null>(null);
  const hq = role === "ceo" || role === "manager";
  const bills = (db?.billings ?? []).filter((b) => b.status === "confirmed" && db!.sites.some((s) => s.id === b.siteId)).sort((a, b) => b.billedDate.localeCompare(a.billedDate) || b.round - a.round);
  const asked = params.get("id") ?? "";
  const picked = bills.find((b) => b.id === asked) ?? bills[0];
  const inv = db && picked ? billInvoice(db, picked.id, { withLater: later === picked.id }) : null;
  const round = !picked ? "" : typed?.id === picked.id ? typed.round : picked.round ? String(picked.round) : "";
  useDocTitle(hq && inv ? invoiceFileTitle(inv, round) : null);
  if (!db) return <PageSkeleton />;
  if (!hq)
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState icon={<Lock size={26} />} title="본사만 볼 수 있습니다" desc="기성 청구서는 본사가 발주처에 내는 문서입니다." />
      </div>
    );
  if (!inv || !picked)
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState title="아직 기성이 없습니다" desc="기성·수금에서 기성을 넣으면 청구서를 만들 수 있습니다." action={<Link href="/finance"><Button>기성·수금으로</Button></Link>} />
      </div>
    );
  const keepBank = (v: string) => {
    setBank(v);
    try {
      if (v.trim()) localStorage.setItem(BANK_KEY, v);
      else localStorage.removeItem(BANK_KEY);
    } catch {
      /* 기억하지 못해도 이번 문서에는 들어간다 */
    }
  };
  const excel = () => {
    const f = invoiceWorkbook(db, inv, { mode, round, bank });
    downloadBytes(f.filename, writeXlsx(f.sheets), XLSX_MIME);
    toast.push({ tone: "ok", title: "기성 청구서 엑셀을 내려받았습니다", desc: `청구 금액 ${num(inv.now + invoiceVat(inv.now, mode))}원` });
  };
  const c = inv.check;
  return (
    <div className="bg-[#F6F5F3] print:bg-white" data-testid="invoice">
      <header className="no-print border-b border-line bg-surface/95">
        <div className="mx-auto flex min-h-16 max-w-[960px] flex-wrap items-center gap-2 px-4 py-2">
          <Link href="/finance" className="press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-[0.9rem] font-bold text-ink-2 hover:bg-surface-3">
            <ArrowLeft size={17} aria-hidden /> 기성·수금
          </Link>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <DemoBadge compact />
            <Button icon={<FileSpreadsheet size={17} />} onClick={excel} data-testid="invoice-xlsx">
              엑셀
            </Button>
            <Button variant="cta" icon={<Printer size={17} />} onClick={() => window.print()} data-testid="invoice-print">
              인쇄·PDF
            </Button>
          </span>
        </div>
      </header>
      <div className="mx-auto max-w-[960px] space-y-3 px-4 py-5 print:max-w-none print:p-0">
        <div className="no-print space-y-3 rounded-2xl border border-line bg-surface p-4" data-testid="invoice-options">
          {asked && picked.id !== asked && (
            <p className="rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" role="status" data-testid="invoice-missing">
              찾는 기성이 없습니다 (취소됐을 수 있습니다). 가장 최근 기성을 보여 줍니다 — 보내기 전에 현장과 금액을 확인하세요.
            </p>
          )}
          <label className="block text-[0.82rem] font-semibold">
            기성
            <select className={cx(inputCls, "mt-1")} value={picked.id} onChange={(e) => router.replace(`/finance/invoice?id=${encodeURIComponent(e.target.value)}`, { scroll: false })} data-testid="invoice-pick">
              {bills.map((b) => (
                <option key={b.id} value={b.id}>
                  {db.sites.find((s) => s.id === b.siteId)?.shortName} {b.round ? `${b.round}차` : "이관"} · {fmtDate(b.billedDate)} · {fmtMan(b.amount)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <div className="text-[0.82rem] font-semibold">
              <span className="mb-1 block">부가세</span>
              <Segmented label="부가세" value={mode} onChange={setMode} options={[{ value: "taxed", label: "10%", testId: "invoice-vat-taxed" }, { value: "exempt", label: "면세", testId: "invoice-vat-exempt" }]} />
            </div>
            <label className="block text-[0.82rem] font-semibold">
              <span className="mb-1 block">차수</span>
              <input className={cx(inputCls, "w-24!")} inputMode="numeric" value={round} maxLength={4} onChange={(e) => setTyped({ id: picked.id, round: e.target.value })} autoComplete="off" data-testid="invoice-round" />
            </label>
            <label className="min-w-0 flex-1 basis-60 text-[0.82rem] font-semibold">
              입금 계좌 (선택 · 이 기기에만 기억)
              <input className={cx(inputCls, "mt-1")} value={bank} maxLength={80} onChange={(e) => keepBank(e.target.value)} placeholder="예) ○○은행 000-0000-0000 (주)태강지엘텍" autoComplete="off" data-testid="invoice-bank" />
            </label>
          </div>
          {(c.over > 0 || c.waiting.n > 0 || c.later.n > 0 || inv.contract <= 0) && (
            <ul className="space-y-1 rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" data-testid="invoice-check">
              {inv.contract <= 0 && <li>이 현장에 원 계약금액이 없습니다 — 그래서 계약금액·비율·잔여 계약 줄을 싣지 않았습니다. 운영 관리 → 현장에서 넣으세요.</li>}
              {c.over > 0 && <li>누계 기성이 계약금액보다 {fmtMan(c.over)} 많습니다 — 변경공사 승인이 빠졌는지, 기성을 두 번 넣지 않았는지 확인하세요.</li>}
              {c.waiting.n > 0 && <li>아직 승인되지 않은 변경공사 {c.waiting.n}건 {fmtMan(c.waiting.amount)}은 계약금액에 넣지 않았습니다.</li>}
              {c.later.n > 0 && (
                <li>
                  청구일 뒤에 승인된 변경공사가 {c.later.n}건 {fmtMan(c.later.amount)} 있습니다.
                  <label className="mt-1 flex min-h-9 items-center gap-2">
                    <input type="checkbox" className="size-4" checked={later === picked.id} onChange={(e) => setLater(e.target.checked ? picked.id : null)} data-testid="invoice-later" />
                    계약금액에 넣기 (앱에 늦게 적었을 뿐 청구 전에 승인받았을 때)
                  </label>
                </li>
              )}
            </ul>
          )}
          <p className="text-[0.78rem] text-ink-3">차수는 이 앱에서 센 것입니다 — 발주처의 차수와 다르면 고치세요(저장되지 않습니다). 선금과 유보금 정산은 들어 있지 않습니다. 발주처가 정한 양식이 따로 있으면 그 양식에 옮겨 적으세요. 이 안내는 인쇄되지 않습니다.</p>
        </div>
        <InvoiceDoc i={inv} round={round} mode={mode} bank={bank.trim()} company={db.company.name} phone={db.settings?.publicPhone} />
      </div>
    </div>
  );
}

function InvoiceDoc({ i, round, mode, bank, company, phone }: { i: BillInvoice; round: string; mode: VatMode; bank: string; company: string; phone?: string }) {
  const vat = invoiceVat(i.now, mode);
  const pay = i.now + vat;
  const pct = (v?: number) => (v === undefined ? "" : `${v}%`);
  const row = (label: string, v: number, p?: string, strong = false) => (
    // 좁은 화면(큰 글씨 휴대폰)에서는 이름 아래에 금액 — 옆으로 밀리지 않게
    <tr className={cx("border-b border-line @max-[320px]:flex @max-[320px]:flex-wrap @max-[320px]:justify-end @max-[320px]:py-2", strong && "bg-surface-2 font-bold print:bg-white")}>
      <th scope="row" className={cx("px-2 py-2.5 text-left @max-[320px]:basis-full @max-[320px]:py-0", strong ? "font-bold" : "font-medium")}>{label}</th>
      <td className="num whitespace-nowrap py-2.5 pl-2 text-right @max-[320px]:py-0 @max-[320px]:pr-2">{num(v)}</td>
      <td className={cx("num whitespace-nowrap py-2.5 pl-3 pr-2 text-right text-ink-2 @max-[320px]:py-0 @max-[320px]:pl-0", !p && "@max-[320px]:hidden")}>{p}</td>
    </tr>
  );
  return (
    <article className="rounded-2xl border border-line bg-surface p-5 shadow-card print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-8" data-testid="invoice-doc">
      <header className="border-b-2 border-ink pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <LogoMark size={34} />
          <div>
            <p className="text-[0.8rem] font-extrabold tracking-[0.04em] text-ink-2">{company}</p>
            <h1 className="text-[1.45rem] font-extrabold leading-tight" data-testid="invoice-title">{invoiceTitle(round)}</h1>
          </div>
          {!IS_LIVE && <p className="ml-auto text-[0.74rem] font-bold text-[#7A5200]">DEMO · 가상 시연 데이터</p>}
        </div>
      </header>
      <dl className="mt-4 grid grid-cols-1 gap-x-8 text-[0.88rem] sm:grid-cols-2 print:grid-cols-2">
        <Info k="받는 곳" v={i.client ? clientAddress(i.client) : ""} />
        <Info k="청구일" v={fmtDate(i.billing.billedDate)} />
        <Info k="공사명" v={i.site.name} />
        <Info k="공사 기간" v={i.site.startDate && i.site.endDate ? <><span className="inline-block whitespace-nowrap">{fmtDate(i.site.startDate)} ~</span> <span className="inline-block whitespace-nowrap">{fmtDate(i.site.endDate)}</span></> : ""} />
      </dl>

      <section className="mt-5 rounded-xl border-2 border-ink p-4" aria-label="청구 금액">
        <p className="text-[0.82rem] font-semibold text-ink-2">청구 금액</p>
        <p className="mt-0.5 text-[1.05rem] font-bold leading-snug [overflow-wrap:anywhere]" data-testid="invoice-pay">
          일금 {koreanAmount(pay)}원정 <span className="num inline-block max-w-full">(₩<Commas v={num(pay)} />)</span>
        </p>
        <p className="num mt-1 text-[0.82rem] text-ink-2" data-testid="invoice-vat">
          <span className="inline-block">공급가액 {num(i.now)}</span> · <span className="inline-block">부가세 {mode === "exempt" ? "면세" : num(vat)}</span>
        </p>
      </section>

      <div className="@container mt-5">
      <table className="w-full text-[0.9rem] print:[&_td]:text-[10.5pt]! print:[&_th]:text-[10.5pt]!" data-testid="invoice-table">
        <caption className="pb-1.5 text-left text-[0.76rem] text-ink-3">단위 원 · 공급가액(부가세 별도)</caption>
        <thead className="@max-[320px]:sr-only">
          <tr className="border-y border-ink text-[0.78rem] text-ink-2">
            <th scope="col" className="py-2 pl-2 text-left">구분</th>
            <th scope="col" className="py-2 pl-2 text-right">금액</th>
            <th scope="col" className="py-2 pl-3 pr-2 text-right">계약 대비</th>
          </tr>
        </thead>
        <tbody>
          {i.contract > 0 && row("원 계약금액", i.contract)}
          {i.contract > 0 && i.change !== 0 && row("승인된 변경공사", i.change)}
          {i.contract > 0 && i.change !== 0 && row("계약금액 (변경 포함)", i.adjusted, i.pct ? "100%" : "")}
          {row("전회까지 기성 누계", i.before, pct(i.pct?.before))}
          {row("금회 기성", i.now, pct(i.pct?.now), true)}
          {row("기성 누계", i.total, pct(i.pct?.total))}
          {i.contract > 0 && row("잔여 계약금액", i.left)}
        </tbody>
      </table>
      </div>

      <footer className="mt-6 text-[0.88rem] [break-inside:avoid]">
        <p>위와 같이 기성금을 청구합니다. 세금계산서{mode === "exempt" ? "(계산서)" : ""}는 따로 발행합니다.</p>
        {bank && (
          <p className="mt-2 [overflow-wrap:anywhere]" data-testid="invoice-bank-line">
            입금 계좌: <b className="num">{bank}</b>
          </p>
        )}
        <div className="mt-8 flex flex-wrap items-end justify-end gap-x-10 gap-y-2">
          <p className="num">{fmtDate(i.billing.billedDate)}</p>
          <p>
            청구인 <b>{company}</b> <span className="ml-6 text-ink-3">(인)</span>
          </p>
        </div>
        {phone && <p className="num mt-1 text-right text-[0.8rem] text-ink-2">전화 {phone}</p>}
      </footer>
    </article>
  );
}

/** 쉼표 뒤에서만 줄이 바뀔 수 있는 금액 */
function Commas({ v }: { v: string }) {
  const parts = v.split(",");
  return parts.map((p, i) => (
    <Fragment key={i}>
      {p}
      {i < parts.length - 1 && <>,<wbr /></>}
    </Fragment>
  ));
}

function Info({ k, v }: { k: string; v: ReactNode }) {
  if (!v) return null;
  return (
    <div className="flex flex-wrap gap-x-3 border-b border-line/60 py-1.5">
      <dt className="w-[4.6rem] shrink-0 text-ink-3">{k}</dt>
      <dd className="min-w-0 flex-1 basis-[7.5rem] font-semibold [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}
