import { describe, expect, test } from "vitest";
import { endLocked, factFormState, factRaw } from "./item-fields";

const open = { startMonth: "2023-08", endMonth: null, isOngoing: true };

describe("factFormState·endLocked", () => {
  test("끝 월이 없는 교육 과정을 고치면 끝 월을 넣을 수 있고, 넣은 끝 월이 저장된다", () => {
    const initial = { details: { name: "클라우드 과정", institution: null, hours: null, learned: null }, period: open };
    const { values, ongoing } = factFormState("course", initial);
    expect(ongoing).toBe(false);
    expect(endLocked("course", values, ongoing)).toBe(false);
    const raw = factRaw("course", { ...values, endMonth: "2024-01" }, ongoing, initial);
    expect(raw.period).toEqual({ startMonth: "2023-08", endMonth: "2024-01", isOngoing: false });
  });

  test("끝 월이 없는 공백도 끝 월을 넣을 수 있다", () => {
    const { values, ongoing } = factFormState("gap", { details: { note: "이직 준비" }, period: open });
    expect(endLocked("gap", values, ongoing)).toBe(false);
  });

  test("재학 중인 학교는 상태가 재학인 동안만 끝 월을 막는다", () => {
    const initial = { details: { schoolName: "가나대학교", status: "enrolled", degree: "bachelor" }, period: open };
    const { values, ongoing } = factFormState("education", initial);
    expect(ongoing).toBe(false);
    expect(endLocked("education", values, ongoing)).toBe(true);
    expect(endLocked("education", { ...values, status: "graduated" }, ongoing)).toBe(false);
  });

  test("재직 중인 경력은 저장된 재직 중을 따른다", () => {
    const { values, ongoing } = factFormState("job", { details: { company: "가나전자", employment: "regular" }, period: open });
    expect(ongoing).toBe(true);
    expect(endLocked("job", values, ongoing)).toBe(true);
    expect(factRaw("job", { ...values, endMonth: "2024-01" }, ongoing, undefined).period.endMonth).toBe("");
  });

  test("지워진 관련 항목을 가리키던 수상은 관련 항목을 비운다", () => {
    const initial = { details: { name: "우수상", relatedItemId: "gone" }, period: { startMonth: "2024-01", endMonth: null, isOngoing: false } };
    expect(factFormState("award", initial, ["p1"]).values.relatedItemId).toBe("");
    expect(factFormState("award", { ...initial, details: { ...initial.details, relatedItemId: "p1" } }, ["p1"]).values.relatedItemId).toBe("p1");
    expect(factRaw("award", factFormState("award", initial, ["p1"]).values, false, initial).details.relatedItemId).toBeNull();
  });
});
