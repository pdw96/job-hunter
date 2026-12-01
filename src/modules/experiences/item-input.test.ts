import { describe, expect, it } from "vitest";
import { ITEM_CONTENT_FIELDS } from "./item-input";
import { validateItem } from "./item-input";
import { validateFact } from "./record-input";

const none = { startMonth: null, endMonth: null, isOngoing: false };

describe("validateItem", () => {
  it("경력은 회사가 있어야 한다", () => {
    const r = validateItem("job", {
      details: { company: " ", department: null, title: null, employment: "regular", bannedPhrases: [] },
      period: none,
    });
    expect(r.ok).toBe(false);
    const fact = validateFact("job", { company: " ", employment: "regular" });
    if (!r.ok && !fact.ok) expect(r.errors.company).toBe(fact.errors.company);
    else throw new Error("둘 다 실패해야 한다");
  });

  it("경력은 진행 중이면 끝 월을 받지 않고 담당 업무 칸을 details에 두지 않는다", () => {
    const r = validateItem("job", {
      details: { company: "가나다", employment: "regular" },
      period: { startMonth: "2022-01", endMonth: "2023-01", isOngoing: true },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.period).toEqual({ startMonth: "2022-01", endMonth: null, isOngoing: true });
      expect("duties" in r.value.details).toBe(false);
    }
  });

  it("학교는 상태로 진행 중을 계산한다", () => {
    const r = validateItem("education", {
      details: { schoolName: "한국대", location: null, degree: "bachelor", major: "경영", status: "enrolled", gpa: null, gpaScale: null },
      period: { startMonth: "2020-03", endMonth: null, isOngoing: false },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.period.isOngoing).toBe(true);
  });

  it("교육 과정은 시작 월만 있으면 진행 중이다", () => {
    const r = validateItem("course", {
      details: { name: "백엔드 과정", institution: null, hours: null, learned: null },
      period: { startMonth: "2024-01", endMonth: null, isOngoing: false },
    });
    expect(r.ok && r.value.period.isOngoing).toBe(true);
  });

  it("자격의 취득 월은 시작 월이다", () => {
    const r = validateItem("license", {
      details: { name: "정보처리기사", issuer: null, score: null },
      period: { startMonth: "2023-11", endMonth: "2024-01", isOngoing: true },
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.period).toEqual({ startMonth: "2023-11", endMonth: null, isOngoing: false });
      expect(r.value.details).toEqual({ name: "정보처리기사", issuer: null, score: null });
    }
  });

  it("수상은 관련 항목 id를 문자열이나 null로 받는다", () => {
    const base = { name: "대상", issuer: null, score: null };
    const ok = validateItem("award", { details: { ...base, relatedItemId: "p1" }, period: none });
    expect(ok.ok && ok.value.details.relatedItemId).toBe("p1");
    const empty = validateItem("award", { details: base, period: none });
    expect(empty.ok && empty.value.details.relatedItemId).toBeNull();
    expect(validateItem("award", { details: { ...base, relatedItemId: 3 }, period: none }).ok).toBe(false);
  });

  it("공백은 시작이 있고 끝이 없으면 진행 중이다", () => {
    const r = validateItem("gap", { details: { note: "휴식" }, period: { startMonth: "2024-01", endMonth: null, isOngoing: false } });
    expect(r.ok && r.value.period.isOngoing).toBe(true);
    const none2 = validateItem("gap", { details: { note: null }, period: none });
    expect(none2.ok && none2.value.period.isOngoing).toBe(false);
  });

  it("담당 업무 이름은 1~100자", () => {
    expect(validateItem("duty", { details: { name: "" }, period: none }).ok).toBe(false);
    expect(validateItem("duty", { details: { name: "가".repeat(101) }, period: none }).ok).toBe(false);
    const ok = validateItem("duty", { details: { name: "재고 관리" }, period: none });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.details).toEqual({ name: "재고 관리" });
  });

  it("프로젝트는 소속을 details에 두지 않는다", () => {
    const r = validateItem("project", {
      details: { name: "사이드", parent: { kind: "job", id: "x" }, role: null, tools: [], summary: null, bannedPhrases: [] },
      period: none,
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect("parent" in r.value.details).toBe(false);
  });

  it("성과는 머리 없이 검사한다", () => {
    const r = validateItem("result", {
      details: { title: "재고 오차를 줄임", situation: "오차가 컸다", metrics: [] },
      period: none,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect("rubric" in r.value.details).toBe(false);
      expect("head" in r.value.details).toBe(false);
      expect(r.value.details.title).toBe("재고 오차를 줄임");
    }
    expect(validateItem("result", { details: { title: " " }, period: none }).ok).toBe(false);
  });

  it("바뀌면 확인을 푸는 칸 목록", () => {
    expect(ITEM_CONTENT_FIELDS.job).not.toContain("duties");
    expect(ITEM_CONTENT_FIELDS.job).toContain("company");
    expect(ITEM_CONTENT_FIELDS.result).not.toContain("head");
    expect(ITEM_CONTENT_FIELDS.result).toContain("title");
    expect(ITEM_CONTENT_FIELDS.duty).toEqual(["name"]);
    expect(ITEM_CONTENT_FIELDS.license).toContain("startMonth");
  });
});
