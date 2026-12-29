"use client";

/**
 * 받을 돈 챙기기 (D-111) — 아직 다 받지 못한 기성을 한 줄씩.
 * 받기로 한 날과 연락 기록은 사람이 적는다. 앱이 입금 날짜를 예측하지 않는다.
 */
import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarClock, Copy, FileText, MessageSquarePlus } from "lucide-react";
import { userLabel } from "@/lib/data/hooks";
import { Badge, Button, Card, CardHeader, Field, cx, inputCls, useOlder } from "@/components/ui/primitives";
import { copyText } from "@/components/admin/ShareLinks";
import { FitNumber } from "@/components/domain/Widgets";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { CommandError } from "@/lib/data/commands";
import { run } from "@/lib/data/store";
import { COLLECT_MIN, COLLECT_NOTE_LEN, clientKey, collectMessage, collectRows, collectSummary, laterByMonth, messageFacts, payHabits, undatedRetention, type CollectRow, type PayHabit } from "@/lib/domain/collections";
import { fmtDate, fmtDateTime, fmtMan, todayIso } from "@/lib/domain/format";
import { uid } from "@/lib/domain/ids";
import type { DemoDB, ProgressBilling, ReceivableAdjustment, Site } from "@/lib/domain/types";

const round = (r: CollectRow) => (r.retention ? "유보금" : r.billing?.round ? `${r.billing.round}차 기성` : "이관한 기성");

function StateBadge({ r }: { r: CollectRow }) {
  const n = Math.abs(r.dueIn ?? 0);
  if (r.state === "late") return <Badge tone="err">약속일 {n}일 지남</Badge>;
  if (r.state === "today") return <Badge tone="warn">오늘 받기로 함</Badge>;
  if (r.state === "soon") return <Badge tone="warn">{n}일 뒤</Badge>;
  if (r.state === "later") return <Badge tone="neutral">{n}일 뒤</Badge>;
  return <Badge tone="neutral">날짜 없음</Badge>;
}

export function CollectBoard({ db }: { db: DemoDB }) {
  const today = todayIso();
  const all = useMemo(() => collectRows(db, today), [db, today]);
  // 몇 원 남은 끝전은 줄로 세우지 않고 아래에 합만 알린다
  const rows = useMemo(() => all.filter((r) => r.unpaid >= COLLECT_MIN), [all]);
  const crumbs = all.reduce((a, r) => a + (r.unpaid < COLLECT_MIN ? r.unpaid : 0), 0);
  const habits = useMemo(() => payHabits(db), [db]);
  const [open, setOpen] = useState<string | null>(null);
  const s = collectSummary(rows, today);
  const months = laterByMonth(rows, today);
  const undated = undatedRetention(db);
  // 약속일이 됐거나 지난 돈은 접지 않는다
  const older = useOlder(rows, { keep: (r) => r.state === "late" || r.state === "today", testId: "collect-older" });
  const editing = rows.find((r) => r.id === open);
  // 받을 돈이 없을 때도 자리는 남긴다 — ‘찾기’나 ‘처리 대기’에서 왔는데 아무것도 없으면 잘못 온 줄 안다
  if (!rows.length)
    return db.billings.some((b) => b.status === "confirmed") ? (
      <Card id="collect" className="scroll-mt-24" data-testid="collect-empty">
        <CardHeader
          title="받을 돈 챙기기"
          sub="지금 받을 돈이 없습니다 — 확정한 기성을 모두 받았습니다"
          right={
            <Link href="/finance/statement" className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-3.5 text-[0.84rem] font-semibold text-ink-2 hover:bg-surface-2">
              <FileText size={15} aria-hidden /> 거래처 내역서
            </Link>
          }
        />
      </Card>
    ) : null;
  return (
    <Card id="collect" className="scroll-mt-24" data-testid="collect-board">
      <CardHeader
        title="받을 돈 챙기기"
        sub="아직 다 받지 못한 기성입니다. 발주처와 정한 ‘받기로 한 날’과 통화 내용을 남기면, 그날이 됐을 때 ‘처리 대기’와 아침 알림에 나옵니다. 날짜는 사람이 적은 것이며 앱이 예측하지 않습니다. 입금은 오래된 기성부터 채워 계산합니다. 부가세 별도."
        right={
          <Link href="/finance/statement" className="press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-line px-3.5 text-[0.84rem] font-semibold text-ink-2 hover:bg-surface-2" data-testid="collect-statement">
            <FileText size={15} aria-hidden /> 거래처 내역서
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-2.5 px-5 pb-3 @min-[900px]:grid-cols-4" data-testid="collect-summary">
        <Tile label="약속일 지난 돈" n={s.late.n} amount={s.late.amount} tone={s.late.n ? "err" : undefined} testId="collect-late" />
        <Tile label="이달 안에 받기로 한 돈" n={s.thisMonth.n} amount={s.thisMonth.amount} testId="collect-month" />
        <Tile label="다음 달부터" n={s.later.n} amount={s.later.amount} testId="collect-later" sub={months.length > 1 ? months.map((m) => <span key={m.month} className="num mr-1.5 inline-block">{monthName(m.month, today)} <b className="text-ink-2">{fmtMan(m.amount)}</b></span>) : months.length === 1 ? `${s.later.n}건 · ${monthName(months[0].month, today)}` : undefined} />
        <Tile label="날짜를 안 정한 돈" n={s.none.n} amount={s.none.amount} tone={s.none.n ? "warn" : undefined} testId="collect-none" />
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r, i) => {
          const habit = habits.get(clientKey(r.site));
          return (
            <li key={r.id} className={cx("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 py-3.5", older.cls(i))} data-testid="collect-row" data-state={r.state}>
              <div className="min-w-0 flex-1 basis-64">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <b className="text-[0.95rem]">{r.site.shortName}</b>
                  <span className="text-[0.84rem] text-ink-2">{round(r)}</span>
                  <StateBadge r={r} />
                </p>
                <p className="mt-0.5 text-[0.78rem] text-ink-3">
                  {clientKey(r.site) ? `${clientKey(r.site)} · ` : ""}{r.retention ? `발주처가 뗀 날 ${fmtDate(r.since)}` : `청구 ${fmtDate(r.since)} (${r.ageDays}일 지남)`}
                  {r.dueDate ? <> · 받기로 한 날 <b className="num text-ink-2">{fmtDate(r.dueDate)}</b></> : habit && r.billing ? ` · 참고: 지난 기성 ${habit.n}건은 청구 뒤 보통 ${habit.days}일에 다 들어옴` : ""}
                </p>
                {r.last?.note && (
                  <p className="mt-1 line-clamp-2 text-[0.82rem] text-ink-2" data-testid="collect-last">
                    <span className="num text-ink-3">{fmtDate(todayIso(new Date(r.last.at)))}</span> {r.last.note}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 basis-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 @min-[600px]:basis-auto @min-[600px]:justify-end">
                <span className="@min-[600px]:text-right">
                  <b className="num block text-[1.02rem]">{fmtMan(r.unpaid)}</b>
                  {r.covered > 0 && <span className="num block text-[0.72rem] text-ink-3">{fmtMan(r.unpaid + r.covered)} 중 남은 돈</span>}
                </span>
                <Button size="sm" icon={r.dueDate ? <MessageSquarePlus size={15} /> : <CalendarClock size={15} />} onClick={() => setOpen(r.id)} data-testid="collect-open">
                  {r.dueDate ? "연락 기록" : "받을 날 정하기"}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      {older.button}
      {undated > 0 && <p className="border-t border-line px-5 py-3 text-[0.78rem] text-ink-3" data-testid="collect-undated">받을 날을 정하지 않은 유보금 {fmtMan(undated)}은 이 목록에 없습니다 — 아래 ‘유보금 · 공제’에 있습니다.</p>}
      {crumbs > 0 && <p className="border-t border-line px-5 py-3 text-[0.78rem] text-ink-3" data-testid="collect-crumbs">1만 원이 안 되는 끝전 {crumbs.toLocaleString("ko-KR")}원은 목록에서 뺐습니다 (미수금에는 들어 있습니다).</p>}
      {editing && <CollectModal db={db} target={(editing.billing ?? editing.retention)!} site={editing.site} unpaid={editing.unpaid} habit={editing.billing ? habits.get(clientKey(editing.site)) : undefined} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** ‘1월’ — 열두 달 넘게 남으면 ‘28년 1월’ */
const monthName = (month: string, today: string) => {
  const gap = (Number(month.slice(0, 4)) - Number(today.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(today.slice(5, 7));
  return `${gap >= 12 ? `${month.slice(2, 4)}년 ` : ""}${Number(month.slice(5))}월`;
};

function Tile({ label, n, amount, tone, testId, sub }: { label: string; n: number; amount: number; tone?: "warn" | "err"; testId: string; sub?: ReactNode }) {
  return (
    <div className={cx("min-w-0 rounded-xl border px-3.5 py-3", tone === "err" ? "border-err/30 bg-err-bg" : tone === "warn" ? "border-warn/40 bg-warn-bg" : "border-line")} data-testid={testId}>
      <p className="text-[0.76rem] font-semibold leading-snug text-ink-3">{label}</p>
      <p className="num mt-0.5 font-extrabold">
        <FitNumber rem={1.1}>{n ? fmtMan(amount) : "없음"}</FitNumber>
      </p>
      {n > 0 && <p className="text-[0.74rem] text-ink-3">{sub ?? `${n}건`}</p>}
    </div>
  );
}

/** 자주 쓰는 말 — 누르면 내용 칸에 들어간다 (고쳐 쓸 수 있음) */
const QUICK = ["통화함 — 지급 약속", "세금계산서·서류 다시 보냄", "발주처 결재 중", "담당자 부재 — 다시 연락"];

/** 기성·유보금의 받기로 한 날과 연락 기록 — ‘유보금 · 공제’에서도 연다 */
export function CollectModal({ db, target, site, unpaid, habit, onClose }: { db: DemoDB; target: ProgressBilling | ReceivableAdjustment; site: Site; unpaid: number; habit?: PayHabit; onClose: () => void }) {
  const toast = useToast();
  const bill = "billedDate" in target ? target : null;
  const since = "billedDate" in target ? target.billedDate : target.date;
  const what = !bill ? "유보금" : bill.round ? `${bill.round}차 기성` : "이관한 기성";
  const [note, setNote] = useState("");
  // 창을 열었을 때의 날짜 — 열어 둔 사이 다른 사람이 바꿔도, 내가 손대지 않았으면 보내지 않는다 (남의 날짜를 지우던 것 · 독립 점검)
  const [start] = useState(target.dueDate ?? "");
  const [due, setDue] = useState(start);
  const dueRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => uid("idem"));
  const changed = due !== start;
  const others = (target.dueDate ?? "") !== start;
  const notes = [...(target.collect ?? [])].reverse();
  const facts = useMemo(() => messageFacts(db, target, todayIso()), [db, target]);
  const save = async () => {
    if (busy) return;
    // 날짜를 치다 만 칸은 빈 값으로 읽힌다 — ‘지움’으로 저장하지 않는다
    if (dueRef.current?.validity.badInput) return setErrors({ dueDate: "날짜를 끝까지 적어 주세요." });
    setBusy(true);
    try {
      await run("noteCollection", { ...(bill ? { billingId: target.id } : { retentionId: target.id }), ...(note.trim() ? { note } : {}), ...(changed ? { dueDate: due || null } : {}), idempotencyKey: key });
      toast.push({ tone: "ok", title: "받을 돈 기록을 남겼습니다", desc: `${site.shortName} ${what}${changed ? (due ? ` · 받기로 한 날 ${fmtDate(due)}` : " · 받기로 한 날 지움") : ""}` });
      onClose();
    } catch (e) {
      setErrors(e instanceof CommandError ? e.fieldErrors : {});
      toast.push({ tone: "err", title: e instanceof Error ? e.message : "저장하지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`${site.shortName} ${what}`}
      description={`${clientKey(site) ? `${clientKey(site)} · ` : ""}남은 돈 ${fmtMan(unpaid)} · ${bill ? "청구" : "발주처가 뗀 날"} ${fmtDate(since)}`}
      size="sm"
      testId="collect-modal"
      footer={
        <>
          <Button onClick={onClose}>닫기</Button>
          <Button variant="cta" onClick={save} loading={busy} disabled={!note.trim() && !changed} data-testid="collect-save">
            남기기
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="받기로 한 날" htmlFor="col-due" error={errors.dueDate} hint="발주처와 정한 날을 적으세요. 비워 두면 ‘날짜 없음’으로 둡니다">
          <input ref={dueRef} id="col-due" type="date" min={since} className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {others && (
          <p className="-mt-2 text-[0.78rem] font-semibold text-warn" data-testid="collect-others">
            이 창을 연 뒤 다른 사람이 받기로 한 날을 {target.dueDate ? `${fmtDate(target.dueDate)}로 바꿨습니다` : "지웠습니다"}. 위 칸을 그대로 두면 그 날짜가 유지됩니다.
          </p>
        )}
        {habit && !due && (
          <p className="-mt-2 text-[0.78rem] text-ink-3" data-testid="collect-habit">
            참고: 이 거래처의 지난 기성 {habit.n}건은 청구 뒤 보통 {habit.days}일에 다 들어왔습니다 (아직 못 받은 기성은 빼고 셈). 약속한 날이 아니므로 자동으로 넣지 않습니다.
          </p>
        )}
        <div>
          <Field label="연락 내용" htmlFor="col-note" error={errors.note}>
            <textarea id="col-note" rows={2} maxLength={COLLECT_NOTE_LEN} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예) 공무과장 통화 — 1월 10일 지급 예정" />
          </Field>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {QUICK.map((q) => (
              <button key={q} type="button" className="press min-h-9 rounded-full border border-line px-3 text-[0.78rem] font-semibold text-ink-2" onClick={() => setNote((v) => (!v.trim() ? q : v.includes(q) ? v : `${v.trim()} · ${q}`.slice(0, COLLECT_NOTE_LEN)))}>
                {q}
              </button>
            ))}
          </div>
        </div>
        <MessageDraft
          text={collectMessage({ company: db.company.name, site: site.name, since, ...facts, retention: !bill, due: due || undefined, today: todayIso() })}
          note={facts.clear ? undefined : "이 현장은 입금이 어느 기성 것인지 기록만으로 분명하지 않아, 현장 전체의 남은 금액으로 적었습니다."}
        />
        {bill && (
          <Link href={`/finance/invoice?id=${encodeURIComponent(bill.id)}`} className="flex min-h-9 items-center gap-1.5 text-[0.82rem] font-semibold text-theme-ink underline-offset-2 hover:underline" data-testid="collect-to-invoice">
            <FileText size={15} aria-hidden /> 이 기성의 청구서
          </Link>
        )}
        {clientKey(site) && (
          <Link href={`/finance/statement?${new URLSearchParams({ client: clientKey(site) })}`} className="inline-flex min-h-9 items-center gap-1.5 text-[0.82rem] font-semibold text-theme-ink underline-offset-2 hover:underline" data-testid="collect-to-statement">
            <FileText size={15} aria-hidden /> 이 거래처에 보낼 내역서 (기성·입금·잔액)
          </Link>
        )}
        {notes.length > 0 && (
          <div data-testid="collect-history">
            <p className="text-[0.82rem] font-bold">지난 기록 {notes.length}건</p>
            <ul className="mt-1 max-h-56 divide-y divide-line overflow-y-auto text-[0.82rem]">
              {notes.map((n) => (
                <li key={n.id} className="py-2">
                  <p className="text-ink-2">
                    {n.note || "받기로 한 날만 바꿈"}
                    {n.dueDate !== undefined && <b className="num text-ink"> → {n.dueDate ? `받기로 한 날 ${fmtDate(n.dueDate)}` : "받기로 한 날 지움"}</b>}
                  </p>
                  <p className="text-[0.72rem] text-ink-3">
                    {fmtDateTime(n.at)} {userLabel(db, n.by)}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
}

/** 거래처에 보낼 글 (D-113) — 눌러야 펼쳐진다. 고칠 수 있고, 복사만 한다 (앱이 보내지 않는다) */
function MessageDraft({ text, note }: { text: string; note?: string }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // 고친 글이 있으면 날짜를 바꿔도 덮어쓰지 않는다
  const [edited, setEdited] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const value = edited ?? text;
  const copy = async () => {
    const ok = await copyText(value, box.current);
    toast.push(ok ? { tone: "ok", title: "복사했습니다", desc: "문자나 카톡에 붙여 넣어 보내세요. 보낸 뒤 ‘연락 내용’에 적어 두면 다음에 이어서 볼 수 있습니다." } : { tone: "err", title: "복사하지 못했습니다", desc: "글을 길게 눌러 직접 복사해 주세요." });
  };
  if (!open)
    return (
      <Button size="sm" icon={<Copy size={15} />} onClick={() => setOpen(true)} data-testid="collect-message-open">
        거래처에 보낼 글 만들기
      </Button>
    );
  return (
    <div ref={box} className="rounded-xl border border-line p-3" data-testid="collect-message">
      <Field label="거래처에 보낼 글" htmlFor="col-msg" hint="정해진 틀에 기록된 값을 넣은 글입니다. 보내기 전에 읽고 고치세요. 앱이 보내지는 않습니다">
        {/* 글 길이만큼 늘어난다 — 끝까지 읽고 보내게. 옛 브라우저는 10줄 */}
        <textarea id="col-msg" rows={10} className={cx(inputCls, "[field-sizing:content]")} value={value} onChange={(e) => setEdited(e.target.value)} />
      </Field>
      {note && (
        <p className="mt-2 text-[0.78rem] font-semibold text-ink-2" data-testid="collect-message-note">
          {note}
        </p>
      )}
      <div className="mt-2 flex flex-wrap justify-end gap-2">
        {edited !== null && edited !== text && (
          <Button size="sm" onClick={() => setEdited(null)} data-testid="collect-message-reset">
            처음 글로
          </Button>
        )}
        <Button size="sm" variant="cta" icon={<Copy size={15} />} onClick={copy} disabled={!value.trim()} data-testid="collect-message-copy">
          복사
        </Button>
      </div>
    </div>
  );
}
