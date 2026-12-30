"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Check, Download, Upload, RotateCcw, Presentation, GraduationCap, FileSpreadsheet, Database, Sparkles, ShieldCheck, Gauge, MapPinned, Palette, Sunrise, UserRound } from "lucide-react";
import { resetDemo, setPrefs, usePrefs, type FontScale, run } from "@/lib/data/store";
import { useMe } from "@/lib/data/hooks";
import { THEMES } from "@/lib/theme/themes";
import { PERMISSION_MATRIX, canAccess, homeFor } from "@/lib/nav";
import { ROLE_LABEL } from "@/lib/domain/labels";
import type { RiskThresholds, RoleId } from "@/lib/domain/types";
import { CSV_FIELD_GUIDE, sampleCsv, toCsv, validateCostCsv, type CsvValidation } from "@/lib/domain/csv";
import { CommandError } from "@/lib/data/commands";
import { fmtDateTime, fmtMan } from "@/lib/domain/format";
import { uid } from "@/lib/domain/ids";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Badge, Button, Card, CardHeader, Field, Fold, Notice, PageSkeleton, Segmented, cx, inputCls } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { useTour } from "@/components/tour/Tour";
import { ResetDialog } from "@/components/device/DemoBar";
import { AiReadyButton } from "@/components/domain/Widgets";
import { IS_LIVE } from "@/lib/mode";
import { PushCard } from "@/components/PushCard";
import { MorningBriefCard } from "@/components/admin/MorningBriefCard";
import { PrivacyAdmin } from "@/components/admin/PrivacyAdmin";
import { locationPolicy, retentionText, viewersText } from "@/lib/domain/privacy";
import { downloadCsv } from "@/lib/browser/download";
import { readCsvFile } from "@/lib/browser/readCsv";

const download = downloadCsv;

const FONT_LABEL: Record<FontScale, string> = { sm: "작게", md: "보통", lg: "크게", xl: "아주 크게" };

export default function SettingsPage() {
  const prefs = usePrefs();
  const { db, role } = useMe();
  const router = useRouter();
  const toast = useToast();
  const tour = useTour();
  const [reset, setReset] = useState(false);
  if (!db) return <PageSkeleton />;
  const isManager = role === "ceo" || role === "manager";
  // 실제 운영의 발주처·현장 직원: 글자 크기·알림·비밀번호만 (테마 영어 이름·AI·데이터 같은 본사용 내용이 발주처에게 보이던 문제 · D-77 리허설)
  const simple = IS_LIVE && !isManager;

  const themeName = THEMES.find((t) => t.id === prefs.theme)?.name ?? "";
  const privacy = locationPolicy(db);
  const briefOn = db.settings?.morningBrief !== false;

  return (
    <PageBody className={simple ? undefined : "space-y-3"}>
      <PageHeader
        title="설정"
        desc={simple ? "글자 크기·알림·비밀번호를 바꿉니다." : IS_LIVE ? "화면·알림·데이터 가져오기·위험 판단 기준을 관리합니다. 화면 설정은 이 기기에만 저장됩니다." : "화면·권한 프리뷰·데모·데이터·AI 상태를 관리합니다. 모든 변경은 이 브라우저에만 저장됩니다."}
      />

      {simple ? (
        <>
          <Card data-tour="theme-picker" data-testid="theme-picker">
            <CardHeader title="글자 크기" sub="이 기기에서만 바뀝니다" />
            <TextSizeRow />
          </Card>
          <Card>
            <CardHeader title="내 계정" sub="비밀번호를 바꿀 수 있습니다" />
            <div className="flex flex-wrap gap-2 px-5 pb-5">
              <Button onClick={() => router.push("/account")}>내 계정 · 비밀번호 변경</Button>
            </div>
            <div className="px-5 pb-5">
              <PushCard size="compact" audience={role === "partner" ? "partner" : "field"} />
            </div>
          </Card>
        </>
      ) : (
        <>
          {/* 본사: 묶음마다 접고, 제목 줄에 지금 상태를 적는다 (D-105) — 카드 11장이 다 펼쳐져 휴대폰 9화면이던 문제 */}
          <Fold card id="display" title="화면 · 글자 크기" hint={`글자 ${FONT_LABEL[prefs.fontScale]} · 테마 ${themeName}`} icon={<Palette size={20} />} defaultOpen tour="theme-picker">
            <TextSizeRow />
            <p className="px-5 pb-2 text-[0.86rem] font-semibold">테마 (7가지)</p>
            <ThemeGrid />
          </Fold>
          {IS_LIVE && (
            <Fold card id="account" title="내 계정 · 휴대폰 알림" hint="비밀번호 변경 · 이 기기 알림 켜기 · 운영 관리" icon={<UserRound size={20} />} defaultOpen anchors={["push"]}>
              <div className="flex flex-wrap gap-2 px-5 pb-5">
                <Button onClick={() => router.push("/account")}>내 계정 · 비밀번호 변경</Button>
                <Button variant="cta" onClick={() => router.push("/admin")}>
                  운영 관리 (현장·사용자·설정)
                </Button>
              </div>
              <div className="px-5 pb-5">
                <PushCard size="compact" audience="hq" />
              </div>
            </Fold>
          )}
        </>
      )}

      {/* 아침 알림 — 실제 운영에서는 ‘운영 관리 → 운영 설정’ (D-72) */}
      {!IS_LIVE && isManager && (
        <Fold id="brief" title="아침 알림" hint={briefOn ? "켜짐 · 매일 아침 7시 30분" : "꺼짐"} icon={<Sunrise size={20} />}>
          <MorningBriefCard db={db} />
        </Fold>
      )}

      {/* 개인위치정보 규칙 — 실제 운영에서는 ‘운영 관리 → 개인위치정보’ (D-43) */}
      {!IS_LIVE && isManager && (
        <Fold
          id="privacy"
          title="개인위치정보"
          hint={privacy.retentionDays == null ? <b className="text-warn">보관 기간이 아직 정해지지 않았습니다</b> : `${retentionText(privacy.retentionDays)} · 좌표는 ${viewersText(privacy.viewers)}`}
          icon={<MapPinned size={20} />}
        >
          <PrivacyAdmin db={db} role={role} />
        </Fold>
      )}

      {!IS_LIVE && (<Fold card id="role" title="역할 바꿔 보기" hint={`지금 ${ROLE_LABEL[prefs.role]} · 시연용 (실제 로그인·보안 아님)`} icon={<ShieldCheck size={20} />}>
        <p className="px-5 pb-3 text-[0.82rem] text-ink-3">실제 로그인·보안이 아닙니다 — 역할별 화면 노출을 미리 보여주는 DEMO 기능입니다</p>
        <div className="flex flex-wrap gap-2 px-5" role="radiogroup" aria-label="Demo 역할">
          {(["ceo", "manager", "field", "partner"] as RoleId[]).map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={prefs.role === r}
              onClick={() => {
                setPrefs({ role: r });
                if (!canAccess(r, "/settings")) router.push(homeFor(r));
              }}
              className={cx("press rounded-xl border px-4 py-2.5 text-[0.88rem] font-bold", prefs.role === r ? "border-active bg-active-soft text-theme-ink" : "border-line bg-surface hover:bg-surface-2")}
              data-testid={`settings-role-${r}`}
            >
              {ROLE_LABEL[r]}
            </button>
          ))}
        </div>
        <div tabIndex={0} role="region" aria-label="권한 매트릭스 표 (가로 스크롤)" className="mt-3 overflow-x-auto scroll-thin px-5 pb-5">
          <table className="w-full table-fixed text-[0.78rem] [word-break:keep-all] @min-[600px]:min-w-[40rem] @min-[600px]:table-auto @min-[600px]:text-[0.82rem]">
            <thead>
              <tr className="border-b border-line text-left text-[0.74rem] text-ink-3">
                <th className="py-2">기능</th>
                {(["ceo", "manager", "field", "partner"] as RoleId[]).map((r) => (
                  <th key={r} className={cx("py-2 text-center", prefs.role === r && "text-theme-ink")}>
                    {ROLE_LABEL[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_MATRIX.map((row) => (
                <tr key={row.feature} className="border-b border-line">
                  <td className="py-2 font-semibold">{row.feature}</td>
                  {(["ceo", "manager", "field", "partner"] as const).map((r) => (
                    <td key={r} className={cx("py-2 text-center", prefs.role === r && "bg-active-soft font-bold")}>
                      {row[r]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Fold>)}

      {!IS_LIVE && (<Fold card id="demo" title="데모 도구" hint="초기화 · 튜토리얼 다시 보기 · 시연 모드" icon={<RotateCcw size={20} />}>
        <div className="flex flex-wrap gap-2 px-5 pb-5">
          <Button variant="cta" icon={<RotateCcw size={17} />} onClick={() => setReset(true)} data-testid="settings-reset">
            데모 초기화
          </Button>
          <Button icon={<GraduationCap size={17} />} onClick={() => tour.start("tutorial")} data-testid="tutorial-replay">
            튜토리얼 다시 보기
          </Button>
          {isManager && (
            <Button icon={<Presentation size={17} />} onClick={() => router.push("/presentation")}>
              시연 모드
            </Button>
          )}
        </div>
        <p className="px-5 pb-5 text-[0.78rem] text-ink-3">시연 데이터 만든 시각: {fmtDateTime(db.seededAt)} · 저장 {db.rev}번째</p>
      </Fold>)}

      {isManager && (
        <>
        <Fold card id="data" title={IS_LIVE ? "데이터 가져오기·내보내기" : "데이터 · 실데이터 전환 경로"} hint="원가 CSV 넣기·받기" icon={<Database size={20} />}>
          <DataSection />
        </Fold>
        <Fold card id="thresholds" title={IS_LIVE ? "위험 판단 기준" : "위험 판단 기준 (DEMO 설정값)"} hint={`목표 이익률 ${db.thresholds.targetMarginPct}% · 장기 미수 ${db.thresholds.receivableDays}일 · 이익률 하락 ${db.thresholds.marginDropPp}%p`} icon={<Gauge size={20} />}>
          <ThresholdForm thresholds={db.thresholds} />
        </Fold>
        <Fold card id="ai" title="AI 연결 상태" hint="외부 AI 연결 안 됨 · 규칙 기반 진단 사용 중" icon={<Sparkles size={20} />}>
          <div className="space-y-2 px-5 pb-5 text-[0.85rem] text-ink-2">
            <AiReadyButton force />
            <p className="flex items-center gap-2">
              <Sparkles size={17} className="text-ink-3" /> <b>규칙 기반 진단</b> 사용 중 — 외부 AI 연결 안 됨
            </p>
            <p>금액·이익률 계산과 위험 감지는 결정론적 코드입니다. AI를 연결하더라도 ‘현장 위험요인 요약·우선조치 제안’ 1개 기능만 서버 API로 연결하고, 결과 실행은 사람이 승인합니다.</p>
            <p className="text-[0.78rem] text-ink-3">AI를 연결할 자리만 만들어 두었습니다 — 지금은 AI를 부르는 코드가 없습니다.</p>
          </div>
        </Fold>
        </>
      )}

      <ResetDialog
        open={reset}
        onClose={() => setReset(false)}
        onConfirm={() => {
          resetDemo();
          setReset(false);
          toast.push({ tone: "ok", title: "데모를 초기 상태로 되돌렸습니다" });
        }}
      />
    </PageBody>
  );
}

/** 글자 크기 · 모션 — 모든 사용자 */
function TextSizeRow() {
  const prefs = usePrefs();
  return (
    <div className={"flex flex-wrap items-center gap-x-8 gap-y-3 px-5 pb-5"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-[0.86rem] font-semibold">글자 크기</span>
        <Segmented<FontScale>
          label="글자 크기"
          value={prefs.fontScale}
          onChange={(v) => setPrefs({ fontScale: v })}
          options={[
            { value: "sm", label: "작게", testId: "font-sm" },
            { value: "md", label: "보통", testId: "font-md" },
            { value: "lg", label: "크게", testId: "font-lg" },
            { value: "xl", label: "아주 크게", testId: "font-xl" },
          ]}
        />
      </div>
      <label className="flex items-center gap-2.5 text-[0.86rem] font-semibold">
        <input type="checkbox" className="size-4 accent-[var(--t-active)]" checked={prefs.reduceMotion} onChange={(e) => setPrefs({ reduceMotion: e.target.checked })} data-testid="reduce-motion" />
        모션 줄이기 (상태 표시는 유지)
      </label>
    </div>
  );
}

/** 테마 7가지 — 본사 */
function ThemeGrid() {
  const prefs = usePrefs();
  return (
    <div className="grid grid-cols-2 gap-3 px-5 pb-5 @min-[1080px]:grid-cols-4" role="radiogroup" aria-label="테마 선택">
      {THEMES.map((t) => {
        const on = prefs.theme === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setPrefs({ theme: t.id })}
            className={cx("lift flex flex-col rounded-2xl border p-3 text-left", on ? "border-active ring-2 ring-active/30" : "border-line")}
            data-testid={`theme-${t.id}`}
          >
            <div className="flex h-9 w-full overflow-hidden @min-[600px]:h-14 rounded-xl ring-1 ring-black/5" aria-hidden>
              <span className="w-[34%]" style={{ background: t.core.shell }} />
              {(["primary", "secondary", "accent", "highlight", "soft"] as const).map((k) => (
                <span key={k} className="flex-1" style={{ background: t.core[k] }} />
              ))}
            </div>
            <p className="mt-2 flex w-full items-center justify-between text-[0.86rem] font-bold">
              <span>
                {t.no} {t.name}
              </span>
              {on && <Check size={17} className="text-theme-ink" />}
            </p>
            {t.note && <p className="hidden text-[0.72rem] text-ink-3 @min-[600px]:block">{t.note}</p>}
          </button>
        );
      })}
    </div>
  );
}

function DataSection() {
  const { db } = useMe();
  const toast = useToast();
  const [text, setText] = useState("");
  const [result, setResult] = useState<CsvValidation | null>(null);
  const [key, setKey] = useState(() => uid("idem"));
  const fileRef = useRef<HTMLInputElement>(null);
  if (!db) return null;
  const codes = db.sites.map((s) => s.code);

  const validate = (t: string) => {
    setText(t);
    setResult(t.trim() ? validateCostCsv(t, codes) : null);
  };

  return (
    <div data-testid="data-section">
      <p className="px-5 pb-3 text-[0.82rem] text-ink-3">{IS_LIVE ? "기존 엑셀 원가를 CSV로 한 번에 넣거나, 입력된 원가를 CSV로 받습니다" : "시연 자료(가상)로 확인하고, 실제 운영에서는 같은 방식으로 회사 서버에 저장됩니다"}</p>
      <div className="grid grid-cols-1 gap-5 px-5 pb-5 @min-[1000px]:grid-cols-2">
        <div className="space-y-3">
          <p className="text-[0.9rem] font-bold">원가 CSV 가져오기</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={<Download size={15} />} onClick={() => download("taekang_cost_sample.csv", sampleCsv())} data-testid="csv-sample">
              샘플 내려받기
            </Button>
            <Button
              size="sm"
              icon={<FileSpreadsheet size={15} />}
              onClick={() =>
                download(
                  "taekang_cost_entries_export.csv",
                  toCsv([
                    ["site_code", "date", "category", "amount", "forecast_impact", "reason", "note", "status", "source"],
                    ...db.costEntries.map((e) => [db.sites.find((s) => s.id === e.siteId)?.code ?? "", e.date, e.category, e.amount, e.forecastImpact, e.reason, e.note, e.status, e.source]),
                  ]),
                )
              }
            >
              현재 원가 내보내기
            </Button>
            <Button size="sm" icon={<Upload size={15} />} onClick={() => fileRef.current?.click()}>
              파일 선택
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              aria-label="원가 CSV 파일 선택"
              tabIndex={-1}
              className="sr-only"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) validate(await readCsvFile(f).catch((err: Error) => err.message));
                e.target.value = "";
              }}
            />
          </div>
          <label htmlFor="csv-text" className="sr-only">
            CSV 붙여넣기
          </label>
          <textarea id="csv-text" rows={5} className={cx(inputCls, "font-mono text-[0.78rem]")} value={text} onChange={(e) => validate(e.target.value)} placeholder={sampleCsv()} data-testid="csv-input" />
          {result && (
            <div className="space-y-2" data-testid="csv-result">
              {result.errors.length > 0 ? (
                <Notice tone="err" title={`오류 ${result.errors.length}건 — 수정 후 다시 확인하세요`}>
                  <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto text-[0.78rem]">
                    {result.errors.slice(0, 30).map((e, i) => (
                      <li key={i}>
                        {e.line}행 · {e.field}: {e.message}
                      </li>
                    ))}
                  </ul>
                </Notice>
              ) : (
                <Notice tone="ok" title={`검증 통과 ${result.rows.length}행 · 합계 ${fmtMan(result.rows.reduce((s, r) => s + r.amount, 0))}`}>
                  가져오면 원가 이벤트(source=CSV)로 추가되고 손익이 즉시 재계산됩니다.
                </Notice>
              )}
              <Button
                variant="cta"
                size="sm"
                disabled={!result.rows.length || result.errors.length > 0}
                onClick={async () => {
                  try {
                    const r = await run("importCostRows", { rows: result.rows, idempotencyKey: key });
                    toast.push({ tone: "ok", title: `CSV 원가 ${r.count}건을 가져왔습니다`, desc: "현장 상세 > 원가 탭에서 확인·되돌리기 가능" });
                    setText("");
                    setResult(null);
                    setKey(uid("idem"));
                  } catch (e) {
                    toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "가져오기 실패" });
                  }
                }}
                data-testid="csv-import"
              >
                가져오기
              </Button>
            </div>
          )}
          <details className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-[0.8rem]">
            <summary className="cursor-pointer font-bold">필드 구조 보기</summary>
            <table className="mt-2 w-full text-[0.76rem] [overflow-wrap:anywhere]">
              <tbody>
                {CSV_FIELD_GUIDE.map((f) => (
                  <tr key={f.name} className="border-t border-line align-top">
                    <td className="py-1 pr-2 font-mono font-bold">
                      {f.name}
                      {f.required && <span className="text-err">*</span>}
                    </td>
                    <td className="py-1 text-ink-2">
                      {f.desc}
                      <span className="block text-ink-3">예) {f.example}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-ink-3">현장코드: {codes.join(", ")}</p>
          </details>
        </div>
        {!IS_LIVE && (<div className="space-y-3 text-[0.84rem]">
          <p className="text-[0.9rem] font-bold">실데이터 전환 경로</p>
          <ol className="space-y-2">
            {[
              ["지금", "시연 자료(가상)로 이 브라우저에서만 동작 — 같은 브라우저의 PC·휴대폰 화면이 같은 자료를 씀", "지금 · 시연"],
              ["다음", "실제 현장 1곳의 원가·계약·기성 일부를 엑셀로 넣어 확인", "준비됨"],
              ["전환", "회사 서버(로그인·데이터베이스)로 옮겨 여러 기기가 같은 자료를 함께 씀", "준비됨"],
              ["확장", "실제 AI 기능 1개(위험요인 요약) — 대표 승인 후", "다음 단계"],
            ].map(([k, v, st]) => (
              <li key={k} className="flex gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5">
                <Badge tone={st === "지금 · 시연" ? "demo" : st === "준비됨" ? "info" : "neutral"}>{st}</Badge>
                <span>
                  <b>{k}</b> — {v}
                </span>
              </li>
            ))}
          </ol>
          <Notice tone="info" title="실제 운영으로 옮기려면 (회사가 할 일)">
            회사 명의로 데이터베이스(Supabase)·배포(Vercel) 계정을 만들어 주시면, 미래AI랩이 연결·배포합니다. 자세한 순서는 인수인계서의 ‘실데이터 전환’에 있습니다.
          </Notice>
          <p className="flex items-center gap-1.5 text-[0.76rem] text-ink-3">
            <Database size={14} /> 저장 위치: 이 브라우저 (시연용) · 회사 서버에 연결되지 않음
          </p>
        </div>)}
      </div>
    </div>
  );
}

function ThresholdForm({ thresholds }: { thresholds: RiskThresholds }) {
  const toast = useToast();
  // 이전에 저장된 기준에는 ‘기성 청구 지연’이 없을 수 있다 (D-62 · 기본 10%p)
  const withDefaults = { billingLagPp: 10, ...thresholds };
  const [t, setT] = useState(withDefaults);
  const [seen, setSeen] = useState<RiskThresholds>(withDefaults);
  const fields: { k: keyof RiskThresholds; label: string; unit: string }[] = [
    { k: "targetMarginPct", label: "목표 이익률", unit: "%" },
    { k: "marginDropPp", label: "이익률 하락 경고", unit: "%p" },
    { k: "overrunPct", label: "원가항목 예산 초과", unit: "%" },
    { k: "costProgressGapPp", label: "공정 대비 원가 차이", unit: "%p" },
    { k: "receivableDays", label: "장기 미수 기준", unit: "일" },
    { k: "changeOrderPendingDays", label: "변경공사 승인 대기", unit: "일" },
    { k: "billingLagPp", label: "공정 대비 기성 청구 지연", unit: "%p" },
  ];
  return (
    <>
      <p className="px-5 pb-3 text-[0.82rem] text-ink-3">{IS_LIVE ? "규칙 기반 진단의 기준 — 바꾸면 모든 위험 신호가 다시 계산됩니다" : "규칙 기반 진단의 기준 — 회사 실제 기준은 미팅 후 확정"}</p>
      <div className="grid grid-cols-2 gap-3 px-5">
        {fields.map((f) => (
          <Field key={f.k} label={`${f.label} (${f.unit})`} htmlFor={`th-${f.k}`}>
            <input id={`th-${f.k}`} type="number" min={f.k === "billingLagPp" ? 1 : 0} max={365} step={0.5} className={cx(inputCls, "num")} value={t[f.k]} onChange={(e) => setT({ ...t, [f.k]: Number(e.target.value) })} />
          </Field>
        ))}
      </div>
      <div className="flex justify-end gap-2 px-5 py-4">
        <Button onClick={() => setT(withDefaults)}>되돌리기</Button>
        <Button
          variant="cta"
          onClick={async () => {
            try {
              // 고친 기준만 — 그 사이 다른 사람이 바꾼 기준을 되돌리지 않게 (D-131)
              await run("setThresholds", Object.fromEntries(Object.entries(t).filter(([k, v]) => v !== seen[k as keyof RiskThresholds])));
              setSeen(t);
              toast.push({ tone: "ok", title: "위험 판단 기준을 저장했습니다", desc: "모든 위험 신호가 새 기준으로 다시 계산됩니다." });
            } catch (e) {
              toast.push({ tone: "err", title: e instanceof Error ? e.message : "실패" });
            }
          }}
        >
          기준 저장
        </Button>
      </div>
    </>
  );
}
