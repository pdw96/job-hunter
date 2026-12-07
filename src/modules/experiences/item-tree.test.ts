import { describe, expect, it } from "vitest";
import type { ItemDetails } from "./item-input";
import { ITEM_KINDS, type ItemKind } from "./item-kinds";
import type { Item } from "./items-repo";
import { ancestorsOf, buildItemTree, effectiveScope, itemName, nearestHead, orgLabel, placementGroups, placementOptions } from "./item-tree";
import type { Scope } from "./options";

let seq = 0;
function make<K extends ItemKind>(kind: K, details: Partial<ItemDetails[K]>, opts: Partial<Item> = {}): Item {
  seq += 1;
  return {
    id: opts.id ?? `id-${seq}`,
    kind,
    parentId: null,
    position: seq,
    period: { startMonth: null, endMonth: null, isOngoing: false },
    details: details as ItemDetails[K],
    isConfirmed: true,
    source: "manual",
    contentVersion: 1,
    trackScopes: {},
    movedFrom: null,
    createdAt: new Date(2026, 0, 1, 0, 0, seq),
    updatedAt: new Date(2026, 0, 1),
    ...opts,
  } as Item;
}
const byIdOf = (items: Item[]) => new Map(items.map((i) => [i.id, i]));

describe("buildItemTree", () => {
  it("섹션별로 나누고 자식은 순서대로", () => {
    const job = make("job", { company: "○○전자" }, { id: "job" });
    const dutyB = make("duty", { name: "B" }, { id: "dutyB", parentId: "job", position: 2 });
    const dutyA = make("duty", { name: "A" }, { id: "dutyA", parentId: "job", position: 1 });
    const inJob = make("project", { name: "TF" }, { id: "pj-in", parentId: "job", position: 3 });
    const school = make("education", { schoolName: "한국대" });
    const mine = make("project", { name: "내 프로젝트" }, { id: "pj-mine" });
    const tree = buildItemTree([dutyB, mine, inJob, school, dutyA, job]);
    expect(tree.job).toHaveLength(1);
    expect(tree.job[0].children.map((c) => c.item.id)).toEqual(["dutyA", "dutyB", "pj-in"]);
    expect(tree.project.map((n) => n.item.id)).toEqual(["pj-mine"]);
    expect(tree.education).toHaveLength(1);
    expect(tree.gap).toEqual([]);
  });

  it("부모를 잃은 항목은 섹션이 있으면 맨 위에 두고, 없으면 버린다", () => {
    const orphanProject = make("project", { name: "고아" }, { parentId: "none" });
    const orphanResult = make("result", { title: "고아 성과" }, { parentId: "none" });
    const tree = buildItemTree([orphanProject, orphanResult]);
    expect(tree.project).toHaveLength(1);
    expect(Object.values(tree).flat()).toHaveLength(1);
  });

  it("모든 종류의 키를 갖는다", () => {
    expect(Object.keys(buildItemTree([])).sort()).toEqual([...ITEM_KINDS].sort());
  });
});

describe("이름표", () => {
  it("업무 아래 성과의 이름표", () => {
    const job = make("job", { company: "○○전자", department: "생산관리팀" }, { id: "j" });
    const duty = make("duty", { name: "재고 관리" }, { id: "d", parentId: "j" });
    const result = make("result", { title: "재고 20% 감축" }, { id: "r", parentId: "d" });
    const byId = byIdOf([job, duty, result]);
    expect(orgLabel(byId, "r")).toBe("○○전자 · 생산관리팀 · 재고 관리");
    expect(nearestHead(byId, "r")?.id).toBe("j");
    expect(ancestorsOf(byId, "r").map((i) => i.id)).toEqual(["d", "j"]);
  });

  it("경력 바로 아래 성과는 업무 이름이 없다", () => {
    const job = make("job", { company: "○○전자", department: null }, { id: "j" });
    const result = make("result", { title: "x" }, { id: "r", parentId: "j" });
    expect(orgLabel(byIdOf([job, result]), "r")).toBe("○○전자");
  });

  it("확인 안 된 소속의 프로젝트 이름표는 프로젝트 이름만", () => {
    const job = make("job", { company: "○○전자" }, { id: "j", isConfirmed: false });
    const pj = make("project", { name: "ERP 구축 TF" }, { id: "p", parentId: "j" });
    const result = make("result", { title: "x" }, { id: "r", parentId: "p" });
    expect(orgLabel(byIdOf([job, pj, result]), "r")).toBe("ERP 구축 TF");
  });

  it("확인된 소속의 프로젝트 이름표는 이름 · 소속", () => {
    const job = make("job", { company: "○○전자" }, { id: "j" });
    const pj = make("project", { name: "ERP 구축 TF" }, { id: "p", parentId: "j" });
    expect(orgLabel(byIdOf([job, pj]), "p")).toBe("ERP 구축 TF · ○○전자");
  });

  it("학교·교육·활동 이름표", () => {
    const edu = make("education", { schoolName: "한국대", major: "경영" }, { id: "e" });
    const course = make("course", { name: "데이터 과정", institution: "○○원" }, { id: "c" });
    const act = make("activity", { name: "동아리" }, { id: "a" });
    const byId = byIdOf([edu, course, act]);
    expect(orgLabel(byId, "e")).toBe("한국대 · 경영");
    expect(orgLabel(byId, "c")).toBe("데이터 과정 · ○○원");
    expect(orgLabel(byId, "a")).toBe("동아리");
  });

  it("itemName", () => {
    expect(itemName(make("gap", {}))).toBe("공백 기간");
    expect(itemName(make("job", { company: "회사" }))).toBe("회사");
    expect(itemName(make("education", { schoolName: "학교" }))).toBe("학교");
    expect(itemName(make("result", { title: "한 줄" }))).toBe("한 줄");
    expect(itemName(make("license", { name: "정보처리기사" }))).toBe("정보처리기사");
  });
});

describe("effectiveScope", () => {
  it("실제 범위는 가장 좁은 것", () => {
    const scoped = (s: Scope): Record<string, Scope> => ({ t: s });
    const job = make("job", { company: "a" }, { id: "j", trackScopes: scoped("summary") });
    const use = make("result", { title: "x" }, { id: "r", parentId: "j", trackScopes: scoped("use") });
    expect(effectiveScope(byIdOf([job, use]), "r", "t")).toBe("summary");
    const excluded = make("job", { company: "a" }, { id: "j", trackScopes: scoped("exclude") });
    expect(effectiveScope(byIdOf([excluded, use]), "r", "t")).toBe("exclude");
    expect(effectiveScope(byIdOf([excluded, use]), "r", "other")).toBe("use");
  });
});

describe("placementOptions", () => {
  it("자기와 자손은 부모 후보가 아니다", () => {
    const a = make("job", { company: "A" }, { id: "A" });
    const b = make("job", { company: "B" }, { id: "B" });
    const d = make("duty", { name: "D" }, { id: "D", parentId: "A" });
    const gap = make("gap", {}, { id: "G" });
    const edu = make("education", { schoolName: "S" }, { id: "E" });
    const items = [a, b, d, gap, edu];
    expect(placementOptions(items, "D")).toEqual([
      { value: "A", label: "경력 · A" },
      { value: "B", label: "경력 · B" },
    ]);
    expect(placementOptions(items, "A")).toEqual([{ value: "", label: "맨 위" }]);
  });

  it("성과는 업무 아래에도 놓을 수 있고 자기 자손은 뺀다", () => {
    const job = make("job", { company: "○○전자" }, { id: "j" });
    const duty = make("duty", { name: "재고 관리" }, { id: "d", parentId: "j" });
    const result = make("result", { title: "x" }, { id: "r", parentId: "d" });
    const options = placementOptions([job, duty, result], "r");
    expect(options).toEqual([
      { value: "j", label: "경력 · ○○전자" },
      { value: "d", label: "담당 업무 · 재고 관리" },
    ]);
  });
});

describe("placementGroups", () => {
  const labels = (options: { label: string }[]) => options.map((o) => o.label);

  it("위치 후보를 섹션별로 묶고 아래 항목을 들여쓴다", () => {
    const a = make("job", { company: "A" }, { id: "A" });
    const d1 = make("duty", { name: "D1" }, { id: "D1", parentId: "A" });
    const d2 = make("duty", { name: "D2" }, { id: "D2", parentId: "A" });
    const p = make("project", { name: "P" }, { id: "P", parentId: "A" });
    const c = make("course", { name: "C" }, { id: "C" });
    const q = make("project", { name: "Q" }, { id: "Q" });
    const r = make("result", { title: "R" }, { id: "R", parentId: "D1" });
    const result = placementGroups([a, d1, d2, p, c, q, r], "R");
    expect(result.groups.map((g) => g.label)).toEqual(["경력", "경험·활동·교육"]);
    expect(labels(result.groups[0].options)).toEqual(["A", "└ 담당 업무 · D1", "└ 담당 업무 · D2", "└ 프로젝트 · P"]);
    expect(result.current.label).toBe("지금 자리: 담당 업무 · D1");
    expect(result.current.value).toBe("D1");
    expect(result.top).toBeNull();
  });

  it("개인 프로젝트를 옮길 때 경험·활동·교육 묶음 안에 교육·활동 후보가 종류 이름과 함께", () => {
    const c = make("course", { name: "C" }, { id: "C", position: 1 });
    const act = make("activity", { name: "동아리" }, { id: "ACT", position: 2 });
    const q = make("project", { name: "Q" }, { id: "Q", position: 3 });
    const a = make("job", { company: "A" }, { id: "A", position: 0 });
    const result = placementGroups([a, c, act, q], "Q");
    expect(result.groups.map((g) => g.label)).toEqual(["경력", "경험·활동·교육"]);
    expect(labels(result.groups[0].options)).toEqual(["A"]);
    expect(labels(result.groups[1].options)).toEqual(["교육 · C", "대외활동 · 동아리"]);
  });

  it("긴 이름은 32자에서 자른다", () => {
    const longName = "가".repeat(40);
    const a = make("job", { company: longName }, { id: "A" });
    const r = make("result", { title: "R" }, { id: "R", parentId: "A" });
    const result = placementGroups([a, r], "R");
    expect(result.groups[0].options[0].label).toBe(`${"가".repeat(31)}…`);
    expect(result.current.label).toBe([..."지금 자리: 경력 · " + longName].slice(0, 31).join("") + "…");
  });

  it("맨 위에 놓을 수 있으면 top이 있다", () => {
    const q = make("project", { name: "Q" }, { id: "Q" });
    const a = make("job", { company: "A" }, { id: "A" });
    const result = placementGroups([q, a], "Q");
    expect(result.top).toEqual({ value: "", label: "맨 위" });
    expect(result.current).toEqual({ value: "", label: "지금 자리: 맨 위" });
    expect(result.groups.map((g) => g.label)).toEqual(["경력"]);
  });
});
