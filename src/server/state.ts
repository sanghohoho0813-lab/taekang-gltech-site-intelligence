/**
 * 회사 데이터 ↔ DB.
 * - loadState: records·회사·사용자 표를 읽어 화면·계산이 쓰는 DemoDB 모양으로 조립
 * - persistState: 명령 실행 전(prev)·후(next)를 비교해 바뀐 엔터티만 upsert/delete
 *   (activityLogs는 추가만 — 감사 이력은 지우지 않는다)
 * - 사진: data URL은 photo_blobs에 원본 저장, 엔터티에는 /api/photos/{id} 주소만 남김
 *   (변경공사 증빙 파일(coEvidence · D-88)도 같은 방식 — PDF도 받는다)
 */
import type { DemoDB, DemoUser, RiskThresholds } from "@/lib/domain/types";
import { DEFAULT_SETTINGS } from "@/lib/domain/types";
import { createHash } from "node:crypto";
import type { Tx } from "./sql";
import { CommandError, IDEMPOTENCY_KEEP } from "@/lib/data/commands";

type Item = Record<string, unknown>;
type KeyFn = (x: Item) => string;

const byId: KeyFn = (x) => String(x.id);
const bySiteCat: KeyFn = (x) => `${x.siteId}:${x.category}`;

/** DemoDB 배열 컬렉션 → 키 함수 */
export const COLLECTIONS = {
  sites: byId,
  contracts: (x: Item) => String(x.siteId),
  budgets: bySiteCat,
  forecasts: bySiteCat,
  // 잔여예상 재추정 이력 (D-79) — 빠뜨리면 30초 메모리에만 있다가 사라진다 (대표 점검 B-1)
  forecastChanges: byId,
  // 월 마감 기록 (D-82)
  monthCloses: byId,
  // 예상이익 조정 기록 (D-85) — 빠뜨리면 30초 뒤 사라져 ‘이익을 바꾼 일’ 합이 다시 어긋난다
  profitAdjustments: byId,
  costEntries: byId,
  reports: byId,
  photos: byId,
  changeOrders: byId,
  // 변경공사 증빙 파일 (D-88) — 원본은 사진처럼 photo_blobs에
  coEvidence: byId,
  billings: byId,
  payments: byId,
  // 유보금·공제 · 취소한 기성·입금 (D-89) — 빠뜨리면 30초 뒤 사라진다
  receivableAdjustments: byId,
  voidedMoney: byId,
  partnerRequests: byId,
  actions: byId,
  proofEvents: (x: Item) => String(x.proof_event_id),
  activityLogs: byId,
  attendance: byId,
  consents: (x: Item) => String(x.userId),
  deviceChecks: (x: Item) => String(x.userId),
  feedback: byId,
  kiosks: byId,
  crewChecks: byId,
  attendanceRequests: byId,
  workOrders: byId,
  importBatches: byId,
  laborStatements: byId,
  materialMoves: byId,
  shares: byId,
  intakes: byId,
} satisfies Record<string, KeyFn>;
export type CollectionName = keyof typeof COLLECTIONS;
const NAMES = Object.keys(COLLECTIONS) as CollectionName[];

/** 최신 항목이 배열 앞에 오는 컬렉션 (명령이 unshift) */
const NEWEST_FIRST = new Set<CollectionName>(["reports", "proofEvents", "activityLogs", "actions", "partnerRequests", "importBatches", "shares", "intakes", "forecastChanges", "monthCloses", "laborStatements"]);
/** 지우지 않는 컬렉션 */
const APPEND_ONLY = new Set<CollectionName>(["activityLogs"]);
const LOG_LIMIT = 300;

function siteIdOf(name: CollectionName, x: Item): string | null {
  if (name === "sites") return String(x.id);
  const v = x.siteId ?? x.site_id;
  return typeof v === "string" ? v : null;
}

export interface MemberRow {
  id: string;
  company_id: string;
  email: string;
  name: string;
  title: string;
  role: DemoUser["role"];
  site_ids: string[];
  partner_site_ids: string[];
  active: boolean;
  must_change_password: boolean;
}

export function memberToUser(m: MemberRow): DemoUser {
  return {
    id: m.id,
    role: m.role,
    name: m.name,
    title: m.title,
    ...(m.role === "partner" ? { partnerSiteIds: m.partner_site_ids ?? [] } : {}),
    ...(m.role === "field" && (m.site_ids ?? []).length ? { siteIds: m.site_ids } : {}),
    ...(m.active ? {} : { inactive: true }),
  };
}

export async function loadState(tx: Tx, companyId: string): Promise<DemoDB> {
  const [company] = await tx.query<{ id: string; name: string; info: Record<string, string>; rev: string | number; updated_at: string | Date }>(
    `select id, name, info, rev, updated_at from companies where id = $1`,
    [companyId],
  );
  if (!company) throw new Error(`회사를 찾을 수 없습니다: ${companyId}`);
  const [st] = await tx.query<{
    seeded_at: string;
    baseline: DemoDB["baseline"];
    thresholds: RiskThresholds;
    settings: DemoDB["settings"];
    signal_states: DemoDB["signalStates"];
    idempotency_keys: string[];
  }>(`select seeded_at, baseline, thresholds, settings, signal_states, idempotency_keys from company_state where company_id = $1`, [companyId]);
  const members = await tx.query<MemberRow>(
    // 가입 신청(승인 대기·승인 안 함)은 아직 회사 사람이 아니라 화면 데이터에 넣지 않는다 (D-90)
    `select id, company_id, email, name, title, role, site_ids, partner_site_ids, active, must_change_password from members where company_id = $1 and (signup_status is null or signup_status = 'approved') order by created_at`,
    [companyId],
  );
  const rows = await tx.query<{ collection: CollectionName; data: Item }>(
    `select collection, data from (
       select collection, data, seq, row_number() over (partition by collection order by seq desc) as rn
       from records where company_id = $1 and collection = any($2::text[])
     ) r where collection <> 'activityLogs' or rn <= ${LOG_LIMIT}
     order by collection, seq`,
    // 화면·명령이 쓰는 컬렉션만 (알림 구독 등 서버 전용 기록은 읽지 않음)
    [companyId, NAMES],
  );
  const db = {
    version: 1,
    rev: Number(company.rev),
    seededAt: st?.seeded_at ?? new Date().toISOString(),
    updatedAt: new Date(company.updated_at).toISOString(),
    company: { name: company.name, product: company.info?.product ?? "TAEKANG SITE INTELLIGENCE", tagline: company.info?.tagline ?? "" },
    users: members.map(memberToUser),
    baseline: st?.baseline ?? {},
    thresholds: st?.thresholds,
    settings: { ...DEFAULT_SETTINGS, ...(st?.settings ?? {}) },
    signalStates: st?.signal_states ?? {},
    idempotencyKeys: st?.idempotency_keys ?? [],
  } as unknown as DemoDB;
  const bag = db as unknown as Record<CollectionName, Item[]>;
  for (const n of NAMES) bag[n] = [];
  for (const r of rows) bag[r.collection]?.push(r.data);
  for (const n of NEWEST_FIRST) bag[n].reverse();
  return db;
}

/**
 * 빈 회사에 전체 자료를 한 번에 넣는다 (백업 복원 · D-86). persistState(prev=null)와 같은 결과지만 여러 줄을 한 문장으로 —
 * 1년치(수만 건)를 한 건씩 넣으면 서버 시간 한도(60초)를 넘는다. 사진은 저장된 주소(/api/photos/…)만 받는다(원본은 따로).
 * 회사 줄(companies)은 먼저 만들어 두어야 한다.
 */
export async function bulkInsertState(tx: Tx, companyId: string, state: DemoDB): Promise<number> {
  const N = state as unknown as Record<CollectionName, Item[] | undefined>;
  let batch: string[] = [];
  let size = 0;
  let written = 0;
  const flush = async () => {
    if (!batch.length) return;
    await tx.query(
      `insert into records (company_id, collection, id, site_id, data, updated_at)
       select $1, x->>'c', x->>'i', x->>'s', x->'d', now() from jsonb_array_elements($2::jsonb) with ordinality as t(x, n) order by n`,
      [companyId, `[${batch.join(",")}]`],
    );
    written += batch.length;
    batch = [];
    size = 0;
  };
  for (const name of NAMES) {
    const items = N[name] ?? [];
    const keyOf = COLLECTIONS[name];
    // 최신이 앞에 오는 컬렉션은 오래된 것부터 넣어 seq 순서를 persistState와 같게
    const ordered = NEWEST_FIRST.has(name) ? [...items].reverse() : items;
    for (const item of ordered) {
      if (BLOB_COLLECTIONS.has(name) && !(typeof item.dataUrl === "string" && /^\/api\/photos\/[\w%-]+$/.test(item.dataUrl))) {
        throw new CommandError("백업 파일의 사진 기록 형식이 올바르지 않습니다.", "VALIDATION");
      }
      const row = JSON.stringify({ c: name, i: keyOf(item), s: siteIdOf(name, item), d: item });
      batch.push(row);
      size += row.length;
      if (size > 1_000_000 || batch.length >= 2000) await flush();
    }
  }
  await flush();
  await tx.query(
    `insert into company_state (company_id, seeded_at, baseline, thresholds, settings, signal_states, idempotency_keys)
     values ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, '[]'::jsonb)`,
    [companyId, state.seededAt, JSON.stringify(state.baseline ?? {}), JSON.stringify(state.thresholds), JSON.stringify(state.settings ?? DEFAULT_SETTINGS), JSON.stringify(state.signalStates ?? {})],
  );
  return written;
}

/** 원본 파일을 photo_blobs에 두는 컬렉션 — 사진 · 변경공사 증빙 (D-88) */
export const BLOB_COLLECTIONS: ReadonlySet<CollectionName> = new Set<CollectionName>(["photos", "coEvidence"]);

/** data:image/...;base64 (증빙은 data:application/pdf도) → photo_blobs, 엔터티에는 주소만 */
async function extractPhoto(tx: Tx, companyId: string, item: Item, key: "dataUrl", allowPdf = false): Promise<void> {
  const v = item[key];
  // 이미 저장된 사진(주소)은 그대로, 그 밖의 값(다른 주소·스크립트)은 받지 않는다 (D-41)
  if (typeof v === "string" && /^\/api\/photos\/[\w%-]+$/.test(v)) return;
  if (typeof v !== "string" || !v.startsWith("data:")) throw new CommandError("사진 형식을 읽을 수 없습니다.", "VALIDATION");
  const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(v);
  if (!m) throw new CommandError("사진 형식을 읽을 수 없습니다.", "VALIDATION");
  const mime = m[1];
  const pdf = allowPdf && mime === "application/pdf";
  if (!pdf && !/^image\/(jpeg|png|webp)$/.test(mime)) throw new CommandError(allowPdf ? "사진(JPEG·PNG·WEBP)이나 PDF만 저장할 수 있습니다." : "JPEG·PNG·WEBP 사진만 저장할 수 있습니다.", "VALIDATION");
  const bytes = Buffer.from(m[2], "base64");
  if (pdf ? bytes.length > 3_000_000 : bytes.length > 2_500_000) throw new CommandError(pdf ? "PDF 1개가 너무 큽니다 (3MB 이하)." : "사진 1장이 너무 큽니다 (2.5MB 이하).", "VALIDATION");
  // 앞 바이트가 정말 PDF인지 (PDF라 적고 다른 파일을 두지 못하게)
  if (pdf && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new CommandError("PDF 파일이 아닙니다.", "VALIDATION");
  const id = String(item.id);
  await tx.query(
    `insert into photo_blobs (id, company_id, site_id, mime, data) values ($1, $2, $3, $4, $5)
     on conflict (id) do nothing`,
    [id, companyId, (item.siteId as string) ?? null, mime, bytes],
  );
  item[key] = `/api/photos/${encodeURIComponent(id)}`;
  // 원본 지문 — 백업으로 옮긴 뒤 사진 백업을 올릴 때 같은 사진인지 확인한다 (D-86)
  item.sha256 = createHash("sha256").update(bytes).digest("hex");
}

/** 저장할 때 만든 JSON을 기억 — 다음 명령에서 이 상태가 ‘이전’이 되면 다시 만들지 않는다 (D-50) */
const JSON_MEMO = new WeakMap<object, string>();
const jsonOf = (x: Item) => JSON_MEMO.get(x) ?? JSON.stringify(x);

/** prev → next 차이만 저장. next를 직접 고친다(사진 주소 치환). 무엇이든 바뀌었으면 rev를 반드시 올린다 (메모리 재사용의 전제 · D-50) */
export async function persistState(tx: Tx, companyId: string, prev: DemoDB | null, next: DemoDB): Promise<{ written: number; deleted: number }> {
  let written = 0;
  let deleted = 0;
  const P = (prev ?? {}) as unknown as Record<CollectionName, Item[] | undefined>;
  const N = next as unknown as Record<CollectionName, Item[]>;
  for (const name of NAMES) {
    const keyOf = COLLECTIONS[name];
    const before = new Map((P[name] ?? []).map((x) => [keyOf(x), jsonOf(x)]));
    const after = N[name] ?? [];
    const seen = new Set<string>();
    // 새로 추가된 항목은 배열 순서대로 seq가 붙도록 (최신이 앞에 오는 컬렉션은 뒤에서부터)
    const ordered = NEWEST_FIRST.has(name) ? [...after].reverse() : after;
    for (const item of ordered) {
      const key = keyOf(item);
      seen.add(key);
      if (BLOB_COLLECTIONS.has(name)) await extractPhoto(tx, companyId, item, "dataUrl", name === "coEvidence");
      const json = JSON.stringify(item);
      JSON_MEMO.set(item, json);
      if (before.get(key) === json) continue;
      if (APPEND_ONLY.has(name) && before.has(key)) continue;
      await tx.query(
        `insert into records (company_id, collection, id, site_id, data, updated_at)
         values ($1, $2, $3, $4, $5::jsonb, now())
         on conflict (company_id, collection, id) do update set data = excluded.data, site_id = excluded.site_id, updated_at = now()`,
        [companyId, name, key, siteIdOf(name, item), json],
      );
      written++;
    }
    if (APPEND_ONLY.has(name)) continue;
    for (const key of before.keys()) {
      if (seen.has(key)) continue;
      await tx.query(`delete from records where company_id = $1 and collection = $2 and id = $3`, [companyId, name, key]);
      // 사진 기록을 지우면 원본도 지운다 (버린 접수의 사진이 저장소에 남지 않게 · D-74 점검 10차) — 지운 증빙 파일도 (D-88)
      if (BLOB_COLLECTIONS.has(name)) await tx.query(`delete from photo_blobs where company_id = $1 and id = $2`, [companyId, key]);
      deleted++;
    }
  }

  const prevState = prev
    ? JSON.stringify([prev.baseline, prev.thresholds, prev.settings, prev.signalStates, prev.idempotencyKeys, prev.seededAt])
    : "";
  const nextState = JSON.stringify([next.baseline, next.thresholds, next.settings, next.signalStates, next.idempotencyKeys, next.seededAt]);
  const stateChanged = prevState !== nextState;
  const companyChanged = !!prev && JSON.stringify(prev.company) !== JSON.stringify(next.company);
  // 바뀐 것이 있는데 명령이 rev를 올리지 않았으면 여기서 올린다 — 다른 서버가 기억한 데이터를 믿지 않게
  if ((written || deleted || stateChanged || companyChanged) && prev && next.rev <= prev.rev) next.rev = prev.rev + 1;
  if (stateChanged) {
    await tx.query(
      `insert into company_state (company_id, seeded_at, baseline, thresholds, settings, signal_states, idempotency_keys)
       values ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb)
       on conflict (company_id) do update set seeded_at = excluded.seeded_at, baseline = excluded.baseline, thresholds = excluded.thresholds,
         settings = excluded.settings, signal_states = excluded.signal_states, idempotency_keys = excluded.idempotency_keys`,
      [
        companyId,
        next.seededAt,
        JSON.stringify(next.baseline ?? {}),
        JSON.stringify(next.thresholds),
        JSON.stringify(next.settings ?? DEFAULT_SETTINGS),
        JSON.stringify(next.signalStates ?? {}),
        JSON.stringify((next.idempotencyKeys ?? []).slice(-IDEMPOTENCY_KEEP)),
      ],
    );
  }
  await tx.query(`update companies set rev = $2, name = $3, info = $4::jsonb, updated_at = now() where id = $1`, [
    companyId,
    next.rev,
    next.company.name,
    JSON.stringify({ product: next.company.product, tagline: next.company.tagline }),
  ]);
  return { written, deleted };
}
