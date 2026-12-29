"use client";

/** 현장 직원 첫 화면 — 큰 버튼 몇 개로 끝나도록 */
import Link from "next/link";
import { helpPhoneOf } from "@/lib/domain/companyPhone";
import { useEffect, useMemo, useState } from "react";
import { Camera, CircleCheck, ClipboardPen, ListChecks, Phone, Receipt, Undo2, AlertCircle, Clock3, Users, Boxes, PencilLine } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { run } from "@/lib/data/store";
import { IS_LIVE } from "@/lib/mode";
import type { CostCategory, CostEntry, DemoDB, FieldReport } from "@/lib/domain/types";
import { todayIso } from "@/lib/domain/format";
import { hqCorrections } from "@/lib/domain/attendance";
import { activeItems } from "@/lib/domain/material";
import { PageSkeleton, cx } from "@/components/ui/primitives";
import { ActionTile, BigTile } from "./ui";
import { PushNudge } from "@/components/PushCard";
import { OutboxTile } from "./Outbox";
import { EasyAttendance, FixLink } from "./EasyAttendance";
import { EASY_CATEGORY, easyDate, easyWon } from "./words";
import { downscalePhoto } from "./photo";
import { openDraft, type EasyMode } from "./draft";
import { errorMessage } from "@/lib/data/commands";

export function EasyHome() {
  const { db, role, userId, user } = useMe();
  // 준공한 현장은 ‘오늘 보고’에서 뺀다 — 판교처럼 끝난 현장이 ‘아직 안 보냄’으로 남던 문제 (D-78 첫 달 리허설)
  const sites = useMemo(() => (!db ? [] : (role === "field" && !IS_LIVE ? db.sites.filter((s) => s.fieldUserId === userId) : db.sites).filter((s) => s.status !== "completed")), [db, role, userId]);
  if (!db) return <PageSkeleton />;
  const today = todayIso();
  const mine = (r: FieldReport) => r.createdBy === userId && r.status !== "voided";
  // ‘오늘 보고 보냄’은 하루 작업 보고만 센다 — 사진만·추가 비용만 보낸 것은 제외 (D-65)
  const daily = (r: FieldReport) => mine(r) && !r.kind;
  // 본사 요청 = 작업지시 + 위험 조치 (긴급 지시가 먼저)
  const open = [
    ...(db.workOrders ?? []).filter((w) => w.assigneeUserId === userId && !["done", "confirmed"].includes(w.status)).sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent)),
    ...db.actions.filter((a) => a.assigneeUserId === userId && !["done", "dismissed"].includes(a.status)),
  ];
  const returned = db.reports.filter((r) => r.createdBy === userId && r.status !== "voided" && r.review?.status === "returned");
  const phone = helpPhoneOf(db.settings);

  const sentCount = sites.filter((s) => db.reports.some((r) => r.siteId === s.id && r.reportDate === today && daily(r))).length;

  return (
    <div className="mx-auto w-full max-w-xl pb-8" data-testid="easy-home">
      {/* 머리 띠 — 인사·날짜·현장별 오늘 보고 (D-60) */}
      <section className="brand-band px-4 pb-16 pt-5" aria-labelledby="easy-hello">
        <p className="text-[1.08rem] font-semibold text-white">{easyDate(today)}</p>
        <h1 id="easy-hello" className="mt-0.5 text-[1.75rem] font-extrabold leading-tight tracking-tight">
          안녕하세요, {user?.name ?? ""}님
        </h1>
        {sites.length > 0 && (
          <>
            <p className="mt-2 text-[1.02rem] font-semibold text-white">
              오늘 보고 {sentCount}/{sites.length} 현장
            </p>
            <ul className="mt-2 flex flex-wrap gap-2" aria-label="내 현장 오늘 보고">
              {sites.map((s) => {
                const sent = db.reports.some((r) => r.siteId === s.id && r.reportDate === today && daily(r));
                return (
                  <li key={s.id} className="flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[1.25rem] bg-surface px-3 py-1.5 text-[1rem] font-bold text-ink shadow-card [overflow-wrap:anywhere]" data-testid="easy-site-status" data-sent={sent ? "1" : "0"}>
                    {sent ? <CircleCheck size={19} className="shrink-0 text-ok" aria-hidden /> : <Clock3 size={19} className="shrink-0 text-warn" aria-hidden />}
                    <span>{s.shortName}</span>
                    <span className={sent ? "text-ok" : "text-warn"}>{sent ? "오늘 보고 보냄" : "아직 안 보냄"}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      <div className="-mt-12 space-y-5 px-4">
        {sites.length > 0 ? (
          <div className="space-y-1">
            <EasyAttendance db={db} userId={userId} sites={sites} />
            <FixLink />
          </div>
        ) : (
          <p className="rounded-[1.75rem] border border-line bg-surface px-5 py-5 text-[1.1rem] leading-relaxed shadow-pop" data-testid="easy-no-site">
            아직 맡은 현장이 없어요. 본사에 현장 지정을 요청해 주세요.
          </p>
        )}

        <OutboxTile userId={userId} />
        <CorrectionNotice db={db} userId={userId} />
        {/* 본사가 되물은 보고 — 버튼들 아래에 있어 첫 화면에서 안 보이던 것 (D-126) */}
        {returned.length > 0 && (
          <BigTile href="/my#my-reports" tone="warn" icon={<AlertCircle size={30} />} label={`보완 요청 ${returned.length}건`} sub={returned[0].review?.note ?? "본사가 보고 보완을 요청했어요"} testId="easy-go-returned" />
        )}
        <DraftTile userId={userId} sites={sites} />

        {sites.length > 0 && (
          <nav className="space-y-3" aria-label="할 일">
            <BigTile href="/field/report" tone="cta" icon={<ClipboardPen size={30} />} label="오늘 보고하기" sub="작업 · 사진 · 비용을 차례대로 물어봐요" testId="easy-go-report" />
            <div className="tile-grid grid grid-cols-2 gap-3">
              <ActionTile href="/field/crew" tint="info" icon={<Users size={26} />} label="오늘 작업 인원 알리기" sub="팀별 인원과 단체 사진" testId="easy-go-crew" />
              <ActionTile
                href="/my-actions"
                tint="theme"
                highlight={open.length > 0}
                icon={<ListChecks size={26} />}
                label={open.length ? `본사 요청 ${open.length}건` : "본사 요청"}
                sub={open.length ? open[0].title : returned.length ? "보완할 보고만 있어요" : "지금은 요청이 없어요"}
                badge={open.length ? <span className="grid size-9 shrink-0 place-items-center rounded-full bg-err text-[1.05rem] font-extrabold text-white">{open.length}</span> : undefined}
                testId="easy-go-actions"
              />
              <ActionTile href="/field/report?mode=photo" tint="ok" icon={<Camera size={26} />} label="사진만 보내기" sub="찍어서 바로 보내요" testId="easy-go-photo" />
              <ActionTile href="/field/report?mode=cost" tint="warn" icon={<Receipt size={26} />} label="추가 비용 알리기" sub="돈이 더 든 일이 생겼을 때" testId="easy-go-cost" />
            </div>
            {/* 본사가 자재 품목을 정한 현장이 있을 때만 (D-62) */}
            {sites.some((s) => s.status === "active" && activeItems(db, s.id).length > 0) && <BigTile href="/field/material" icon={<Boxes size={30} />} label="자재 반입·설치 남기기" sub="들어온 수량 · 설치한 수량" testId="easy-go-material" />}
            {phone && <BigTile href={`tel:${phone.replace(/[^\d+]/g, "")}`} icon={<Phone size={30} />} label="본사에 전화하기" sub={`모르는 게 있으면 · ${phone}`} testId="easy-call" />}
            <PushNudge />
          </nav>
        )}

        <section className="space-y-3" aria-labelledby="recent-title">
          <div className="flex items-baseline justify-between">
            <h2 id="recent-title" className="text-[1.3rem] font-extrabold">
              최근 보낸 보고
            </h2>
            <Link href="/my#my-reports" className="press inline-flex min-h-12 items-center rounded-xl px-2 text-[1.05rem] font-bold text-theme-ink underline underline-offset-4">
              모두 보기
            </Link>
          </div>
          <MyRecords db={db} userId={userId} limit={3} />
        </section>
      </div>
    </div>
  );
}

/** 내가 보낸 보고·비용 — 본사 확인 상태와 반려 이유까지 보여준다 */
export function MyRecords({ db, userId, limit }: { db: DemoDB; userId: string; limit?: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // 엑셀로 옮긴 지난 기록은 ‘내가 보낸 보고’가 아니다 — 본사가 넣은 이관 기록이 여기서 한 건씩 취소되지 않게 (D-71 점검 반영)
  const reports = db.reports
    .filter((r) => r.createdBy === userId && !r.importBatchId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit ?? 30);
  if (reports.length === 0) return <p className="rounded-2xl border-2 border-line bg-surface px-4 py-4 text-[1.08rem] text-ink-2">아직 보낸 보고가 없어요.</p>;
  const today = todayIso();
  const cancel = async (id: string) => {
    setBusy(id);
    setMsg(null);
    try {
      await run("voidReport", { reportId: id });
      setAsk(null);
      setMsg("보고를 취소했어요.");
    } catch (e) {
      setMsg(errorMessage(e, "취소하지 못했어요."));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2.5">
      {msg && (
        <p className="rounded-2xl bg-surface-2 px-4 py-3 text-[1.05rem] font-semibold" role="status">
          {msg}
        </p>
      )}
      <ul className="space-y-2.5" data-testid="my-records">
        {reports.map((r) => {
          const site = db.sites.find((s) => s.id === r.siteId);
          const entries = db.costEntries.filter((e) => e.reportId === r.id);
          const voided = r.status === "voided";
          return (
            <li key={r.id} className={cx("rounded-2xl border-2 border-line bg-surface p-4", voided && "opacity-65")} data-testid="record-item">
              <p className="flex flex-wrap items-center gap-x-2 text-[1.02rem] font-semibold text-ink-2">
                <b className="min-w-0 text-[1.12rem] text-ink [overflow-wrap:anywhere]">{site?.shortName}</b>
                {easyDate(r.reportDate)}
                {r.photoIds.length > 0 && <span>· 사진 {r.photoIds.length}장</span>}
                {voided && <span className="font-bold text-ink-3">· 취소함</span>}
              </p>
              <p className="mt-1 line-clamp-2 text-[1.08rem] leading-relaxed text-ink">{r.workDone}</p>
              {r.review?.status === "confirmed" && <p className="mt-1 text-[1rem] font-bold text-ok">본사 확인함</p>}
              {r.supplements?.map((s, i) => (
                <p key={i} className="mt-1 text-[1rem] text-ink-2" data-testid="record-fixed">
                  보완해서 보냄: <b className="text-ink">{s.text || "사진"}</b>
                </p>
              ))}
              {r.review?.status === "returned" && !voided && <Supplement reportId={r.id} note={r.review.note} />}
              {entries.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {entries.map((e) => {
                    const fix = hqAdjust(e);
                    return (
                      <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[1.02rem]">
                        <span className="font-bold">
                          {EASY_CATEGORY[e.category].label} <span className="num">{easyWon(e.amount)}</span>
                        </span>
                        <EntryState status={e.status} note={e.reviewNote} />
                        {/* 본사가 금액·항목을 고쳐 반영했으면 처음 보낸 값과 이유를 함께 (D-79 — ‘330만 원 보냈는데 300만 원?’) */}
                        {fix && e.status === "active" && (
                          <span className="basis-full rounded-xl bg-surface-2 px-3 py-2 text-[0.98rem] leading-snug text-ink-2" data-testid="entry-adjusted">
                            본사가 고쳐 반영했어요:{" "}
                            {fix.amount !== undefined && (
                              <b className="num text-ink">
                                {easyWon(fix.amount)} → {easyWon(e.amount)}
                              </b>
                            )}
                            {fix.amount !== undefined && fix.category && " · "}
                            {fix.category && (
                              <b className="text-ink">
                                {EASY_CATEGORY[fix.category].label} → {EASY_CATEGORY[e.category].label}
                              </b>
                            )}
                            {e.reviewNote && <span className="block">이유: {e.reviewNote}</span>}
                          </span>
                        )}
                        {!fix && e.status === "active" && e.reviewNote && (
                          <span className="basis-full text-[0.95rem] text-ink-2" data-testid="entry-note">
                            본사 메모: {e.reviewNote}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!voided && r.reportDate >= addDays(today, -7) && !entries.some((e) => e.reviewedAt) && (
                <div className="mt-3">
                  {ask === r.id ? (
                    <div className="grid grid-cols-2 gap-2" role="alertdialog" aria-label="보고 취소 확인">
                      <button type="button" onClick={() => setAsk(null)} className="press h-[3.3rem] rounded-xl border-2 border-line-strong text-[1.05rem] font-bold">
                        아니요
                      </button>
                      <button type="button" onClick={() => cancel(r.id)} disabled={busy === r.id} className="press h-[3.3rem] rounded-xl bg-err text-[1.05rem] font-bold text-white disabled:bg-surface-3 disabled:text-ink-2 disabled:shadow-none" data-testid="record-cancel-yes">
                        네, 취소
                      </button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setAsk(r.id)} className="press inline-flex h-[3rem] items-center gap-1.5 rounded-xl border-2 border-line-strong px-3.5 text-[1rem] font-bold" data-testid="record-cancel">
                      <Undo2 size={18} aria-hidden /> 이 보고 취소
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** 쓰다 만 보고 — 보고 화면에 들어가 현장을 골라야만 알 수 있던 것 (D-126) */
function DraftTile({ userId, sites }: { userId: string; sites: { id: string; shortName: string }[] }) {
  const [left, setLeft] = useState<{ siteId: string; mode: EasyMode } | null>(null);
  useEffect(() => setLeft(openDraft(userId, sites.map((s) => s.id))), [userId, sites]);
  const site = sites.find((s) => s.id === left?.siteId);
  if (!left || !site) return null;
  return (
    <BigTile
      href={`/field/report?site=${encodeURIComponent(site.id)}${left.mode === "full" ? "" : `&mode=${left.mode}`}`}
      tone="warn"
      icon={<PencilLine size={30} />}
      label="쓰다 만 보고가 있어요"
      sub={`${site.shortName} · 눌러서 이어 쓰기`}
      testId="easy-draft"
    />
  );
}

/** 이 휴대폰에서 ‘본사가 고친 출퇴근’을 마지막으로 본 시각 (홈 안내 끄기) */
export const CORR_SEEN_KEY = "tk-site-intel:corr-seen:v1";

/**
 * 본사가 출퇴근 시각을 고쳤는데 아직 ‘내 정보’에서 안 본 것 — 이 휴대폰에서 본 시각 이후 것만 (D-80 현장·급여 점검: 알아챌 길이 거의 없었음)
 */
function CorrectionNotice({ db, userId }: { db: DemoDB; userId: string }) {
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    try {
      setSeen(localStorage.getItem(CORR_SEEN_KEY) ?? "");
    } catch {
      setSeen("");
    }
  }, []);
  if (seen === null) return null;
  const days = new Set((db.attendance ?? []).filter((r) => r.userId === userId && hqCorrections(r).some((c) => c.at > seen)).map((r) => r.workDate));
  if (!days.size) return null;
  return (
    <Link href="/my#my-corrections" className="press flex min-h-[4rem] items-center gap-3 rounded-2xl border-2 border-warn/40 bg-warn-bg px-4 py-3 text-[1.1rem] font-bold text-ink" data-testid="easy-corr-notice">
      <Clock3 size={24} className="shrink-0 text-warn" aria-hidden />
      <span className="min-w-0 flex-1">본사가 출퇴근 시각을 고쳤어요 ({days.size}일) — 눌러서 확인</span>
    </Link>
  );
}

/** 본사(입력한 사람이 아닌 사람)가 고친 금액·항목 — 처음 보낸 값 */
function hqAdjust(e: CostEntry): { amount?: number; category?: CostCategory } | null {
  const hq = (e.editHistory ?? []).filter((h) => h.by !== e.createdBy);
  if (!hq.length) return null;
  const first = hq[0].before;
  const out: { amount?: number; category?: CostCategory } = {};
  if (first.amount !== e.amount) out.amount = first.amount;
  if (first.category !== e.category) out.category = first.category;
  return out.amount !== undefined || out.category ? out : null;
}

function EntryState({ status, note }: { status: string; note?: string }) {
  if (status === "pending")
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-warn-bg px-2 py-0.5 text-[0.95rem] font-bold text-warn">
        <Clock3 size={15} aria-hidden /> 본사 확인 중
      </span>
    );
  if (status === "rejected")
    return (
      <span className="inline-flex items-center gap-1 rounded-lg bg-err-bg px-2 py-0.5 text-[0.95rem] font-bold text-err" data-testid="entry-rejected">
        <AlertCircle size={15} aria-hidden /> 본사 반려{note ? `: ${note}` : ""}
      </span>
    );
  if (status === "voided") return <span className="text-[0.95rem] font-bold text-ink-3">취소됨</span>;
  return (
    <span className="inline-flex items-center gap-1 rounded-lg bg-ok-bg px-2 py-0.5 text-[0.95rem] font-bold text-ok">
      <CircleCheck size={15} aria-hidden /> 반영됨
    </span>
  );
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 본사가 보완을 요청한 보고 — 사진·메모를 덧붙여 다시 보내기 */
function Supplement({ reportId, note }: { reportId: string; note?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      await run("supplementReport", { reportId, text, ...(photo ? { photoDataUrls: [photo] } : {}) });
      setOpen(false);
    } catch (e) {
      setErr(errorMessage(e, "보내지 못했어요."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 space-y-2 rounded-2xl bg-err-bg p-3" data-testid="record-returned">
      <p className="text-[1.05rem] font-bold text-err">본사 보완 요청: {note}</p>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="press h-[3.3rem] w-full rounded-xl bg-cta text-[1.08rem] font-extrabold text-cta-text" data-testid="record-supplement">
          보완해서 보내기
        </button>
      ) : (
        <div className="space-y-2">
          <label className="press flex h-[3.3rem] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-line-strong bg-surface text-[1.05rem] font-bold">
            <Camera size={20} aria-hidden /> {photo ? "사진 다시 찍기" : "사진 찍기"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              data-testid="supplement-photo"
              onChange={async (e) => {
                const input = e.currentTarget;
                const f = input.files?.[0];
                input.value = "";
                if (f) setPhoto(await downscalePhoto(f));
              }}
            />
          </label>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photo && <img src={photo} alt="보완 사진" className="max-h-40 rounded-xl object-cover" />}
          <textarea rows={2} value={text} maxLength={400} onChange={(e) => setText(e.target.value)} className="w-full rounded-xl border-2 border-line-strong p-3 text-[1.08rem]" placeholder="보완 내용 (안 적어도 돼요)" aria-label="보완 내용" data-testid="supplement-text" />
          {err && <p className="text-[1rem] font-semibold text-err">{err}</p>}
          <button type="button" onClick={send} disabled={busy || (!text.trim() && !photo)} className="press h-[3.3rem] w-full rounded-xl bg-cta text-[1.08rem] font-extrabold text-cta-text disabled:opacity-40" data-testid="supplement-send">
            본사로 다시 보내기
          </button>
        </div>
      )}
    </div>
  );
}
