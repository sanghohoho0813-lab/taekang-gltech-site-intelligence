/**
 * 찾기 (D-117) — 메뉴 이름을 몰라도 하려는 일을 적으면 그 화면으로 간다. 본사가 볼 수 있는 화면이 서른 곳이 넘어서다.
 * 글자를 맞춰 보는 규칙일 뿐 AI가 아니다. 찾은 것은 모두 원래 있던 화면이고, 권한은 부르는 쪽(canAccess)과 서버가 그대로 지킨다.
 */
import { clientDocName, clientKey } from "./collections";
import type { DemoDB } from "./types";

export type FindMode = "live" | "demo";
export type FindKind = "현장" | "화면" | "거래처" | "변경공사" | "조치" | "요청" | "보고";
export interface FindItem {
  href: string;
  label: string;
  sub: string;
  kind: FindKind;
  score: number;
}
interface Task {
  label: string;
  /** 어디에 있는지 — 다음에는 메뉴로도 갈 수 있게 */
  at: string;
  href: string;
  /** 사람들이 쓰는 다른 말 (띄어쓰기는 보지 않는다) */
  words: string;
  only?: FindMode;
  /** 대표만 */
  ceo?: true;
  /** 현장 이름을 함께 적으면 그 현장의 것으로 */
  site?: (db: DemoDB, siteId: string) => string | null;
}

const latestBill = (db: DemoDB, siteId: string) =>
  db.billings
    .filter((b) => b.siteId === siteId && b.status === "confirmed")
    .sort((a, b) => b.billedDate.localeCompare(a.billedDate) || b.round - a.round)[0];
// 반려된 건으로는 문서를 만들 수 없다 — 그 주소를 열면 다른 현장의 문서가 나온다
const latestChange = (db: DemoDB, siteId: string) => db.changeOrders.filter((c) => c.siteId === siteId && c.status !== "rejected").sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
/** 기성·입금이 한 번이라도 있는 거래처만 내역서가 나온다 — 없는 거래처로 열면 다른 거래처의 것이 나온다 */
const hasLedger = (db: DemoDB, key: string) => !!key && db.sites.some((s) => clientKey(s) === key && (db.billings.some((b) => b.siteId === s.id && b.status === "confirmed") || db.payments.some((p) => p.siteId === s.id)));
const bySite = (path: string) => (_: DemoDB, siteId: string) => `${path}?site=${encodeURIComponent(siteId)}`;
const tab = (id: string) => (_: DemoDB, siteId: string) => `/sites/${siteId}?tab=${id}`;

export const FIND_TASKS: Task[] = [
  {
    label: "기성 청구서 만들기",
    at: "기성·수금 → 기성청구 이력",
    href: "/finance/invoice",
    words: "청구서 기성청구 인보이스 발주처제출 계산서 세금계산서",
    site: (db, id) => {
      const b = latestBill(db, id);
      return b ? `/finance/invoice?id=${b.id}` : null;
    },
  },
  {
    label: "거래처 내역서 만들기",
    at: "기성·수금",
    href: "/finance/statement",
    words: "거래내역 잔액확인 미수내역 원장 거래명세 거래처원장",
    site: (db, id) => {
      const s = db.sites.find((x) => x.id === id);
      return s && hasLedger(db, clientKey(s)) ? `/finance/statement?client=${encodeURIComponent(clientKey(s))}` : null;
    },
  },
  {
    label: "변경공사 요청서·확인서 뽑기",
    at: "기성·수금 → 변경공사",
    href: "/finance/change",
    words: "변경공사 설계변경 추가공사 승인요청 확인서 공문 서명",
    site: (db, id) => {
      const c = latestChange(db, id);
      return c ? `/finance/change?id=${c.id}` : null;
    },
  },
  { label: "기성 등록하기", at: "기성·수금", href: "/finance", words: "기성청구 기성확정 매출 청구등록 기성넣기 기성입력" },
  { label: "입금 등록하기", at: "기성·수금", href: "/finance", words: "수금 받은돈 통장 돈들어옴 돈들어온 입금확인 입금입력 입금넣기" },
  { label: "기성 · 입금 이력", at: "현장 상세 → 기성·입금", href: "/finance", words: "입금취소 기성취소 입금이력 기성이력 수금내역", site: tab("billing") },
  { label: "받을 돈 챙기기", at: "기성·수금", href: "/finance#collect", words: "미수 미수금 독촉 받기로한날 약속일 연락기록 안들어온돈 못받은돈 외상 연체" },
  { label: "유보금 · 공제 보기", at: "기성·수금", href: "/finance#withheld", words: "유보 하자보증금 뗀돈 공제 지체상금" },
  { label: "변경공사 청구 · 회수", at: "기성·수금", href: "/finance#co-board", words: "설계변경 추가공사 증빙 서면 변경계약서 승인대기 추가비용", site: tab("contract") },
  { label: "노무비 명세서 올리기", at: "노무비 명세서", href: "/payroll", words: "지급명세서 세무사 일용직 인건비 급여 월급 임금 엑셀 노무" },
  { label: "노무비 안내 영상", at: "노무비 명세서", href: "/payroll/video", words: "동영상 설명영상" },
  { label: "월 마감하기", at: "월 마감", href: "/close", words: "마감 월마감 지난달 정산 결산 회계 세무엑셀" },
  { label: "대표 보고서", at: "대표 보고서", href: "/report", words: "손익 이익 적자 한해 연간 1년 실적 실적신고 올해 작년 월간" },
  { label: "원가 보기", at: "현장 상세 → 원가", href: "/sites", words: "비용 지출 예산 실행 외주비 자재비", site: tab("cost") },
  { label: "자재 반입 · 설치 수량", at: "현장 상세 → 자재", href: "/sites", words: "자재 수량 재고 유리 반입 보관", site: tab("material") },
  { label: "공정률 보기", at: "공정 일정", href: "/schedule", words: "공정 진행률 일정 늦은공정 준공예상", site: tab("progress") },
  { label: "현장 보고 확인", at: "지시·확인", href: "/orders?tab=reports", words: "보고 현장보고 보고서 확인 오늘보고", site: tab("reports") },
  { label: "준공 보고서", at: "현장 상세 → 발주처·하자보증", href: "/sites", words: "준공 완공 끝난현장", site: (_, id) => `/sites/${id}/completion` },
  { label: "하자 접수 · 처리", at: "하자보수", href: "/defects", words: "하자 as 에이에스 수리 보수 누수 깨짐 파손 민원 전화 전화접수", site: bySite("/defects") },
  { label: "하자보증 기간", at: "하자보수", href: "/defects#warranty", words: "보증 만료 하자담보 보증기간", site: tab("requests") },
  { label: "하자 접수 QR · 링크", at: "현장 상세 → 발주처·하자보증", href: "/defects", words: "큐알 qr 접수주소 관리사무소", site: (_, id) => `/sites/${id}/intake` },
  { label: "작업지시 보내기", at: "지시·확인", href: "/orders?tab=orders", words: "지시 업무지시 보완요청" },
  { label: "출퇴근 확인", at: "출퇴근 현황", href: "/attendance", words: "출근 퇴근 근태 지각 결근 gps 위치 출석 겹침" },
  { label: "출퇴근 수정 요청", at: "지시·확인", href: "/orders?tab=fixes", words: "근태수정 근태 정정 출근누락 퇴근누락" },
  { label: "고객 요청함", at: "위험 분석·조치", href: "/insights#requests", words: "고객요청 발주처요청 요청 회신 견적" },
  { label: "작업 인원 · 팀 단가", at: "투입·인건비", href: "/labor", words: "출력 인원 투입 단가 인건비 품 공수" },
  { label: "공사일보 인쇄", at: "공사일보", href: "/daily", words: "일보 작업일지 주간보고 감리", site: bySite("/daily") },
  { label: "사진대장 인쇄", at: "사진대장", href: "/photos", words: "사진 공사사진 시공사진 준공사진 사진공개", site: bySite("/photos") },
  { label: "발주처 월간 보고서", at: "발주처 포털", href: "/partner/report", words: "원청보고 진행보고 월간보고 고객보고 보고서보내기 카톡", site: bySite("/partner/report") },
  { label: "직원 추가 · 비밀번호 재설정", at: "운영 관리 → 사용자", href: "/admin?tab=members", words: "사용자 계정 가입 직원등록 비번 비밀번호초기화 로그인 권한 발주처계정 초대 퇴사 퇴사자 그만둔", only: "live" },
  { label: "직원 초대 안내문", at: "운영 관리 → 사용자", href: "/admin/invite", words: "초대 가입링크 큐알 qr 가입", only: "live" },
  { label: "현장 등록 · 고치기", at: "운영 관리 → 현장", href: "/admin?tab=sites", words: "새현장 현장추가 계약금액 현장위치 공사기간", only: "live" },
  { label: "현장이 보낸 비용 확정", at: "운영 관리 → 공무 확인", href: "/admin?tab=review", words: "공무확인 비용승인 영수증 추가비용", only: "live" },
  { label: "회사 설정 · 전화번호", at: "운영 관리 → 운영 설정", href: "/admin?tab=settings", words: "회사이름 회사전화 대표번호 휴대폰알림 알림켜기 푸시 아침알림", only: "live" },
  { label: "개인위치정보 규칙", at: "운영 관리 → 개인위치정보", href: "/admin?tab=privacy", words: "개인정보 위치정보 보관기간 파기", only: "live" },
  { label: "개인위치정보 규칙", at: "설정", href: "/settings#privacy", words: "개인정보 위치정보 보관기간 파기", only: "demo" },
  { label: "아침 알림", at: "설정", href: "/settings#brief", words: "알림 아침알림 요약", only: "demo" },
  { label: "이 휴대폰 알림 켜기 · 끄기", at: "설정 → 내 계정", href: "/settings#account", words: "알림 휴대폰알림 푸시 소리", only: "live" },
  { label: "전체 자료 백업 받기", at: "자료 이관·점검", href: "/data#backup", words: "백업 보관 저장 복원 자료받기 내려받기", ceo: true },
  { label: "받아 둔 백업 파일 확인", at: "자료 이관·점검", href: "/data#backup-check", words: "백업확인 백업검사 백업열기 파일확인", ceo: true, only: "live" },
  { label: "저장 공간 보기", at: "자료 이관·점검", href: "/data#storage", words: "용량 사진용량 남은용량 디비 db 요금제 서버용량", only: "live" },
  { label: "지난 자료 엑셀로 넣기", at: "자료 이관·점검", href: "/data#import", words: "이관 가져오기 엑셀 붙여넣기 예전자료 자료넣기 csv 업로드" },
  { label: "숫자 맞추기 점검", at: "자료 이관·점검", href: "/data#integrity", words: "숫자다름 숫자안맞음 금액안맞음 안맞아 점검" },
  { label: "글자 크기 · 테마 바꾸기", at: "설정", href: "/settings#display", words: "글씨 크게 화면 어둡게 다크 색" },
  { label: "비밀번호 바꾸기", at: "설정 → 내 계정", href: "/account", words: "비번 암호 로그인 로그아웃 내계정", only: "live" },
  { label: "바꾼 기록 찾기", at: "활동 이력", href: "/audit", words: "누가 언제 이력 로그 삭제 취소기록" },
  { label: "사용 방법", at: "사용 안내", href: "/help", words: "사용법 도움말 매뉴얼 설명서 어떻게 안내" },
  { label: "최근에 생긴 것", at: "사용 안내", href: "/help#new", words: "새기능 새로생긴 새로운기능 바뀐것 업데이트 새소식" },
  { label: "시작 준비 점검", at: "시범 운영 준비", href: "/launch", words: "첫날 준비 로그인쪽지 앱설치 시작" },
];

/** 찾기 칸이 비어 있을 때 — 메뉴에 이름이 없어 찾기 어려운 일 */
export const FIND_FIRST = ["기성 청구서 만들기", "거래처 내역서 만들기", "변경공사 요청서·확인서 뽑기", "받을 돈 챙기기", "노무비 명세서 올리기", "전체 자료 백업 받기", "최근에 생긴 것"];

/**
 * 띄어쓰기·가운뎃점·대소문자를 보지 않는다. 전각 글자와 풀어 쓴 한글(맥에서 복사한 글)도 같은 글자로.
 * NFKC는 쓰지 않는다 — 첫소리(ㅊㄱㅅ)를 다른 글자로 바꿔 버린다.
 */
export const findKey = (s: string): string =>
  s
    .normalize("NFC")
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .toLowerCase()
    .replace(/[\s·・.,'"‘’“”()[\]\-_/→]/g, "");

/**
 * 치는 중인 글자 — ‘청굿’(청구서를 치는 중) → ‘청구’, ‘청구ㅅ’ → ‘청구’, ‘C현자’ → ‘C현’. 바꿀 것이 없으면 빈 글.
 * 띄어쓰기는 그대로 둔다 — ‘C현장 청ㄱ’도 현장과 할 일로 나눠 볼 수 있게.
 */
export function typing(q: string): string {
  const k = q.normalize("NFC").trimEnd();
  const n = k.charCodeAt(k.length - 1);
  if (n >= 0x3131 && n <= 0x3163) return k.slice(0, -1).trimEnd();
  if (!(n >= 0xac00 && n <= 0xd7a3)) return "";
  const jong = (n - 0xac00) % 28;
  if (jong) return k.slice(0, -1) + String.fromCharCode(n - jong);
  return findKey(k).length >= 3 ? k.slice(0, -1).trimEnd() : "";
}

const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
/** 첫소리만 — ‘청구서’ → ‘ㅊㄱㅅ’ */
export const choOf = (s: string): string =>
  Array.from(s)
    .map((c) => {
      const n = c.charCodeAt(0) - 0xac00;
      return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c;
    })
    .join("");
const isCho = (k: string) => k.length >= 2 && Array.from(k).every((c) => CHO.includes(c));

/** 0 같음 · 1 앞부터 · 2 들어 있음 · 3 다른 말로 · null 아님 */
function rate(k: string, label: string, words: string[] = []): number | null {
  const l = findKey(label);
  if (!k) return null;
  if (l === k) return 0;
  if (l.startsWith(k)) return 1;
  if (l.includes(k)) return 2;
  if (k.length < 2) return null;
  if (words.some((w) => w.startsWith(k))) return 2.5;
  if (words.some((w) => w.includes(k) || (w.length >= 2 && k.length > w.length && k.startsWith(w)))) return 3;
  // 첫소리로 찾기는 낱말의 앞에서만 — ‘ㅅㄱ’이 아무 데나 걸리지 않게
  if (isCho(k) && label.split(/[\s·]+/).some((w) => choOf(findKey(w)).startsWith(k))) return 3.5;
  return null;
}

const KIND_ORDER: FindKind[] = ["현장", "화면", "거래처", "변경공사", "조치", "요청", "보고"];
const PER_KIND: Record<FindKind, number> = { 현장: 4, "화면": 5, 거래처: 2, 변경공사: 3, 조치: 3, 요청: 3, 보고: 3 };
export const FIND_MAX = 9;

export interface FindOptions {
  /** 본사(대표·관리자)만 할 일·돈·거래처를 찾는다 */
  hq: boolean;
  ceo?: boolean;
  mode: FindMode;
  /** 이 주소를 열 수 있는 사람인지 */
  can: (path: string) => boolean;
  /** 이 사람에게 보이는 메뉴 — 메뉴 이름을 그대로 적어도 찾게 */
  menu?: { href: string; label: string; desc: string }[];
  /** 이미 찾은 조치·요청·보고 (부르는 쪽의 규칙 그대로) */
  extra?: FindItem[];
}

const usable = (t: Task, o: FindOptions) => (!t.only || t.only === o.mode) && (!t.ceo || !!o.ceo) && o.can(t.href);
const asTask = (t: Task, score: number, href = t.href, sub = t.at): FindItem => ({ href, label: t.label, sub, kind: "화면", score });
const wordsOf = (t: Task) => t.words.split(" ");

export function findFirst(o: FindOptions): FindItem[] {
  if (!o.hq) return [];
  return FIND_FIRST.flatMap((l) => FIND_TASKS.filter((t) => t.label === l && usable(t, o)).map((t) => asTask(t, 0)));
}

export function findAll(db: DemoDB, q: string, o: FindOptions): FindItem[] {
  if (!findKey(q)) return [];
  const got = search(db, q, o);
  // 한글을 치는 중에는 받침이 잠깐 붙는다 — 그때마다 ‘없습니다’가 깜빡이지 않게
  // 앞만 맞은 것(3점대)뿐인데 여러 낱말이면 낱말마다도 본다 — ‘엑셀로 자료 넣기’가 ‘엑셀’만 맞은 화면으로 가지 않게
  if (got.length && (got[0].score < 3 || !/\S\s+\S/.test(q))) return got;
  if (got.length) return search(db, q, o, true);
  const half = typing(q);
  const near = half && findKey(half) ? search(db, half, { ...o, extra: undefined }) : [];
  // 붙여서는 아무것도 찾지 못했을 때만 낱말마다 맞춰 본다
  return near.length ? near : search(db, q, o, true);
}

type SiteRow = DemoDB["sites"][number];
const siteNames = (s: SiteRow) => [s.name, s.shortName, s.code].map((x) => findKey(x ?? ""));

/**
 * 현장(또는 거래처) 이름이 앞이나 뒤에 붙은 말을 나눈다 — ‘C현장 청구서’ ‘청구서 C현장’ ‘가상 A건설 청구서’ ‘판교청구서’.
 * 여러 현장에 걸리면 어느 현장인지 알 수 없다 — 셋까지만, ‘현장’처럼 모두에 걸리는 말은 빼고.
 */
function splitSite(db: DemoDB, parts: string[]): { sites: SiteRow[]; rest: string[] }[] {
  const out: { sites: SiteRow[]; rest: string[] }[] = [];
  const pick = (siteQ: string, rest: string[], start = false) => {
    if (siteQ.length < 2 || !rest.length) return;
    const has = (x: string) => (start ? x.startsWith(siteQ) : x.includes(siteQ));
    let sites = db.sites.filter((s) => siteNames(s).some(has));
    if (!sites.length) sites = db.sites.filter((s) => has(findKey(clientDocName(clientKey(s)))));
    if (!sites.length) sites = db.sites.filter((s) => has(findKey(s.region ?? "")));
    if (sites.length && sites.length <= 3 && (sites.length === 1 || sites.length < db.sites.length)) out.push({ sites, rest });
  };
  for (let i = parts.length - 1; i >= 1; i--) {
    pick(parts.slice(0, i).join(""), parts.slice(i));
    pick(parts.slice(-i).join(""), parts.slice(0, -i));
  }
  // 띄어 쓰지 않은 말은 이름의 첫머리로만, 긴 쪽부터 하나
  const one = parts.length === 1 ? parts[0] : "";
  for (let i = one.length - 2; i >= 2 && !out.length; i--) pick(one.slice(0, i), [one.slice(i)], true);
  return out;
}

/** 말끝에 붙는 것 — ‘엑셀로’ ‘돈을’ ‘숫자가’ */
const stem = (p: string) => {
  const s = p.replace(/(에서|으로|하기|해줘|을|를|이|가|은|는|에|로|의|도)$/, "");
  return s.length >= 2 ? s : p;
};
/** 어디에나 붙는 말 — 다른 말이 함께 있으면 맞춰 보지 않는다 */
const STOP = new Set(["현장", "방법", "하는", "하는법", "어디", "어떻게", "보기", "하기", "찾기", "해줘", "이번", "지난", "추가", "확인", "정리"]);
/** 낱말마다 맞춰 본다 — 붙여서는 찾지 못했을 때만. 가장 많이 맞은 것만 남긴다 */
function byWord<T>(parts: string[], list: T[], label: (t: T) => string, words: (t: T) => string[]): { x: T; miss: number }[] {
  const all = parts.filter((p) => p.length >= 2);
  const real = all.filter((p) => !STOP.has(p));
  const ps = (real.length ? real : all).map(stem);
  if (!ps.length) return [];
  const count = (ws: string[]) => ps.filter((p) => ws.some((w) => w.startsWith(p) || (w.length >= 2 && p.startsWith(w)) || (p.length >= 3 && w.includes(p)))).length;
  const hits = list.map((x) => ({ x, n: count([...labelWords(label(x)), ...words(x)]) }));
  const top = Math.max(0, ...hits.map((h) => h.n));
  // 맞은 수가 같으면 이름에 그 말이 든 것부터
  return top ? hits.filter((h) => h.n === top).map((h) => ({ x: h.x, miss: ps.length - h.n - 0.1 * count(labelWords(label(h.x))) })) : [];
}
const labelWords = (label: string) => label.split(/[\s·,()]+/).map(findKey).filter(Boolean);

function search(db: DemoDB, q: string, o: FindOptions, loose = false): FindItem[] {
  const k = findKey(q);
  const parts = q.trim().split(/\s+/).map(findKey).filter(Boolean);
  const out: FindItem[] = [];
  const tasks = o.hq ? FIND_TASKS.filter((t) => usable(t, o)) : [];
  const menu = (o.menu ?? []).filter((m) => o.can(m.href));
  const asMenu = (m: (typeof menu)[number], score: number): FindItem => ({ href: m.href, label: m.label, sub: m.desc, kind: "화면", score });
  const asSite = (s: SiteRow, score: number): FindItem => ({ href: `/sites/${s.id}`, label: s.name, sub: [s.code, s.workType].filter(Boolean).join(" · "), kind: "현장", score });

  const siteRate = (s: SiteRow): number | null => {
    const rates = [rate(k, s.name ?? ""), rate(k, s.shortName ?? ""), rate(k, s.code ?? ""), ...[s.region, s.workType, s.clientName].map((x) => (rate(k, x ?? "") === null ? null : 3))].filter((x): x is number => x !== null);
    return rates.length ? Math.min(...rates) : null;
  };
  const siteHits = db.sites.filter((s) => o.can(`/sites/${s.id}`)).flatMap((s) => {
    const r = siteRate(s);
    return r === null ? [] : [asSite(s, r)];
  });
  out.push(...siteHits);

  let named = 0;
  for (const m of menu) {
    const r = rate(k, m.label);
    if (r === null) continue;
    named++;
    out.push(asMenu(m, r));
  }
  for (const t of tasks) {
    const r = rate(k, t.label, wordsOf(t));
    if (r === null) continue;
    // ‘청구서C현장’처럼 앞만 맞은 것(3)은 현장 이름이 붙은 말일 수 있다
    if (r < 3) named++;
    out.push(asTask(t, r));
  }

  if (o.hq) {
    const seen = new Set<string>();
    const names = new Map<string, number>();
    const keys = db.sites.map(clientKey).filter((key) => key && !seen.has(key) && seen.add(key) && hasLedger(db, key));
    for (const key of keys) names.set(clientDocName(key), (names.get(clientDocName(key)) ?? 0) + 1);
    for (const key of keys) {
      const r = rate(k, clientDocName(key));
      const href = `/finance/statement?client=${encodeURIComponent(key)}`;
      // 뒤에 붙인 구분(· 원청)만 다른 두 거래처는 적힌 그대로 보여 준다
      const label = (names.get(clientDocName(key)) ?? 0) > 1 ? key : clientDocName(key);
      if (r !== null && o.can(href)) out.push({ href, label, sub: `거래처 내역서 · 현장 ${db.sites.filter((x) => clientKey(x) === key).length}곳`, kind: "거래처", score: r });
    }
    for (const c of db.changeOrders) {
      const r = rate(k, c.title ?? "");
      const href = `/sites/${c.siteId}?tab=contract`;
      if (r !== null && o.can(href)) out.push({ href, label: c.title, sub: db.sites.find((s) => s.id === c.siteId)?.shortName ?? "", kind: "변경공사", score: r });
    }
    // ‘C현장 청구서’처럼 현장과 할 일을 함께 적으면 그 현장의 것으로 바로. 그 현장 것이 없는 일은 화면과 현장을 함께 보여 준다
    let split = 0;
    if (!named)
      for (const { sites, rest } of splitSite(db, parts)) {
        const word = rest.join("");
        let hits = tasks.flatMap((t) => {
          const r = rate(word, t.label, wordsOf(t));
          return r === null ? [] : [{ t, r }];
        });
        if (!hits.length && loose) hits = byWord(rest, tasks, (t) => t.label, wordsOf).map((h) => ({ t: h.x, r: 4 + h.miss }));
        if (!hits.length) continue;
        split++;
        for (const { t, r } of hits) {
          for (const s of t.site ? sites : []) {
            const href = t.site!(db, s.id);
            if (href && o.can(href)) out.push(asTask(t, r - 1, href, s.shortName ?? s.name));
          }
          // 여러 현장에 걸렸거나 그 현장의 것이 없으면 전체 화면도 함께
          if (sites.length > 1 || !t.site?.(db, sites[0].id)) out.push(asTask(t, r));
        }
        for (const s of sites) if (o.can(`/sites/${s.id}`)) out.push(asSite(s, 3.8));
      }
    // 붙여서도, 현장으로 나눠서도 찾지 못했으면 낱말마다
    if (loose && !split && !named)
      for (const { x, miss } of byWord(parts, [...tasks.map((t) => ({ t, m: null })), ...menu.map((m) => ({ t: null, m }))] as ({ t: Task; m: null } | { t: null; m: (typeof menu)[number] })[], (c) => (c.t ?? c.m!).label, (c) => (c.t ? wordsOf(c.t) : [])))
        // 적은 말이 모두 맞았으면 앞만 맞은 것보다 먼저
        out.push(x.t ? asTask(x.t, (miss <= 0 ? 2.9 : 4) + miss) : asMenu(x.m, 4.5 + miss));
  }
  out.push(...(o.extra ?? []));

  const best = new Map<string, FindItem>();
  for (const x of out) {
    // 조치는 모두 한 화면으로 간다 — 이름이 같아도 현장이 다르면 다른 것
    const id = `${x.kind}|${x.href}|${x.label}${x.kind === "화면" ? "" : `|${x.sub}`}`;
    const old = best.get(id);
    if (!old || x.score < old.score) best.set(id, x);
  }
  // 메뉴와 할 일이 같은 화면이면 더 잘 맞는 쪽 하나만
  const isMenu = (x: FindItem) => menu.some((m) => m.href === x.href && m.label === x.label);
  const all = [...best.values()];
  const kept = all.filter((x) => x.kind !== "화면" || !all.some((y) => y !== x && y.kind === "화면" && y.href === x.href && isMenu(x) !== isMenu(y) && (isMenu(x) ? y.score <= x.score : y.score < x.score)));
  // 현장만 걸렸으면 더 많이, 그래도 넘치면 모두 있는 곳을 알려 준다 — 잘린 줄 모르고 ‘없다’고 여기지 않게
  const onlySites = kept.every((x) => x.kind === "현장");
  const cap = { ...PER_KIND, 현장: onlySites ? FIND_MAX - 1 : PER_KIND["현장"] };
  const nSites = kept.filter((x) => x.kind === "현장").length;
  const used: Partial<Record<FindKind, number>> = {};
  const list = kept
    .sort((a, b) => a.score - b.score || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
    .filter((x) => (used[x.kind] = (used[x.kind] ?? 0) + 1) <= cap[x.kind]);
  if (nSites > cap["현장"] && o.can("/sites")) return [...list.slice(0, FIND_MAX - 1), { href: "/sites", label: `맞는 현장이 ${nSites}곳입니다 — 전체 목록 보기`, sub: "이름을 더 적으면 좁혀집니다", kind: "현장", score: 9 }];
  return list.slice(0, FIND_MAX);
}
