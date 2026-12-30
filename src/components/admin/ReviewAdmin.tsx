"use client";

/** 운영 관리 · 공무 확인 — 현장 입력 원가(확인 대기)를 견적·세금계산서 기준으로 승인(금액 확정) 또는 반려 */
import { useState } from "react";
import { CircleCheck, ClipboardCheck, XCircle } from "lucide-react";
import type { CostEntry, DemoDB } from "@/lib/domain/types";
import { CATEGORY_LABEL, IMPACT_LABEL, REASON_LABEL } from "@/lib/domain/labels";
import { fmtDateTime, fmtMan } from "@/lib/domain/format";
import { run } from "@/lib/data/store";
import { CommandError } from "@/lib/data/commands";
import { userLabel } from "@/lib/data/hooks";
import { Badge, Button, Card, CardHeader, EmptyState, Field, Notice, cx, inputCls } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/Toast";
import { MoneyField, toWon, wonText } from "./inputs";
import { settledLaborFor } from "@/lib/domain/monthClose";
import { countedByStatement } from "@/lib/domain/payrollApply";
import { guessTeam, siteTeams, teamRate } from "@/lib/domain/labor";
import { TeamInput } from "@/components/domain/TeamInput";
import { ClosedMonthHint } from "@/components/domain/ClosedMonthHint";
import { fmtDate } from "@/lib/domain/format";

export function ReviewAdmin({ db }: { db: DemoDB }) {
  const pending = db.costEntries.filter((e) => e.status === "pending").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const recent = db.costEntries.filter((e) => e.reviewedAt).sort((a, b) => (b.reviewedAt ?? "").localeCompare(a.reviewedAt ?? "")).slice(0, 8);
  const [target, setTarget] = useState<{ e: CostEntry; decision: "approve" | "reject" } | null>(null);
  const review = db.settings?.costApproval === "review";
  return (
    <div className="space-y-5">
      {!review && (
        <Notice tone="info" title="지금은 ‘저장 즉시 반영’ 설정입니다">
          현장 입력 원가가 바로 손익에 들어갑니다. 본사 공무 확인 후 반영하려면 ‘운영 설정’에서 바꾸세요.
        </Notice>
      )}
      <Card data-testid="admin-review">
        <CardHeader title={`확인 대기 ${pending.length}건`} sub="승인하면 손익에 반영되고, 반려하면 사유와 함께 현장에 남습니다" />
        {pending.length === 0 ? (
          <EmptyState icon={<ClipboardCheck size={30} />} title="확인할 원가가 없습니다" />
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {pending.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3" data-testid="review-row">
                <div className="min-w-[16rem] flex-1">
                  <p className="font-bold">
                    {db.sites.find((s) => s.id === e.siteId)?.shortName} · {CATEGORY_LABEL[e.category]} <span className="num">{fmtMan(e.amount)}</span>
                    {(e.category === "labor" || e.category === "subcontract") && <span className={cx("ml-1.5 text-[0.78rem] font-semibold", e.team ? "text-ink-2" : "text-warn")}>{e.team ? `· ${e.team}` : "· 팀 미지정"}</span>}
                    {e.qty && <span className="ml-1.5 text-[0.78rem] font-medium text-ink-3 num">(공수 {e.qty.manDays} × 일당 {fmtMan(e.qty.dayRate)})</span>}
                  </p>
                  <p className="text-[0.8rem] text-ink-2">
                    {REASON_LABEL[e.reason]} · {IMPACT_LABEL[e.forecastImpact]} · {e.note}
                  </p>
                  <p className="text-[0.74rem] text-ink-3">
                    {userLabel(db, e.createdBy)} · {fmtDateTime(e.createdAt)}
                  </p>
                  <SettledHint db={db} e={e} />
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="cta" icon={<CircleCheck size={15} />} onClick={() => setTarget({ e, decision: "approve" })} data-testid="review-approve">
                    승인
                  </Button>
                  <Button size="sm" variant="danger" icon={<XCircle size={15} />} onClick={() => setTarget({ e, decision: "reject" })}>
                    반려
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {recent.length > 0 && (
        <Card>
          <CardHeader title="최근 처리" />
          <ul className="divide-y divide-line border-t border-line text-[0.84rem]">
            {recent.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 px-5 py-2.5">
                <Badge tone={e.status === "rejected" ? "err" : e.status === "voided" ? "neutral" : "ok"}>{e.status === "rejected" ? "반려" : e.status === "voided" ? "승인 뒤 취소" : "승인"}</Badge>
                <span className="font-semibold">
                  {db.sites.find((s) => s.id === e.siteId)?.shortName} · {e.settle ? `${Number(e.settle.month.slice(5))}월 노무 정산` : CATEGORY_LABEL[e.category]} {fmtMan(e.amount)}
                  {e.team ? <span className="font-normal text-ink-3"> · {e.team}</span> : null}
                </span>
                <span className="text-ink-3">
                  {userLabel(db, e.reviewedBy)} · {e.reviewedAt ? fmtDateTime(e.reviewedAt) : ""}
                  {e.reviewNote ? ` · ${e.reviewNote}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {target && <ReviewModal db={db} entry={target.e} decision={target.decision} onClose={() => setTarget(null)} />}
    </div>
  );
}

/** 이 현장 그 달(또는 지난달) 노무를 이미 정산했으면 — 지난달 몫이면 중복 (D-79) */
function SettledHint({ db, e }: { db: DemoDB; e: CostEntry }) {
  const s = settledLaborFor(db, e);
  if (!s?.settle) return null;
  const m = Number(s.settle.month.slice(5));
  // 노무비 명세서로 맞춘 달 (D-103) — 명세서를 올리기 전에 들어온 이 원가는 명세서가 이미 빼고 더했다: 승인해야 맞다.
  // 예전에는 ‘반려하라’고 안내해, 따르면 명세서보다 적게 잡혔다 (명세서 2.5백만 · 대기 2백만 반려 → 50만만 남음)
  if (s.settle.basis === "statement") {
    if (countedByStatement(db, s, e))
      return (
        <p className="mt-1 rounded-md bg-info-bg px-2 py-1 text-[0.76rem] font-semibold text-ink" data-testid="review-statement-counted">
          이 노무비는 {m}월 노무비 명세서({fmtDate(s.createdAt)} 올림)에 이미 들어 있는 것으로 계산했습니다 — 명세서가 이 금액을 빼고 모자란 만큼만 더했습니다. 맞는 금액이면 승인하세요. 반려하면 그만큼 명세서 지급액보다 적게 잡힙니다.
        </p>
      );
    return (
      <p className="mt-1 rounded-md bg-warn-bg px-2 py-1 text-[0.76rem] font-semibold text-ink" data-testid="review-settled-hint">
        이 노무비 발생일은 {fmtDate(e.date)}입니다. 이 현장 {m}월 노무비는 {fmtDate(s.createdAt)}에 올린 노무비 명세서로 이미 맞췄습니다. 명세서에 들어 있는 직영 노무비라면 두 번 들어갑니다 — 반려하세요. 명세서 밖 노무비(외주 팀 몫 등)면 팀을 붙여 승인하세요.
      </p>
    );
  }
  return (
    <p className="mt-1 rounded-md bg-warn-bg px-2 py-1 text-[0.76rem] font-semibold text-ink" data-testid="review-settled-hint">
      이 노무비 발생일은 {fmtDate(e.date)}입니다. 이 현장 {m}월 노무는 이미 정산했습니다 ({fmtMan(s.amount)} · {fmtDate(s.createdAt)} 입력). {m}월 몫 노무비라면 정산과 두 번 들어갑니다 — 반려하거나, {s.settle.teams?.length ? "정산 건을 되돌린 뒤 다시 넣으세요 (팀별 정산은 금액을 고칠 수 없음)" : "정산 건 금액을 고치세요"}.
    </p>
  );
}

function ReviewModal({ db, entry, decision, onClose }: { db: DemoDB; entry: CostEntry; decision: "approve" | "reject"; onClose: () => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState(wonText(entry.amount));
  // 노무비·외주비는 팀을 붙여 승인 (D-81) — 이미 있으면 그대로, 없으면 메모에 적힌 팀 이름을 미리 채운다
  const teamable = entry.category === "labor" || entry.category === "subcontract";
  const [team, setTeam] = useState(() => entry.team ?? (teamable ? (guessTeam(entry.note, siteTeams(db, entry.siteId).filter((t) => entry.category === "labor" || t.kind === "subcontract")) ?? "") : ""));
  // 현장은 팀 단가를 모르고 기본 일당으로 넣는다 — 팀 단가 기준 금액을 옆에 보여 준다 (D-81 점검)
  const rate = entry.qty && team.trim() ? teamRate(db, team.trim()) : undefined;
  const rateHint = entry.qty && rate?.set && rate.rate !== entry.qty.dayRate ? `팀 단가 기준이면 ${entry.qty.manDays}명·일 × ${fmtMan(rate.rate)} = ${fmtMan(Math.round(entry.qty.manDays * rate.rate))} (현장은 일당 ${fmtMan(entry.qty.dayRate)}으로 넣음)` : undefined;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 보고 있던 금액·항목 — 그 사이 현장이 고쳤으면 모르고 승인하지 않게 (D-131)
  const [seen] = useState(() => ({ amount: entry.amount, category: entry.category }));
  const [clash, setClash] = useState<Record<string, string>>({});
  const site = db.sites.find((s) => s.id === entry.siteId);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const n = toWon(amount);
      await run("reviewCostEntry", { entryId: entry.id, decision, amount: decision === "approve" && Number.isFinite(n) ? n : undefined, note, seen, confirmed: clash, ...(decision === "approve" && teamable ? { team: team.trim() || null } : {}) });
      toast.push({ tone: "ok", title: decision === "approve" ? "승인 — 손익에 반영했습니다" : "반려했습니다", desc: `${site?.shortName} ${CATEGORY_LABEL[entry.category]}` });
      onClose();
    } catch (e) {
      const changed = e instanceof CommandError ? e.fieldErrors.entry : undefined;
      setClash(changed ? { entry: changed } : {});
      setError(changed ?? (e instanceof Error ? e.message : "실패"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={decision === "approve" ? "원가 승인 · 금액 확정" : "원가 반려"}
      description={`${site?.shortName} · ${CATEGORY_LABEL[entry.category]} · 발생일 ${fmtDate(entry.date)} · 현장 입력 ${fmtMan(entry.amount)}`}
      size="sm"
      testId="review-form"
      footer={
        <>
          <Button onClick={onClose}>취소</Button>
          {/* 금액을 못 읽으면 현장이 적은 금액 그대로 승인되던 것 — 읽을 수 있을 때만 (D-126) */}
          <Button variant={decision === "approve" ? "cta" : "danger"} onClick={save} loading={busy} disabled={decision === "approve" && !(toWon(amount) > 0)} data-testid="review-confirm">
            {decision === "approve" ? "승인" : "반려"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {decision === "approve" && <SettledHint db={db} e={entry} />}
        {decision === "approve" && <ClosedMonthHint db={db} date={entry.date} action="승인하면" />}
        {decision === "approve" && <MoneyField id="rv-amt" label="확정 금액 (견적·세금계산서 기준, 원)" value={amount} onChange={setAmount} hint={rateHint ?? "현장 입력 금액과 다르면 고쳐서 승인 — 수정 이력이 남습니다"} />}
        {decision === "approve" && teamable && <TeamInput db={db} siteId={entry.siteId} id="rv-team" value={team} onChange={setTeam} category={entry.category} hint={!entry.team && team ? "메모에 적힌 팀 이름으로 채웠습니다 — 다르면 고치세요" : undefined} />}
        <Field label={decision === "approve" ? "메모 (선택)" : "반려 사유"} htmlFor="rv-note" required={decision === "reject"} error={error ?? undefined}>
          <input id="rv-note" className={inputCls} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={decision === "reject" ? "예) 원청 부담분 — 우리 원가 아님" : "예) ○○유리 견적서 기준"} />
        </Field>
      </div>
    </Modal>
  );
}
