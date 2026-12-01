"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import { ai } from "@/modules/ai/provider";
import type { ClaimAnswer } from "./claims-repo";
import {
  answerItemClaimCommand,
  answerItemInterviewCommand,
  confirmItemCommand,
  decideResultPhraseCommand,
  deleteItemCommand,
  draftResultCommand,
  judgeResultCommand,
  moveItemCommand,
  type SaveFactResult,
  type SimpleResult,
  saveItem,
  saveResultFromInterview,
  setItemScopeCommand,
  setResultRubricClosedCommand,
  startItemInterviewCommand,
} from "./item-commands";
import type { ItemKind } from "./item-kinds";
import type { RubricItem, Scope } from "./options";

// 로그인한 사용자 id만 쓴다. 일은 item-commands.ts가 하고, 여기서는 성공하면 화면을 새로 읽게 한다.

function refresh<T extends { ok: boolean }>(result: T): T {
  if (result.ok) revalidatePath("/records");
  return result;
}

export async function saveItemAction(kind: ItemKind, id: string | null, parentId: string | null, raw: unknown, scopes: unknown): Promise<SaveFactResult> {
  const user = await requireUser();
  return refresh(await saveItem(db, user.id, kind, id, parentId, raw, scopes));
}

export async function saveResultFromInterviewAction(interviewId: string, raw: unknown): Promise<SaveFactResult> {
  const user = await requireUser();
  return refresh(await saveResultFromInterview(db, user.id, interviewId, raw));
}

export async function moveItemAction(id: string, parentId: string | null, index: number): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await moveItemCommand(db, user.id, id, parentId, index));
}

export async function deleteItemAction(id: string): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await deleteItemCommand(db, user.id, id));
}

export async function confirmItemAction(id: string): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await confirmItemCommand(db, user.id, id));
}

export async function setItemScopeAction(id: string, trackId: string, scope: Scope): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await setItemScopeCommand(db, user.id, id, trackId, scope));
}

export async function answerItemClaimAction(claimId: string, answer: ClaimAnswer): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await answerItemClaimCommand(db, user.id, claimId, answer));
}

// ---- 성과 인터뷰 ----

// 화면이 인터뷰 화면으로 옮겨 가도록 id를 돌려준다
export async function startItemInterviewAction(
  target: { parentId?: string; resultId?: string },
  trackId: string | null,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const user = await requireUser();
  return startItemInterviewCommand(db, ai, user.id, target ?? {}, trackId);
}

export async function answerItemInterviewAction(
  interviewId: string,
  text: string,
): Promise<{ ok: true; message: string; suggestFinish: boolean } | { ok: false; message: string }> {
  const user = await requireUser();
  return answerItemInterviewCommand(db, ai, user.id, interviewId, text);
}

export async function draftResultAction(interviewId: string) {
  const user = await requireUser();
  return draftResultCommand(db, ai, user.id, interviewId);
}

// 판정은 실패해도 화면을 새로 읽게 한다(한도나 변경 같은 이유로 일부 상태가 달라질 수 있다)
export async function judgeResultAction(id: string): Promise<SimpleResult> {
  const user = await requireUser();
  const result = await judgeResultCommand(db, ai, user.id, id);
  revalidatePath("/records");
  return result;
}

export async function setResultRubricClosedAction(id: string, item: RubricItem, closed: boolean): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await setResultRubricClosedCommand(db, user.id, id, item, closed));
}

export async function decideResultPhraseAction(id: string, phrase: string, approve: boolean): Promise<SimpleResult> {
  const user = await requireUser();
  return refresh(await decideResultPhraseCommand(db, user.id, id, phrase, approve));
}
