import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/types";
import { items } from "./schema";

// 원천 id(자소서 후보, 강조 고르기, 채점 근거) → 그 기록을 여는 경험 기록 화면 주소(/records#item-<id>).
// 경험 항목 표를 한 번 읽는다. 모르는 id(옛 기록, 지운 기록, 남의 것)는 담지 않는다

export async function recordHrefs(db: Db, userId: string, ids: Iterable<string>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  const hrefs = new Map<string, string>();
  if (wanted.length === 0) return hrefs;
  const rows = await db
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.userId, userId), inArray(items.id, wanted)));
  for (const row of rows) hrefs.set(row.id, `/records#item-${row.id}`);
  return hrefs;
}
