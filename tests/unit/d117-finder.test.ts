/** D-117: 찾기 — 하려는 일을 적으면 그 화면으로 · 역할과 모드에 맞는 것만 · 적힌 주소가 모두 있는 화면 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSeed } from "@/lib/data/seed";
import { FIND_FIRST, FIND_MAX, FIND_TASKS, choOf, findAll, findFirst, type FindOptions } from "@/lib/domain/finder";
import { NAV, canAccess, navFor } from "@/lib/nav";
import type { RoleId } from "@/lib/domain/types";

const pathOf = (h: string) => h.split(/[?#]/)[0];
const as = (role: RoleId, mode: "live" | "demo" = "demo"): FindOptions => ({
  hq: role === "ceo" || role === "manager",
  ceo: role === "ceo",
  mode,
  // 시험은 DEMO로 돌아 LIVE 전용 메뉴(/admin)는 canAccess가 막는다 — 주소 모양은 아래에서 따로 본다
  can: (h) => mode === "live" || canAccess(role, pathOf(h)),
  menu: mode === "live" ? NAV.filter((n) => n.only !== "demo" && n.roles.includes(role)) : navFor(role),
});
const db = createSeed(new Date("2026-11-04T01:00:00Z"));
const find = (q: string, o = as("ceo")) => findAll(db, q, o);

describe("찾기", () => {
  it("하려는 일을 적으면 그 화면이 맨 위에 온다 — 띄어쓰기·첫소리·풀어 쓴 한글·끝에 붙는 말도", () => {
    const first = (q: string) => find(q)[0]?.label;
    expect(first("청구서")).toBe("기성 청구서 만들기");
    expect(first("거래처 내역서")).toBe("거래처 내역서 만들기");
    expect(first("거래처내역서")).toBe("거래처 내역서 만들기");
    expect(first("백업")).toBe("전체 자료 백업 받기");
    expect(first("백업하기")).toBe("전체 자료 백업 받기");
    expect(first("미수금")).toBe("받을 돈 챙기기");
    expect(first("세무사")).toBe("노무비 명세서 올리기");
    expect(first("유보금")).toBe("유보금 · 공제 보기");
    expect(find("청구서".normalize("NFD"))[0].label).toBe("기성 청구서 만들기");
    expect(find("ㅊㄱㅅ").map((x) => x.label)).toContain("기성 청구서 만들기");
    expect(choOf("사진대장")).toBe("ㅅㅈㄷㅈ");
    // 치는 중에도 끊기지 않는다: 청굿 → 청구서
    for (const q of ["청구", "청굿", "청구ㅅ", "청구서"]) expect(find(q).map((x) => x.label), q).toContain("기성 청구서 만들기");
    expect(find("없는말없는말")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });

  it("현장과 할 일을 함께 적으면 그 현장의 문서로 — 순서는 상관없다", () => {
    const c = db.sites.find((s) => s.id === "site-c")!;
    const bill = db.billings.filter((b) => b.siteId === "site-c" && b.status === "confirmed").sort((a, b) => b.billedDate.localeCompare(a.billedDate) || b.round - a.round)[0];
    for (const q of [`${c.shortName} 청구서`, `청구서 ${c.shortName}`, "C현장 청구서"]) expect(find(q)[0], q).toMatchObject({ href: `/finance/invoice?id=${bill.id}`, sub: c.shortName });
    expect(find("C현장 원가")[0].href).toBe("/sites/site-c?tab=cost");
    expect(find("C현장 준공 보고서")[0].href).toBe("/sites/site-c/completion");
    // 모든 현장에 걸리는 말이면 현장별로 벌이지 않는다
    expect(find("현장 청구서").every((x) => !x.href.includes("?id="))).toBe(true);
  });

  it("현장 이름은 현장으로, 거래처 이름은 내역서로, 변경공사는 그 현장의 계약·변경으로", () => {
    expect(find("C현장")[0]).toMatchObject({ kind: "현장", href: "/sites/site-c" });
    expect(find("가상 C건설").find((x) => x.kind === "거래처")).toMatchObject({ label: "가상 C건설(주)", href: expect.stringContaining("/finance/statement?client=") });
    expect(find("아트리움 유리 사양").find((x) => x.kind === "변경공사")).toMatchObject({ href: "/sites/site-c?tab=contract" });
  });

  it("본사가 아니면 할 일·거래처·변경공사가 나오지 않고, 백업은 대표만, 운영 관리는 실제 운영에서만", () => {
    for (const role of ["field", "partner"] as const)
      for (const q of ["청구서", "백업", "가상 C건설", "아트리움 유리 사양", "C현장 청구서"]) expect(find(q, as(role)).filter((x) => x.kind !== "현장"), `${role} ${q}`).toEqual([]);
    expect(findFirst(as("field"))).toEqual([]);
    expect(find("백업", as("manager")).map((x) => x.label)).not.toContain("전체 자료 백업 받기");
    expect(find("직원 추가").filter((x) => x.href.startsWith("/admin"))).toEqual([]);
    expect(find("직원 추가", as("manager", "live"))[0].href).toBe("/admin?tab=members");
  });

  it("메뉴에 적힌 이름은 그대로 적어도 모두 찾는다", () => {
    for (const mode of ["demo", "live"] as const)
      for (const m of as("manager", mode).menu!) expect(find(m.label, as("manager", mode)).slice(0, 3).map((x) => pathOf(x.href)), m.label).toContain(m.href);
    for (const m of navFor("partner")) expect(find(m.label, as("partner"))[0]?.href, m.label).toBe(m.href);
  });

  it("일상에서 쓰는 말로 적어도 맞는 화면이 맨 위에 온다", () => {
    const o = as("manager", "live");
    const want: Record<string, string> = {
      세금계산서: "/finance/invoice",
      "못 받은 돈": "/finance#collect",
      "입금 확인": "/finance",
      "돈 들어온 거 입력": "/finance",
      지체상금: "/finance#withheld",
      "변경계약서 올리기": "/finance#co-board",
      "11월 마감": "/close",
      "적자 현장": "/report",
      "숫자가 안 맞아요": "/data#integrity",
      월급: "/payroll",
      퇴사자: "/admin?tab=members",
      "비밀번호 초기화": "/admin?tab=members",
      "겹침 정리": "/attendance",
      "현장 보고 확인": "/orders?tab=reports",
      "근태 수정": "/orders?tab=fixes",
      "카톡으로 보고서 보내기": "/partner/report",
      "전화 받은 하자": "/defects",
      "위험 분석": "/insights",
      "앱 오류": "/quality",
      "알림 끄기": "/settings#account",
      사용법: "/help",
      설정: "/settings",
      "엑셀로 자료 넣기": "/data#import",
      "C현장 사진": "/photos?site=site-c",
      "C현장 공사일보": "/daily?site=site-c",
      "C현장 하자": "/defects?site=site-c",
      "C현장 보고": "/sites/site-c?tab=reports",
      "C현장청구서": "/finance/invoice?id=site-c-bill-2",
      "C현장 청ㄱ": "/finance/invoice?id=site-c-bill-2",
    };
    for (const [q, href] of Object.entries(want)) expect(find(q, o)[0]?.href, q).toBe(href);
    // 그 현장의 것이 따로 없는 일은 전체 화면과 그 현장을 함께
    for (const q of ["C현장 미수금", "C현장 입금 등록", "C현장 노무비"]) {
      const r = find(q, o);
      expect(r[0].kind, q).toBe("화면");
      expect(r[0].href.includes("/sites/"), q).toBe(false);
      expect(r.map((x) => x.href), q).toContain("/sites/site-c");
    }
    // 붙이면 할 일 이름이 되는 말은 현장 이름보다 먼저
    expect(find("변경 공사", o)[0].href).toBe("/finance/change");
    expect(find("청 구 서", o)[0].href).toBe("/finance/invoice");
  });

  it("문서를 만들 수 없는 것은 그 문서로 데려가지 않는다 — 다른 거래처의 것이 열린다", () => {
    // 반려된 변경공사뿐인 현장
    const x = structuredClone(db);
    for (const c of x.changeOrders) if (c.siteId === "site-b") c.status = "rejected";
    expect(findAll(x, "B현장 요청서", as("ceo")).every((r) => !r.href.includes("?id="))).toBe(true);
    // 기성·입금이 아직 없는 거래처
    x.sites.push({ ...x.sites[0], id: "site-new", name: "새 현장", shortName: "새현장", code: "TK-NEW", clientName: "새거래건설(주) · 원청" });
    expect(findAll(x, "새거래건설", as("ceo")).filter((r) => r.kind === "거래처")).toEqual([]);
    expect(findAll(x, "새현장 내역서", as("ceo")).every((r) => !r.href.includes("client="))).toBe(true);
    // 구분만 다른 두 거래처는 적힌 그대로
    x.sites.push({ ...x.sites[0], id: "site-a2", clientName: "가상 A건설(주)" });
    x.billings.push({ ...x.billings.find((b) => b.siteId === "site-a" && b.status === "confirmed")!, id: "b-a2", siteId: "site-a2" });
    const two = findAll(x, "가상 A건설", as("ceo")).filter((r) => r.kind === "거래처").map((r) => r.label);
    expect(new Set(two).size).toBe(2);
  });

  it("현장이 많으면 몇 곳인지 알려 주고, 빈 칸이 있는 자료에도 멈추지 않는다", () => {
    const x = structuredClone(db);
    for (let i = 0; i < 40; i++) x.sites.push({ ...x.sites[0], id: `s${i}`, name: `경남 ${i}공장 커튼월`, shortName: `경남${i}`, code: `K-${i}`, region: "경남" });
    const r = findAll(x, "경남", as("ceo"));
    expect(r).toHaveLength(FIND_MAX);
    expect(r.at(-1)).toMatchObject({ href: "/sites", label: expect.stringContaining("40곳") });
    for (const k of ["clientName", "region", "shortName", "code", "workType"] as const) {
      const y = structuredClone(db);
      delete (y.sites[0] as unknown as Record<string, unknown>)[k];
      expect(() => findAll(y, "가 청구서", as("ceo")), k).not.toThrow();
      expect(() => findAll(y, "가", as("ceo")), k).not.toThrow();
    }
  });

  it("발주처에게는 볼 수 없는 현장 화면을 내놓지 않는다", () => {
    expect(find("현장", as("partner")).filter((x) => x.kind === "현장")).toEqual([]);
  });

  it("너무 많이 늘어놓지 않는다", () => {
    for (const q of ["현장", "공사", "가상", "a", "이"]) expect(find(q).length, q).toBeLessThanOrEqual(FIND_MAX);
    expect(findFirst(as("ceo")).map((x) => x.label)).toEqual(FIND_FIRST);
    expect(findFirst(as("manager"))).toHaveLength(FIND_FIRST.length - 1);
  });

  it("적어 둔 주소는 모두 있는 화면이고, #자리도 코드에 있다", () => {
    const src: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) src.push(readFileSync(p, "utf8"));
      }
    };
    walk("src/components");
    walk("src/app");
    const all = src.join("\n");
    for (const t of FIND_TASKS) {
      const path = pathOf(t.href);
      expect(existsSync(`src/app${path}/page.tsx`), `${t.label} ${t.href}`).toBe(true);
      const hash = t.href.split("#")[1];
      if (hash) expect(all.includes(`id="${hash}"`), `${t.label} #${hash}`).toBe(true);
      const tab = /tab=(\w+)/.exec(t.href)?.[1] ?? /tab=(\w+)/.exec(t.site?.(db, "site-c") ?? "")?.[1];
      if (tab) expect(all.includes(`id: "${tab}"`) || all.includes(`value: "${tab}"`), `${t.label} tab=${tab}`).toBe(true);
      expect(() => t.site?.(db, "없는현장"), t.label).not.toThrow();
    }
  });
});
