"use client";

/**
 * 거래처에 나가는 한 장짜리 문서의 공통 부품 — 기성 청구서(D-114) · 변경공사 요청서(D-115).
 * 좁은 휴대폰 + 가장 큰 글씨에서도 옆으로 밀리지 않고, A4로 뽑으면 한 장에 들어가게.
 */
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { fmtDate } from "@/lib/domain/format";
import { koreanAmount } from "@/lib/domain/billInvoice";
import { IS_LIVE } from "@/lib/mode";
import { LogoMark } from "@/components/shell/Logo";
import { Button, DemoBadge, cx } from "@/components/ui/primitives";

export const docNum = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(Math.round(v)).toLocaleString("ko-KR")}`;

/** 화면 위 줄 — 돌아가기 · (엑셀 등) · 인쇄 */
export function DocBar({ back, backLabel, children, testId }: { back: string; backLabel: string; children?: ReactNode; testId: string }) {
  return (
    <header className="no-print border-b border-line bg-surface/95">
      <div className="mx-auto flex min-h-16 max-w-[960px] flex-wrap items-center gap-2 px-4 py-2">
        <Link href={back} className="press inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-[0.9rem] font-bold text-ink-2 hover:bg-surface-3">
          <ArrowLeft size={17} aria-hidden /> {backLabel}
        </Link>
        <span className="ml-auto flex flex-wrap items-center gap-2">
          <DemoBadge compact />
          {children}
          <Button variant="cta" icon={<Printer size={17} />} onClick={() => window.print()} data-testid={testId}>
            인쇄·PDF
          </Button>
        </span>
      </div>
    </header>
  );
}

export function DocHead({ company, title, testId }: { company: string; title: string; testId: string }) {
  return (
    <header className="border-b-2 border-ink pb-4">
      <div className="flex flex-wrap items-center gap-3">
        <LogoMark size={34} />
        <div>
          <p className="text-[0.8rem] font-extrabold tracking-[0.04em] text-ink-2">{company}</p>
          <h1 className="text-[1.45rem] font-extrabold leading-tight" data-testid={testId}>{title}</h1>
        </div>
        {!IS_LIVE && <p className="ml-auto text-[0.74rem] font-bold text-[#7A5200]">DEMO · 가상 시연 데이터</p>}
      </div>
    </header>
  );
}

export function DocInfo({ k, v }: { k: string; v: ReactNode }) {
  if (!v) return null;
  return (
    <div className="flex flex-wrap gap-x-3 border-b border-line/60 py-1.5">
      <dt className="w-[4.6rem] shrink-0 text-ink-3">{k}</dt>
      <dd className="min-w-0 flex-1 basis-[7.5rem] font-semibold [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}

/** 공사 기간 — 날짜 가운데서 줄이 바뀌지 않게 */
export function DocPeriod({ from, to }: { from: string; to: string }) {
  return (
    <>
      <span className="inline-block whitespace-nowrap">{fmtDate(from)} ~</span> <span className="inline-block whitespace-nowrap">{fmtDate(to)}</span>
    </>
  );
}

/** 쉼표 뒤에서만 줄이 바뀔 수 있는 금액 */
export function Commas({ v }: { v: string }) {
  const parts = v.split(",");
  return parts.map((p, i) => (
    <Fragment key={i}>
      {p}
      {i < parts.length - 1 && <>,<wbr /></>}
    </Fragment>
  ));
}

/** 한글 금액 + 숫자 + 공급가액·부가세 */
export function DocAmount({ label, pay, supply, vat, testId }: { label: string; pay: number; supply: number; vat: number | null; testId: string }) {
  return (
    <section className="mt-5 rounded-xl border-2 border-ink p-4 [break-inside:avoid] print:mt-4 print:p-3" aria-label={label}>
      <p className="text-[0.82rem] font-semibold text-ink-2">{label}</p>
      <p className="mt-0.5 text-[1.05rem] font-bold leading-snug [overflow-wrap:anywhere]" data-testid={`${testId}-pay`}>
        {pay < 0 ? "감액 " : ""}일금 {koreanAmount(pay)}원정 <span className="num inline-block max-w-full">(₩<Commas v={docNum(Math.abs(pay))} />)</span>
      </p>
      <p className="num mt-1 text-[0.82rem] text-ink-2" data-testid={`${testId}-vat`}>
        <span className="inline-block">공급가액 {docNum(supply)}</span> · <span className="inline-block">부가세 {vat === null ? "면세" : docNum(vat)}</span>
      </p>
    </section>
  );
}

export interface DocRow {
  label: string;
  v: number;
  p?: string;
  strong?: boolean;
}

/** 금액 표 — 아주 좁은 화면(큰 글씨 휴대폰)에서는 이름 아래에 금액 */
export function DocTable({ rows, pct, testId }: { rows: DocRow[]; pct?: string; testId: string }) {
  return (
    <div className="@container mt-5 [break-inside:avoid] print:mt-4 print:[&_td]:py-2! print:[&_th]:py-2!">
      <table className="w-full text-[0.9rem] print:[&_td]:text-[10.5pt]! print:[&_th]:text-[10.5pt]!" data-testid={testId}>
        <caption className="pb-1.5 text-left text-[0.76rem] text-ink-3">단위 원 · 공급가액(부가세 별도)</caption>
        <thead className="@max-[320px]:sr-only">
          <tr className="border-y border-ink text-[0.78rem] text-ink-2">
            <th scope="col" className="py-2 pl-2 text-left">구분</th>
            <th scope="col" className="py-2 pl-2 pr-2 text-right">금액</th>
            {pct && <th scope="col" className="py-2 pl-3 pr-2 text-right">{pct}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className={cx("border-b border-line @max-[320px]:flex @max-[320px]:flex-wrap @max-[320px]:justify-end @max-[320px]:py-2", r.strong && "bg-surface-2 font-bold print:bg-white")}>
              <th scope="row" className={cx("px-2 py-2.5 text-left @max-[320px]:basis-full @max-[320px]:py-0", r.strong ? "font-bold" : "font-medium")}>{r.label}</th>
              <td className="num whitespace-nowrap py-2.5 pl-2 pr-2 text-right @max-[320px]:py-0">{docNum(r.v)}</td>
              {pct && <td className={cx("num whitespace-nowrap py-2.5 pl-3 pr-2 text-right text-ink-2 @max-[320px]:py-0 @max-[320px]:pl-0", !r.p && "@max-[320px]:hidden")}>{r.p}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
