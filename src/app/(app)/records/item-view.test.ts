import { describe, expect, test } from "vitest";
import { SECTION_GROUPS } from "@/modules/experiences/item-kinds";
import { addButtons, buildSectionViews, deleteMessage, itemSummary, moveIndexes, relatedLabel, suggestDutyMove } from "./item-view";

describe("addButtons", () => {
  test("섹션 맨 아래 추가 단추는 섹션마다 하나", () => {
    expect(addButtons(null)).toEqual([
      { kind: "job", label: "+ 경력 추가" },
      { kind: "education", label: "+ 학교 추가" },
      { kind: "course", label: "+ 교육 과정 추가" },
      { kind: "activity", label: "+ 활동 추가" },
      { kind: "project", label: "+ 프로젝트 추가" },
      { kind: "license", label: "+ 자격증 추가" },
      { kind: "language", label: "+ 어학 추가" },
      { kind: "award", label: "+ 수상 추가" },
      { kind: "gap", label: "+ 공백 추가" },
    ]);
  });

  test("섹션(묶음) 끝의 추가 단추는 묶음의 add 목록 그대로", () => {
    expect(SECTION_GROUPS.map((group) => group.add.map((add) => add.label))).toEqual([
      ["+ 경력 추가"],
      ["+ 학교 추가"],
      ["+ 교육 과정 추가", "+ 활동 추가", "+ 프로젝트 추가", "+ 공백 추가"],
      ["+ 자격증 추가", "+ 어학 추가", "+ 수상 추가"],
    ]);
  });

  test("경력 아래 추가 단추는 담당 업무와 프로젝트", () => {
    expect(addButtons("job")).toEqual([
      { kind: "duty", label: "+ 담당 업무" },
      { kind: "project", label: "+ 프로젝트" },
    ]);
  });

  test("담당 업무 아래는 성과 한 줄", () => {
    expect(addButtons("duty")).toEqual([{ kind: "result", label: "+ 성과 한 줄" }]);
    expect(addButtons("project")).toEqual([{ kind: "result", label: "+ 성과 한 줄" }]);
  });

  test("학교·교육 과정·활동 아래는 성과 한 줄과 프로젝트", () => {
    for (const kind of ["education", "course", "activity"] as const) {
      expect(addButtons(kind)).toEqual([
        { kind: "result", label: "+ 성과 한 줄" },
        { kind: "project", label: "+ 프로젝트" },
      ]);
    }
  });

  test("성과·자격·어학·수상·공백 아래는 아무것도 없다", () => {
    for (const kind of ["result", "license", "language", "award", "gap"] as const) expect(addButtons(kind)).toEqual([]);
  });
});

describe("deleteMessage", () => {
  test("지우기 문구", () => {
    expect(deleteMessage(0)).toBe("지울까요?");
    expect(deleteMessage(3)).toBe("아래 항목 3개도 함께 지워집니다. 지울까요?");
  });
});

describe("moveIndexes", () => {
  // 맨 위 형제는 모든 섹션이 함께 쓴다. 같은 섹션(같은 종류)끼리만 위아래로 움직인다
  const top = [
    { id: "j1", kind: "job" as const },
    { id: "e1", kind: "education" as const },
    { id: "j2", kind: "job" as const },
    { id: "j3", kind: "job" as const },
  ];

  test("맨 위 항목은 같은 종류의 앞 항목 앞으로 간다", () => {
    expect(moveIndexes(top, "j2", true)).toEqual({ up: 0, down: 3 });
  });

  test("끝에 있으면 그쪽으로는 움직이지 않는다", () => {
    expect(moveIndexes(top, "j1", true)).toEqual({ up: null, down: 2 });
    expect(moveIndexes(top, "j3", true)).toEqual({ up: 2, down: null });
    expect(moveIndexes(top, "e1", true)).toEqual({ up: null, down: null });
  });

  test("자식은 종류와 상관없이 형제 순서대로", () => {
    const children = [
      { id: "d1", kind: "duty" as const },
      { id: "p1", kind: "project" as const },
      { id: "d2", kind: "duty" as const },
    ];
    expect(moveIndexes(children, "p1", false)).toEqual({ up: 0, down: 2 });
  });

  test("맨 위 위로·아래로는 같은 묶음 안에서", () => {
    // 교육 과정(c1) 아래 position의 공백(g1)과 자리를 바꾼다. 다른 묶음(j1·e1)은 건너뛴다
    const mixed = [
      { id: "j1", kind: "job" as const },
      { id: "c1", kind: "course" as const },
      { id: "e1", kind: "education" as const },
      { id: "g1", kind: "gap" as const },
      { id: "l1", kind: "license" as const },
    ];
    expect(moveIndexes(mixed, "c1", true)).toEqual({ up: null, down: 3 });
    expect(moveIndexes(mixed, "g1", true)).toEqual({ up: 1, down: null });
  });

  test("형제 목록에 없으면 움직이지 않는다", () => {
    expect(moveIndexes(top, "x", true)).toEqual({ up: null, down: null });
  });
});

describe("itemSummary·relatedLabel", () => {
  const base = {
    parentId: null,
    position: 0,
    period: { startMonth: null, endMonth: null, isOngoing: false },
    isConfirmed: true,
    source: "manual" as const,
    contentVersion: 0,
    trackScopes: {},
    movedFrom: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const project = { ...base, id: "p1", kind: "project" as const, details: { name: "장애 대응 자동화", role: null, tools: [], summary: null, bannedPhrases: [] } };
  const award = {
    ...base,
    id: "a1",
    kind: "award" as const,
    period: { startMonth: "2024-01", endMonth: null, isOngoing: false },
    details: { name: "최종 발표 우수상", issuer: "가나 아카데미", score: null, relatedItemId: "p1" },
  };

  test("다른 항목 안의 프로젝트는 이름 앞에 `프로젝트`가 붙는다", () => {
    expect(itemSummary(project, true).title).toBe("프로젝트 · 장애 대응 자동화");
    expect(itemSummary(project).title).toBe("장애 대응 자동화");
  });

  test("수상 줄은 관련 항목을 `연결:`로 보인다", () => {
    const byId = new Map([project, award].map((item) => [item.id, item]));
    expect(itemSummary(award).meta).toEqual(["가나 아카데미", "2024.01"]);
    expect(relatedLabel(award, byId)).toBe("연결: 프로젝트 · 장애 대응 자동화");
    expect(relatedLabel({ ...award, details: { ...award.details, relatedItemId: null } }, byId)).toBeNull();
  });
});

describe("buildSectionViews", () => {
  const at = (n: number) => new Date(2026, 0, n);
  const row = (id: string, kind: "job" | "duty" | "result" | "education" | "course" | "gap" | "activity" | "license", parentId: string | null, position: number, details: object, isConfirmed = true) => ({
    id,
    kind,
    parentId,
    position,
    period: { startMonth: null, endMonth: null, isOngoing: false },
    details: details as never,
    isConfirmed,
    source: isConfirmed ? ("manual" as const) : ("import" as const),
    contentVersion: 0,
    trackScopes: {},
    movedFrom: null,
    createdAt: at(position + 1),
    updatedAt: at(position + 1),
  });
  const items = [
    row("j1", "job", null, 0, { company: "가나전자", department: null, title: null, employment: "regular", bannedPhrases: [] }),
    row("e1", "education", null, 1, { schoolName: "다라대학교", major: null, degree: "bachelor", status: "graduated", location: null, gpa: null, gpaScale: null }),
    row("d1", "duty", "j1", 0, { name: "재고 관리" }),
    row("r1", "result", "d1", 0, { title: "재고 오차를 줄임" }, false),
  ];

  test("섹션 순서대로, 자식은 카드 아래에 들여 쓴다", () => {
    const { sections, needsCheck } = buildSectionViews(items, { r1: 2 }, {});
    expect(sections.map((s) => s.id)).toEqual(["job", "education", "experience", "credential"]);
    expect(sections.map((s) => s.label)).toEqual(["경력", "학력", "경험·활동·교육", "자격·어학·수상"]);
    const job = sections[0].items[0];
    expect(job.title).toBe("가나전자");
    expect(job.descendants).toBe(2);
    expect(job.children[0].title).toBe("담당 업무 · 재고 관리");
    expect(job.children[0].children[0].openClaims).toBe(2);
    expect(sections[0].add).toEqual([{ kind: "job", label: "+ 경력 추가" }]);
    expect(needsCheck).toEqual([{ id: "r1", label: "성과 한 줄 · 재고 오차를 줄임" }]);
  });

  const mixedItems = [
    ...items,
    row("g1", "gap", null, 5, { note: null }),
    row("c1", "course", null, 3, { name: "데이터 분석 과정", institution: null, hours: null, learned: null }),
    row("a1", "activity", null, 4, { name: "동아리", organization: null, role: null }),
    row("l1", "license", null, 6, { name: "정보처리기사", issuer: null, score: null }),
  ];

  test("경험·활동·교육 묶음에 교육·활동·프로젝트·공백이 position 순서로 섞인다", () => {
    const { sections } = buildSectionViews(mixedItems, {}, {});
    expect(sections[2].items.map((view) => view.item.id)).toEqual(["c1", "a1", "g1"]);
    expect(sections[3].items.map((view) => view.item.id)).toEqual(["l1"]);
  });

  test("섞이는 묶음의 카드 제목 앞에 종류 이름", () => {
    const { sections } = buildSectionViews(mixedItems, {}, {});
    expect(sections[2].items.map((view) => view.kindLabel)).toEqual(["교육", "대외활동", null]);
    expect(sections[3].items[0].kindLabel).toBe("자격");
    // 한 종류뿐인 묶음은 붙이지 않는다
    expect(sections[0].items[0].kindLabel).toBeNull();
    expect(sections[1].items[0].kindLabel).toBeNull();
  });

  test("이름 없는 공백은 `공백`으로 한 번만 보인다", () => {
    const gaps = [row("g1", "gap", null, 0, { note: null }, false), row("g2", "gap", null, 1, { note: "자격 공부" })];
    const { sections, needsCheck } = buildSectionViews(gaps, {}, {});
    const [bare, noted] = sections[2].items;
    expect([bare.title, bare.kindLabel, bare.meta]).toEqual(["공백", null, ["기간 없음"]]);
    expect([noted.title, noted.kindLabel]).toEqual(["자격 공부", "공백"]);
    expect(needsCheck).toEqual([{ id: "g1", label: "공백" }]);
    expect(bare.moveOptions.groups).toEqual([]);
  });

  test("위치 바꾸기 후보에는 자기와 자손이 없다", () => {
    const { sections } = buildSectionViews(items, {}, {});
    const duty = sections[0].items[0].children[0];
    expect(duty.moveOptions.groups.flatMap((g) => g.options).map((o) => o.value)).toEqual(["j1"]);
  });

  test("경력 바로 아래 성과만 suggestDutyMove가 켜진다", () => {
    const direct = [...items, row("r2", "result", "j1", 1, { title: "경력 아래 성과" })];
    const job = buildSectionViews(direct, {}, {}).sections[0].items[0];
    expect(job.children.map((c) => [c.item.id, c.suggestDutyMove])).toEqual([["d1", false], ["r2", true]]);
    expect(job.children[0].children[0].suggestDutyMove).toBe(false);
  });
});

describe("suggestDutyMove", () => {
  test("경력 바로 아래의 성과에만 권한다", () => {
    expect(suggestDutyMove({ kind: "result" }, "job")).toBe(true);
    expect(suggestDutyMove({ kind: "result" }, "duty")).toBe(false);
    expect(suggestDutyMove({ kind: "result" }, "education")).toBe(false);
    expect(suggestDutyMove({ kind: "result" }, "project")).toBe(false);
    expect(suggestDutyMove({ kind: "duty" }, "job")).toBe(false);
    expect(suggestDutyMove({ kind: "result" }, null)).toBe(false);
  });
});
