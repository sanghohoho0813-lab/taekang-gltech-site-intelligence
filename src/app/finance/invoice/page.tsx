"use client";

/**
 * 기성 청구서 (D-114) — 기성 하나를 발주처에 내는 한 장. 인쇄·PDF·엑셀.
 * 거래처에 나가는 문서라 이익·원가·공정률·메모는 없다. 보내기 전에 볼 것(승인 전 변경공사 등)은 본사 화면에만 (계산: lib/domain/billInvoice).
 */
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { FileSpreadsheet, Lock } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { XLSX_MIME, downloadBytes } from "@/lib/browser/download";
import { useDocTitle } from "@/lib/browser/docTitle";
import { billInvoice, invoiceFileTitle, invoiceTitle, invoiceVat, invoiceWorkbook, type BillInvoice, type VatMode } from "@/lib/domain/billInvoice";
import { fmtDate, fmtMan } from "@/lib/domain/format";
import { writeXlsx } from "@/lib/domain/xlsx";
import { PhoneNote, useRecipient } from "@/components/docs/Recipient";
import { DocAmount, DocBar, DocHead, DocInfo, DocPeriod, DocTable, docNum, type DocRow } from "@/components/docs/ClientDoc";
import { useToast } from "@/components/ui/Toast";
import { Button, EmptyState, PageSkeleton, Segmented, cx, inputCls } from "@/components/ui/primitives";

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
  // 부가세는 현장마다 — 한 현장에서 고른 ‘면세’가 다른 현장의 청구서까지 따라가지 않게
  const [modes, setModes] = useState<Record<string, VatMode>>({});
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
  const mode = (picked && modes[picked.siteId]) ?? "taxed";
  const setMode = (v: VatMode) => picked && setModes((m) => ({ ...m, [picked.siteId]: v }));
  const rcpt = useRecipient(inv?.client ?? "");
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
    const f = invoiceWorkbook(db, inv, { mode, round, bank, to: rcpt.to });
    downloadBytes(f.filename, writeXlsx(f.sheets), XLSX_MIME);
    toast.push({ tone: "ok", title: "기성 청구서 엑셀을 내려받았습니다", desc: `청구 금액 ${docNum(inv.now + invoiceVat(inv.now, mode))}원` });
  };
  const c = inv.check;
  return (
    <div className="bg-[#F6F5F3] print:bg-white" data-testid="invoice">
      <DocBar back="/finance" backLabel="기성·수금" testId="invoice-print">
        <Button icon={<FileSpreadsheet size={17} />} onClick={excel} data-testid="invoice-xlsx">
          엑셀
        </Button>
      </DocBar>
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
              <input className={cx(inputCls, "w-24!")} inputMode="numeric" value={round} maxLength={6} onChange={(e) => setTyped({ id: picked.id, round: e.target.value })} autoComplete="off" data-testid="invoice-round" />
            </label>
            <label className="min-w-0 flex-1 basis-60 text-[0.82rem] font-semibold">
              입금 계좌 (선택 · 이 기기에만 기억)
              <input className={cx(inputCls, "mt-1")} value={bank} maxLength={80} onChange={(e) => keepBank(e.target.value)} placeholder="예) ○○은행 000-0000-0000 (주)태강지엘텍" autoComplete="off" data-testid="invoice-bank" />
            </label>
          </div>
          {rcpt.field}
          {(c.over > 0 || c.waiting.n > 0 || c.later.n > 0 || c.verbal.n > 0 || inv.contract <= 0) && (
            <ul className="space-y-1 rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" data-testid="invoice-check">
              {inv.contract <= 0 && <li>이 현장에 원 계약금액이 없습니다 — 그래서 계약금액·비율·잔여 계약 줄을 싣지 않았습니다. 운영 관리 → 현장에서 넣으세요.</li>}
              {c.over > 0 && <li>누계 기성이 계약금액보다 {fmtMan(c.over)} 많습니다 — 변경공사 승인이 빠졌는지, 기성을 두 번 넣지 않았는지 확인하세요.</li>}
              {c.waiting.n > 0 && <li>아직 승인되지 않은 변경공사 {c.waiting.n}건 {fmtMan(c.waiting.amount)}은 계약금액에 넣지 않았습니다.</li>}
              {c.verbal.n > 0 && <li>계약금액에 말로만 승인받은 변경공사 {c.verbal.n}건 {fmtMan(c.verbal.amount)}이 들어 있습니다 — 변경공사의 ‘확인서 뽑기’로 서명을 받아 두세요.</li>}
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
          <p className="text-[0.78rem] text-ink-3">차수는 이 앱에서 센 것입니다 — 발주처의 차수와 다르면 고치세요(저장되지 않습니다). 선금과 유보금 정산은 들어 있지 않습니다. 발주처가 정한 양식이 따로 있으면 그 양식에 옮겨 적으세요. 이 안내는 인쇄되지 않습니다.<PhoneNote phone={db.settings?.publicPhone} /></p>
        </div>
        <InvoiceDoc i={inv} to={rcpt.to} round={round} mode={mode} bank={bank.trim()} company={db.company.name} phone={db.settings?.publicPhone} />
      </div>
    </div>
  );
}

function InvoiceDoc({ i, to, round, mode, bank, company, phone }: { i: BillInvoice; to: string; round: string; mode: VatMode; bank: string; company: string; phone?: string }) {
  const vat = invoiceVat(i.now, mode);
  const pct = (v?: number) => (v === undefined ? "" : `${v}%`);
  const rows: DocRow[] = [
    ...(i.contract > 0 ? [{ label: "원 계약금액", v: i.contract }] : []),
    ...(i.contract > 0 && i.change !== 0 ? [{ label: "승인된 변경공사", v: i.change }, { label: "계약금액 (변경 포함)", v: i.adjusted, p: i.pct ? "100%" : "" }] : []),
    { label: "전회까지 기성 누계", v: i.before, p: pct(i.pct?.before) },
    { label: "금회 기성", v: i.now, p: pct(i.pct?.now), strong: true },
    { label: "기성 누계", v: i.total, p: pct(i.pct?.total) },
    ...(i.contract > 0 ? [{ label: "잔여 계약금액", v: i.left }] : []),
  ];
  return (
    <article className="rounded-2xl border border-line bg-surface p-5 shadow-card print:rounded-none print:border-0 print:p-0 print:shadow-none sm:p-8" data-testid="invoice-doc">
      <DocHead company={company} title={invoiceTitle(round)} testId="invoice-title" />
      <dl className="mt-4 grid grid-cols-1 gap-x-8 text-[0.88rem] sm:grid-cols-2 print:grid-cols-2">
        <DocInfo k="받는 곳" v={to} />
        <DocInfo k="청구일" v={fmtDate(i.billing.billedDate)} />
        <DocInfo k="공사명" v={i.site.name} />
        <DocInfo k="공사 기간" v={i.site.startDate && i.site.endDate ? <DocPeriod from={i.site.startDate} to={i.site.endDate} /> : ""} />
      </dl>
      <DocAmount label="청구 금액" pay={i.now + vat} supply={i.now} vat={mode === "exempt" ? null : vat} testId="invoice" />
      <DocTable rows={rows} pct="계약 대비" testId="invoice-table" />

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
