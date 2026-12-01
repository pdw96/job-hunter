import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/types";
import {
  type Claim,
  type ClaimStatus,
  type ClaimSubject,
  claimsAfterEdit,
  type FoundClaim,
  proseContains,
  quotePieces,
  subjectOfItem,
} from "./claims";
import type { ClaimAnswer } from "./claims-repo";
import type { ItemDetails } from "./item-input";
import { LIMITS } from "./options";
import { statuses, withStatuses } from "./rubric-store";
import { scenePeriodStatus } from "./scene-rules";
import { itemClaims, items } from "./schema";
import { rubricAfterContentEdit } from "./verification";

// 항목(experiences_items)의 주장 저장과 답 처리. record-claims-repo.ts를 주인 항목 하나로 옮긴 것.
// 사용자 id를 받는 함수는 모두 항목이 그 사용자 것인지 확인한다.

type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type Row = typeof items.$inferSelect;
export type PreparedClaims = (FoundClaim & { status?: ClaimStatus })[];

const OPEN: ClaimStatus[] = ["pending", "needs_fix"];
type AnswerResult = { ok: true; status: ClaimStatus } | { ok: false; reason: "not_found" | "not_allowed" | "banned_full" };

const toClaim = (row: typeof itemClaims.$inferSelect): Claim => ({
  id: row.id,
  kind: row.kind,
  quote: row.quote,
  phrase: row.phrase,
  origin: row.origin,
  status: row.status,
});

const periodOf = (row: Row) => ({ startMonth: row.startMonth, endMonth: row.endMonth, isOngoing: row.isOngoing });

// 항목과 그 자식들로 대상 글을 만든다. 자식은 경력(담당 업무)만 쓴다
export async function subjectOfRow(tx: Tx, row: Row, override?: Record<string, unknown>): Promise<ClaimSubject> {
  const children =
    row.kind === "job"
      ? await tx.select().from(items).where(and(eq(items.parentId, row.id), eq(items.kind, "duty"))).orderBy(asc(items.position), asc(items.createdAt))
      : [];
  const details = { ...(row.details as object), ...override } as ItemDetails[typeof row.kind];
  return subjectOfItem(
    { kind: row.kind, period: periodOf(row), details },
    children.map((child) => ({ kind: child.kind, details: child.details as ItemDetails[typeof child.kind] })),
  );
}

// 성과의 기간이 비면 가장 가까운 조상 중 시작 월이 있는 기간을 빌린다
export async function borrowedPeriod(tx: Tx, userId: string, parentId: string | null) {
  let cursor = parentId;
  for (let depth = 0; cursor && depth < 10; depth++) {
    const [parent] = await tx.select().from(items).where(and(eq(items.id, cursor), eq(items.userId, userId))).limit(1);
    if (!parent) break;
    if (parent.startMonth !== null) return periodOf(parent);
    cursor = parent.parentId;
  }
  return { startMonth: null, endMonth: null, isOngoing: false };
}

export async function listItemClaims(db: Tx, userId: string, itemId: string): Promise<Claim[]> {
  const rows = await db
    .select()
    .from(itemClaims)
    .where(and(eq(itemClaims.itemId, itemId), eq(itemClaims.userId, userId)))
    .orderBy(asc(itemClaims.position), asc(itemClaims.createdAt));
  return rows.map(toClaim);
}

// 사용자의 모든 항목 주장을 한 번에 읽어 항목별로 묶는다(항목 안 순서는 listItemClaims와 같다)
export async function listItemClaimsByItem(db: Tx, userId: string): Promise<Map<string, Claim[]>> {
  const rows = await db
    .select()
    .from(itemClaims)
    .where(eq(itemClaims.userId, userId))
    .orderBy(asc(itemClaims.itemId), asc(itemClaims.position), asc(itemClaims.createdAt));
  const byItem = new Map<string, Claim[]>();
  for (const row of rows) {
    const list = byItem.get(row.itemId) ?? [];
    list.push(toClaim(row));
    byItem.set(row.itemId, list);
  }
  return byItem;
}

// 항목을 만들 때 주장을 넣는다. 처음부터 고쳐야 하는 것은 needs_fix로 시작한다. 항목이 사용자 것이 아니면 아무것도 넣지 않는다
export async function insertItemClaims(tx: Tx, userId: string, itemId: string, claims: PreparedClaims, startPosition = 0): Promise<void> {
  if (claims.length === 0) return;
  const [owned] = await tx.select({ id: items.id }).from(items).where(and(eq(items.id, itemId), eq(items.userId, userId))).limit(1);
  if (!owned) return;
  await tx.insert(itemClaims).values(
    claims.map((claim, index) => ({
      id: randomUUID(),
      userId,
      itemId,
      kind: claim.kind,
      quote: claim.quote,
      phrase: claim.phrase,
      origin: claim.origin,
      status: claim.status ?? ("pending" as const),
      position: startPosition + index,
    })),
  );
}

// 항목의 내용을 고친 뒤 주장을 맞춘다. 소유자는 부르는 쪽이 확인했다
export async function syncItemClaimsAfterEdit(tx: Tx, itemId: string, subject: ClaimSubject): Promise<void> {
  // 가져온(import·migrate) 항목만 주장을 맞춘다. 직접 쓴 것과 인터뷰로 만든 것에는 주장이 없다
  const [owner] = await tx.select({ userId: items.userId, source: items.source }).from(items).where(eq(items.id, itemId)).limit(1);
  if (!owner || (owner.source !== "import" && owner.source !== "migrate")) return;
  const rows = await tx.select().from(itemClaims).where(eq(itemClaims.itemId, itemId));
  const { updates, deletes, adds } = claimsAfterEdit(rows.map(toClaim), subject);
  for (const { id, status } of updates) {
    await tx.update(itemClaims).set({ status, updatedAt: new Date() }).where(eq(itemClaims.id, id));
  }
  if (deletes.length > 0) await tx.delete(itemClaims).where(inArray(itemClaims.id, deletes));
  if (adds.length === 0) return;
  await insertItemClaims(tx, owner.userId, itemId, adds, rows.length);
}

// 열린 주장(대기, 고쳐야 함)이 있는가
export async function hasOpenItemClaims(tx: Tx, itemId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: itemClaims.id })
    .from(itemClaims)
    .where(and(eq(itemClaims.itemId, itemId), inArray(itemClaims.status, OPEN)))
    .limit(1);
  return rows.length > 0;
}

// 항목별 열린 주장 수(항목 id → 수)
export async function countOpenItemClaims(tx: Tx, userId: string): Promise<Record<string, number>> {
  const rows = await tx
    .select({ itemId: itemClaims.itemId, value: sql<number>`count(*)::int` })
    .from(itemClaims)
    .where(and(eq(itemClaims.userId, userId), inArray(itemClaims.status, OPEN)))
    .groupBy(itemClaims.itemId);
  return Object.fromEntries(rows.map((row) => [row.itemId, row.value]));
}

const bannedOf = (row: Row): string[] => ((row.details as { bannedPhrases?: string[] }).bannedPhrases ?? []) as string[];

// 주장에 답한다. 규칙은 answerRecordClaim과 같다:
// unknown은 성과의 수치 줄이면 그 줄을 지우고 내용을 바꾼 것으로 다룬다. 경력·프로젝트에는 수치 줄이 없어 unknown은 needs_fix가 된다
export async function answerItemClaim(db: Db, userId: string, claimId: string, answer: ClaimAnswer): Promise<AnswerResult> {
  return db.transaction(async (trx) => {
    const tx = trx as unknown as Db;
    const [claim] = await tx.select().from(itemClaims).where(and(eq(itemClaims.id, claimId), eq(itemClaims.userId, userId))).limit(1);
    if (!claim) return { ok: false as const, reason: "not_found" as const };
    const [item] = await tx.select().from(items).where(and(eq(items.id, claim.itemId), eq(items.userId, userId))).limit(1);
    if (!item) return { ok: false as const, reason: "not_found" as const };

    if (claim.status !== "pending" && claim.status !== "needs_fix") return { ok: false as const, reason: "not_allowed" as const };
    if (answer === "unknown" && claim.kind !== "metric") return { ok: false as const, reason: "not_allowed" as const };
    if (answer === "exaggerated" && claim.kind !== "role" && !claim.phrase) return { ok: false as const, reason: "not_allowed" as const };
    const banned = bannedOf(item);
    if (answer === "exaggerated" && claim.phrase && !banned.includes(claim.phrase) && banned.length >= LIMITS.bannedPhrases) {
      return { ok: false as const, reason: "banned_full" as const };
    }

    let status: ClaimStatus = answer === "confirm" ? "confirmed" : "needs_fix";
    let remainingMetrics: { text: string; basis: string | null }[] | null = null;

    if (answer === "unknown" && item.kind === "result") {
      // 수치 칸의 줄이면 그 줄을 지운다. 같은 구절이 본문에도 남아 있으면 닫지 않고 고쳐야 할 것으로 둔다
      const details = item.details as ItemDetails["result"];
      const remaining = details.metrics.filter((metric) => !quotePieces(metric.text).includes(claim.quote));
      if (remaining.length !== details.metrics.length) {
        await tx
          .update(items)
          .set({
            details: {
              ...details,
              metrics: remaining,
              phraseCandidates: [],
              judgedAt: null,
              rubric: withStatuses(
                rubricAfterContentEdit("project", statuses(details.rubric), scenePeriodStatus(periodOf(item), item.startMonth !== null ? periodOf(item) : await borrowedPeriod(tx, userId, item.parentId))),
                details.rubric,
              ),
            },
            contentVersion: item.contentVersion + 1,
            confirmedAt: null,
            updatedAt: new Date(),
          })
          .where(and(eq(items.id, item.id), eq(items.userId, userId)));
        remainingMetrics = remaining;
        if (!proseContains(await subjectOfRow(tx, item, { metrics: remaining }), claim.quote)) status = "removed";
      }
    }
    if (answer === "exaggerated" && claim.phrase) {
      // 사용자가 직접 과장이라고 했으므로 후보를 거치지 않고 바로 금지 표현에 넣는다. 지금 저장된 details를 다시 읽어 바로 위 수정을 잃지 않는다
      const [latest] = await tx.select().from(items).where(and(eq(items.id, item.id), eq(items.userId, userId))).limit(1);
      const base = latest ?? item;
      await tx
        .update(items)
        .set({ details: { ...(base.details as object), bannedPhrases: [...new Set([...bannedOf(base), claim.phrase])] }, updatedAt: new Date() })
        .where(and(eq(items.id, item.id), eq(items.userId, userId)));
    }

    await tx.update(itemClaims).set({ status, updatedAt: new Date() }).where(eq(itemClaims.id, claim.id));
    // 수치 줄을 지웠으면 그 줄에서 나온 다른 주장도 남은 내용에 맞춘다
    if (remainingMetrics) await syncItemClaimsAfterEdit(tx, item.id, await subjectOfRow(tx, item, { metrics: remainingMetrics }));
    return { ok: true as const, status };
  });
}
