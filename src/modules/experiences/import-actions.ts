"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import { ai } from "@/modules/ai/provider";
import { type ImportRecordsResult, importRecordsCommand } from "./record-commands";

// 로그인한 사용자 id만 쓴다. 일은 record-commands.ts가 하고, 여기서는 성공하면 화면을 새로 읽게 한다.
export async function importRecordsAction(formData: FormData): Promise<ImportRecordsResult> {
  const user = await requireUser();
  const file = formData.get("file");
  const text = formData.get("text");
  const upload = file instanceof File && file.size > 0 ? { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) } : null;
  const result = await importRecordsCommand(db, ai, user.id, { text: typeof text === "string" ? text : "", file: upload });
  if (result.ok) {
    revalidatePath("/records");
    revalidatePath("/records/scenes");
  }
  return result;
}
