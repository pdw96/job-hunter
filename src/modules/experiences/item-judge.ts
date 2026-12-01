import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db/types";
import type { AiClient, AiFailure } from "@/modules/ai/client";
import { cleanCandidates } from "./judge";
import { itemHead, resultAsScene } from "./item-interview";
import { ancestorsOf } from "./item-tree";
import { type Item, listItems } from "./items-repo";
import type { RubricItem } from "./options";
import { items } from "./schema";
import { judgedEntry, JUDGED_ITEMS, requestSceneJudgement } from "./scene-judge";
import { canClose } from "./verification";

// 성과 항목의 AI 루브릭 판정과 금지 표현 후보. scene-judge와 같은 규칙이다:
// AI는 구체적인지만 판정하고 confirmed_at은 건드리지 않으며, 읽었을 때의 content_version 그대로일 때만 반영한다.
// 판정 칸(rubric·phraseCandidates·judgedAt)은 details 안에 있다.

type Ok = { ok: true };
type NotFound = { ok: false; reason: "not_found" };

const mine = (userId: string, id: string) => and(eq(items.id, id), eq(items.userId, userId), eq(items.kind, "result"));

// 보낸 글에 든 조상(머리·담당 업무)이 그대로일 때만 반영하는 조건
function unchanged(userId: string, ancestor: Item) {
  return sql`exists (select 1 from ${items} as a where a.id = ${ancestor.id} and a.user_id = ${userId} and a.content_version = ${ancestor.contentVersion})`;
}

export async function judgeResult(
  db: Db,
  ai: AiClient,
  userId: string,
  id: string,
  now: Date = new Date(),
): Promise<Ok | { ok: false; reason: "not_found" | "changed" | "over_limit" | AiFailure }> {
  const all = await listItems(db, userId);
  const byId = new Map(all.map((item) => [item.id, item]));
  const found = byId.get(id);
  if (!found || found.kind !== "result") return { ok: false, reason: "not_found" };
  const result = found as Item<"result">;
  const head = itemHead(all, id);
  if (!head) return { ok: false, reason: "not_found" };

  const judged = await requestSceneJudgement(db, ai, userId, resultAsScene(result, head), head, now);
  if (!judged.ok) return { ok: false, reason: judged.reason };
  const judgement = judged.judgement;
  const d = result.details;

  // 항목마다 DB 안에서 바꾼다. 닫았거나 적용하지 않는 항목은 그대로 둔다(그사이 닫았을 수도 있다)
  let rubric = sql`(${items.details} -> 'rubric')`;
  for (const item of JUDGED_ITEMS) {
    const entry = JSON.stringify(judgedEntry(judgement, item));
    rubric = sql`jsonb_set(${rubric}, ${`{${item}}`}::text[],
      case when ${items.details} #>> ${`{rubric,${item},status}`}::text[] in ('closed', 'na')
        then ${items.details} #> ${`{rubric,${item}}`}::text[]
        else ${entry}::jsonb end)`;
  }
  const candidates = cleanCandidates(judgement.phraseCandidates, d.bannedPhrases, d.dismissedPhrases);
  const details = sql`jsonb_set(jsonb_set(jsonb_set(${items.details}, '{rubric}', ${rubric}),
    '{phraseCandidates}', ${JSON.stringify(candidates)}::jsonb),
    '{judgedAt}', ${JSON.stringify(now.toISOString())}::jsonb)`;

  const guarded = ancestorsOf(byId, id).filter((item) => item.id === head.ref.id || item.kind === "duty");
  const updated = await db
    .update(items)
    .set({ details })
    .where(
      and(
        mine(userId, id),
        eq(items.contentVersion, result.contentVersion),
        // 보낸 증빙 메모 그대로일 때만. 증빙 메모는 내용 버전을 올리지 않지만 증빙 판정에는 쓰인다
        sql`${items.details} ->> 'evidenceNote' is not distinct from ${d.evidenceNote}::text`,
        ...guarded.map((ancestor) => unchanged(userId, ancestor)),
      ),
    )
    .returning({ id: items.id });
  return updated.length > 0 ? { ok: true } : { ok: false, reason: "changed" };
}

// 항목 하나를 닫거나 다시 연다. 그 항목 하나만 DB 안에서 바꾼다(그 사이 다시 계산된 판정을 덮어쓰지 않는다)
export async function setResultRubricClosed(
  db: Db,
  userId: string,
  id: string,
  item: RubricItem,
  closed: boolean,
): Promise<Ok | NotFound | { ok: false; reason: "not_allowed" }> {
  const [current] = await db.select({ id: items.id }).from(items).where(mine(userId, id)).limit(1);
  if (!current) return { ok: false, reason: "not_found" };
  if (!canClose("project", item)) return { ok: false, reason: "not_allowed" };

  const entry = JSON.stringify({ status: closed ? "closed" : "unjudged", note: null });
  await db
    .update(items)
    .set({
      details: sql`jsonb_set(${items.details}, ${`{rubric,${item}}`}::text[], ${entry}::jsonb)`,
      updatedAt: new Date(),
    })
    .where(
      closed
        ? mine(userId, id)
        : // 다시 열기는 닫혀 있을 때만. 이미 열려 있으면 판정을 건드리지 않는다
          and(mine(userId, id), sql`${items.details} #>> ${`{rubric,${item},status}`}::text[] = 'closed'`),
    );
  return { ok: true };
}

// 후보를 승인하면 금지 표현이 되고, 거절하면 기억해 두고 다시 제안받지 않는다. 사용자가 승인한 것만 금지 표현이 된다
export async function decideResultPhrase(db: Db, userId: string, id: string, phrase: string, approve: boolean): Promise<Ok | NotFound> {
  const [row] = await db.select().from(items).where(mine(userId, id)).limit(1);
  if (!row) return { ok: false, reason: "not_found" };
  const d = row.details as Item<"result">["details"];
  if (!d.phraseCandidates.includes(phrase)) return { ok: false, reason: "not_found" };

  const remaining = d.phraseCandidates.filter((candidate) => candidate !== phrase);
  const next = approve
    ? { phraseCandidates: remaining, bannedPhrases: [...new Set([...d.bannedPhrases, phrase])] }
    : { phraseCandidates: remaining, dismissedPhrases: [...new Set([...d.dismissedPhrases, phrase])].slice(-100) };
  await db
    .update(items)
    // 바꾸는 칸만 합쳐 넣는다(그 사이 다시 계산된 판정 칸을 덮어쓰지 않는다)
    .set({ details: sql`${items.details} || ${JSON.stringify(next)}::jsonb`, updatedAt: new Date() })
    .where(mine(userId, id));
  return { ok: true };
}
