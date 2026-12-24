/** D-104: 본사 왼쪽 메뉴 — 자주 쓰는 메뉴 + 접는 묶음. 보이는 순서만 바꾸고 접근 권한은 그대로 */
import { describe, expect, it } from "vitest";
import { GROUPS, NAV, canAccess, menuGroupLabel, menuLayout, navFor } from "@/lib/nav";
import type { RoleId } from "@/lib/domain/types";

const flat = (l: ReturnType<typeof menuLayout>) => [...l.before.flatMap((g) => g.items), ...l.pinned, ...l.after.flatMap((g) => g.items)].map((i) => i.href);

describe("D-104 왼쪽 메뉴 배치", () => {
  it("본사: 맨 위 고객 화면 → 자주 쓰는 9개 → 접는 묶음(현장 기록·분석·성과·관리·문서)", () => {
    for (const role of ["ceo", "manager"] as RoleId[]) {
      const l = menuLayout(role, navFor(role));
      expect(l.before.map((g) => g.id)).toEqual(["portal"]);
      expect(l.before.every((g) => !g.fold)).toBe(true);
      expect(l.pinned.map((i) => i.href)).toEqual(["/dashboard", "/sites", "/orders", "/payroll", "/defects", "/finance", "/report", "/close", "/insights"]);
      // 정산·고객 묶음은 모두 자주 쓰는 메뉴라 접는 묶음에 남지 않는다
      expect(l.after.map((g) => g.id)).toEqual(["ops", "ax", "admin"]);
      expect(l.after.every((g) => g.fold)).toBe(true);
      // 메뉴에 있던 화면은 하나도 빠지거나 두 번 나오지 않는다
      const all = flat(l);
      expect(new Set(all).size).toBe(all.length);
      expect([...all].sort()).toEqual(navFor(role).map((i) => i.href).sort());
    }
  });

  it("현장 직원: 메뉴가 짧아 예전처럼 묶음별로 모두 펼쳐 보인다", () => {
    const l = menuLayout("field", navFor("field"));
    expect(l.pinned).toEqual([]);
    expect(l.after).toEqual([]);
    expect(l.before.every((g) => !g.fold)).toBe(true);
    expect(flat(l).sort()).toEqual(navFor("field").map((i) => i.href).sort());
  });

  it("묶음 이름은 쉬운 말 — ‘AX·성과’ 같은 말이 없다", () => {
    expect(GROUPS.map((g) => g.label)).toEqual(["고객 화면", "현장 기록", "정산·고객", "분석·성과", "관리·문서"]);
    expect(GROUPS.some((g) => /AX/.test(g.label))).toBe(false);
  });

  it("화면 제목 위 묶음 이름: 자주 쓰는 메뉴는 없음, 접힌 묶음 화면은 묶음 이름", () => {
    const item = (href: string) => NAV.find((n) => n.href === href);
    expect(menuGroupLabel("ceo", item("/dashboard"))).toBeUndefined();
    expect(menuGroupLabel("manager", item("/payroll"))).toBeUndefined();
    expect(menuGroupLabel("ceo", item("/daily"))).toBe("현장 기록");
    expect(menuGroupLabel("ceo", item("/audit"))).toBe("관리·문서");
    expect(menuGroupLabel("ceo", item("/usage"))).toBe("분석·성과");
    expect(menuGroupLabel("field", item("/sites"))).toBe("현장 기록");
    expect(menuGroupLabel("ceo", undefined)).toBeUndefined();
  });

  it("접근 권한은 그대로 — 현장 직원·발주처는 여전히 손익 화면을 못 본다", () => {
    expect(canAccess("field", "/finance")).toBe(false);
    expect(canAccess("partner", "/dashboard")).toBe(false);
    expect(canAccess("manager", "/payroll")).toBe(true);
    expect(canAccess("ceo", "/audit")).toBe(true);
  });
});
