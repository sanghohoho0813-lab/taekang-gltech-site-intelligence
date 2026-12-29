/**
 * 저장 공간 재기 (D-121). DB 전체 크기는 Supabase가 요금제 한도를 셀 때 쓰는 것과 같은 함수(pg_database_size)로,
 * 사진은 이 회사 것만 센다. 화면을 열 때마다 재지 않고 10분 동안 기억한다.
 */
import type { DemoDB } from "@/lib/domain/types";
import { todayIso } from "@/lib/domain/format";
import { getDb } from "./sql";

const KEEP_MS = 10 * 60_000;
const kept = new Map<string, { at: number; use: DemoDB["storage"] }>();

export async function storageUse(companyId: string, now = Date.now()): Promise<DemoDB["storage"]> {
  const old = kept.get(companyId);
  if (old && now - old.at < KEEP_MS) return old.use;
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
  const use = { total: Number(size.n), photos: Number(p.bytes), count: Number(p.n), recent: Number(p.recent), since };
  kept.set(companyId, { at: now, use });
  return use;
}
