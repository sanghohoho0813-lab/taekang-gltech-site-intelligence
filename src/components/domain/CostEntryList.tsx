"use client";

import { useState } from "react";
import { WonInput } from "@/components/ui/WonInput";
import { Pencil, Undo2 } from "lucide-react";
import type { CostCategory, CostEntry, CostReason, DemoDB } from "@/lib/domain/types";
import { CLAIMABLE_REASONS } from "@/lib/domain/changeOrders";
import { CATEGORY_LABEL, COST_CATEGORIES, IMPACT_LABEL, REASON_LABEL } from "@/lib/domain/labels";
import { fmtDate, fmtEok, fmtMan, fmtPct, fmtRelative, todayIso, wonOf } from "@/lib/domain/format";
import { entryEacImpact } from "@/lib/domain/calc";
import { CommandError } from "@/lib/data/commands";
import { run } from "@/lib/data/store";
import { useMe, userLabel } from "@/lib/data/hooks";
import { Badge, Button, EmptyState, Field, cx, inputCls } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { TeamInput } from "./TeamInput";
import { ClosedMonthHint } from "./ClosedMonthHint";

export function CostEntryList({ db, entries, showSite = false, emptyText = "입력된 원가가 없습니다." }: { db: DemoDB; entries: CostEntry[]; showSite?: boolean; emptyText?: string }) {
  const { canSeeMoney, role, userId } = useMe();
  const toast = useToast();
  const [edit, setEdit] = useState<CostEntry | null>(null);
  const [voiding, setVoiding] = useState<CostEntry | null>(null);
  const [reason, setReason] = useState("");

  if (!entries.length) return <EmptyState title={emptyText} />;

  const canModify = (e: CostEntry) => e.source !== "SEED" && (e.status === "active" || e.status === "pending") && (role === "ceo" || role === "manager" || e.createdBy === userId);

  return (
    <>
      <ul className="divide-y divide-line">
        {entries.map((e) => {
          const impact = entryEacImpact(db, e);
          const site = db.sites.find((s) => s.id === e.siteId);
          return (
            <li key={e.id} className={cx("flex flex-wrap items-start gap-x-3 gap-y-1.5 py-3", (e.status === "voided" || e.status === "rejected") && "opacity-60")} data-testid="cost-entry" data-status={e.status}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-[0.88rem]">
                  {showSite && site && <b className="text-ink">{site.shortName}</b>}
                  <span className="font-semibold text-ink">{CATEGORY_LABEL[e.category]}</span>
                  <b className={cx("num", (e.status === "voided" || e.status === "rejected") && "line-through")}>{fmtMan(e.amount)}</b>
                  {e.qty && <span className="num text-[0.75rem] text-ink-3">공수 {e.qty.manDays} × {fmtMan(e.qty.dayRate)}</span>}
                  <Badge tone={e.forecastImpact === "additional" ? "err" : "neutral"}>{IMPACT_LABEL[e.forecastImpact]}</Badge>
                  {e.status === "voided" && <Badge tone="neutral">무효 처리됨</Badge>}
                  {e.status === "pending" && <Badge tone="warn">공무 확인 대기 · 손익 미반영</Badge>}
                  {e.status === "rejected" && <Badge tone="err">공무 반려</Badge>}
                  {e.editedAt && <Badge tone="info">수정됨</Badge>}
                  {e.settle && <Badge tone="info">{Number(e.settle.month.slice(5))}월 노무 정산</Badge>}
                  {e.team && <Badge tone="neutral">{e.team}</Badge>}
                  {e.settle?.teams?.length ? <span className="text-[0.74rem] text-ink-3">{e.settle.teams.map((t) => `${t.team} ${fmtMan(t.amount)}`).join(" · ")}</span> : null}
                </p>
                <p className="mt-0.5 text-[0.76rem] text-ink-3">
                  {fmtDate(e.date)} · {REASON_LABEL[e.reason]} · {e.source === "FIELD" ? "모바일 현장보고" : e.source === "CSV" ? "CSV 가져오기" : e.source === "PC" ? "PC 입력" : "기준 시드"} · {userLabel(db, e.createdBy)} · {fmtRelative(e.createdAt)}
                </p>
                {e.note && <p className="mt-0.5 text-[0.78rem] text-ink-2">{e.note}</p>}
                {e.status === "voided" && e.voidReason && <p className="mt-0.5 text-[0.74rem] text-ink-3">무효 사유: {e.voidReason}</p>}
                {e.status === "rejected" && e.reviewNote && <p className="mt-0.5 text-[0.74rem] text-err">반려 사유: {e.reviewNote}</p>}
                {/* 고친 이력 — 처음 금액·항목과 누가 고쳤는지 (D-79: 공무가 세금계산서 기준으로 고친 금액이 원가 목록에서 안 보이던 문제) */}
                {(e.editHistory ?? []).length > 0 && (
                  <p className="mt-0.5 text-[0.74rem] text-ink-2" data-testid="cost-entry-history">
                    고친 이력:{" "}
                    {(e.editHistory ?? [])
                      .map((h, i, all) => {
                        // 사유는 바꾼 때만 남는다 — 다음에 사유를 바꾼 기록이 이번에 바꾼 뒤의 값이다
                        const reasonNext = all.slice(i + 1).find((x) => x.before.reason)?.before.reason ?? e.reason;
                        const next = all[i + 1]?.before ?? { amount: e.amount, category: e.category, team: e.team, date: e.date, reason: e.reason };
                        const what =
                          [
                            h.before.amount !== next.amount ? `${fmtMan(h.before.amount)} → ${fmtMan(next.amount)}` : "",
                            h.before.category !== next.category ? `${CATEGORY_LABEL[h.before.category]} → ${CATEGORY_LABEL[next.category]}` : "",
                            h.before.reason && h.before.reason !== reasonNext ? `사유 ${REASON_LABEL[h.before.reason]} → ${REASON_LABEL[reasonNext]}` : "",
                            (h.before.team ?? "") !== (next.team ?? "") ? `팀 ${h.before.team ?? "없음"} → ${next.team ?? "없음"}` : "",
                            h.before.date ? `발생일 ${fmtDate(h.before.date)} → ${fmtDate(all.slice(i + 1).find((x) => x.before.date)?.before.date ?? e.date)}` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ") || "메모";
                        return `${what} (${userLabel(db, h.by)} · ${fmtDate(h.at)})`;
                      })
                      .join(" / ")}
                  </p>
                )}
                {e.status === "active" && e.reviewNote && <p className="mt-0.5 text-[0.74rem] text-ink-2">공무 메모: {e.reviewNote}</p>}
              </div>
              <div className="flex items-center gap-2">
                {e.status === "active" && canSeeMoney && (
                  <span className={cx("rounded-md px-1.5 py-0.5 text-[0.72rem] font-bold num", impact > 0 ? "bg-err-bg text-err" : "bg-surface-3 text-ink-3")} title="이 원가가 예상 총원가에 준 영향">
                    총원가 {impact > 0 ? `+${fmtMan(impact)}` : "변동 없음"}
                  </span>
                )}
                {canModify(e) && (
                  <>
                    <Button size="sm" variant="ghost" icon={<Pencil size={15} />} onClick={() => setEdit(e)} aria-label="원가 수정">
                      수정
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Undo2 size={15} />}
                      onClick={() => {
                        setReason("");
                        setVoiding(e);
                      }}
                      aria-label="원가 되돌리기(무효 처리)"
                    >
                      되돌리기
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {edit && <EditCostModal entry={edit} onClose={() => setEdit(null)} canSeeMoney={canSeeMoney} />}

      <Modal
        open={!!voiding}
        onClose={() => setVoiding(null)}
        title="이 원가를 되돌릴까요? (무효 처리)"
        size="sm"
        footer={
          <>
            <Button onClick={() => setVoiding(null)}>취소</Button>
            <Button
              variant="danger"
              onClick={async () => {
                if (!voiding) return;
                try {
                  const r = await run("voidCostEntry", { entryId: voiding.id, reason: reason.trim() || "오입력 되돌리기" });
                  toast.push({ tone: "info", title: "원가를 무효 처리했습니다", desc: canSeeMoney ? `예상 총원가 ${fmtEok(r.before.eac)} → ${fmtEok(r.after.eac)} · 이익률 ${fmtPct(r.before.marginPct)} → ${fmtPct(r.after.marginPct)}` : "손익 계산에서 제외됩니다." });
                  setVoiding(null);
                } catch (err) {
                  toast.push({ tone: "err", title: err instanceof Error ? err.message : "실패" });
                }
              }}
              data-testid="void-confirm"
            >
              무효 처리
            </Button>
          </>
        }
      >
        {voiding && (
          <div className="space-y-3">
            {db && <ClosedMonthHint db={db} date={voiding.date} action="무효 처리하면" />}
            <p className="text-[0.9rem] text-ink-2">
              {CATEGORY_LABEL[voiding.category]} <b className="num">{fmtMan(voiding.amount)}</b> — 기록은 삭제하지 않고 ‘무효’로 남겨 이력을 보존합니다.
            </p>
            <Field label="사유 (선택)" htmlFor="void-reason">
              <input id="void-reason" className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예) 중복 입력" maxLength={80} />
            </Field>
          </div>
        )}
      </Modal>
    </>
  );
}

const CLASH_LABEL: Record<string, string> = { amount: "금액", category: "항목", note: "메모", date: "발생일", team: "팀", impact: "비용 성격" };

function EditCostModal({ entry, onClose, canSeeMoney }: { entry: CostEntry; onClose: () => void; canSeeMoney: boolean }) {
  const toast = useToast();
  const { db } = useMe();
  const [team, setTeam] = useState(entry.team ?? "");
  // 발생일 (본사만 · D-82) — 마감한 달 원가를 다음 달로 옮길 때
  const [date, setDate] = useState(entry.date);
  const [category, setCategory] = useState<CostCategory>(entry.category);
  const [amountText, setAmountText] = useState(entry.amount.toLocaleString("ko-KR"));
  const [note, setNote] = useState(entry.note);
  const [impact, setImpact] = useState(entry.forecastImpact === "baseline" ? "additional" : entry.forecastImpact);
  const [reason, setReason] = useState(entry.reason);
  const [error, setError] = useState("");
  // 창을 연 때의 값 — 그 사이 다른 사람이 바꾼 칸을 되돌리지 않게 (D-131)
  const [seen] = useState(() => ({ amount: entry.amount, category: entry.category, note: entry.note, team: entry.team ?? null, date: entry.date, ...(entry.forecastImpact !== "baseline" ? { forecastImpact: entry.forecastImpact } : {}) }));
  const [clash, setClash] = useState<Record<string, string>>({});
  const amount = wonOf(amountText);
  return (
    <Modal
      open
      onClose={onClose}
      title="원가 수정"
      description="수정 전 값은 이력에 남습니다."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>취소</Button>
          <Button
            variant="cta"
            onClick={async () => {
              try {
                const r = await run("editCostEntry", { entryId: entry.id, patch: { amount, category, note, forecastImpact: impact as "additional" | "within_forecast", ...(reason !== entry.reason ? { reason } : {}), ...(category === "labor" || category === "subcontract" ? { team: team.trim() || null } : {}), ...(canSeeMoney && date !== entry.date ? { date } : {}), seen, confirmed: clash } });
                toast.push({ tone: "ok", title: "원가를 수정했습니다", desc: canSeeMoney ? `예상 총원가 ${fmtEok(r.before.eac)} → ${fmtEok(r.after.eac)}` : undefined });
                onClose();
              } catch (e) {
                setError(e instanceof CommandError ? e.message : "수정 실패");
                setClash(e instanceof CommandError ? e.fieldErrors : {});
              }
            }}
          >
            저장
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {db && <ClosedMonthHint db={db} date={entry.date} action="고치면" />}
        {Object.entries(clash).map(([k, v]) => CLASH_LABEL[k] && <p key={k} className="rounded-lg bg-warn-bg px-3 py-2 text-[0.84rem] font-semibold text-ink" role="alert" data-testid="edit-clash">{CLASH_LABEL[k]}: {v}</p>)}
        {canSeeMoney && !entry.settle && (
          <Field label="발생일" htmlFor="e-date" hint={date !== entry.date ? `${entry.date} → ${date} · 그 달 원가로 옮겨집니다 (이력에 남음)` : "다음 달 몫이면 다음 달 날짜로 바꾸세요"}>
            <input id="e-date" type="date" className={inputCls} value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} data-testid="e-date" />
          </Field>
        )}
        <Field label="항목" htmlFor="e-cat">
          <select id="e-cat" className={cx(inputCls, entry.settle && "bg-surface-2 text-ink-3")} value={category} disabled={!!entry.settle} onChange={(e) => setCategory(e.target.value as CostCategory)}>
            {COST_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="금액 (원)" htmlFor="e-amt" error={error} hint={entry.settle?.teams?.length ? "팀별로 나눠 넣은 정산은 금액을 바꿀 수 없습니다 — 되돌린 뒤 다시 넣어 주세요" : amount > 0 ? `= ${fmtMan(amount)}` : undefined}>
          <WonInput id="e-amt" readOnly={!!entry.settle?.teams?.length} className={entry.settle?.teams?.length ? "bg-surface-2 text-ink-3" : undefined} value={amountText} onText={setAmountText} />
        </Field>
        <Field label="비용 성격" htmlFor="e-imp">
          <select id="e-imp" className={inputCls} value={impact} onChange={(e) => setImpact(e.target.value as "additional" | "within_forecast")}>
            <option value="additional">{IMPACT_LABEL.additional} (예상 총원가 증가)</option>
            <option value="within_forecast">{IMPACT_LABEL.within_forecast} (예상 총원가 그대로)</option>
          </select>
        </Field>
        <Field label="사유" htmlFor="e-reason" hint={CLAIMABLE_REASONS.has(reason) && impact === "additional" ? "발주처에 변경공사로 청구할 수 있는 사유예요" : undefined}>
          <select id="e-reason" className={inputCls} value={reason} onChange={(e) => setReason(e.target.value as CostReason)} data-testid="e-reason">
            {(Object.keys(REASON_LABEL) as CostReason[]).map((r) => (
              <option key={r} value={r}>
                {REASON_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="메모" htmlFor="e-note">
          <input id="e-note" className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} maxLength={160} />
        </Field>
        {db && (category === "labor" || category === "subcontract") && !entry.settle && <TeamInput db={db} siteId={entry.siteId} id="e-team" value={team} onChange={setTeam} category={category} />}
      </div>
    </Modal>
  );
}
