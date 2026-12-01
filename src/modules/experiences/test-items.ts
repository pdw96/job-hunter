import type { Db } from "@/db/types";
import { coursePeriod, educationPeriod } from "./head-labels";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import type { ItemKind } from "./item-kinds";
import { createItem, deleteItem, listItems } from "./items-repo";
import type { Scope } from "./options";
import type { FactInputs, SceneInput } from "./record-input";
import type { FactKind } from "./record-options";

// 테스트 전용: 옛 메뉴 표의 입력 모양(FactInputs·SceneInput)으로 경험 항목을 만든다(src/db/test-db.ts처럼 테스트만 부른다).
// 서류 쪽 테스트가 예시 값을 그대로 두고 항목 표로 옮길 수 있게 한다.
// 옛 createFact처럼 기본은 미확인이다. 확인됨이면 직접 쓴 것(manual), 아니면 가져온 것(import)으로 만든다(저장소의 확인 규칙)

type Made = { ok: true; id: string } | { ok: false; reason: string };
type Options = { confirmed?: boolean; trackScopes?: Record<string, Scope> };

const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const own = (v: { startMonth: string | null; endMonth: string | null; isOngoing: boolean }): ItemPeriod => ({
  startMonth: v.startMonth,
  endMonth: v.endMonth,
  isOngoing: v.isOngoing,
});
function omit<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

async function add<K extends ItemKind>(db: Db, userId: string, kind: K, parentId: string | null, period: ItemPeriod, details: ItemInputDetails[K], options: Options): Promise<Made> {
  return createItem(db, userId, { kind, parentId, period, details, source: options.confirmed ? "manual" : "import", trackScopes: options.trackScopes });
}

// 경력의 담당 업무 항목을 이 목록으로 바꾼다(빈 줄은 건너뛴다)
export async function replaceDuties(db: Db, userId: string, jobId: string, duties: string[], options: Options = { confirmed: true }): Promise<void> {
  for (const item of await listItems(db, userId)) if (item.kind === "duty" && item.parentId === jobId) await deleteItem(db, userId, item.id);
  for (const line of duties) {
    const name = line.trim();
    if (name === "") continue;
    const made = await add(db, userId, "duty", jobId, NO_PERIOD, { name }, options);
    if (!made.ok) throw new Error(made.reason);
  }
}

export async function createFactItem<K extends FactKind>(db: Db, userId: string, kind: K, input: FactInputs[K], options: Options = {}): Promise<Made> {
  switch (kind) {
    case "education": {
      const v = input as FactInputs["education"];
      return add(db, userId, "education", null, educationPeriod(v), omit(v, ["startMonth", "endMonth"]), options);
    }
    case "course": {
      const v = input as FactInputs["course"];
      return add(db, userId, "course", null, coursePeriod(v), omit(v, ["startMonth", "endMonth"]), options);
    }
    case "job": {
      const v = input as FactInputs["job"];
      const made = await add(db, userId, "job", null, own(v), omit(v, ["startMonth", "endMonth", "isOngoing", "duties"]), options);
      if (made.ok) await replaceDuties(db, userId, made.id, v.duties, options);
      return made;
    }
    case "gap": {
      const v = input as FactInputs["gap"];
      const period = { startMonth: v.startMonth, endMonth: v.endMonth, isOngoing: v.startMonth !== null && v.endMonth === null };
      return add(db, userId, "gap", null, period, omit(v, ["startMonth", "endMonth"]), options);
    }
    case "credential": {
      const v = input as FactInputs["credential"];
      const period = { startMonth: v.month, endMonth: null, isOngoing: false };
      const details = omit(v, ["type", "month"]);
      return v.type === "award"
        ? add(db, userId, "award", null, period, { ...details, relatedItemId: null }, options)
        : add(db, userId, v.type, null, period, details, options);
    }
    case "project": {
      const v = input as FactInputs["project"];
      return add(db, userId, "project", v.parent?.id ?? null, own(v), omit(v, ["startMonth", "endMonth", "isOngoing", "parent"]), options);
    }
    case "activity": {
      const v = input as FactInputs["activity"];
      return add(db, userId, "activity", null, own(v), omit(v, ["startMonth", "endMonth", "isOngoing"]), options);
    }
  }
  throw new Error(`알 수 없는 종류: ${kind}`);
}

// 사례(장면)를 그 머리 아래 성과 한 줄로 만든다
export async function createSceneItem(db: Db, userId: string, input: SceneInput, options: Options = {}): Promise<Made> {
  return add(db, userId, "result", input.head.id, own(input), omit(input, ["head", "startMonth", "endMonth", "isOngoing"]), options);
}
