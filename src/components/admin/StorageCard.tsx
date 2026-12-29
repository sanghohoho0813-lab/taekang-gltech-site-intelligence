"use client";

/** 저장 공간 (D-121) — 얼마나 찼고 언제 찰지, 요금제는 무엇인지 (실제 운영 · 본사) */
import { useState } from "react";
import { run } from "@/lib/data/store";
import { CommandError } from "@/lib/data/commands";
import { PLAN, STORAGE_MIN_DAYS, fmtBytes, storageOutlook, type DbPlan } from "@/lib/domain/storage";
import { todayIso } from "@/lib/domain/format";
import type { DemoDB } from "@/lib/domain/types";
import { Badge, Card, CardHeader, Notice, ProgressBar, Segmented } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";

const LEVEL = { ok: { tone: "ok", text: "여유 있음" }, watch: { tone: "info", text: "지켜보기" }, soon: { tone: "warn", text: "곧 참" }, over: { tone: "err", text: "거의 참" } } as const;
const monthText = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5))}월`;

export function StorageCard({ db }: { db: DemoDB }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!db.storage) return null;
  const use = db.storage;
  const o = storageOutlook(use, db.settings?.dbPlan, todayIso());
  const pct = Math.round(o.ratio * 100);
  const pick = async (dbPlan: DbPlan) => {
    if (busy || dbPlan === db.settings?.dbPlan) return;
    setBusy(true);
    try {
      await run("setCompanySettings", { dbPlan });
      toast.push({ tone: "ok", title: "요금제를 적어 두었습니다", desc: `${PLAN[dbPlan].label} 한도로 셉니다` });
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "저장하지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card id="storage" className="scroll-mt-24" data-testid="storage-card" data-level={o.level}>
      <CardHeader subFull title="저장 공간" sub="현장 사진과 증빙 파일은 모두 DB에 쌓입니다. 한도를 넘으면 앱이 멈출 수 있어 미리 봅니다 · 10분마다 다시 잽니다" right={<Badge tone={LEVEL[o.level].tone}>{LEVEL[o.level].text}</Badge>} />
      <div className="space-y-3 px-5 pb-5">
        <ProgressBar value={Math.min(100, pct)} label="저장 공간 사용" tone={o.level === "over" ? "err" : o.level === "soon" ? "warn" : o.level === "ok" ? "ok" : "theme"} />
        <p className="text-[0.95rem]" data-testid="storage-now">
          <b className="num">{fmtBytes(use.total)}</b> / <span className="num">{fmtBytes(o.limit)}</span> 사용 (<span className="num">{pct}%</span>) · {use.count ? <>그중 사진·증빙 <span className="num">{use.count.toLocaleString("ko-KR")}장 {fmtBytes(use.photos)}</span></> : "사진은 아직 없습니다"}
        </p>
        <p className="text-[0.86rem] text-ink-2" data-testid="storage-outlook">
          {use.since && use.recent === 0
            ? "최근 석 달에 새로 올라온 사진이 없습니다."
            : o.perMonth === null
            ? `아직 사진이 ${STORAGE_MIN_DAYS}일치가 안 쌓여 언제 찰지는 말할 수 없습니다.`
            : o.fullMonth
              ? `최근 석 달처럼 한 달에 ${fmtBytes(o.perMonth)}씩 쌓이면 ${monthText(o.fullMonth)}쯤 찹니다.`
              : `최근 석 달처럼 한 달에 ${fmtBytes(o.perMonth)}씩 쌓여도 10년 넘게 남습니다.`}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-[0.84rem] font-semibold">DB 요금제 (Supabase)</span>
          <Segmented label="DB 요금제" value={(db.settings?.dbPlan ?? "") as DbPlan} onChange={pick} options={(["free", "pro"] as const).map((v) => ({ value: v, label: PLAN[v].label, testId: `storage-plan-${v}` }))} />
          {o.assumed && <span className="text-[0.8rem] text-ink-3">아직 고르지 않아 무료로 보고 셉니다</span>}
        </div>
        {o.plan === "free" ? (
          <Notice tone={o.level === "over" || o.level === "soon" ? "warn" : "info"}>
            무료 요금제는 한도를 넘으면 DB 회사가 요청을 막아 <b>앱 전체가 멈출 수 있고</b>, 자동 백업도 없습니다. 차기 전에 유료로 바꾸거나(월 요금 · 계정 주인이 Supabase에서) 개발 담당과 옛 사진을 옮길 곳을 정하세요. 여기서 고르는 것은 셈에만 쓰이고 요금제를 바꾸지 않습니다.
          </Notice>
        ) : (
          <p className="text-[0.8rem] text-ink-3">유료 요금제는 8GB를 넘으면 멈추지 않고 넘은 만큼 요금이 더해집니다. 여기서 고르는 것은 셈에만 쓰이고 요금제를 바꾸지 않습니다.</p>
        )}
      </div>
    </Card>
  );
}
