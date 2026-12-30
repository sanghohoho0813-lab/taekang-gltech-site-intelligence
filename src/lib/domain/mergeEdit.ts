import type { CostCategory, DemoDB, Site, SiteStatus } from "./types";
import { COST_CATEGORIES } from "./labels";

/**
 * 두 사람이 같은 것을 동시에 고칠 때 (D-131)
 *
 * 수정 창은 저장할 때 모든 칸을 함께 보낸다. 창을 열어 둔 사이 다른 사람이 바꾼 칸이 옛 값으로 말없이 되돌아가던 문제 —
 * 창을 연 때의 값(seen)을 함께 보내, 칸마다 이렇게 정한다.
 *   · 내가 손대지 않은 칸 → 지금 값을 지킨다 (kept)
 *   · 나만 고친 칸 → 내 값
 *   · 둘 다 다르게 고친 칸 → 저장하지 않고 지금 값을 알려 준다 (clashes). 그 안내를 보고 다시 저장하면(confirmed) 내 값
 * seen이 없으면(예전 화면) 지금까지처럼 보낸 값을 그대로 쓴다.
 */
export class EditMerge {
  readonly clashes: Record<string, string> = {};
  /** 다른 사람이 바꿔서 그대로 지킨 칸 */
  readonly kept: string[] = [];
  private readonly confirmed: Record<string, unknown>;

  constructor(confirmed?: unknown) {
    this.confirmed = confirmed && typeof confirmed === "object" ? (confirmed as Record<string, unknown>) : {};
  }

  pick<T>(key: string, mine: T, seen: unknown, now: T, show: (v: T) => string): T {
    if (seen === undefined || now === seen) return mine;
    if (mine === seen) {
      this.kept.push(key);
      return now;
    }
    if (mine === now) return mine;
    this.stale(key, show(now));
    return mine;
  }

  /** 값을 합칠 수 없을 때 — 바뀐 것을 보여 주고 한 번 더 누르게 한다 */
  stale(key: string, now: string): void {
    const text = `창을 연 뒤 다른 사람이 바꿨습니다 — 지금은 ${now}. 다시 저장하면 여기 적힌 값으로 바뀝니다.`;
    if (this.confirmed[key] !== text) this.clashes[key] = text;
  }

  get clashed(): boolean {
    return Object.keys(this.clashes).length > 0;
  }
}

export const CLASH_MESSAGE = "창을 연 뒤 다른 사람이 같은 칸을 바꿨습니다. 표시된 칸을 확인하고 다시 저장해 주세요.";
export const KEPT_MESSAGE = "그 사이 다른 사람이 바꾼 칸은 그 값으로 두었습니다";

export interface SiteSeen {
  name: string;
  shortName: string;
  workType: string;
  region: string;
  clientName: string;
  status: SiteStatus;
  startDate: string;
  endDate: string;
  managerUserId: string;
  fieldUserId: string;
  contractAmount: number;
  signedDate: string;
  budgets: Record<CostCategory, number>;
  stages: { id: string; name: string; startDate: string; endDate: string }[];
}

/** 현장 수정 창을 열 때의 값 — 화면과 서버가 같은 모양을 쓴다 */
export function siteSeen(db: DemoDB, site: Site): SiteSeen {
  const contract = db.contracts.find((c) => c.siteId === site.id);
  return {
    name: site.name,
    shortName: site.shortName,
    workType: site.workType,
    region: site.region,
    clientName: site.clientName,
    status: site.status,
    startDate: site.startDate,
    endDate: site.endDate,
    managerUserId: site.managerUserId,
    fieldUserId: site.fieldUserId,
    contractAmount: contract?.contractAmount ?? 0,
    signedDate: contract?.signedDate ?? "",
    budgets: Object.fromEntries(COST_CATEGORIES.map((c) => [c, db.budgets.find((b) => b.siteId === site.id && b.category === c)?.amount ?? 0])) as Record<CostCategory, number>,
    stages: site.stages.map(({ id, name, startDate, endDate }) => ({ id, name, startDate, endDate })),
  };
}
