import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db/types";
import type { AiClient, AiFailure } from "@/modules/ai/client";
import { listTracks } from "@/modules/tracks/repo";
import {
  activityLabels,
  courseLabels,
  coursePeriod,
  educationLabels,
  educationPeriod,
  type HeadLabels,
  jobLabels,
  projectLabels,
} from "./head-labels";
import { type AnswerResult, appendAnswer, firstQuestion, getInterview } from "./interview";
import { listItemClaims } from "./item-claims-repo";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import { canPlace, type ItemKind } from "./item-kinds";
import { ancestorsOf } from "./item-tree";
import { type Item, getItem, listItems } from "./items-repo";
import type { SceneInput } from "./record-input";
import {
  buildInterviewContext,
  type ExistingScene,
  requestSceneDraft,
  type SceneDraftWarnings,
} from "./scene-interview";
import type { SceneHead } from "./scene-head";
import type { HeadPeriod } from "./scene-rules";
import { interviews, items } from "./schema";

// 항목(experiences_items)의 성과 인터뷰. AI를 부르는 부분(질문·초안 정리)은 scene-interview와 같고, 여기서는 머리와 보완 대상을 항목 나무에서 읽는다.
// 정리한 초안은 저장하지 않고 돌려준다. 사용자가 성과 폼에서 확인하고 저장한다.

const HEAD_KINDS: readonly ItemKind[] = ["job", "project", "activity", "education", "course"];

const periodOf = (item: Item): HeadPeriod => item.period;

function headLabels(head: Item): { labels: HeadLabels; period: HeadPeriod } {
  switch (head.kind) {
    case "job":
      return { labels: jobLabels((head as Item<"job">).details), period: periodOf(head) };
    case "project":
      return { labels: projectLabels((head as Item<"project">).details), period: periodOf(head) };
    case "education": {
      const details = (head as Item<"education">).details;
      return { labels: educationLabels(details), period: educationPeriod({ ...details, ...head.period }) };
    }
    case "course": {
      const details = (head as Item<"course">).details;
      return { labels: courseLabels(details), period: coursePeriod({ ...details, ...head.period }) };
    }
    default:
      return { labels: activityLabels((head as Item<"activity">).details), period: periodOf(head) };
  }
}

// id의 가장 가까운 머리를 AI에게 보일 모양으로. id가 성과면 그 부모에서 찾는다. 담당 업무를 지나면 `["담당 업무", 이름]`을 덧붙인다.
// 연락처·증빙 메모·학교 소재지·학점은 담지 않는다
export function itemHead(all: Item[], id: string): SceneHead | null {
  const byId = new Map(all.map((item) => [item.id, item]));
  const self = byId.get(id);
  if (!self) return null;
  const start = self.kind === "result" ? (self.parentId === null ? undefined : byId.get(self.parentId)) : self;
  if (!start) return null;
  const chain = [start, ...ancestorsOf(byId, start.id)];
  const head = chain.find((item) => HEAD_KINDS.includes(item.kind));
  if (!head) return null;
  const duty = chain.find((item) => item.kind === "duty") as Item<"duty"> | undefined;
  const { labels, period } = headLabels(head);
  return {
    ref: { kind: head.kind as "job", id: head.id },
    isConfirmed: head.isConfirmed,
    contentVersion: head.contentVersion,
    period,
    labels: duty ? [...labels, ["담당 업무", duty.details.name]] : labels,
  };
}

// 성과 항목을 장면 글 모양으로(AI에게 보낼 때). 판정 칸(루브릭 등)은 뺀다
export function resultAsScene(item: Item<"result">, head: SceneHead): SceneInput {
  const d = item.details;
  return {
    head: head.ref,
    title: d.title,
    startMonth: item.period.startMonth,
    endMonth: item.period.endMonth,
    isOngoing: item.period.isOngoing,
    situation: d.situation,
    judgment: d.judgment,
    actions: d.actions,
    result: d.result,
    lessons: d.lessons,
    metrics: d.metrics,
    notDone: d.notDone,
    bannedPhrases: d.bannedPhrases,
    evidenceNote: d.evidenceNote,
    tags: d.tags,
  };
}

type Target = { head: SceneHead; existing: (ExistingScene & { item: Item<"result"> }) | null; parentId: string };

// 인터뷰 대상: 성과 id면 보완, 아니면 그 부모 아래 새 성과. 머리를 못 찾으면 null
async function loadTarget(db: Db, userId: string, itemId: string): Promise<Target | null> {
  const all = await listItems(db, userId);
  const item = all.find((candidate) => candidate.id === itemId);
  if (!item) return null;
  const head = itemHead(all, itemId);
  if (!head) return null;
  if (item.kind !== "result") {
    return canPlace("result", item.kind) ? { head, existing: null, parentId: item.id } : null;
  }
  const result = item as Item<"result">;
  const toFix = (await listItemClaims(db, userId, result.id)).filter((claim) => claim.status === "needs_fix");
  return {
    head,
    existing: { item: result, scene: resultAsScene(result, head), rubric: result.details.rubric, needsFixQuotes: toFix.map((claim) => claim.quote) },
    parentId: result.parentId as string,
  };
}

const contextOf = (db: Db, userId: string, target: Target, trackId: string | null) =>
  buildInterviewContext(db, userId, target.head, target.existing, trackId);

export async function startItemInterview(
  db: Db,
  ai: AiClient,
  userId: string,
  target: { parentId: string } | { resultId: string },
  trackId: string | null,
  now: Date = new Date(),
): Promise<{ ok: true; id: string; message: string } | { ok: false; reason: "not_found" | "over_limit" | AiFailure }> {
  const itemId = "resultId" in target ? target.resultId : target.parentId;
  const found = typeof itemId === "string" && itemId !== "" ? await getItem(db, userId, itemId) : null;
  // 보완은 성과로, 새 성과는 성과를 둘 수 있는 부모로만 시작한다
  if (!found || ("resultId" in target ? found.kind !== "result" : found.kind === "result")) return { ok: false, reason: "not_found" };
  const loaded = await loadTarget(db, userId, found.id);
  if (!loaded) return { ok: false, reason: "not_found" };
  if (trackId && !(await listTracks(db, userId)).some((track) => track.id === trackId)) return { ok: false, reason: "not_found" };

  const result = await firstQuestion(db, ai, userId, await contextOf(db, userId, loaded, trackId), now);
  if (!result.ok) return result;

  // AI를 기다리는 사이 항목이 지워졌을 수 있다. 잠그고 다시 본 뒤 넣는다
  const id = randomUUID();
  const saved = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: items.id }).from(items).where(and(eq(items.id, found.id), eq(items.userId, userId))).for("update");
    if (rows.length === 0) return false;
    await tx.insert(interviews).values({
      id,
      userId,
      itemId: found.id,
      trackId,
      messages: [{ role: "assistant", text: result.message }],
    });
    return true;
  });
  if (!saved) return { ok: false, reason: "not_found" };
  return { ok: true, id, message: result.message };
}

export async function answerItemInterview(
  db: Db,
  ai: AiClient,
  userId: string,
  interviewId: string,
  text: string,
  now: Date = new Date(),
): Promise<AnswerResult | { ok: false; reason: "no_head" }> {
  const interview = await getInterview(db, userId, interviewId);
  if (!interview || interview.itemId === null) return { ok: false, reason: "not_found" };
  if (!(await getItem(db, userId, interview.itemId))) return { ok: false, reason: "not_found" };
  const target = await loadTarget(db, userId, interview.itemId);
  if (!target) return { ok: false, reason: "no_head" };
  return appendAnswer(db, ai, userId, interview, text, () => contextOf(db, userId, target, interview.trackId), now);
}

export type ResultDraft = { details: ItemInputDetails["result"]; period: ItemPeriod };

// 인터뷰의 대화를 성과 초안으로 정리한다. 항목은 만들지도 고치지도 않는다(사용자가 폼에서 확인하고 저장한다)
export async function draftResultFromInterview(
  db: Db,
  ai: AiClient,
  userId: string,
  interviewId: string,
  now: Date = new Date(),
): Promise<
  | { ok: true; draft: ResultDraft; warnings: SceneDraftWarnings; resultId: string | null; parentId: string }
  | { ok: false; reason: "not_found" | "empty" | "no_head" | "over_limit" | AiFailure }
> {
  const interview = await getInterview(db, userId, interviewId);
  if (!interview || interview.itemId === null) return { ok: false, reason: "not_found" };
  if (!interview.messages.some((message) => message.role === "user")) return { ok: false, reason: "empty" };
  if (!(await getItem(db, userId, interview.itemId))) return { ok: false, reason: "not_found" };
  const target = await loadTarget(db, userId, interview.itemId);
  if (!target) return { ok: false, reason: "no_head" };

  const result = await requestSceneDraft(db, ai, userId, interview.messages, target.head, target.existing?.scene ?? null, now);
  if (!result.ok) return result;
  // 머리·기간 칸은 표의 칸이라 details에서 뺀다
  const { startMonth, endMonth, isOngoing } = result.draft;
  const details: Record<string, unknown> = { ...result.draft };
  for (const key of ["head", "startMonth", "endMonth", "isOngoing"]) delete details[key];
  return {
    ok: true,
    draft: { details: details as ItemInputDetails["result"], period: { startMonth, endMonth, isOngoing } },
    warnings: result.warnings,
    resultId: target.existing?.item.id ?? null,
    parentId: target.parentId,
  };
}
