"use client";

/** 본사 — 투입·인건비 (계약 모듈 04 · 검수 S4): 출력 인원 × 팀 단가 = 추정 vs 실제 노무비, 누락·불일치 표시 */
import { LaborPaceBoard } from "@/components/admin/LaborPace";
import { MetricTile } from "@/components/domain/Widgets";
import { useEffect, useState } from "react";
import { AlertTriangle, Download, Save } from "lucide-react";
import { useMe } from "@/lib/data/hooks";
import { downloadCsv } from "@/lib/browser/download";
import { run } from "@/lib/data/store";
import { CommandError } from "@/lib/data/commands";
import { LABOR_FLAG_LABEL, laborEstimate, untaggedCosts, type LaborSite, type UntaggedCost } from "@/lib/domain/labor";
import { uid } from "@/lib/domain/ids";
import { Modal } from "@/components/ui/Modal";
import { shiftDate } from "@/lib/domain/attendance";
import { closeSites, monthBounds, previousMonth } from "@/lib/domain/monthClose";
import { fmtDate, fmtMan, manToWon, todayIso } from "@/lib/domain/format";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Badge, Button, Card, CardHeader, EmptyState, Notice, PageSkeleton, Segmented, cx, inputCls } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { toCsv } from "@/lib/domain/csv";

export function LaborBoard() {
  const { db } = useMe();
  // 지난달(월 마감) — 지난달을 볼 방법이 없어 10월 노무를 엑셀로 맞추던 문제 (D-78 첫 달 리허설). ?month=YYYY-MM 로 바로 연다
  const [period, setPeriod] = useState<string>("30d");
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("month");
    if (m && /^\d{4}-\d{2}$/.test(m)) setPeriod(m === todayIso().slice(0, 7) ? "month" : m === previousMonth(todayIso()) ? "last" : `m:${m}`);
  }, []);
  if (!db) return <PageSkeleton />;
  const today = todayIso();
  const picked = period === "last" ? previousMonth(today) : period.startsWith("m:") ? period.slice(2) : null;
  const from = picked ? monthBounds(picked).from : period === "month" ? `${today.slice(0, 8)}01` : shiftDate(today, -29);
  const to = picked ? monthBounds(picked).to : today;
  // 그 기간에 일한 현장 — 이미 준공한 현장도 (지난달에 끝난 현장의 노무가 빠지던 문제)
  const rows = closeSites(db, from, to).map((s) => laborEstimate(db, s, from, to)).filter((r) => r.site.status === "active" || r.teams.length > 0 || r.actual > 0 || r.subcontractCounted > 0);
  const csv = () => {
    const head = ["현장", "기간", "팀", "구분", "출력 일수", "인원일", "1인 1일 단가", "추정 인건비", "단가 설정", "팀으로 입력", "차이 (입력 − 추정)"];
    const lines = rows.flatMap((r) => [
      ...r.teams.map((t) => [r.site.shortName, `${r.compareFrom}~${r.to}`, t.team, t.kind === "direct" ? "직영" : "외주", t.days, t.personDays, t.dayRate, t.estimate, t.rateSet ? "팀 단가" : "기본 일당", t.entered, t.entered - t.estimate]),
      ...r.otherTeams.map((o) => [r.site.shortName, `${r.compareFrom}~${r.to}`, o.team, o.category === "labor" ? "노무비 · 출력 기록 없는 이름" : "외주비 · 비교 제외", "", "", "", "", "", o.amount, ""]),
      ...(r.untagged > 0 ? [[r.site.shortName, `${r.compareFrom}~${r.to}`, "팀 미지정 노무비", "", "", "", "", "", "", r.untagged, ""]] : []),
      ...(r.subCovered > 0 ? [[r.site.shortName, `${r.compareFrom}~${r.to}`, "팀 미지정 외주비 (외주 팀 몫으로 셈)", "", "", "", "", "", "", r.subCovered, ""]] : []),
    ]);
    // 합계 = 노무비 + 외주 팀 몫 외주비 (출력 기록 없는 이름의 외주비는 빼고) — 위 줄을 더한 값과 같다
    const sum = rows.map((r) => [r.site.shortName, `${r.compareFrom}~${r.to}`, "합계 (입력 = 노무비 + 외주 팀 외주비)", "", "", r.teams.reduce((a, t) => a + t.personDays, 0), "", r.estimate, "", r.compared, r.compared - r.estimate]);
    downloadCsv(`투입인건비_${from}_${to}.csv`, toCsv([head, ...lines, [], ...sum]));
  };
  return (
    <PageBody>
      <PageHeader
        title="투입·인건비"
        desc="작업 인원(출력) 인원일 × 팀 단가로 인건비를 추정하고, 실제로 입력된 노무비와 나란히 보여줍니다. 추정은 확정 노무비·급여가 아니며, 누락·불일치를 찾는 용도입니다."
        right={
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="기간"
              value={period}
              onChange={setPeriod}
              options={[
                { value: "30d", label: "최근 30일", testId: "labor-30d" },
                { value: "month", label: "이번 달", testId: "labor-month" },
                { value: "last", label: "지난달", testId: "labor-last" },
                ...(period.startsWith("m:") ? [{ value: period, label: `${Number(period.slice(7))}월` }] : []),
              ]}
            />
            <Button size="sm" icon={<Download size={15} />} onClick={csv} data-testid="labor-csv">
              CSV
            </Button>
          </div>
        }
      />
      {/* 노무비 속도 (D-100) — 기간과 관계없이 지금까지 누계 */}
      <LaborPaceBoard db={db} />
      {rows.length === 0 ? (
        <Card>
          <EmptyState title="진행 중인 현장이 없습니다" />
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          {rows.map((r) => (
            <SiteLabor key={r.site.id} r={r} />
          ))}
        </div>
      )}
      <Notice tone="info" title="계산 방법">
        추정 인건비 = 작업 인원(출력) 인원일 × 팀 기준 단가 (팀 단가가 없으면 회사 기본 일당). 실제 노무비 = 현장 보고·CSV·공무 확인으로 들어온 노무비(확인 대기 포함, 취소·반려 제외). 비교는 출력 기록을 쓰기 시작한 날부터입니다. 차이가 50만 원 이상이면서 20% 넘게 나면 ‘확인 필요’로 표시합니다. 급여·법정 근로시간 확정은 이 화면의 범위가 아닙니다.
      </Notice>
    </PageBody>
  );
}

function SiteLabor({ r }: { r: LaborSite }) {
  const { db } = useMe();
  const toast = useToast();
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [tagging, setTagging] = useState(false);
  // 팀이 없거나 맞지 않는 노무비·외주비 (D-81 점검 — 메모에 팀 이름이 없어도 고를 수 있게)
  const toTag = db ? untaggedCosts(db, r.site.id, r.compareFrom, r.to) : [];
  const guessed = toTag.filter((u) => u.guess).length;
  // 입력 = 노무비 + 외주 팀 몫 외주비 (월 마감·정산 창·CSV와 같은 숫자)
  const diff = r.compared - r.estimate;
  const budgetPct = r.laborBudget > 0 ? Math.round((r.laborToDate / r.laborBudget) * 100) : null;
  const empty = r.teams.length === 0 && r.compared === 0 && r.actual === 0;
  const saveRates = async () => {
    if (!db) return;
    const changed = Object.entries(edit).filter(([, v]) => v.trim());
    if (!changed.length) return;
    setBusy(true);
    try {
      const current = new Map((db.settings?.teamRates ?? []).map((t) => [t.team.toLowerCase(), t]));
      for (const [team, v] of changed) {
        const won = manToWon(v);
        if (!Number.isFinite(won) || won < 10_000 || won > 2_000_000) throw new CommandError(`${team} 단가를 확인하세요 — 만 원 단위로 1~200 사이 (23만 5천 원이면 23.5)`);
        current.set(team.toLowerCase(), { team, dayRate: won });
      }
      await run("setCompanySettings", { teamRates: [...current.values()] });
      setEdit({});
      toast.push({ tone: "ok", title: "팀 단가를 저장했습니다" });
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "저장 실패" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card data-testid="labor-site" data-site={r.site.id}>
      <CardHeader
        title={`${r.site.shortName} · ${r.site.workType}`}
        sub={
          <span className="num">
            비교 기간 {fmtDate(r.compareFrom)} ~ {fmtDate(r.to)}
            {r.compareFrom !== r.from ? " (출력 기록 시작일부터)" : ""}
          </span>
        }
      />
      <div className="space-y-3 px-5 pb-5">
        {empty ? (
          <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[0.84rem] text-ink-2" data-testid="labor-empty">
            이 기간 작업 인원(출력) 기록과 노무비 입력이 모두 없습니다. 현장소장 휴대폰의 ‘오늘 작업 인원 알리기’로 출력이 쌓이면 추정이 시작됩니다.
          </p>
        ) : (
        <div className="grid grid-cols-2 gap-2 @min-[760px]:grid-cols-3 [&>*:last-child]:col-span-2 @min-[760px]:[&>*:last-child]:col-span-1">
          <Stat label="추정 인건비 (출력 기준)" value={fmtMan(r.estimate)} sub={`${r.teams.reduce((a, t) => a + t.personDays, 0)}명·일`} testId="labor-estimate" />
          <Stat
            label={r.subcontractCounted > 0 ? "입력된 노무비 (외주 팀 외주비 포함)" : "입력된 노무비"}
            value={fmtMan(r.compared)}
            sub={r.subcontractCounted > 0 ? `노무비 ${fmtMan(r.actual)} + 외주비 ${fmtMan(r.subcontractCounted)}${r.actualPending ? ` · 확인 대기 ${fmtMan(r.actualPending)}` : ""}` : r.actualPending ? `이 중 공무 확인 대기 ${fmtMan(r.actualPending)}` : r.reportedManDays ? `보고 공수 ${r.reportedManDays}` : "같은 기간"}
            testId="labor-actual"
          />
          {r.teams.length === 0 ? (
            <Stat label="차이 (입력 − 추정)" value="비교 불가" sub="출력 기록이 없어 추정할 수 없습니다" testId="labor-diff" />
          ) : (
          <Stat label="차이 (입력 − 추정)" value={`${diff > 0 ? "+" : diff < 0 ? "−" : ""}${fmtMan(Math.abs(diff))}`} sub={budgetPct !== null ? `노무 실행예산 대비 누계 ${budgetPct}%` : "실행예산 없음"} tone={r.flags.some((f) => ["actual_over", "estimate_over", "no_actual", "no_crew"].includes(f.kind)) ? "err" : "ok"} testId="labor-diff" />
          )}
        </div>
        )}
        {r.flags.length > 0 && (
          <ul className="space-y-1 rounded-xl bg-warn-bg px-3.5 py-2.5 text-[0.84rem]" data-testid="labor-flags">
            {r.flags.map((f, i) => (
              <li key={i} className="flex items-start gap-1.5" data-kind={f.kind}>
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                <span>
                  <b>{LABOR_FLAG_LABEL[f.kind]}</b> · {f.text}
                </span>
              </li>
            ))}
          </ul>
        )}
        {r.teams.length === 0 ? (
          !empty && <p className="text-[0.84rem] text-ink-3">이 기간 작업 인원(출력) 기록이 없습니다. 현장소장 휴대폰 ‘오늘 작업 인원 알리기’로 쌓입니다.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="팀별 인건비 표 (가로 스크롤)" className="relative overflow-x-auto">
            <table className="stack-table stack-inset w-full min-w-[38rem] text-[0.84rem]">
              <thead>
                <tr className="text-left text-[0.74rem] text-ink-3">
                  {["팀", "출력 일수", "인원일", "1인 1일 단가 (만 원)", "추정 인건비", "팀으로 입력", r.untagged > 0 ? "차이 (팀 미지정 빼고)" : "차이"].map((h) => (
                    <th key={h} className="py-2 pr-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.teams.map((t) => (
                  <tr key={t.team} className="border-t border-line" data-testid="labor-team">
                    <td className="stack-full py-2 pr-3 font-semibold">
                      {t.team} <span className="text-[0.74rem] text-ink-3">{t.kind === "direct" ? "직영" : "외주"}</span>
                    </td>
                    <td className="num py-2 pr-3" data-label="출력 일수">{t.days}일</td>
                    <td className="num py-2 pr-3" data-label="인원일">{t.personDays}명·일</td>
                    <td className="py-2 pr-3" data-label="1인 1일 단가 (만 원)">
                      <span className="inline-flex flex-wrap items-center gap-1.5">
                        <span className="block w-20 shrink-0">
                          <input
                            inputMode="decimal"
                            aria-label={`${t.team} 단가 (만 원)`}
                            className={cx(inputCls, "num h-9 py-1 text-right")}
                            value={edit[t.team] ?? String(Math.round(t.dayRate / 100) / 100)}
                            onChange={(e) => setEdit({ ...edit, [t.team]: e.target.value.slice(0, 12) })}
                            data-testid="labor-rate"
                          />
                        </span>
                        {/* 고치는 중이면 원으로 읽어 준다 — ‘23.5’가 얼마로 저장되는지 (D-128) */}
                        {edit[t.team]?.trim() ? <span className="text-[0.74rem] text-ink-3" data-testid="labor-rate-read">{Number.isFinite(manToWon(edit[t.team])) ? `${manToWon(edit[t.team]).toLocaleString("ko-KR")}원` : "숫자로"}</span> : !t.rateSet ? <Badge tone="warn">기본 일당</Badge> : t.dayRate >= 1_000_000 && <Badge tone="warn">단가가 맞나요?</Badge>}
                      </span>
                    </td>
                    <td className="num py-2 pr-3 font-bold" data-label="추정 인건비">{fmtMan(t.estimate)}</td>
                    <td className="num py-2 pr-3" data-label="팀으로 입력" data-testid="labor-team-entered">
                      {t.entered ? fmtMan(t.entered) : "—"}
                      {t.enteredPending > 0 && <span className="block text-[0.72rem] text-warn">확인 대기 {fmtMan(t.enteredPending)}</span>}
                    </td>
                    <td className={cx("num py-2 pr-3 font-semibold", r.untagged > 0 ? "text-ink-3" : t.estimate - t.entered > 500_000 && "text-warn")} data-label={r.untagged > 0 ? "차이 (팀 미지정 빼고)" : "차이"}>{t.entered - t.estimate === 0 ? "0" : `${t.entered > t.estimate ? "+" : "−"}${fmtMan(Math.abs(t.entered - t.estimate))}`}</td>
                  </tr>
                ))}
                {r.otherTeams.map((o) => (
                  <tr key={`${o.category}|${o.team}`} className="border-t border-line text-ink-2" data-testid="labor-other-team">
                    <td className="stack-full py-2 pr-3 font-semibold" colSpan={5}>
                      {o.team}{" "}
                      <span className="text-[0.74rem] text-warn">{o.category === "labor" ? "노무비 · 출력 기록에 없는 팀 이름" : "외주비 · 외주 팀이 아닌 이름 — 비교에 넣지 않음"}</span>
                    </td>
                    <td className="num py-2 pr-3">{fmtMan(o.amount)}</td>
                    <td className="stack-skip" />
                  </tr>
                ))}
              </tbody>
            </table>
            {(r.untagged > 0 || r.subUntagged > 0 || toTag.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3.5 py-2.5 text-[0.84rem] text-ink-2" data-testid="labor-untagged">
                <span className="min-w-0 flex-1 basis-[15rem]">
                  {r.untagged > 0 && (
                    <>
                      팀을 정하지 않은 노무비 <b className="num text-ink">{fmtMan(r.untagged)}</b> — 어느 팀 몫인지 몰라 팀별 차이에 들어가지 않았습니다.{" "}
                    </>
                  )}
                  {r.subUntagged > 0 && (
                    <>
                      팀을 정하지 않은 외주비 <b className="num text-ink">{fmtMan(r.subUntagged)}</b>
                      {" — 노무 비교에 넣지 않았습니다. 외주 팀 몫이면 ‘팀 붙이기’로 그 팀에 붙이세요 (폐기물·크레인 같은 업체 외주비는 그대로)."}{" "}
                    </>
                  )}
                  {r.untagged === 0 && r.subUntagged === 0 && "팀 이름이 출력 기록과 맞지 않는 원가가 있습니다."}
                </span>
                {toTag.length > 0 && (
                  <Button size="sm" variant="soft" onClick={() => setTagging(true)} data-testid="labor-tag-open">
                    팀 붙이기 ({toTag.length}건{guessed ? ` · 메모로 ${guessed}건 채움` : ""})
                  </Button>
                )}
              </div>
            )}
            {Object.keys(edit).length > 0 && (
              <Button size="sm" variant="cta" className="mt-2" icon={<Save size={15} />} loading={busy} onClick={saveRates} data-testid="labor-rate-save">
                단가 저장
              </Button>
            )}
          </div>
        )}
        {tagging && db && <TagTeamsModal rows={toTag} siteName={r.site.shortName} onClose={() => setTagging(false)} />}
        <p className="text-[0.8rem] text-ink-2" data-testid="labor-staff">
          직원 출퇴근 {r.staffDays}명·일 · 근무 {Math.floor(r.staffMinutes / 60)}시간 {r.staffMinutes % 60}분
          {r.noCheckout ? ` · 퇴근 누락 ${r.noCheckout}건 (시간 불확실)` : ""} — 직원 급여는 이 추정에 넣지 않습니다
        </p>
      </div>
    </Card>
  );
}

function Stat({ label, value, sub, tone, testId }: { label: string; value: string; sub?: string; tone?: "ok" | "err"; testId?: string }) {
  return <MetricTile label={label} value={value} sub={sub} tone={tone === "ok" ? undefined : tone} testId={testId} compact />;
}

/**
 * 팀 붙이기 (D-81 · 점검 반영) — 팀이 없거나 출력 기록과 맞지 않는 노무비·외주비를 줄마다 팀을 골라 한 번에.
 * 메모에 팀 이름이 하나만 있거나 비슷한 이름이면 미리 채운다. 외주비는 외주 팀만 고를 수 있다. 금액은 그대로, 바꾼 것은 이력에.
 */
function TagTeamsModal({ rows, siteName, onClose }: { rows: UntaggedCost[]; siteName: string; onClose: () => void }) {
  const toast = useToast();
  const [pick, setPick] = useState<Record<string, string>>(() => Object.fromEntries(rows.map((g) => [g.entryId, g.guess ?? ""])));
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => uid("idem"));
  const chosen = rows.filter((g) => pick[g.entryId]);
  const save = async () => {
    if (busy || !chosen.length) return;
    setBusy(true);
    try {
      await run("setCostTeams", { items: chosen.map((g) => ({ entryId: g.entryId, team: pick[g.entryId] })), idempotencyKey: key });
      toast.push({ tone: "ok", title: `${chosen.length}건에 팀을 붙였습니다`, desc: "팀별 입력·차이가 다시 계산됩니다" });
      onClose();
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof Error ? e.message : "저장 실패" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={`팀 붙이기 · ${siteName}`}
      description="팀이 없거나 출력 기록의 팀 이름과 맞지 않는 노무비·외주비입니다. 메모로 짐작한 팀은 미리 골라 두었습니다 — 맞는지 보고, 모르는 건은 ‘그대로 둠’으로 두세요. 금액은 바뀌지 않습니다."
      size="lg"
      testId="labor-tag"
      footer={
        <>
          <Button onClick={onClose}>취소</Button>
          <Button variant="cta" onClick={save} loading={busy} disabled={!chosen.length} data-testid="labor-tag-save">
            {chosen.length}건에 팀 붙이기
          </Button>
        </>
      }
    >
      <ul className="divide-y divide-line rounded-xl border border-line">
        {rows.map((g) => (
          <li key={g.entryId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 text-[0.84rem]" data-testid="labor-tag-row">
            <span className="num w-20 shrink-0 text-ink-3">{fmtDate(g.date)}</span>
            <Badge tone={g.category === "labor" ? "neutral" : "info"}>{g.category === "labor" ? "노무비" : "외주비"}</Badge>
            <span className="num w-24 shrink-0 text-right font-semibold">{fmtMan(g.amount)}</span>
            <span className="min-w-[8rem] flex-1 truncate text-ink-2" title={g.note}>
              {g.note}
              {g.current && <span className="ml-1 text-[0.74rem] text-warn">지금 ‘{g.current}’</span>}
            </span>
            <span className="block w-36 shrink-0">
              <select aria-label={`${fmtDate(g.date)} ${g.note} 팀`} className={cx(inputCls, "h-9 py-1")} value={pick[g.entryId] ?? ""} onChange={(e) => setPick({ ...pick, [g.entryId]: e.target.value })} data-testid="labor-tag-pick">
                <option value="">그대로 둠</option>
                {g.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </span>
          </li>
        ))}
      </ul>
      {rows.some((g) => g.category === "subcontract") && <p className="mt-2 text-[0.76rem] text-ink-3">외주비는 외주 팀에만 붙일 수 있습니다. 크레인·폐기물처럼 출력에 없는 업체 외주비는 그대로 두세요.</p>}
    </Modal>
  );
}
