/**
 * 저장 공간 재기 (D-121). DB 전체 크기는 Supabase가 요금제 한도를 셀 때 쓰는 것과 같은 함수(pg_database_size)로,
 * 사진은 이 회사 것만 센다. 화면을 열 때마다 재지 않고 10분 동안 기억한다.
 */
import type { DemoDB } from "@/lib/domain/types";
import { todayIso } from "@/lib/domain/format";
import { getDb } from "./sql";

type Use = DemoDB["storage"];
const KEEP_MS = 10 * 60_000;
/** 재지 못했으면 1분 뒤에 다시 (화면을 열 때마다 되풀이하지 않게) */
const RETRY_MS = 60_000;
/** 저장은 이미 끝났는데 크기를 재느라 답이 늦지 않게 — 이만큼만 기다리고, 늦으면 먼저 잰 값을 쓴다 (D-124) */
const WAIT_MS = 1_500;
const kept = new Map<string, { until: number; use: Use }>();
const running = new Map<string, Promise<Use>>();

export async function storageUse(companyId: string, now = Date.now(), measure: typeof measureUse = measureUse): Promise<Use> {
  const old = kept.get(companyId);
  if (old && now < old.until) return old.use;
  let job = running.get(companyId);
  if (!job) {
    job = measure(companyId, now)
      .then((use) => (kept.set(companyId, { until: now + KEEP_MS, use }), use))
      .catch((e) => {
        console.error("[storage]", e);
        kept.set(companyId, { until: now + RETRY_MS, use: old?.use });
        return old?.use;
      })
      .finally(() => running.delete(companyId));
    running.set(companyId, job);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Use>((done) => {
    timer = setTimeout(() => {
      // 1분 동안은 다시 기다리지 않는다. 늦게라도 끝나면 그 값으로 바뀐다
      kept.set(companyId, { until: now + RETRY_MS, use: old?.use });
      running.delete(companyId);
      done(old?.use);
    }, WAIT_MS);
  });
  return Promise.race([job, late]).finally(() => clearTimeout(timer));
}

async function measureUse(companyId: string, now: number): Promise<Use> {
  const db = await getDb();
  const [size] = await db.query<{ n: string | number }>(`select pg_database_size(current_database()) as n`);
  // 쌓인 날은 사진 기록의 날짜로 — 백업에서 사진을 되돌린 날에 한꺼번에 쌓인 것으로 세지 않게
  const [p] = await db.query<{ n: number; bytes: string | number; recent: string | number; since: string | null }>(
    `select count(*)::int as n, coalesce(sum(x.size), 0) as bytes, coalesce(sum(x.size) filter (where x.at > $2), 0) as recent, min(x.at) as since
       from (select octet_length(b.data) as size, coalesce(r.data->>'createdAt', to_char(b.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) as at
               from photo_blobs b left join records r on r.company_id = b.company_id and r.id = b.id and r.collection in ('photos', 'coEvidence')
              where b.company_id = $1) x`,
    [companyId, new Date(now - 90 * 86_400_000).toISOString()],
  );
  const since = p.since && Number.isFinite(Date.parse(p.since)) ? todayIso(new Date(p.since)) : null;
  return { total: Number(size.n), photos: Number(p.bytes), count: Number(p.n), recent: Number(p.recent), since };
}
