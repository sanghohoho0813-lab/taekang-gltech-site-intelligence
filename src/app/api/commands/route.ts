import type { NextRequest } from "next/server";
import { executeCommand, viewerKey } from "@/server/service";
import { ME_HEADER } from "@/lib/data/sync";
import { RULES, limited } from "@/server/rateLimit";
import { crossSite, errorResponse, json, notLive, readJson, requireMember, stateJson } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 서버 함수 시간 한도 (Vercel 기본 10초보다 넉넉히 · 명령: 아침 출근 몰림 때 회사 잠금을 기다릴 수 있다 · D-50) */
export const maxDuration = 30;

/** { name, args } → 서버에서 권한 검사 후 실행·저장, 새 데이터와 결과 반환 */
export async function POST(req: NextRequest) {
  const blocked = notLive() ?? crossSite(req);
  if (blocked) return blocked;
  try {
    const m = await requireMember(req);
    if (m instanceof Response) return m;
    // 화면을 연 사람과 지금 로그인한 사람이 다르면 저장하지 않는다 — 앞사람이 적은 것이 뒷사람 이름으로 남지 않게 (D-124)
    const me = req.headers.get(ME_HEADER);
    if (me && me !== m.id) return json({ error: "이 기기에서 다른 사람이 로그인했습니다. 화면을 새로 엽니다.", code: "SWITCHED" }, 409);
    const slow = limited(RULES.commands, m.id);
    if (slow) return slow;
    const body = (await readJson(req)) as { name?: unknown; args?: unknown };
    const { result, rev, db } = await executeCommand(m, body.name, body.args);
    return stateJson(req, db, { result, rev, who: viewerKey(m) });
  } catch (e) {
    return errorResponse(e);
  }
}
