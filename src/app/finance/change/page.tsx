"use client";

/**
 * 변경공사 승인 요청서 · 확인서 (D-115) — 발주처에 내고 서명을 받는 한 장 (계산과 싣는 것: lib/domain/changeDoc).
 * 거래처에 나가는 문서라 근거 원가·안쪽 메모는 없다. 쓰던 글은 이 기기에만 둔다.
 */
import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, Lock } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { useDocTitle } from "@/lib/browser/docTitle";
import { invoiceVat } from "@/lib/domain/billInvoice";
import { CHANGE_DOC_PHOTOS, CHANGE_DOC_TEXT, CHANGE_DOC_TITLE, changeDoc, changeDocFile, changeDocList, changeDocPhotos, readDraft, type ChangeDoc, type ChangeDraft } from "@/lib/domain/changeDoc";
import { fmtDate, fmtMan, todayIso } from "@/lib/domain/format";
import { CO_STATUS_LABEL } from "@/lib/domain/labels";
import type { LedgerEntry } from "@/lib/domain/photoLedger";
import { PhoneNote, useRecipient } from "@/components/docs/Recipient";
import { DocAmount, DocBar, DocHead, DocInfo, DocPeriod, DocTable, docNum, type DocRow } from "@/components/docs/ClientDoc";
import { Button, EmptyState, Field, PageSkeleton, Segmented, cx, inputCls } from "@/components/ui/primitives";

const KEY = (id: string) => `tk-site-intel:change-doc:${id}`;

export default function ChangeDocPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pick />
    </Suspense>
  );
}

function Pick() {
  const { db, role } = useMe();
  const params = useSearchParams();
  const hq = role === "ceo" || role === "manager";
  const list = useMemo(() => (db && hq ? changeDocList(db) : []), [db, hq]);
  if (!db) return <PageSkeleton />;
  if (!hq)
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState icon={<Lock size={26} />} title="본사만 볼 수 있습니다" desc="변경공사 요청서는 본사가 발주처에 내는 문서입니다." />
      </div>
    );
  const asked = params.get("id") ?? "";
  const d = list.find((x) => x.co.id === asked) ?? list[0];
  if (!d)
    return (
      <div className="mx-auto max-w-xl px-5 py-16">
        <EmptyState title="문서를 만들 변경공사가 없습니다" desc="기성·수금의 ‘변경공사 청구·회수’에서 변경공사를 등록하면 요청서를 만들 수 있습니다. 반려된 건은 ‘다시 청구’를 먼저 누르세요." action={<Link href="/finance"><Button>기성·수금으로</Button></Link>} />
      </div>
    );
  // 다른 변경공사를 고르면 쓰던 글도 그 건의 것으로
  return <Editor key={d.co.id} d={d} list={list} missing={!!asked && d.co.id !== asked} photos={changeDocPhotos(db, d.site.id)} company={db.company.name} phone={db.settings?.publicPhone} />;
}

function Editor({ d, list, missing, photos, company, phone }: { d: ChangeDoc; list: ChangeDoc[]; missing: boolean; photos: LedgerEntry[]; company: string; phone?: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<ChangeDraft>(() => {
    try {
      return readDraft(localStorage.getItem(KEY(d.co.id)), d.title);
    } catch {
      return readDraft(null, d.title);
    }
  });
  const [more, setMore] = useState(false);
  useEffect(() => {
    try {
      // 손대지 않은 것은 남기지 않는다
      if (JSON.stringify(draft) !== JSON.stringify(readDraft(null, d.title))) localStorage.setItem(KEY(d.co.id), JSON.stringify(draft));
      else localStorage.removeItem(KEY(d.co.id));
    } catch {
      /* 기억하지 못해도 이번 문서에는 들어간다 */
    }
  }, [draft, d.co.id, d.title]);
  const today = todayIso();
  const set = (o: Partial<ChangeDraft>) => setDraft((v) => ({ ...v, ...o }));
  // 이름을 비우면 등록한 이름으로 되돌리지 않는다 — 안쪽 말이 다시 들어갈 수 있다
  const title = draft.title.trim() || "변경공사";
  const { mode } = draft;
  const approvedOn = d.kind === "confirm" ? (draft.approvedOn ?? d.approvedOn ?? "") : "";
  const rcpt = useRecipient(d.client);
  useDocTitle(changeDocFile(d, title, today));
  const picked = draft.photoIds.map((id) => photos.find((p) => p.photo.id === id)).filter((p): p is LedgerEntry => !!p);
  const shown = more ? photos.slice(0, 60) : photos.slice(0, 8);
  const toggle = (id: string) => set({ photoIds: draft.photoIds.includes(id) ? draft.photoIds.filter((x) => x !== id) : [...picked.map((p) => p.photo.id), id].slice(0, CHANGE_DOC_PHOTOS) });
  return (
    <div className="bg-[#F6F5F3] print:bg-white" data-testid="change-doc">
      <DocBar back={`/finance#co-${d.co.id}`} backLabel="변경공사" testId="change-print" />
      <div className="mx-auto max-w-[960px] space-y-3 px-4 py-5 print:max-w-none print:p-0">
        <div className="no-print space-y-3 rounded-2xl border border-line bg-surface p-4" data-testid="change-options">
          {missing && (
            <p className="rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" role="status" data-testid="change-missing">
              찾는 변경공사로는 문서를 만들 수 없습니다 (반려됐거나 없는 건). 다른 건을 보여 줍니다 — 보내기 전에 현장과 금액을 확인하세요.
            </p>
          )}
          <Field label="변경공사" htmlFor="cd-pick">
            <select id="cd-pick" className={inputCls} value={d.co.id} onChange={(e) => router.replace(`/finance/change?id=${encodeURIComponent(e.target.value)}`, { scroll: false })} data-testid="change-pick">
              {list.map((x) => (
                <option key={x.co.id} value={x.co.id}>
                  {x.site.shortName} {x.co.title} · {CO_STATUS_LABEL[x.co.status]} · {fmtMan(x.amount)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="문서에 적을 이름" htmlFor="cd-title" hint="거래처가 알아볼 이름으로 고치세요. 등록한 이름은 바뀌지 않습니다">
            <input id="cd-title" className={inputCls} value={draft.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} placeholder="예) 3층 남측 유리 두께 변경" autoComplete="off" data-testid="change-name" />
          </Field>
          {rcpt.field}
          <Field label="바뀐 내용과 까닭" htmlFor="cd-text" hint="거래처에 그대로 나갑니다. 누가 언제 무엇을 바꾸라고 했는지, 수량과 규격을 적으세요">
            <textarea id="cd-text" rows={4} className={cx(inputCls, "[field-sizing:content]")} value={draft.text} maxLength={CHANGE_DOC_TEXT} onChange={(e) => set({ text: e.target.value })} placeholder={"예) 10월 12일 현장 회의에서 감리단 요청\n- 아트리움 유리 T24 → T28 접합유리, 142㎡\n- 프레임 보강 H-150 6개소 추가"} />
          </Field>
          {d.ask && !draft.text.includes(d.ask) && (
            <Button size="sm" onClick={() => set({ text: [d.ask, draft.text.trim()].filter(Boolean).join("\n").slice(0, CHANGE_DOC_TEXT) })} data-testid="change-ask">
              발주처가 보낸 요청 글 넣기
            </Button>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <div className="text-[0.82rem] font-semibold">
              <span className="mb-1 block">부가세</span>
              <Segmented label="부가세" value={mode} onChange={(v) => set({ mode: v })} options={[{ value: "taxed", label: "10%", testId: "change-vat-taxed" }, { value: "exempt", label: "면세", testId: "change-vat-exempt" }]} />
            </div>
            {d.kind === "confirm" && (
              <label className="block text-[0.82rem] font-semibold">
                <span className="mb-1 block">승인한 날</span>
                <input type="date" className={cx(inputCls, "w-auto!")} value={approvedOn} max={today} onChange={(e) => set({ approvedOn: e.target.value })} data-testid="change-approved-on" />
              </label>
            )}
            <label className="block min-w-0 flex-1 basis-60 text-[0.82rem] font-semibold">
              <span className="mb-1 block">기간 변경 (선택)</span>
              <input className={inputCls} value={draft.period} maxLength={60} onChange={(e) => set({ period: e.target.value })} placeholder="예) 준공일 10일 연장 · 변경 없음" autoComplete="off" data-testid="change-period" />
            </label>
          </div>
          {photos.length > 0 ? (
            <div>
              <p className="text-[0.82rem] font-semibold">
                사진 넣기 (선택 · {CHANGE_DOC_PHOTOS}장까지) <span className="num text-ink-3">{picked.length}장 고름</span>
              </p>
              <ul className="mt-1.5 grid grid-cols-4 gap-2 min-[640px]:grid-cols-8">
                {shown.map((p) => {
                  const on = draft.photoIds.includes(p.photo.id);
                  return (
                    <li key={p.photo.id}>
                      <button type="button" aria-pressed={on} disabled={!on && picked.length >= CHANGE_DOC_PHOTOS} onClick={() => toggle(p.photo.id)} className={cx("press relative block w-full overflow-hidden rounded-lg border-2 disabled:opacity-40", on ? "border-active" : "border-line")} aria-label={`${fmtDate(p.date)} ${p.text} 사진 ${on ? "빼기" : "넣기"}`} data-testid="change-photo">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.photo.dataUrl} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                        {on && (
                          <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-active text-white">
                            <Check size={13} aria-hidden />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {!more && photos.length > shown.length && (
                <button type="button" className="press mt-1.5 min-h-9 rounded-lg px-2 text-[0.8rem] font-semibold text-theme-ink" onClick={() => setMore(true)}>
                  사진 더 보기
                </button>
              )}
            </div>
          ) : (
            <p className="text-[0.8rem] text-ink-3">이 현장에 올라온 공사 사진이 없습니다. 현장 보고로 사진이 들어오면 여기서 골라 넣을 수 있습니다.</p>
          )}
          {(d.check.paper || d.check.waiting.n > 0 || d.check.later.n > 0 || d.contract <= 0 || !draft.text.trim() || !draft.title.trim() || (d.kind === "confirm" && !approvedOn)) && (
            <ul className="space-y-1 rounded-xl bg-warn-bg px-3.5 py-2 text-[0.84rem] font-semibold text-ink-2" data-testid="change-check">
              {!draft.title.trim() && <li>‘문서에 적을 이름’이 비어 있습니다{d.check.memoTitle ? ` — 등록한 이름(${d.co.title})은 현장에서 적은 메모에서 온 것이라 문서에 넣지 않았습니다` : ""}. 거래처가 알아볼 이름을 적으세요.</li>}
              {d.kind === "confirm" && !approvedOn && <li>승인한 날이 비어 있어 손으로 적는 칸으로 나갑니다{d.check.noDate ? " — 가져온 자료에 결정일이 없었습니다" : ""}.</li>}
              {!draft.text.trim() && <li>‘바뀐 내용과 까닭’이 비어 있습니다 — 무엇을 승인하는지 적어야 나중에 근거가 됩니다.</li>}
              {d.check.paper && <li>이 변경공사는 서면 증빙이 이미 있습니다.</li>}
              {d.contract <= 0 && <li>이 현장에 원 계약금액이 없어 계약금액 줄을 싣지 않았습니다.</li>}
              {d.check.waiting.n > 0 && <li>아직 승인되지 않은 다른 변경공사 {d.check.waiting.n}건 {fmtMan(d.check.waiting.amount)}은 계약금액에 넣지 않았고, 문서에도 그렇게 적힙니다.</li>}
              {d.check.later.n > 0 && <li>이 건 뒤에 승인된 변경공사가 {d.check.later.n}건 {fmtMan(d.check.later.amount)} 있습니다. 문서의 계약금액은 이 승인까지의 금액이고, 문서에도 그렇게 적힙니다.</li>}
            </ul>
          )}
          <p className="text-[0.78rem] text-ink-3">
            이 문서를 뽑아도 변경공사의 상태는 바뀌지 않습니다. 발주처에 보냈으면 ‘발주처 청구’를 누르고, 서명을 받으면 사진이나 PDF를 ‘증빙 첨부’로 올리세요. 자세한 산출내역은 따로 붙이세요. 쓰던 글은 이 기기에만 남습니다.
            <PhoneNote phone={phone} />
          </p>
        </div>
        <Doc d={d} to={rcpt.to} title={title} draft={draft} approvedOn={approvedOn} photos={picked} company={company} phone={phone} today={today} />
      </div>
    </div>
  );
}

function Doc({ d, to, title, draft, approvedOn, photos, company, phone, today }: { d: ChangeDoc; to: string; title: string; draft: ChangeDraft; approvedOn: string; photos: LedgerEntry[]; company: string; phone?: string; today: string }) {
  const { mode } = draft;
  const vat = invoiceVat(d.amount, mode);
  const down = d.amount < 0;
  const request = d.kind === "request";
  const rows: DocRow[] = [
    { label: "원 계약금액", v: d.contract },
    ...(d.others !== 0 ? [{ label: request ? "그동안 승인된 변경공사" : "먼저 승인된 변경공사", v: d.others }] : []),
    { label: down ? "이번 변경공사 (감액)" : "이번 변경공사", v: d.amount, strong: true },
    { label: d.check.later.n > 0 ? "변경 뒤 계약금액 (이 승인까지)" : "변경 뒤 계약금액", v: d.after },
  ];
  return (
    <article className="rounded-2xl border border-line bg-surface p-5 shadow-card print:rounded-none print:border-0 print:p-px print:shadow-none print:[zoom:0.88] sm:p-8" data-testid="change-paper">
      <DocHead company={company} title={CHANGE_DOC_TITLE[d.kind]} testId="change-title" />
      <dl className="mt-4 grid grid-cols-1 gap-x-8 text-[0.88rem] sm:grid-cols-2 print:grid-cols-2">
        <DocInfo k="받는 곳" v={to} />
        <DocInfo k="작성일" v={fmtDate(today)} />
        <DocInfo k="공사명" v={d.site.name} />
        <DocInfo k="공사 기간" v={d.site.startDate && d.site.endDate ? <DocPeriod from={d.site.startDate} to={d.site.endDate} /> : ""} />
        <DocInfo k="변경공사" v={title} />
        <DocInfo k={request ? "기간 변경" : "승인한 날"} v={request ? draft.period.trim() : approvedOn ? fmtDate(approvedOn) : <DateBlank />} />
        {!request && <DocInfo k="기간 변경" v={draft.period.trim()} />}
      </dl>
      <p className="mt-4 text-[0.88rem]">
        {request ? "위 공사에 아래와 같은 변경이 생겨 승인을 요청합니다." : "위 공사의 아래 변경을 승인받았음을 서면으로 확인받고자 합니다."}
      </p>
      {draft.text.trim() && (
        <section className="mt-3 [break-inside:avoid]">
          <h2 className="border-b border-line pb-1 text-[0.95rem] font-extrabold">바뀐 내용과 까닭</h2>
          <p className="mt-2 whitespace-pre-wrap text-[0.9rem] leading-relaxed [overflow-wrap:anywhere]" data-testid="change-text">
            {draft.text.trim()}
          </p>
        </section>
      )}
      <DocAmount label={request ? "요청 금액" : "승인 금액"} pay={d.amount + vat} supply={d.amount} vat={mode === "exempt" ? null : vat} testId="change" />
      {d.contract > 0 && <DocTable rows={rows} testId="change-table" />}
      {d.contract > 0 && (d.check.waiting.n > 0 || d.check.later.n > 0) && (
        <p className="mt-1.5 text-[0.78rem] text-ink-2" data-testid="change-not-in">
          {[d.check.later.n > 0 ? "이 승인 뒤에 승인된 변경공사" : "", d.check.waiting.n > 0 ? "아직 승인을 기다리는 다른 변경공사" : ""].filter(Boolean).join("와 ")}는 위 계약금액에 들어 있지 않습니다.
        </p>
      )}
      <footer className="mt-6 text-[0.88rem] [break-inside:avoid] print:mt-4">
        <p className="flex flex-wrap items-end justify-end gap-x-10 gap-y-2">
          <span className="num">{fmtDate(today)}</span>
          <span>
            {request ? "요청인" : "시공자"} <b>{company}</b> <span className="ml-6 text-ink-3">(인)</span>
          </span>
        </p>
        {phone && <p className="num mt-1 text-right text-[0.8rem] text-ink-2">전화 {phone}</p>}
        <div className="mt-4 rounded-xl border-2 border-ink p-4 print:p-3" data-testid="change-sign">
          {/* 서명한 장만 남아도 무엇을 얼마에 승인했는지 알 수 있게 공사·금액을 함께 적는다 */}
          <p className="text-[0.82rem] text-ink-2 [overflow-wrap:anywhere]" data-testid="change-sign-what">
            {d.site.name} · {title} · <span className="num inline-block">{down ? "감액 " : ""}공급가액 {docNum(Math.abs(d.amount))}원</span>
          </p>
          <p className="mt-1 font-bold">{request ? "위 변경공사의 내용과 금액을 승인합니다." : "위 변경공사의 내용과 금액을 승인했음을 확인합니다."}</p>
          {request && !down && <p className="mt-2 text-ink-2">승인 금액이 다르면 (공급가액): <Blank w="w-40" /> 원</p>}
          {/* 누가 승인했는지 남게 — 회사 · 직책 · 성명 */}
          <p className="mt-5 flex flex-wrap justify-end gap-x-6 gap-y-4">
            <DateBlank />
            <span>발주처 <Blank w="w-44" /></span>
          </p>
          <p className="mt-4 flex flex-wrap justify-end gap-x-6 gap-y-4">
            <span>직책 <Blank w="w-24" /></span>
            <span>성명 <Blank w="w-28" /> <span className="whitespace-nowrap">(서명 또는 인)</span></span>
          </p>
        </div>
      </footer>
      {photos.length > 0 && (
        <section className="mt-7 print:mt-0 print:[break-before:page]">
          <h2 className="border-b border-line pb-1 text-[0.95rem] font-extrabold [break-after:avoid]">붙임 — 현장 사진 <span className="font-medium text-ink-3">({title})</span></h2>
          <ul className="mt-2 grid grid-cols-2 gap-3" data-testid="change-photos">
            {photos.map((p, i) => (
              <li key={p.photo.id} className="[break-inside:avoid]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.photo.dataUrl} alt={`현장 사진 ${i + 1}`} className="aspect-[4/3] w-full border border-line bg-white object-contain print:aspect-auto print:h-[86mm]" />
                <p className="num mt-1 text-[0.76rem] text-ink-2">
                  사진 {i + 1} · {fmtDate(p.date)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}

const DateBlank = () => (
  <span className="whitespace-nowrap">
    <Blank w="w-12" />년 <Blank w="w-8" />월 <Blank w="w-8" />일
  </span>
);

/** 손으로 적는 밑줄 */
function Blank({ w }: { w: string }) {
  return <span className={cx("inline-block max-w-full border-b border-ink align-baseline", w)} aria-hidden>&nbsp;</span>;
}
