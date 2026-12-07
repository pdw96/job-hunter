import { describe, expect, it } from "vitest";
import { canPlace, ITEM_KIND_LABELS, ITEM_KINDS, PLACEMENT, SECTION_GROUPS, SECTION_KINDS, sectionGroupOf } from "./item-kinds";

describe("item-kinds", () => {
  it("규칙표대로 놓을 수 있다", () => {
    expect(canPlace("duty", "job")).toBe(true);
    expect(canPlace("duty", null)).toBe(false);
    expect(canPlace("result", "gap")).toBe(false);
    expect(canPlace("project", "activity")).toBe(true);
    expect(canPlace("job", "job")).toBe(false);
  });

  it("규칙표는 정한 대로다", () => {
    expect(PLACEMENT.job).toEqual([null]);
    expect(PLACEMENT.project).toEqual([null, "job", "education", "course", "activity"]);
    expect(PLACEMENT.result).toEqual(["duty", "project", "course", "activity", "job", "education"]);
    for (const k of ["education", "course", "activity", "license", "language", "award", "gap"] as const) {
      expect(PLACEMENT[k]).toEqual([null]);
    }
  });

  it("모든 종류에 이름과 규칙이 있고, 섹션은 담당 업무와 성과를 뺀 순서다", () => {
    for (const k of ITEM_KINDS) {
      expect(ITEM_KIND_LABELS[k]).toBeTruthy();
      expect(PLACEMENT[k].length).toBeGreaterThan(0);
    }
    expect(SECTION_KINDS).toEqual(["job", "education", "course", "activity", "project", "license", "language", "award", "gap"]);
  });

  it("모든 맨 위 종류는 묶음 하나에 속한다", () => {
    for (const kind of ITEM_KINDS) {
      const groups = SECTION_GROUPS.filter((group) => group.kinds.includes(kind));
      if (PLACEMENT[kind].includes(null)) {
        expect(groups).toHaveLength(1);
        expect(sectionGroupOf(kind)).toBe(groups[0].id);
        expect(groups[0].add.some((add) => add.kind === kind)).toBe(true);
      } else {
        expect(groups).toHaveLength(0);
        expect(sectionGroupOf(kind)).toBeNull();
      }
    }
    expect(sectionGroupOf("duty")).toBeNull();
    expect(sectionGroupOf("result")).toBeNull();
    expect(SECTION_GROUPS.map((group) => group.id)).toEqual(["job", "education", "experience", "credential"]);
    expect(SECTION_GROUPS.map((group) => group.label)).toEqual(["경력", "학력", "경험·활동·교육", "자격·어학·수상"]);
  });
});
