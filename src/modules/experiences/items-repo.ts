import { randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/types";
import { ownsTrack } from "../tracks/repo";
import { subjectOfItem } from "./claims";
import { hasOpenItemClaims, syncItemClaimsAfterEdit } from "./item-claims-repo";
import { ITEM_CONTENT_FIELDS, type ItemDetails, type ItemInputDetails, type ItemPeriod } from "./item-input";
import { canPlace, type ItemKind } from "./item-kinds";
import type { Scope } from "./options";
import type { RecordSource } from "./record-options";
import { statuses, withStatuses } from "./rubric-store";
import { scenePeriodStatus } from "./scene-rules";
import { items, type StoredRubric } from "./schema";
import { initialRubric, rubricAfterContentEdit } from "./verification";

// 경험 항목(experiences_items)의 저장. 모든 쓰기는 트랜잭션 안에서 하고, 부모는 늘 본인 항목이어야 하며 놓이는 곳 규칙(PLACEMENT)을 지킨다.

export type Item<K extends ItemKind = ItemKind> = {
  id: string;
  kind: K;
  parentId: string | null;
  position: number;
  period: ItemPeriod;
  details: ItemDetails[K];
  isConfirmed: boolean;
  source: RecordSource;
  contentVersion: number;
  trackScopes: Record<string, Scope>;
  movedFrom: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type Row = typeof items.$inferSelect;
type NotFound = { ok: false; reason: "not_found" };
type Ok = { ok: true };

const mine = (userId: string, id: string) => and(eq(items.id, id), eq(items.userId, userId));
const periodOf = (row: { startMonth: string | null; endMonth: string | null; isOngoing: boolean }): ItemPeriod => ({
  startMonth: row.startMonth,
  endMonth: row.endMonth,
  isOngoing: row.isOngoing,
});
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function toItem(row: Row): Item {
  return {
    id: row.id,
    kind: row.kind,
    parentId: row.parentId,
    position: row.position,
    period: periodOf(row),
    details: row.details as ItemDetails[ItemKind],
    isConfirmed: row.confirmedAt !== null,
    source: row.source,
    contentVersion: row.contentVersion,
    trackScopes: row.trackScopes,
    movedFrom: row.movedFrom,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function loadParent(tx: Tx, userId: string, parentId: string): Promise<Row | null> {
  const [row] = await tx.select().from(items).where(mine(userId, parentId)).limit(1);
  return row ?? null;
}

// 성과의 기간이 비면 가장 가까운 조상 중 시작 월이 있는 기간을 빌린다
async function borrowedPeriod(tx: Tx, userId: string, parentId: string | null): Promise<ItemPeriod> {
  let cursor = parentId;
  for (let depth = 0; cursor && depth < 10; depth++) {
    const row = await loadParent(tx, userId, cursor);
    if (!row) break;
    if (row.startMonth !== null) return periodOf(row);
    cursor = row.parentId;
  }
  return { startMonth: null, endMonth: null, isOngoing: false };
}

// 경력의 주장은 담당 업무 이름에서 찾으므로, 경력이면 자식 담당 업무를 불러 대상 글을 만든다
async function subjectOfRow(tx: Tx, row: Row) {
  const children =
    row.kind === "job"
      ? await tx.select().from(items).where(and(eq(items.parentId, row.id), eq(items.kind, "duty"))).orderBy(asc(items.position), asc(items.createdAt))
      : [];
  return subjectOfItem(toItem(row), children.map(toItem));
}

export async function listItems(db: Db, userId: string): Promise<Item[]> {
  const rows = await db.select().from(items).where(eq(items.userId, userId)).orderBy(asc(items.position), asc(items.createdAt));
  return rows.map(toItem);
}

export async function getItem(db: Db, userId: string, id: string): Promise<Item | null> {
  const [row] = await db.select().from(items).where(mine(userId, id)).limit(1);
  return row ? toItem(row) : null;
}

export async function countItems(db: Db, userId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(items).where(eq(items.userId, userId));
  return row?.n ?? 0;
}

export async function createItem<K extends ItemKind>(
  db: Db,
  userId: string,
  input: {
    kind: K;
    parentId: string | null;
    period: ItemPeriod;
    details: ItemInputDetails[K];
    source?: RecordSource;
    trackScopes?: Record<string, Scope>;
    id?: string;
  },
): Promise<{ ok: true; id: string } | { ok: false; reason: "bad_parent" }> {
  return db.transaction(async (tx) => {
    let parentKind: ItemKind | null = null;
    if (input.parentId !== null) {
      const parent = await loadParent(tx, userId, input.parentId);
      if (!parent) return { ok: false as const, reason: "bad_parent" as const };
      parentKind = parent.kind;
    }
    if (!canPlace(input.kind, parentKind)) return { ok: false as const, reason: "bad_parent" as const };

    const siblings = await tx
      .select({ next: sql<number>`coalesce(max(${items.position}), -1) + 1` })
      .from(items)
      .where(and(eq(items.userId, userId), input.parentId === null ? sql`${items.parentId} is null` : eq(items.parentId, input.parentId)));
    const source = input.source ?? "manual";
    let details: Record<string, unknown> = input.details as Record<string, unknown>;
    if (input.kind === "result") {
      const range = input.period.startMonth === null ? await borrowedPeriod(tx, userId, input.parentId) : input.period;
      details = {
        ...details,
        rubric: withStatuses(initialRubric("project", scenePeriodStatus(input.period, range))),
        phraseCandidates: [],
        dismissedPhrases: [],
        judgedAt: null,
      };
    }
    const id = input.id ?? randomUUID();
    await tx.insert(items).values({
      id,
      userId,
      kind: input.kind,
      parentId: input.parentId,
      position: Number(siblings[0]?.next ?? 0),
      startMonth: input.period.startMonth,
      endMonth: input.period.endMonth,
      isOngoing: input.period.isOngoing,
      details,
      confirmedAt: source === "import" ? null : new Date(),
      source,
      trackScopes: input.trackScopes ?? {},
    });
    return { ok: true as const, id };
  });
}

export async function updateItem(
  db: Db,
  userId: string,
  id: string,
  value: { period: ItemPeriod; details: ItemInputDetails[ItemKind] },
): Promise<Ok | NotFound> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(items).where(mine(userId, id)).limit(1);
    if (!current) return { ok: false as const, reason: "not_found" as const };

    const before = { ...current.details, ...periodOf(current) } as Record<string, unknown>;
    const after: Record<string, unknown> = { ...(value.details as Record<string, unknown>), ...value.period };
    const changed = ITEM_CONTENT_FIELDS[current.kind].some((key) => !sameValue(before[key], after[key]));

    let details: Record<string, unknown> = value.details as Record<string, unknown>;
    let contentVersion = current.contentVersion;
    if (current.kind === "result") {
      // 시스템 칸(루브릭·후보·판정 시각)은 입력이 받지 않으므로 저장된 것을 이어 받는다
      const old = current.details as unknown as ItemDetails["result"];
      const range = value.period.startMonth === null ? await borrowedPeriod(tx, userId, current.parentId) : value.period;
      const periodStatus = scenePeriodStatus(value.period, range);
      const evidenceNoteChanged = !sameValue(before.evidenceNote, after.evidenceNote);
      if (changed) {
        details = {
          ...details,
          rubric: withStatuses(rubricAfterContentEdit("project", statuses(old.rubric), periodStatus), old.rubric),
          phraseCandidates: [],
          dismissedPhrases: old.dismissedPhrases,
          judgedAt: null,
        };
      } else {
        // 증빙 메모만 바뀌면 증빙 판정만 처음으로 돌린다(닫은 것은 그대로)
        const rubric: StoredRubric = evidenceNoteChanged
          ? { ...old.rubric, evidence: old.rubric.evidence.status === "closed" ? old.rubric.evidence : { status: "unjudged", note: null } }
          : old.rubric;
        details = { ...details, rubric, phraseCandidates: old.phraseCandidates, dismissedPhrases: old.dismissedPhrases, judgedAt: evidenceNoteChanged ? null : old.judgedAt };
      }
    }
    if (changed) contentVersion += 1;

    const saved = { startMonth: value.period.startMonth, endMonth: value.period.endMonth, isOngoing: value.period.isOngoing, details };
    await tx
      .update(items)
      .set({ ...saved, contentVersion, updatedAt: new Date() })
      .where(mine(userId, id));

    // 주장을 새 내용에 맞춘 뒤, 열린 주장이 남아 있으면 미확인으로 두고 없으면 확인으로 채운다
    const [row] = await tx.select().from(items).where(mine(userId, id)).limit(1);
    await syncItemClaimsAfterEdit(tx, id, await subjectOfRow(tx, row));
    const blocked = await hasOpenItemClaims(tx, id);
    await tx.update(items).set({ confirmedAt: blocked ? null : new Date() }).where(mine(userId, id));

    // 담당 업무 이름이 바뀌면 경력의 대상 글이 바뀐다
    if (current.kind === "duty" && current.parentId) {
      const [parent] = await tx.select().from(items).where(mine(userId, current.parentId)).limit(1);
      if (parent?.kind === "job") {
        await syncItemClaimsAfterEdit(tx, parent.id, await subjectOfRow(tx, parent));
        if (await hasOpenItemClaims(tx, parent.id)) await tx.update(items).set({ confirmedAt: null }).where(mine(userId, parent.id));
      }
    }
    return { ok: true as const };
  });
}

const siblingsOf = (tx: Tx, userId: string, parentId: string | null) =>
  tx
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.userId, userId), parentId === null ? sql`${items.parentId} is null` : eq(items.parentId, parentId)))
    .orderBy(asc(items.position), asc(items.createdAt));

async function renumber(tx: Tx, userId: string, ids: string[]) {
  for (const [position, id] of ids.entries()) await tx.update(items).set({ position }).where(mine(userId, id));
}

export async function moveItem(
  db: Db,
  userId: string,
  id: string,
  to: { parentId: string | null; index: number },
): Promise<Ok | { ok: false; reason: "not_found" | "bad_parent" }> {
  return db.transaction(async (tx) => {
    const all = await tx.select().from(items).where(eq(items.userId, userId));
    const byId = new Map(all.map((row) => [row.id, row]));
    const current = byId.get(id);
    if (!current) return { ok: false as const, reason: "not_found" as const };

    let parentKind: ItemKind | null = null;
    if (to.parentId !== null) {
      const parent = byId.get(to.parentId);
      if (!parent) return { ok: false as const, reason: "bad_parent" as const };
      // 새 부모의 조상 사슬(자기 포함)에 옮길 항목이 있으면 자기 자손 아래다
      for (let cursor: Row | undefined = parent, depth = 0; cursor && depth <= all.length; depth++) {
        if (cursor.id === id) return { ok: false as const, reason: "bad_parent" as const };
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      parentKind = parent.kind;
    }
    if (!canPlace(current.kind, parentKind)) return { ok: false as const, reason: "bad_parent" as const };

    const oldParentId = current.parentId;
    const target = (await siblingsOf(tx, userId, to.parentId)).map((row) => row.id).filter((sibling) => sibling !== id);
    const index = Math.max(0, Math.min(Math.trunc(to.index) || 0, target.length));
    target.splice(index, 0, id);
    await tx.update(items).set({ parentId: to.parentId }).where(mine(userId, id));
    await renumber(tx, userId, target);
    if (oldParentId !== to.parentId) {
      await renumber(tx, userId, (await siblingsOf(tx, userId, oldParentId)).map((row) => row.id));
    }
    return { ok: true as const };
  });
}

async function descendantIds(tx: Tx, userId: string, id: string): Promise<string[] | null> {
  const all = await tx.select({ id: items.id, parentId: items.parentId }).from(items).where(eq(items.userId, userId));
  if (!all.some((row) => row.id === id)) return null;
  const found: string[] = [];
  let frontier = [id];
  while (frontier.length > 0) {
    const next = all.filter((row) => row.parentId !== null && frontier.includes(row.parentId)).map((row) => row.id);
    found.push(...next);
    frontier = next;
  }
  return found;
}

export async function countDescendants(db: Db, userId: string, id: string): Promise<number | null> {
  return (await descendantIds(db, userId, id))?.length ?? null;
}

// 자손은 FK의 cascade로 함께 지워진다. removed는 함께 지워진 자손 수
export async function deleteItem(db: Db, userId: string, id: string): Promise<{ ok: true; removed: number } | NotFound> {
  return db.transaction(async (tx) => {
    const descendants = await descendantIds(tx, userId, id);
    if (descendants === null) return { ok: false as const, reason: "not_found" as const };
    const [row] = await tx.select({ parentId: items.parentId }).from(items).where(mine(userId, id)).limit(1);
    await tx.delete(items).where(mine(userId, id));
    await renumber(tx, userId, (await siblingsOf(tx, userId, row?.parentId ?? null)).map((s) => s.id));
    return { ok: true as const, removed: descendants.length };
  });
}

export async function confirmItem(db: Db, userId: string, id: string): Promise<Ok | { ok: false; reason: "not_found" | "open_claims" }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ id: items.id, kind: items.kind }).from(items).where(mine(userId, id)).limit(1);
    if (!row) return { ok: false as const, reason: "not_found" as const };
    if (await hasOpenItemClaims(tx, id)) return { ok: false as const, reason: "open_claims" as const };
    await tx.update(items).set({ confirmedAt: new Date(), updatedAt: new Date() }).where(mine(userId, id));
    // 경력을 확인하면 아직 미확인인 담당 업무도 함께 확인한다(담당 업무는 주장이 없고, 이름은 경력의 주장이 덮는다)
    if (row.kind === "job") {
      await tx
        .update(items)
        .set({ confirmedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(items.userId, userId), eq(items.parentId, id), eq(items.kind, "duty"), sql`${items.confirmedAt} is null`));
    }
    return { ok: true as const };
  });
}

export async function setItemTrackScope(db: Db, userId: string, id: string, trackId: string, scope: Scope): Promise<Ok | NotFound> {
  const [owned] = await db.select({ id: items.id }).from(items).where(mine(userId, id)).limit(1);
  if (!owned || !(await ownsTrack(db, userId, trackId))) return { ok: false, reason: "not_found" };
  await db
    .update(items)
    .set({ trackScopes: sql`jsonb_set(${items.trackScopes}, ARRAY[${trackId}]::text[], to_jsonb(${scope}::text))`, updatedAt: new Date() })
    .where(mine(userId, id));
  return { ok: true };
}
