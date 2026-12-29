"use client";

/**
 * 본사 — 노무비 명세서 (D-98): 세무사 사무실 일용노무비 지급명세서를 올리면
 * ① 이 컴퓨터에서 읽고 검산 → ② 이름·주민번호·계좌·주소·전화를 뺀 집계만 서버로 → ③ 현장 원가에 실제 지급액을 맞춤
 * ④ 현장별 인원·공수·지급액·평균 일당 · 출력 기준 추정 비교 · 날짜별 작업 인원 알림 대조 · 규칙 기반 점검 · 달별 추이
 * 결정론적 계산 (AI 아님). 급여·세액 확정은 세무사 몫.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Download, FileUp, Info, Lock, MonitorPlay, Printer, RotateCcw, ShieldCheck, Upload } from "lucide-react";
import { MetricTile } from "@/components/domain/Widgets";
import { PageBody, PageHeader } from "@/components/shell/AppShell";
import { Modal } from "@/components/ui/Modal";
import { Badge, Button, Card, CardHeader, Notice, PageSkeleton, ProgressBar, Segmented, cx, inputCls } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/Toast";
import { useMe } from "@/lib/data/hooks";
import { run } from "@/lib/data/store";
import { CommandError } from "@/lib/data/commands";
import { downloadBytes, downloadCsv } from "@/lib/browser/download";
import { toCsv } from "@/lib/domain/csv";
import { fmtDate, fmtDateTime, fmtMan, todayIso } from "@/lib/domain/format";
import { uid } from "@/lib/domain/ids";
import { previousMonth } from "@/lib/domain/monthClose";
import { MAX_PAYROLL_BYTES, PayrollError, STRONG_NAME_MATCH, parsePayroll, readPayrollFile, retimeStatement, suggestSite, summarizePayroll, weekdayOf } from "@/lib/domain/payroll";
import { activeStatement, activeStatements, monthIsClosed, rememberedSiteCodes, statementApplyPlan, statementMonthBounds, type ApplyPlanSite } from "@/lib/domain/payrollApply";
import { CROSS_LABEL, statementCsvRows, statementReport, type ReportSite, type StatementReport } from "@/lib/domain/payrollReport";
import { demoSampleXml, nextSampleMonth } from "@/lib/domain/payrollSample";
import type { DemoDB, LaborStatement, LaborStatementDraft } from "@/lib/domain/types";
import { XlsxError } from "@/lib/domain/xlsx";
import { IS_LIVE } from "@/lib/mode";

const WD = ["일", "월", "화", "수", "목", "금", "토"];
const mLabel = (month: string) => `${month.slice(0, 4)}년 ${Number(month.slice(5))}월`;
const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;

interface Draft {
  fileName: string;
  company: string;
  skipped: string[];
  summary: LaborStatementDraft;
  month: string;
  /** 파일에서 읽은 달 (못 찾으면 "") · 파일에 기간(시작·끝 날짜)이 적혀 있었는지 (D-103) */
  fileMonth: string;
  periodInFile: boolean;
  /** 명세서 현장별 연결 — 빈 값은 ‘현장에 넣지 않음’ */
  links: { siteId: string; apply: boolean; why: string }[];
}

/** 상호 비교용 — 띄어쓰기·(주)·주식회사 빼고 */
const normCompany = (s: string) => s.replace(/\s+/g, "").replace(/\(주\)|㈜|주식회사|\(유\)|유한회사/g, "").toLowerCase();

export function PayrollBoard() {
  const { db } = useMe();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("month");
    if (m && /^\d{4}-\d{2}$/.test(m)) setMonth(m);
  }, []);
  if (!db) return <PageSkeleton />;
  const today = todayIso();
  const list = activeStatements(db);
  const current = (month ? activeStatement(db, month) : undefined) ?? (month ? undefined : list[0]);

  const openBytes = async (bytes: Uint8Array, fileName: string) => {
    setReading(true);
    setReadError(null);
    try {
      if (bytes.length > MAX_PAYROLL_BYTES) throw new PayrollError("파일이 너무 큽니다 (8MB 이하).");
      const parsed = parsePayroll(await readPayrollFile(bytes));
      // 이름이 든 명세(parsed)는 여기서만 쓰고 버린다 — 화면 상태에는 집계만 남긴다
      const summary = summarizePayroll(parsed, fileName);
      const remembered = rememberedSiteCodes(db);
      const month = summary.month || previousMonth(today);
      // 이름으로 추천하는 현장은 그 달에 시작한 현장만 (시작 전 달에는 원가를 넣을 수 없음 — 서버도 거절)
      const monthEnd = statementMonthBounds(month).to;
      const candidates = db.sites.filter((x) => x.startDate <= monthEnd);
      const links = summary.sites.map((s) => {
        const sg = suggestSite(s, candidates, remembered, month);
        // ‘원가에 맞추기’를 미리 켜는 것은 지난번에 연결한 현장·이름이 거의 같은 현장만 — 비슷한 이름은 사람이 체크 (D-103: 새 현장이 비슷한 이름의 준공 현장에 들어갈 뻔)
        // 지난번에 일부러 ‘현장에 넣지 않음’으로 둔 시트는 이름이 같아도 미리 켜지 않는다
        const skippedBefore = !!s.code && remembered.get(s.code) === "";
        const sure = sg.why === "remembered" || (sg.why === "name" && !skippedBefore && (sg.score ?? 0) >= STRONG_NAME_MATCH);
        return { siteId: sg.siteId ?? "", apply: !!sg.siteId && sure && s.gross > 0, why: sg.why };
      });
      setDraft({ fileName, company: parsed.company, skipped: parsed.skipped, summary, month, fileMonth: summary.month, periodInFile: !!parsed.periodInFile, links });
    } catch (e) {
      setReadError(e instanceof PayrollError || e instanceof XlsxError ? e.message : "명세서를 읽지 못했습니다. 세무사 사무실에서 받은 파일을 그대로 올려 주세요.");
    } finally {
      setReading(false);
    }
  };
  const openFile = async (file: File) => openBytes(new Uint8Array(await file.arrayBuffer()), file.name);
  const sampleMonth = nextSampleMonth(db, today);
  const trySample = () => openBytes(new TextEncoder().encode(demoSampleXml(db, sampleMonth)), `${sampleMonth.replace("-", "")}_노무비_지급명세서_가상.xls`);
  const downloadSample = () => downloadBytes(`${sampleMonth.replace("-", "")}_노무비_지급명세서_가상.xls`, new TextEncoder().encode(demoSampleXml(db, sampleMonth)), "application/vnd.ms-excel");

  return (
    <PageBody>
      <PageHeader
        title="노무비 명세서"
        desc="세무사 사무실에서 받은 일용노무비 지급명세서를 그대로 올리면, 검산하고 현장별 실제 노무비로 원가를 맞춥니다. 이름·주민번호·계좌·주소·전화는 이 컴퓨터 밖으로 보내지 않습니다."
        right={
          !draft && (
            <div className="no-print flex flex-wrap items-center gap-2">
              {/* 안내 영상 (D-102) — 이 화면 사용법·새 기능 5분 영상 */}
              <Link href="/payroll/video" className="press inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 text-[0.82rem] font-semibold text-ink hover:bg-surface-2" data-testid="payroll-video-link">
                <MonitorPlay size={16} className="text-theme-ink" aria-hidden />
                안내 영상 5분
              </Link>
              {list.length > 1 && (
                <Segmented
                  label="달"
                  size="sm"
                  value={current?.month ?? list[0].month}
                  onChange={(v) => setMonth(v)}
                  options={list.slice(0, 6).map((s) => ({ value: s.month, label: `${Number(s.month.slice(5))}월`, testId: `payroll-month-${s.month}` }))}
                />
              )}
              {!IS_LIVE && current && (
                <Button size="sm" variant="soft" onClick={trySample} data-testid="payroll-try-sample-more">
                  가상 명세서 ({Number(sampleMonth.slice(5))}월)
                </Button>
              )}
              <UploadButton onFile={openFile} busy={reading} />
            </div>
          )
        }
      />
      {readError && (
        <Notice tone="err" title="명세서를 읽지 못했습니다" className="mb-4">
          <span data-testid="payroll-read-error">{readError}</span>
        </Notice>
      )}
      {draft ? (
        <Preview
          db={db}
          draft={draft}
          setDraft={setDraft}
          onDone={(m) => {
            setDraft(null);
            setMonth(m);
          }}
          toast={toast}
        />
      ) : current ? (
        <Report db={db} st={current} />
      ) : (
        <Intro onFile={openFile} busy={reading} trySample={IS_LIVE ? undefined : trySample} downloadSample={IS_LIVE ? undefined : downloadSample} month={month} />
      )}
      {!draft && <History db={db} />}
      <Notice tone="info" title="계산 방법 · 범위" className="mt-5">
        명세서의 현장별 지급액(지급계·공제 전)을 그 달 그 현장의 직영 노무비 실제값으로 봅니다. 이미 들어와 있는 노무비(현장 보고·본사 입력·가져오기)를 빼고 모자란 만큼만 원가에 더하고, 출력 기준으로 직접 넣은 노무 정산은 명세서가 대신합니다(외주 팀 몫이 든 정산은 그대로). 날짜 대조는
        현장소장의 작업 인원(직영) 알림과 인원 수만 맞춰 보는 것이며 근로 여부를 판단하지 않습니다. 세금·보험 검산과 사회보험 안내는 참고이고, 급여·세액 확정은 세무사 몫입니다. 모든 계산은 정해진 규칙으로 하며 AI 판단이 아닙니다.
      </Notice>
    </PageBody>
  );
}

function UploadButton({ onFile, busy }: { onFile: (f: File) => void; busy: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept=".xls,.xlsx,.xml,.htm,.html"
        className="hidden"
        data-testid="payroll-file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onFile(f);
        }}
      />
      <Button size="sm" variant="primary" icon={<Upload size={15} />} onClick={() => ref.current?.click()} loading={busy} data-testid="payroll-upload">
        명세서 올리기
      </Button>
    </>
  );
}

function Intro({ onFile, busy, trySample, downloadSample, month }: { onFile: (f: File) => void; busy: boolean; trySample?: () => void; downloadSample?: () => void; month: string | null }) {
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <Card data-testid="payroll-intro">
      <div className="space-y-4 p-5">
        {month && <Notice tone="warn">{mLabel(month)} 명세서가 아직 없습니다. 세무사 사무실에서 받은 명세서를 올려 주세요.</Notice>}
        <div
          className={cx("flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-5 py-9 text-center transition-colors", over ? "border-active bg-active-soft" : "border-line-strong bg-surface-2")}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onFile(f);
          }}
          data-testid="payroll-drop"
        >
          <FileUp size={30} className="text-ink-3" aria-hidden />
          <p className="text-[1.02rem] font-bold text-ink">세무사 사무실 노무비 지급명세서를 여기에 끌어 놓거나 고르세요</p>
          <p className="max-w-xl text-[0.86rem] text-ink-2">받은 파일(.xls·.xlsx)을 고치지 말고 그대로 올리면 됩니다. 현장 시트·‘전체’ 시트, 사람 한 명이 두 줄인 양식도 읽습니다.</p>
          <input
            ref={ref}
            type="file"
            accept=".xls,.xlsx,.xml,.htm,.html"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) onFile(f);
            }}
          />
          <Button variant="primary" icon={<Upload size={16} />} onClick={() => ref.current?.click()} loading={busy}>
            파일 고르기
          </Button>
        </div>
        <ol className="grid grid-cols-1 gap-2 text-[0.86rem] text-ink-2 @min-[760px]:grid-cols-3">
          <li className="rounded-xl bg-surface-2 px-3.5 py-3">
            <b className="text-ink">① 이 컴퓨터에서 읽고 검산</b>
            <br />
            날짜별 출역 합 = 공수 · 공수 × 단가 = 지급액 · 공제·실수령 · 현장 시트 합 = 전체 시트 · 같은 날 두 현장 겹침
          </li>
          <li className="rounded-xl bg-surface-2 px-3.5 py-3">
            <b className="text-ink">② 집계만 저장</b>
            <br />
            이름·주민번호·계좌·주소·전화는 보내지 않고, 현장별 인원·공수·지급액·날짜별 인원 수만 저장합니다
          </li>
          <li className="rounded-xl bg-surface-2 px-3.5 py-3">
            <b className="text-ink">③ 현장 원가에 실제 노무비</b>
            <br />
            이미 들어온 노무비를 빼고 모자란 만큼만 더합니다 (두 번 세지 않음). 언제든 취소하면 원래대로
          </li>
        </ol>
        {trySample && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4" data-testid="payroll-demo">
            <span className="text-[0.84rem] text-ink-3">시연:</span>
            <Button size="sm" variant="soft" onClick={trySample} data-testid="payroll-try-sample">
              가상 명세서로 해 보기
            </Button>
            <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={downloadSample} data-testid="payroll-download-sample">
              가상 명세서 파일 받기
            </Button>
            <span className="text-[0.78rem] text-ink-3">가상 인물 · 세무사 프로그램과 같은 모양</span>
          </div>
        )}
      </div>
    </Card>
  );
}

// ───────────────────────── 미리보기 ─────────────────────────

function Preview({ db, draft, setDraft, onDone, toast }: { db: DemoDB; draft: Draft; setDraft: (d: Draft | null) => void; onDone: (month: string) => void; toast: ReturnType<typeof useToast> }) {
  // 기간이 적히지 않은 파일에서 달을 고치면 기간·주말 공수를 고른 달로 다시 센다 (D-103)
  const s = draft.periodInFile ? draft.summary : retimeStatement(draft.summary, draft.month);
  const [busy, setBusy] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [key] = useState(() => uid("idem"));
  const today = todayIso();
  const monthOk = /^\d{4}-(0[1-9]|1[0-2])$/.test(draft.month);
  const ended = monthOk && statementMonthBounds(draft.month).to < today;
  const existing = monthOk ? activeStatement(db, draft.month) : undefined;
  const closed = monthOk && monthIsClosed(db, draft.month);
  // 달 확인 (D-103) — 파일 기간과 다른 달로는 못 올림(서버도 거절) · 달을 못 찾았거나 바꿨으면 알림
  const periodClash = monthOk && draft.periodInFile && (s.from.slice(0, 7) !== draft.month || s.to.slice(0, 7) !== draft.month);
  const monthGuessed = !draft.fileMonth;
  const monthChanged = !!draft.fileMonth && draft.fileMonth !== draft.month && !periodClash;
  const monthBounds = monthOk ? statementMonthBounds(draft.month) : undefined;
  const companyClash = !!draft.company && !!db.company?.name && normCompany(draft.company) !== normCompany(db.company.name);
  // 이미 올린 명세서와 지급액·공수·사람이 모두 같으면 같은 파일일 수 있다 (12월 것을 올린다며 11월 파일을 다시 고른 경우)
  const sameAs = activeStatements(db).find((x) => x.gross === s.gross && x.manDays === s.manDays && x.people === s.people);
  const sites = s.sites.map((x, i) => ({ ...x, siteId: draft.links[i].siteId || undefined, apply: draft.links[i].siteId ? draft.links[i].apply : undefined }));
  const plan = monthOk ? statementApplyPlan(db, draft.month, sites) : [];
  const planOf = (siteId?: string) => plan.find((p) => p.siteId === siteId);
  const dupLink = (() => {
    const seen = new Set<string>();
    for (const l of draft.links) {
      if (!l.siteId) continue;
      if (seen.has(l.siteId)) return true;
      seen.add(l.siteId);
    }
    return false;
  })();
  const add = plan.reduce((a, p) => a + p.add, 0);
  const payload: LaborStatementDraft = { ...s, month: draft.month, sites };
  const sentJson = showJson ? JSON.stringify(payload, null, 1) : "";
  const warns = s.checks.filter((c) => c.level === "warn");
  // 목록에는 모든 현장 — 착공일이 이 달 뒤인 현장은 연결만 되고 원가에는 못 넣는다 (D-103: 목록에서 말없이 빠져 ‘현장이 안 보인다’는 혼란)
  const notStarted = (siteId: string) => !!monthBounds && (db.sites.find((x) => x.id === siteId)?.startDate ?? "") > monthBounds.to;
  const options = db.sites;
  const setLink = (i: number, patch: Partial<Draft["links"][number]>) => setDraft({ ...draft, links: draft.links.map((l, k) => (k === i ? { ...l, ...patch } : l)) });
  const blocked = !monthOk || !ended || dupLink || periodClash || draft.links.some((l) => l.siteId && l.apply && notStarted(l.siteId));

  const submit = async () => {
    setBusy(true);
    try {
      const r = (await run("importLaborStatement", { statement: payload, replace: !!existing, idempotencyKey: key })) as { added: number; applied: number; over: number };
      toast.push({ tone: "ok", title: `${Number(draft.month.slice(5))}월 명세서를 올렸습니다`, desc: r.applied ? `현장 ${r.applied}곳 · 노무비 ${fmtMan(r.added)}을 원가에 맞췄습니다` : "원가에는 반영하지 않았습니다" });
      onDone(draft.month);
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "올리지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="payroll-preview">
      <Card>
        <CardHeader
          title={
            <span>
              {monthOk ? mLabel(draft.month) : "달 확인 필요"} 명세서 <span className="text-ink-3">미리보기</span>
            </span>
          }
          sub={
            <span className="break-all">
              {draft.fileName}
              {draft.company ? ` · 상호 ${draft.company}` : ""}
              {draft.periodInFile && s.from && s.to ? ` · 명세서 기간 ${fmtDate(s.from)}~${fmtDate(s.to)}` : ""} · 아직 저장하지 않았습니다
            </span>
          }
          right={
            <label className="flex items-center gap-2 text-[0.82rem] text-ink-2">
              달
              <input type="month" className={cx(inputCls, "h-9 w-[9.5rem] py-1")} value={draft.month} onChange={(e) => setDraft({ ...draft, month: e.target.value })} data-testid="payroll-month" />
            </label>
          }
        />
        <div className="space-y-4 px-5 pb-5">
          <div className="grid grid-cols-2 gap-2 @min-[760px]:grid-cols-4">
            <MetricTile compact label="사람" value={`${s.people}명`} sub={s.multiSite ? `두 현장 이상 ${s.multiSite}명` : "모두 한 현장에서만"} testId="payroll-pv-people" />
            <MetricTile compact label="공수" value={`${s.manDays}`} sub={`명세 ${s.rows}줄`} />
            <MetricTile compact label="지급액 (공제 전)" value={fmtMan(s.gross)} sub={won(s.gross)} testId="payroll-pv-gross" />
            <MetricTile compact label="실수령액" value={fmtMan(s.net)} sub={`공제 ${fmtMan(s.deductions.total)}`} />
          </div>

          <div className="rounded-2xl border border-ok/30 bg-ok-bg px-4 py-3" data-testid="payroll-privacy">
            <p className="flex items-center gap-2 text-[0.9rem] font-bold text-ink">
              <Lock size={16} aria-hidden /> 개인정보는 이 컴퓨터에서만 읽었습니다
            </p>
            <p className="mt-1 text-[0.84rem] text-ink-2">
              이름·주민등록번호·계좌번호·주소·전화번호 ({s.rows}줄)는 서버로 보내지 않습니다. 보내는 것은 현장별 인원·공수·지급액·날짜별 인원 수·직종·단가 분포와 검산 결과뿐입니다.
            </p>
            <button type="button" className="mt-1.5 text-[0.8rem] font-semibold text-theme-ink underline underline-offset-2 hover:underline" onClick={() => setShowJson((v) => !v)} data-testid="payroll-show-json">
              {showJson ? "보낼 내용 닫기" : "보낼 내용 그대로 보기"}
            </button>
            {showJson && (
              <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-surface px-3 py-2 text-[0.72rem] leading-snug text-ink-2" data-testid="payroll-sent-json">
                {sentJson}
              </pre>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[0.86rem] font-bold text-ink">검산 {s.checks.filter((c) => c.level === "ok").length}/{s.checks.length} 맞음</p>
            <ul className="grid grid-cols-1 gap-1.5 @min-[760px]:grid-cols-2" data-testid="payroll-checks">
              {s.checks.map((c) => (
                <li key={c.key} className="flex items-start gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[0.84rem]" data-testid="payroll-check" data-level={c.level}>
                  {c.level === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : c.level === "warn" ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden /> : <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />}
                  <span>
                    {c.label}
                    {c.detail && <span className="block text-[0.76rem] text-ink-3">{c.detail}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {draft.skipped.length > 0 && <p className="mt-1.5 text-[0.78rem] text-ink-3">읽지 않은 시트: {draft.skipped.join(", ")} (사람별 줄이 없음)</p>}
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="현장 연결 · 원가 반영" sub="명세서의 현장을 우리 현장과 연결하세요. 다음 달부터는 같은 현장 번호를 기억해 자동으로 고릅니다." />
        <div className="overflow-x-auto px-2 pb-4">
          <table className="w-full min-w-[760px] text-[0.86rem]" data-testid="payroll-map">
            <thead>
              <tr className="text-left text-[0.76rem] text-ink-3">
                <th className="px-3 py-2">명세서 현장</th>
                <th className="px-3 py-2 text-right">사람·공수</th>
                <th className="px-3 py-2 text-right">지급액</th>
                <th className="px-3 py-2">우리 현장</th>
                <th className="px-3 py-2">원가에 맞추기</th>
              </tr>
            </thead>
            <tbody>
              {s.sites.map((x, i) => {
                const l = draft.links[i];
                const p = planOf(l.siteId || undefined);
                return (
                  <tr key={`${x.code}-${i}`} className="border-t border-line align-top" data-testid="payroll-map-row" data-code={x.code}>
                    <td className="px-3 py-2.5">
                      <b>{x.name}</b>
                      <span className="block text-[0.76rem] text-ink-3">
                        {x.code ? `(${x.code}) ` : ""}
                        {x.client}
                      </span>
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-right">
                      {x.people}명 · {x.manDays}공수
                    </td>
                    <td className="num whitespace-nowrap px-3 py-2.5 text-right font-semibold">{fmtMan(x.gross)}</td>
                    <td className="px-3 py-2.5">
                      <select className={cx(inputCls, "h-9 min-w-[11rem] py-1")} value={l.siteId} onChange={(e) => setLink(i, { siteId: e.target.value, apply: !!e.target.value && !notStarted(e.target.value) && x.gross > 0, why: "picked" })} data-testid="payroll-site-select" aria-label={`${x.name} — 우리 현장`}>
                        <option value="">현장에 넣지 않음</option>
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.shortName}
                            {o.status === "completed" ? " (준공)" : ""}
                            {notStarted(o.id) ? ` (착공 ${fmtDate(o.startDate)} — 이 달 원가 못 넣음)` : ""}
                          </option>
                        ))}
                      </select>
                      <span className="mt-0.5 block text-[0.72rem] text-ink-3" data-testid="payroll-why" data-why={l.why}>
                        {l.why === "remembered"
                          ? "지난 명세서에서 연결한 현장"
                          : l.why === "name"
                            ? l.apply
                              ? "이름이 같은 현장 (확인하세요)"
                              : "이름이 비슷해 골라 두었습니다 — 맞는 현장이면 ‘맞추기’에 체크하세요"
                            : l.why === "hq"
                              ? "본사 — 현장 원가 아님"
                              : l.why === "skipped"
                                ? "지난번에 ‘현장에 넣지 않음’으로 둔 현장 — 그 뒤 등록한 현장이 있으면 골라 주세요"
                                : l.why === "none"
                                  ? "비슷한 현장 없음 — 목록에서 골라 주세요"
                                  : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {l.siteId ? (
                        <>
                          <label className="flex items-center gap-2 font-semibold">
                            <input type="checkbox" checked={l.apply} disabled={notStarted(l.siteId) && !l.apply} onChange={(e) => setLink(i, { apply: e.target.checked })} data-testid="payroll-apply" />
                            맞추기
                          </label>
                          {notStarted(l.siteId) ? (
                            <span className={cx("block text-[0.76rem]", l.apply ? "font-semibold text-err" : "text-ink-3")} data-testid="payroll-not-started">
                              착공일({fmtDate(db.sites.find((o) => o.id === l.siteId)?.startDate ?? "")})이 이 달 뒤라 원가에는 넣을 수 없습니다 — 착공일이 틀렸으면 ‘현장 관리’에서 고쳐 주세요{l.apply ? " (체크를 풀어 주세요)" : ""}
                            </span>
                          ) : (
                            <>
                              {l.apply && p && <PlanText p={p} />}
                              {!l.apply && <span className="block text-[0.76rem] text-ink-3">연결만 (보고서·날짜 대조에만 씀)</span>}
                            </>
                          )}
                        </>
                      ) : (
                        <span className="text-[0.78rem] text-ink-3">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="px-3 pt-2 text-[0.78rem] text-ink-3" data-testid="payroll-map-help">
            목록에서 현장을 못 찾으면 아직 등록하지 않은 현장입니다 — ‘현장 관리’에서 먼저 등록한 뒤 명세서를 다시 올려 주세요. ‘원가에 맞추기’를 체크한 현장만 원가가 바뀝니다.
          </p>
        </div>
      </Card>

      <div className="space-y-2">
        {!monthOk && <Notice tone="err">명세서의 달을 찾지 못했습니다. 위에서 달을 골라 주세요.</Notice>}
        {periodClash && (
          <Notice tone="err" title="명세서 기간과 고른 달이 다릅니다">
            <span data-testid="payroll-period-clash">
            이 파일의 기간은 {fmtDate(s.from)}~{fmtDate(s.to)}입니다. {Number(s.from.slice(5, 7))}월 명세서라면 위에서 달을 {Number(s.from.slice(5, 7))}월로 고르세요. {Number(draft.month.slice(5))}월 명세서를 올리려던 거라면 파일이 맞는지 세무사 사무실에 확인해 주세요.
            </span>
          </Notice>
        )}
        {monthOk && monthGuessed && (
          <Notice tone="warn">
            <span data-testid="payroll-month-guessed">
            명세서에서 달을 찾지 못해 {Number(draft.month.slice(5))}월로 두었습니다. 맞는 달인지 확인하세요.
            </span>
          </Notice>
        )}
        {monthOk && monthChanged && (
          <Notice tone="warn">
            <span data-testid="payroll-month-changed">
            파일에는 {Number(draft.fileMonth.slice(5))}월로 적혀 있습니다. {Number(draft.month.slice(5))}월로 올려도 되는지, 다른 달 파일이 아닌지 확인하세요.
            </span>
          </Notice>
        )}
        {companyClash && (
          <Notice tone="warn">
            <span data-testid="payroll-company-clash">
            이 명세서의 상호({draft.company})가 우리 회사({db.company.name})와 다릅니다. 다른 회사 명세서가 아닌지 확인하세요.
            </span>
          </Notice>
        )}
        {sameAs && (
          <Notice tone="warn">
            <span data-testid="payroll-same-as">
            이미 올린 {Number(sameAs.month.slice(5))}월 명세서와 사람·공수·지급액이 모두 같습니다. {sameAs.month === draft.month ? "같은 파일을 다시 고른 것은 아닌지" : `${Number(draft.month.slice(5))}월 명세서를 올리려던 거라면 파일이 맞는지`} 확인해 주세요.
            </span>
          </Notice>
        )}
        {monthOk && !ended && <Notice tone="err">{Number(draft.month.slice(5))}월이 아직 끝나지 않았습니다 — 달이 끝난 뒤에 올릴 수 있습니다.</Notice>}
        {existing && (
          <Notice tone="warn" title={`${Number(draft.month.slice(5))}월 명세서가 이미 있습니다 (${fmtDate(existing.at)} 올림)`}>
            <span data-testid="payroll-replace-note">
              새로 올리면 앞 명세서로 넣은 노무비를 무효로 하고 이 명세서로 다시 맞춥니다. 앞 명세서는 더 이상 쓰지 않으니, 일부만 담긴 추가분 파일이라면 바꾸지 말고 세무사 사무실에서 한 달 전체를 한 파일로 받아 올려 주세요.
            </span>
          </Notice>
        )}
        {closed && <Notice tone="warn">{Number(draft.month.slice(5))}월은 이미 마감했습니다. 원가에 맞추면 월 마감 화면에 ‘마감 뒤 바뀐 것’으로 보이고 대표가 다시 확인합니다.</Notice>}
        {warns.length > 0 && <Notice tone="warn">검산이 맞지 않는 곳이 {warns.length}가지 있습니다. 세무사 사무실에 확인한 뒤 올리는 것을 권합니다 (그대로 올릴 수도 있습니다).</Notice>}
        {dupLink && <Notice tone="err">명세서의 두 현장을 같은 현장에 연결했습니다. 하나는 ‘현장에 넣지 않음’으로 두세요.</Notice>}
        {s.quality.blankJob > 0 && (
          <Notice tone="info">
            직종이 비어 있는 줄이 {s.quality.blankJob}개 있습니다 — 세무사 사무실에 직종을 채워 달라고 하면 직종별 단가 비교가 정확해집니다.
          </Notice>
        )}
      </div>

      <div className="no-print flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" onClick={() => setDraft(null)} data-testid="payroll-cancel">
          그만두기
        </Button>
        <Button variant="primary" icon={<ShieldCheck size={16} />} onClick={submit} loading={busy} disabled={blocked} data-testid="payroll-submit">
          {existing ? "새 명세서로 바꾸기" : "올리기"}
          {plan.length ? ` · 현장 ${plan.length}곳 ${fmtMan(add)} 맞추기` : ""}
        </Button>
      </div>
    </div>
  );
}

function PlanText({ p }: { p: ApplyPlanSite }) {
  const parts = [p.parts.field ? `현장 보고 ${fmtMan(p.parts.field)}` : "", p.parts.office ? `본사 입력 ${fmtMan(p.parts.office)}` : "", p.parts.csv ? `가져오기 ${fmtMan(p.parts.csv)}` : ""].filter(Boolean);
  return (
    <span className="mt-1 block text-[0.78rem] leading-snug text-ink-2" data-testid="payroll-plan">
      이미 들어온 노무비 {fmtMan(p.before)}
      {parts.length ? ` (${parts.join(" · ")})` : ""} →{" "}
      {p.add > 0 ? <b className="text-ink">{fmtMan(p.add)} 더함</b> : p.over > 0 ? <b className="text-warn">명세서보다 {fmtMan(p.over)} 많음 — 더하지 않음</b> : <b className="text-ok">맞음</b>}
      {p.voidSettles.length > 0 && <span className="block text-ink-3">직접 넣은 노무 정산 {fmtMan(p.voidSettles.reduce((a, v) => a + v.amount, 0))}은 명세서로 바꿈</span>}
      {p.keptSettles.length > 0 && <span className="block text-ink-3">외주 팀 몫이 든 정산은 그대로 둠</span>}
    </span>
  );
}

// ───────────────────────── 보고서 ─────────────────────────

function Report({ db, st }: { db: DemoDB; st: LaborStatement }) {
  const r = statementReport(db, st);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const by = db.users.find((u) => u.id === st.by)?.name ?? "";
  const setRate = async (rate: number) => {
    setBusy(true);
    try {
      await run("setCompanySettings", { laborDayRate: rate });
      toast.push({ tone: "ok", title: `회사 기본 일당을 ${fmtMan(rate)}으로 바꿨습니다`, desc: "팀 단가가 없는 팀의 출력 기준 추정에 씁니다" });
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "바꾸지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };
  const csv = () => downloadCsv(`노무비명세서_집계_${st.month}.csv`, toCsv(statementCsvRows(r)));
  const prevGross = r.prev ? st.gross - r.prev.gross : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-testid="payroll-report" data-month={st.month}>
      <Card>
        <CardHeader
          title={`${mLabel(st.month)} 노무비 명세서`}
          sub={
            <span className="break-all">
              {st.fileName} · {fmtDateTime(st.at)} {by} 올림
            </span>
          }
          right={
            <div className="no-print flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" icon={<Download size={14} />} onClick={csv} data-testid="payroll-csv">
                CSV
              </Button>
              <Button size="sm" variant="ghost" icon={<Printer size={14} />} onClick={() => window.print()}>
                인쇄
              </Button>
            </div>
          }
        />
        <div className="grid grid-cols-2 gap-2 px-5 pb-5 @min-[760px]:grid-cols-4">
          <MetricTile label="지급액 (공제 전)" value={fmtMan(st.gross)} sub={prevGross === null ? `실수령 ${fmtMan(st.net)}` : `지난 명세서보다 ${prevGross >= 0 ? "+" : "−"}${fmtMan(Math.abs(prevGross))}`} testId="payroll-gross" />
          <MetricTile label="공수" value={`${st.manDays}`} sub={`주말 ${r.weekendManDays}공수${r.sundayManDays ? ` (일 ${r.sundayManDays})` : ""}`} testId="payroll-mandays" />
          <MetricTile label="사람" value={`${st.people}명`} sub={st.multiSite ? `두 현장 이상 ${st.multiSite}명` : `현장 ${st.sites.length}곳`} testId="payroll-people" />
          <MetricTile label="평균 일당" value={fmtMan(r.avgRate)} sub={`회사 기본 일당 ${fmtMan(r.dayRate)}`} tone={Math.abs(r.avgRate - r.dayRate) / r.dayRate >= 0.1 ? "warn" : undefined} testId="payroll-avg-rate" />
        </div>
      </Card>

      <Card>
        <CardHeader title="한눈에 볼 것" sub="정해진 규칙으로 찾은 것 (AI 판단 아님)" />
        <ul className="space-y-2 px-5 pb-5" data-testid="payroll-insights">
          {r.insights.map((it) => (
            <li key={it.key} className={cx("flex flex-wrap items-start gap-2 rounded-xl px-3.5 py-2.5 text-[0.88rem]", it.tone === "warn" ? "bg-warn-bg" : it.tone === "ok" ? "bg-ok-bg" : "bg-surface-2")} data-testid="payroll-insight" data-key={it.key}>
              {it.tone === "warn" ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden /> : it.tone === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />}
              <span className="min-w-0 flex-1 basis-[15rem]">{it.text}</span>
              {it.setRate && (
                <Button size="sm" variant="soft" className="no-print" onClick={() => setRate(it.setRate!)} loading={busy} data-testid="payroll-set-rate">
                  기본 일당 {fmtMan(it.setRate)}으로
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <CardHeader title="현장별" sub="지급액은 공제 전 금액 · 직영 출력 기준 추정은 현장소장 직영 작업 인원 알림 × 팀 단가" />
        <div className="overflow-x-auto px-2 pb-4">
          <table className="w-full min-w-[820px] text-[0.86rem]" data-testid="payroll-sites">
            <thead>
              <tr className="text-left text-[0.76rem] text-ink-3">
                <th className="px-3 py-2">현장</th>
                <th className="px-3 py-2 text-right">사람·공수</th>
                <th className="px-3 py-2 text-right">지급액</th>
                <th className="px-3 py-2 text-right">평균 일당</th>
                <th className="px-3 py-2 text-right">직영 출력 기준 추정</th>
                <th className="px-3 py-2">원가 반영</th>
                <th className="px-3 py-2">노무 예산 진행</th>
              </tr>
            </thead>
            <tbody className="num">
              {r.sites.map((x, i) => (
                <SiteRow key={`${x.s.code}-${i}`} x={x} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <DayGrid r={r} />
      <JobsRates r={r} />
      <Trend r={r} />
      <Card>
        <CardHeader title="검산" sub="명세서를 올릴 때 이 컴퓨터에서 확인한 결과" />
        <ul className="grid grid-cols-1 gap-1.5 px-5 pb-5 @min-[760px]:grid-cols-2">
          {st.checks.map((c) => (
            <li key={c.key} className="flex items-start gap-2 rounded-xl bg-surface-2 px-3 py-2 text-[0.84rem]" data-level={c.level}>
              {c.level === "ok" ? <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : c.level === "warn" ? <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" aria-hidden /> : <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />}
              <span>
                {c.label}
                {c.detail && <span className="block text-[0.76rem] text-ink-3">{c.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function SiteRow({ x }: { x: ReportSite }) {
  const a = x.s.applied;
  const gap = x.estimate > 0 ? x.s.gross - x.estimate : null;
  const budgetPct = x.laborBudget > 0 ? Math.round((x.laborToDate / x.laborBudget) * 100) : null;
  return (
    <tr className="border-t border-line align-top" data-testid="payroll-site-row" data-code={x.s.code}>
      <td className="px-3 py-2.5 font-sans">
        <b>{x.site?.shortName ?? x.s.name}</b>
        <span className="block text-[0.74rem] text-ink-3">
          {x.site ? `명세서: ${x.s.name}` : "현장에 넣지 않음"}
          {x.s.code ? ` (${x.s.code})` : ""}
        </span>
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right">
        {x.s.people}명 · {x.s.manDays}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold">{fmtMan(x.s.gross)}</td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right">{x.avgRate ? fmtMan(x.avgRate) : "—"}</td>
      <td className="whitespace-nowrap px-3 py-2.5 text-right">
        {x.estimate > 0 ? fmtMan(x.estimate) : <span className="text-ink-3">직영 기록 없음</span>}
        {gap !== null && Math.abs(gap) >= 500_000 && <span className={cx("block text-[0.72rem] font-semibold", gap > 0 ? "text-warn" : "text-ink-3")}>명세서가 {fmtMan(Math.abs(gap))} {gap > 0 ? "많음" : "적음"}</span>}
      </td>
      <td className="px-3 py-2.5 font-sans text-[0.8rem]">
        {a ? (
          a.added > 0 ? (
            <span data-testid="payroll-applied">
              <Badge tone="ok">+{fmtMan(a.added)}</Badge>
              <span className="mt-0.5 block text-ink-3">명세서 전 {fmtMan(a.before)}</span>
            </span>
          ) : a.over > 0 ? (
            <span className="font-semibold text-warn" data-testid="payroll-applied">
              {fmtMan(a.over)} 더 들어와 있음
            </span>
          ) : (
            <span className="text-ok" data-testid="payroll-applied">
              이미 맞음
            </span>
          )
        ) : x.site ? (
          <span className="text-ink-3">연결만</span>
        ) : (
          <span className="text-ink-3">—</span>
        )}
      </td>
      <td className="min-w-[9rem] px-3 py-2.5 font-sans text-[0.78rem]">
        {budgetPct !== null ? (
          <>
            <ProgressBar value={Math.min(100, budgetPct)} tone={budgetPct > 100 ? "err" : budgetPct > 85 ? "warn" : "theme"} animate={false} />
            <span className="num mt-0.5 block text-ink-3">
              {budgetPct}% · {fmtMan(x.laborToDate)} / {fmtMan(x.laborBudget)}
            </span>
          </>
        ) : (
          <span className="text-ink-3">—</span>
        )}
      </td>
    </tr>
  );
}

function DayGrid({ r }: { r: StatementReport }) {
  const { st } = r;
  const n = Number(statementMonthBounds(st.month).to.slice(8));
  const days = Array.from({ length: n }, (_, i) => i + 1);
  const rows = r.sites.filter((x) => x.s.days.length > 0);
  const max = Math.max(1, ...rows.flatMap((x) => x.s.days.map((d) => d.people)));
  return (
    <Card>
      <CardHeader title="날짜별 출역 · 작업 인원 알림 대조" sub="칸 숫자 = 명세서 그날 인원 · 테두리 = 현장소장 작업 인원(직영) 알림과 다름 · 회색 = 주말" />
      <div className="space-y-4 px-5 pb-5">
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-[3px] text-[0.72rem]" data-testid="payroll-days">
            <thead>
              <tr>
                <th className="sticky left-0 z-[1] min-w-[6.5rem] bg-surface pr-2 text-left font-semibold text-ink-3">현장</th>
                {days.map((d) => {
                  const w = weekdayOf(st.month, d);
                  return (
                    <th key={d} className={cx("w-7 text-center font-semibold", w === 0 ? "text-err" : w === 6 ? "text-info" : "text-ink-3")}>
                      {d}
                      <span className="block font-normal">{WD[w]}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="num">
              {rows.map((x, i) => (
                <tr key={`${x.s.code}-${i}`} data-testid="payroll-day-row">
                  <td className="sticky left-0 z-[1] max-w-[8rem] truncate bg-surface pr-2 font-sans font-semibold text-ink">{x.site?.shortName ?? x.s.name}</td>
                  {days.map((d) => {
                    const p = x.s.days.find((y) => y.d === d)?.people ?? 0;
                    const c = x.cross?.days[d - 1];
                    const w = weekdayOf(st.month, d);
                    const tip = `${Number(st.month.slice(5))}/${d}(${WD[w]}) 명세서 ${p}명${c?.crew !== null && c?.crew !== undefined ? ` · 작업 인원 알림 ${c.crew}명` : ""}${c?.app ? ` · 앱 출근 ${c.app}명` : ""}${c?.flag ? ` — ${CROSS_LABEL[c.flag]}` : ""}`;
                    const alpha = p ? 0.18 + 0.62 * (p / max) : 0;
                    return (
                      <td
                        key={d}
                        title={tip}
                        className={cx("h-7 w-7 rounded-md text-center font-semibold", c?.flag ? "ring-2 ring-warn" : "", p ? "text-ink" : "text-ink-3", !p && (w === 0 || w === 6) ? "bg-surface-2" : "")}
                        style={p ? { background: `color-mix(in srgb, var(--color-active) ${Math.round(alpha * 100)}%, transparent)` } : undefined}
                        data-flag={c?.flag}
                      >
                        {p || ""}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid grid-cols-1 gap-2 @min-[760px]:grid-cols-2">
          {rows
            .filter((x) => x.site)
            .map((x, i) => (
              <div key={`${x.s.code}-c-${i}`} className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[0.82rem]" data-testid="payroll-cross" data-code={x.s.code}>
                <b className="text-ink">{x.site!.shortName}</b>{" "}
                {!x.cross?.hasCrew ? (
                  <span className="text-ink-3">— 이 달 직영 작업 인원 알림이 없어 날짜 대조를 하지 않았습니다. 현장소장이 ‘작업 인원 알리기’에 직영 인원을 남기면 다음 달부터 맞춰 봅니다.</span>
                ) : x.cross.flags.length === 0 ? (
                  <span className="text-ok">— 알림이 있는 {x.cross.compared}일 모두 인원이 맞습니다</span>
                ) : (
                  <>
                    <span className="text-warn">
                      — {x.cross.compared}일 중 {x.cross.flags.length}일 다름
                    </span>
                    <ul className="mt-1 space-y-0.5 text-ink-2">
                      {x.cross.flags.slice(0, 6).map((f) => (
                        <li key={f.d}>
                          {Number(st.month.slice(5))}/{f.d}({WD[weekdayOf(st.month, f.d)]}) {f.text}
                        </li>
                      ))}
                      {x.cross.flags.length > 6 && <li className="text-ink-3">외 {x.cross.flags.length - 6}일</li>}
                    </ul>
                  </>
                )}
              </div>
            ))}
        </div>
      </div>
    </Card>
  );
}

function JobsRates({ r }: { r: StatementReport }) {
  const maxPeople = Math.max(1, ...r.rates.map((x) => x.people));
  return (
    <div className="grid grid-cols-1 gap-5 @min-[900px]:grid-cols-2">
      <Card>
        <CardHeader title="직종별" sub="사람 수는 현장별로 센 합 (두 현장에서 일하면 두 번)" />
        <div className="overflow-x-auto px-2 pb-4">
          <table className="w-full text-[0.86rem]" data-testid="payroll-jobs">
            <thead>
              <tr className="text-left text-[0.76rem] text-ink-3">
                <th className="px-3 py-1.5">직종</th>
                <th className="px-3 py-1.5 text-right">사람</th>
                <th className="px-3 py-1.5 text-right">공수</th>
                <th className="px-3 py-1.5 text-right">평균 일당</th>
              </tr>
            </thead>
            <tbody className="num">
              {r.jobs.map((j) => (
                <tr key={j.job || "_blank"} className="border-t border-line">
                  <td className="px-3 py-2 font-sans">{j.job || <span className="text-ink-3">(빈칸)</span>}</td>
                  <td className="px-3 py-2 text-right">{j.people}</td>
                  <td className="px-3 py-2 text-right">{j.manDays}</td>
                  <td className="px-3 py-2 text-right">{fmtMan(j.avgRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card>
        <CardHeader title="일당 분포" sub="노임단가별 사람 수" />
        <ul className="space-y-1.5 px-5 pb-5" data-testid="payroll-rates">
          {r.rates.map((x) => (
            <li key={x.rate} className="flex items-center gap-3 text-[0.84rem]">
              <span className="num w-20 shrink-0 text-right font-semibold">{fmtMan(x.rate)}</span>
              <span className="h-3.5 rounded-full bg-active/70" style={{ width: `${Math.max(4, (x.people / maxPeople) * 60)}%` }} aria-hidden />
              <span className="num shrink-0 text-ink-2">
                {x.people}명 · {x.manDays}공수
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Trend({ r }: { r: StatementReport }) {
  if (r.trend.length < 2)
    return (
      <Card>
        <CardHeader title="달별 추이" />
        <p className="px-5 pb-5 text-[0.86rem] text-ink-3" data-testid="payroll-trend-empty">
          명세서가 두 달 이상 쌓이면 달별 지급액·공수·평균 일당 변화가 여기에 보입니다.
        </p>
      </Card>
    );
  const max = Math.max(...r.trend.map((t) => t.gross));
  return (
    <Card>
      <CardHeader title="달별 추이" sub="올린 명세서 기준" />
      <div className="flex items-end gap-3 overflow-x-auto px-5 pb-5" data-testid="payroll-trend">
        {r.trend.map((t) => (
          <div key={t.month} className="flex min-w-[4.5rem] flex-col items-center gap-1 text-center">
            <span className="num text-[0.76rem] font-semibold text-ink">{fmtMan(t.gross)}</span>
            <span className={cx("w-9 rounded-t-md", t.month === r.st.month ? "bg-active" : "bg-active/40")} style={{ height: `${Math.max(6, (t.gross / max) * 120)}px` }} aria-hidden />
            <span className="text-[0.78rem] font-bold">{Number(t.month.slice(5))}월</span>
            <span className="num text-[0.7rem] text-ink-3">
              {t.manDays}공수 · {t.people}명
              <br />
              일당 {fmtMan(t.avgRate)}
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ───────────────────────── 올린 기록 ─────────────────────────

function History({ db }: { db: DemoDB }) {
  const toast = useToast();
  const [undo, setUndo] = useState<LaborStatement | null>(null);
  const [busy, setBusy] = useState(false);
  const all = [...(db.laborStatements ?? [])].sort((a, b) => b.at.localeCompare(a.at));
  if (!all.length) return null;
  const name = (id?: string) => db.users.find((u) => u.id === id)?.name ?? "";
  const confirm = async () => {
    if (!undo) return;
    setBusy(true);
    try {
      const r = (await run("removeLaborStatement", { statementId: undo.id })) as { voided: number; restored: number };
      toast.push({ tone: "ok", title: `${Number(undo.month.slice(5))}월 명세서를 취소했습니다`, desc: `넣은 노무비 ${r.voided}건 무효${r.restored ? ` · 노무 정산 ${r.restored}건 되살림` : ""}` });
      setUndo(null);
    } catch (e) {
      toast.push({ tone: "err", title: e instanceof CommandError ? e.message : "취소하지 못했습니다" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="no-print mt-5">
      <CardHeader subFull title="올린 기록" sub="취소하면 그 명세서로 넣은 노무비가 무효가 되고, 명세서가 대신했던 노무 정산이 되살아납니다" />
      <ul className="divide-y divide-line px-5 pb-4" data-testid="payroll-history">
        {all.map((s) => {
          const live = !s.undoneAt && !s.replacedAt;
          const added = s.sites.reduce((a, x) => a + (x.applied?.added ?? 0), 0);
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-2.5 text-[0.86rem]" data-testid="payroll-history-row" data-state={live ? "live" : s.undoneAt ? "undone" : "replaced"}>
              <b className="w-16">{mLabel(s.month).slice(5)}</b>
              {live ? <Badge tone="ok">쓰는 중</Badge> : s.undoneAt ? <Badge>취소함</Badge> : <Badge>바뀜</Badge>}
              <span className="num text-ink-2">
                {s.people}명 · {s.manDays}공수 · {fmtMan(s.gross)}
                {added ? ` · 원가 +${fmtMan(added)}` : ""}
              </span>
              <span className="min-w-0 flex-1 truncate text-[0.78rem] text-ink-3">
                {fmtDateTime(s.at)} {name(s.by)} · {s.fileName}
                {s.undoneAt ? ` · ${fmtDateTime(s.undoneAt)} ${name(s.undoneBy)} 취소` : ""}
              </span>
              {live && (
                <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} onClick={() => setUndo(s)} data-testid="payroll-undo">
                  취소
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <Modal
        open={!!undo}
        onClose={() => setUndo(null)}
        title={undo ? `${Number(undo.month.slice(5))}월 명세서 취소` : ""}
        description="그 명세서로 원가에 넣은 노무비를 무효로 하고, 명세서가 대신했던 노무 정산을 되살립니다. 명세서 기록은 ‘취소함’으로 남습니다."
        testId="payroll-undo-modal"
        footer={
          <>
            <Button variant="ghost" onClick={() => setUndo(null)}>
              닫기
            </Button>
            <Button variant="danger" onClick={confirm} loading={busy} data-testid="payroll-undo-confirm">
              명세서 취소
            </Button>
          </>
        }
      >
        {undo && (
          <p className="text-[0.88rem] text-ink-2">
            원가에 넣은 노무비 {undo.entryIds.length}건 ({fmtMan(undo.sites.reduce((a, x) => a + (x.applied?.added ?? 0), 0))})을 무효로 합니다.
          </p>
        )}
      </Modal>
    </Card>
  );
}
