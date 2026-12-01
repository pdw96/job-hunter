import type { Db } from "@/db/types";
import type { AiClient } from "@/modules/ai/client";
import type { ClaimAnswer } from "./claims-repo";
import { finishInterview, getInterview } from "./interview";
import { answerItemClaim } from "./item-claims-repo";
import { validateItem } from "./item-input";
import { type ResultDraft, answerItemInterview, draftResultFromInterview, startItemInterview } from "./item-interview";
import { decideResultPhrase, judgeResult, setResultRubricClosed } from "./item-judge";
import { ITEM_KINDS, type ItemKind } from "./item-kinds";
import { confirmItem, createItem, deleteItem, getItem, moveItem, setItemTrackScope, updateItem } from "./items-repo";
import { RUBRIC_ITEMS, type RubricItem, SCOPES, type Scope } from "./options";
import type { SceneDraftWarnings } from "./scene-interview";

// 경험 항목 화면의 서버 액션이 하는 일. 검사, 저장, 사용자에게 보일 문구를 여기서 정한다.
// item-actions.ts는 로그인 확인과 화면 갱신만 덧붙인다.

export type SimpleResult = { ok: true } | { ok: false; message: string };
export type SaveFactResult = { ok: true; id: string } | { ok: false; errors: Record<string, string>; message?: string };

const NOT_FOUND = "기록을 찾을 수 없습니다";
const BAD_PARENT = "여기에는 둘 수 없습니다";
const OPEN_CLAIMS = "확인이 필요한 주장을 먼저 닫아 주세요";
const BAD_SCOPES = "트랙별 사용 범위를 다시 골라 주세요";
const CLAIM_ANSWERS: readonly ClaimAnswer[] = ["confirm", "unknown", "exaggerated", "wrong"];

const AI_MESSAGES: Record<string, string> = {
  not_found: NOT_FOUND,
  over_limit: "이번 달 AI 사용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다",
  refused: "AI가 이 요청을 처리하지 못했습니다. 내용을 조금 바꿔 다시 시도해 주세요",
  truncated: "AI의 답이 중간에 끊겼습니다. 다시 시도해 주세요",
  invalid: "AI의 답을 읽지 못했습니다. 다시 시도해 주세요",
  unavailable: "AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요",
  changed: "판정하는 사이 내용이 바뀌었습니다. 다시 판정받아 주세요",
  finished: "이미 끝난 인터뷰입니다",
  too_long: "인터뷰가 너무 길어졌습니다. 지금까지의 내용으로 정리해 주세요",
  invalid_text: "답을 입력해 주세요 (4,000자까지)",
  busy: "앞의 답을 처리하는 중입니다. 잠시 뒤 다시 보내 주세요",
  empty: "아직 답한 내용이 없습니다",
  no_head: "성과가 속한 경력·학교·교육 과정·활동·프로젝트를 찾을 수 없습니다",
};
const aiMessage = (reason: string) => AI_MESSAGES[reason] ?? "문제가 생겼습니다. 다시 시도해 주세요";

const isKind = (kind: unknown): kind is ItemKind => (ITEM_KINDS as readonly unknown[]).includes(kind);
const isScopes = (value: unknown): value is Record<string, Scope> =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((scope) => (SCOPES as readonly unknown[]).includes(scope));

// 남의 트랙 id가 섞여 있으면 그 줄은 저장되지 않는다(setItemTrackScope가 거부한다)
async function applyScopes(db: Db, userId: string, id: string, scopes: Record<string, Scope>) {
  for (const [trackId, scope] of Object.entries(scopes)) await setItemTrackScope(db, userId, id, trackId, scope);
}

// id가 없으면 parentId 아래에 새로 만들고(출처 manual), 있으면 고친다. 부모는 만들 때만 쓴다(옮기기는 moveItemCommand)
export async function saveItem(
  db: Db,
  userId: string,
  kind: ItemKind,
  id: string | null,
  parentId: string | null,
  raw: unknown,
  scopes: unknown,
): Promise<SaveFactResult> {
  if (!isKind(kind)) return { ok: false, errors: {}, message: NOT_FOUND };
  const parsed = validateItem(kind, raw);
  if (!parsed.ok) return { ok: false, errors: parsed.errors as Record<string, string> };
  if (!isScopes(scopes)) return { ok: false, errors: {}, message: BAD_SCOPES };

  let savedId: string;
  if (typeof id === "string") {
    const current = await getItem(db, userId, id);
    if (!current || current.kind !== kind) return { ok: false, errors: {}, message: NOT_FOUND };
    const result = await updateItem(db, userId, id, parsed.value as never);
    if (!result.ok) return { ok: false, errors: {}, message: NOT_FOUND };
    savedId = id;
  } else {
    const created = await createItem(db, userId, {
      kind,
      parentId: typeof parentId === "string" ? parentId : null,
      period: parsed.value.period,
      details: parsed.value.details as never,
      source: "manual",
    });
    if (!created.ok) return { ok: false, errors: {}, message: BAD_PARENT };
    savedId = created.id;
  }
  await applyScopes(db, userId, savedId, scopes);
  return { ok: true, id: savedId };
}

// 인터뷰 초안을 저장한다. 인터뷰가 가리키는 항목이 성과면 그 성과를 고치고, 부모면 그 아래에 새 성과를 만든다(출처 interview). 저장하면 인터뷰는 끝난다
export async function saveResultFromInterview(db: Db, userId: string, interviewId: string, raw: unknown): Promise<SaveFactResult> {
  const interview = typeof interviewId === "string" ? await getInterview(db, userId, interviewId) : null;
  if (!interview || interview.itemId === null) return { ok: false, errors: {}, message: NOT_FOUND };
  if (interview.status !== "active") return { ok: false, errors: {}, message: AI_MESSAGES.finished };
  const target = await getItem(db, userId, interview.itemId);
  if (!target) return { ok: false, errors: {}, message: NOT_FOUND };
  const parsed = validateItem("result", raw);
  if (!parsed.ok) return { ok: false, errors: parsed.errors as Record<string, string> };

  let savedId: string;
  if (target.kind === "result") {
    const result = await updateItem(db, userId, target.id, parsed.value);
    if (!result.ok) return { ok: false, errors: {}, message: NOT_FOUND };
    savedId = target.id;
  } else {
    const created = await createItem(db, userId, { kind: "result", parentId: target.id, period: parsed.value.period, details: parsed.value.details, source: "interview" });
    if (!created.ok) return { ok: false, errors: {}, message: BAD_PARENT };
    savedId = created.id;
  }
  await finishInterview(db, userId, interviewId);
  return { ok: true, id: savedId };
}

export async function moveItemCommand(db: Db, userId: string, id: string, parentId: string | null, index: number): Promise<SimpleResult> {
  if (typeof id !== "string" || (parentId !== null && typeof parentId !== "string") || typeof index !== "number" || !Number.isFinite(index)) {
    return { ok: false, message: NOT_FOUND };
  }
  const result = await moveItem(db, userId, id, { parentId, index });
  if (result.ok) return { ok: true };
  return { ok: false, message: result.reason === "bad_parent" ? BAD_PARENT : NOT_FOUND };
}

export async function deleteItemCommand(db: Db, userId: string, id: string): Promise<SimpleResult> {
  if (typeof id !== "string") return { ok: false, message: NOT_FOUND };
  return (await deleteItem(db, userId, id)).ok ? { ok: true } : { ok: false, message: NOT_FOUND };
}

export async function confirmItemCommand(db: Db, userId: string, id: string): Promise<SimpleResult> {
  if (typeof id !== "string") return { ok: false, message: NOT_FOUND };
  const result = await confirmItem(db, userId, id);
  if (result.ok) return { ok: true };
  return { ok: false, message: result.reason === "open_claims" ? OPEN_CLAIMS : NOT_FOUND };
}

export async function setItemScopeCommand(db: Db, userId: string, id: string, trackId: string, scope: Scope): Promise<SimpleResult> {
  if (typeof id !== "string" || typeof trackId !== "string" || !(SCOPES as readonly unknown[]).includes(scope)) return { ok: false, message: NOT_FOUND };
  return (await setItemTrackScope(db, userId, id, trackId, scope)).ok ? { ok: true } : { ok: false, message: NOT_FOUND };
}

export async function answerItemClaimCommand(db: Db, userId: string, claimId: string, answer: ClaimAnswer): Promise<SimpleResult> {
  if (typeof claimId !== "string" || !CLAIM_ANSWERS.includes(answer)) return { ok: false, message: NOT_FOUND };
  const result = await answerItemClaim(db, userId, claimId, answer);
  if (result.ok) return { ok: true };
  if (result.reason === "not_found") return { ok: false, message: NOT_FOUND };
  return {
    ok: false,
    message:
      result.reason === "banned_full"
        ? "쓰면 안 되는 표현이 가득 찼습니다. 고치기에서 하나를 지우고 저장한 뒤 다시 눌러 주세요"
        : "이 줄에는 그 답을 할 수 없습니다",
  };
}

// ---- 성과 인터뷰 ----

// target은 새 성과를 물을 부모(`{ parentId }`) 또는 보완할 성과(`{ resultId }`)
export async function startItemInterviewCommand(
  db: Db,
  ai: AiClient,
  userId: string,
  target: { parentId?: unknown; resultId?: unknown },
  trackId: string | null,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const resultId = typeof target?.resultId === "string" && target.resultId !== "" ? target.resultId : null;
  const parentId = typeof target?.parentId === "string" && target.parentId !== "" ? target.parentId : null;
  if (!resultId && !parentId) return { ok: false, message: "성과를 붙일 곳을 골라 주세요" };
  const result = await startItemInterview(db, ai, userId, resultId ? { resultId } : { parentId: parentId as string }, typeof trackId === "string" ? trackId : null);
  return result.ok ? { ok: true, id: result.id } : { ok: false, message: aiMessage(result.reason) };
}

export async function answerItemInterviewCommand(
  db: Db,
  ai: AiClient,
  userId: string,
  interviewId: string,
  text: string,
): Promise<{ ok: true; message: string; suggestFinish: boolean } | { ok: false; message: string }> {
  if (typeof interviewId !== "string" || typeof text !== "string") return { ok: false, message: NOT_FOUND };
  const result = await answerItemInterview(db, ai, userId, interviewId, text);
  return result.ok ? result : { ok: false, message: aiMessage(result.reason) };
}

export async function draftResultCommand(
  db: Db,
  ai: AiClient,
  userId: string,
  interviewId: string,
): Promise<{ ok: true; draft: ResultDraft; warnings: SceneDraftWarnings; resultId: string | null; parentId: string } | { ok: false; message: string }> {
  if (typeof interviewId !== "string") return { ok: false, message: NOT_FOUND };
  const result = await draftResultFromInterview(db, ai, userId, interviewId);
  return result.ok ? result : { ok: false, message: aiMessage(result.reason) };
}

export async function judgeResultCommand(db: Db, ai: AiClient, userId: string, id: string): Promise<SimpleResult> {
  if (typeof id !== "string") return { ok: false, message: NOT_FOUND };
  const result = await judgeResult(db, ai, userId, id);
  return result.ok ? { ok: true } : { ok: false, message: aiMessage(result.reason) };
}

export async function setResultRubricClosedCommand(db: Db, userId: string, id: string, item: RubricItem, closed: boolean): Promise<SimpleResult> {
  if (typeof id !== "string" || !RUBRIC_ITEMS.includes(item)) return { ok: false, message: NOT_FOUND };
  const result = await setResultRubricClosed(db, userId, id, item, closed === true);
  if (result.ok) return { ok: true };
  return { ok: false, message: result.reason === "not_allowed" ? "이 항목은 닫을 수 없습니다" : NOT_FOUND };
}

export async function decideResultPhraseCommand(db: Db, userId: string, id: string, phrase: string, approve: boolean): Promise<SimpleResult> {
  if (typeof id !== "string" || typeof phrase !== "string") return { ok: false, message: NOT_FOUND };
  const result = await decideResultPhrase(db, userId, id, phrase, approve === true);
  return result.ok ? { ok: true } : { ok: false, message: "후보를 찾을 수 없습니다" };
}
