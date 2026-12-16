import type { NextRequest } from "next/server";
import { canSeeMoney } from "@/server/authz";
import { findGuideVideo } from "@/server/guideVideo";
import { RULES, limited } from "@/server/rateLimit";
import { errorResponse, json, notLive, requireMember } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 안내 영상 주소 (D-102) — 로그인한 대표·본사 관리자만. 현장 직원·발주처는 403.
 * ?refresh=1: 영상을 막 올린 뒤 새로 찾기 (15초에 한 번까지).
 */
export async function GET(req: NextRequest) {
  const blocked = notLive();
  if (blocked) return blocked;
  try {
    const m = await requireMember(req);
    if (m instanceof Response) return m;
    if (!canSeeMoney(m)) return json({ error: "대표·본사 관리자만 볼 수 있습니다.", code: "FORBIDDEN" }, 403);
    const slow = limited(RULES.members, m.id);
    if (slow) return slow;
    return json(await findGuideVideo({ refresh: req.nextUrl.searchParams.get("refresh") === "1" }));
  } catch (e) {
    return errorResponse(e);
  }
}
