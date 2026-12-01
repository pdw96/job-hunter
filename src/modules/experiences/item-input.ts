import { coursePeriod, educationPeriod } from "./head-labels";
import { text } from "./input";
import type { ItemKind } from "./item-kinds";
import { RECORD_LIMITS } from "./record-options";
import {
  type ActivityInput,
  type CourseInput,
  type CredentialInput,
  type EducationInput,
  FACT_CONTENT_FIELDS,
  type GapInput,
  type JobInput,
  type ProjectInput,
  SCENE_CONTENT_FIELDS,
  type SceneBodyInput,
  validateFact,
  validateSceneBody,
} from "./record-input";
import type { StoredRubric } from "./schema";

// 항목 표의 종류별 details 검사. 지금의 validateFact·validateSceneBody를 불러 쓰고, 기간은 표의 칸으로 나눈다.

export type ItemPeriod = { startMonth: string | null; endMonth: string | null; isOngoing: boolean };

type PeriodKeys = "startMonth" | "endMonth" | "isOngoing";
type CredentialDetails = Omit<CredentialInput, "type" | "month">;

// 입력 검사가 받는 details(시스템 칸 없음)
export type ItemInputDetails = {
  job: Omit<JobInput, PeriodKeys | "duties">;
  duty: { name: string };
  education: Omit<EducationInput, "startMonth" | "endMonth">;
  course: Omit<CourseInput, "startMonth" | "endMonth">;
  activity: Omit<ActivityInput, PeriodKeys>;
  project: Omit<ProjectInput, PeriodKeys | "parent">;
  result: Omit<SceneBodyInput, PeriodKeys>;
  license: CredentialDetails;
  language: CredentialDetails;
  award: CredentialDetails & { relatedItemId: string | null };
  gap: Omit<GapInput, "startMonth" | "endMonth">;
};

// 저장된 details. result는 시스템 칸을 더 갖는다(저장소가 넣는다)
export type ItemDetails = Omit<ItemInputDetails, "result"> & {
  result: ItemInputDetails["result"] & {
    rubric: StoredRubric;
    phraseCandidates: string[];
    dismissedPhrases: string[];
    judgedAt: string | null;
  };
};

type Raw = Record<string, unknown>;
const asRaw = (v: unknown): Raw => (typeof v === "object" && v !== null ? (v as Raw) : {});
const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };

type Out<K extends ItemKind> = { details: ItemInputDetails[K]; period: ItemPeriod };
type Result<K extends ItemKind> = { ok: true; value: Out<K> } | { ok: false; errors: Record<string, string> };

function omit<T extends object, K extends string>(obj: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...obj } as Record<string, unknown>;
  for (const k of keys) delete copy[k];
  return copy as Omit<T, K>;
}
const fail = (errors: Record<string, string>) => ({ ok: false as const, errors });

export function validateItem<K extends ItemKind>(kind: K, raw: unknown): Result<K> {
  const input = asRaw(raw);
  const details = asRaw(input.details);
  const p = asRaw(input.period);
  const period = { startMonth: p.startMonth ?? null, endMonth: p.endMonth ?? null, isOngoing: p.isOngoing === true };
  // 타입은 호출부(kind 제네릭)가 지키므로, 종류별 분기는 안쪽에서 좁혀 쓰고 바깥에서 한 번 단언한다
  return validate(kind, details, period) as Result<K>;
}

function validate(kind: ItemKind, details: Raw, period: Raw): Result<ItemKind> {
  switch (kind) {
    case "job": {
      const r = validateFact("job", { ...details, duties: [], ...period });
      if (!r.ok) return fail(r.errors);
      const { startMonth, endMonth, isOngoing } = r.value;
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth", "isOngoing", "duties"]), period: { startMonth, endMonth, isOngoing } } };
    }
    case "duty": {
      const name = text(details.name);
      if (name === null) return fail({ name: "업무 이름을 입력해 주세요" });
      if (name.length > RECORD_LIMITS.dutyLength) return fail({ name: `업무 이름은 ${RECORD_LIMITS.dutyLength}자까지 쓸 수 있습니다` });
      return { ok: true, value: { details: { name }, period: NO_PERIOD } };
    }
    case "education": {
      const r = validateFact("education", { ...details, startMonth: period.startMonth, endMonth: period.endMonth });
      if (!r.ok) return fail(r.errors);
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth"]), period: educationPeriod(r.value) } };
    }
    case "course": {
      const r = validateFact("course", { ...details, startMonth: period.startMonth, endMonth: period.endMonth });
      if (!r.ok) return fail(r.errors);
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth"]), period: coursePeriod(r.value) } };
    }
    case "activity": {
      const r = validateFact("activity", { ...details, ...period });
      if (!r.ok) return fail(r.errors);
      const { startMonth, endMonth, isOngoing } = r.value;
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth", "isOngoing"]), period: { startMonth, endMonth, isOngoing } } };
    }
    case "project": {
      const r = validateFact("project", { ...details, parent: null, ...period });
      if (!r.ok) return fail(r.errors);
      const { startMonth, endMonth, isOngoing } = r.value;
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth", "isOngoing", "parent"]), period: { startMonth, endMonth, isOngoing } } };
    }
    case "result": {
      const r = validateSceneBody({ ...details, ...period });
      if (!r.ok) return fail(r.errors);
      const { startMonth, endMonth, isOngoing } = r.value;
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth", "isOngoing"]), period: { startMonth, endMonth, isOngoing } } };
    }
    case "license":
    case "language":
    case "award": {
      const r = validateFact("credential", { ...details, type: kind, month: period.startMonth });
      const errors: Record<string, string> = r.ok ? {} : { ...r.errors };
      if (errors.month) {
        errors.startMonth = errors.month;
        delete errors.month;
      }
      let relatedItemId: string | null = null;
      if (kind === "award" && details.relatedItemId !== null && details.relatedItemId !== undefined) {
        if (typeof details.relatedItemId === "string" && details.relatedItemId !== "") relatedItemId = details.relatedItemId;
        else errors.relatedItemId = "관련 항목을 다시 골라 주세요";
      }
      if (!r.ok || Object.keys(errors).length > 0) return fail(errors);
      const base = omit(r.value, ["type", "month"]);
      return {
        ok: true,
        value: {
          details: kind === "award" ? { ...base, relatedItemId } : base,
          period: { startMonth: r.value.month, endMonth: null, isOngoing: false },
        },
      };
    }
    case "gap": {
      const r = validateFact("gap", { ...details, startMonth: period.startMonth, endMonth: period.endMonth });
      if (!r.ok) return fail(r.errors);
      const { startMonth, endMonth } = r.value;
      return { ok: true, value: { details: omit(r.value, ["startMonth", "endMonth"]), period: { startMonth, endMonth, isOngoing: startMonth !== null && endMonth === null } } };
    }
  }
}

// 바뀌면 content_version을 올리는 칸(details의 칸 이름 + 기간 칸). 머리·소속·담당 업무 목록은 항목 자체가 아니므로 뺀다
const without = (fields: readonly string[], drop: readonly string[]): readonly string[] => fields.filter((f) => !drop.includes(f));
export const ITEM_CONTENT_FIELDS: { [K in ItemKind]: readonly string[] } = {
  job: without(FACT_CONTENT_FIELDS.job as readonly string[], ["duties"]),
  duty: ["name"],
  education: FACT_CONTENT_FIELDS.education as readonly string[],
  course: FACT_CONTENT_FIELDS.course as readonly string[],
  activity: FACT_CONTENT_FIELDS.activity as readonly string[],
  project: FACT_CONTENT_FIELDS.project as readonly string[],
  result: without(SCENE_CONTENT_FIELDS as readonly string[], ["head"]),
  license: ["name", "issuer", "score", "startMonth"],
  language: ["name", "issuer", "score", "startMonth"],
  award: ["name", "issuer", "score", "startMonth"],
  gap: FACT_CONTENT_FIELDS.gap as readonly string[],
};

