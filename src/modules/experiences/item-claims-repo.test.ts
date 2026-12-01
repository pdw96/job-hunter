import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { findClaims, subjectOfItem } from "./claims";
import {
  answerItemClaim,
  countOpenItemClaims,
  hasOpenItemClaims,
  insertItemClaims,
  listItemClaims,
  listItemClaimsByItem,
  syncItemClaimsAfterEdit,
} from "./item-claims-repo";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import { confirmItem, createItem, getItem, listItems, updateItem } from "./items-repo";
import { itemClaims } from "./schema";

let db: Db;

const none: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const period: ItemPeriod = { startMonth: "2022-01", endMonth: "2023-12", isOngoing: false };
const jobDetails: ItemInputDetails["job"] = { company: "가나다 주식회사", department: null, title: "사원", employment: "regular", bannedPhrases: [] };
const duties = ["물류센터 출고 일정 관리", "주간 보고서 30건 작성 주도"];
const projectDetails: ItemInputDetails["project"] = {
  name: "결제 개편",
  role: null,
  tools: [],
  summary: "결제 승인 속도를 2배 높였다.",
  bannedPhrases: [],
};
const resultDetails: ItemInputDetails["result"] = {
  title: "결제 장애 대응",
  situation: "장애가 잦았다",
  judgment: null,
  actions: "승인 API를 설계했다",
  result: "장애가 줄었다",
  lessons: null,
  metrics: [
    { text: "월 장애 5건에서 1건", basis: "보고서" },
    { text: "응답 속도 30% 개선", basis: null },
  ],
  notDone: null,
  bannedPhrases: [],
  evidenceNote: null,
  tags: [],
};

async function make<K extends "job" | "duty" | "project" | "result">(
  kind: K,
  parentId: string | null,
  details: ItemInputDetails[K],
  p: ItemPeriod = none,
  userId = "u1",
  source: "manual" | "import" = "import",
) {
  const r = await createItem(db, userId, { kind, parentId, period: p, details, source });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}

// 가져온 경력(담당 업무 포함)과 그 주장들
async function importJob(userId = "u1", names = duties, over: Partial<ItemInputDetails["job"]> = {}) {
  const id = await make("job", null, { ...jobDetails, ...over }, period, userId);
  const dutyIds: string[] = [];
  for (const name of names) dutyIds.push(await make("duty", id, { name }, none, userId));
  const item = await getItem(db, userId, id);
  if (!item) throw new Error("no item");
  await insertItemClaims(db, userId, id, findClaims(subjectOfItem(item, (await listItems(db, userId)).filter((i) => i.parentId === id))));
  return { id, dutyIds };
}
async function importProject(userId = "u1", details = projectDetails) {
  const id = await make("project", null, details, none, userId);
  const item = await getItem(db, userId, id);
  if (!item) throw new Error("no item");
  await insertItemClaims(db, userId, id, findClaims(subjectOfItem(item, [])));
  return id;
}
async function importResult(userId = "u1", over: Partial<ItemInputDetails["result"]> = {}) {
  const head = await make("project", null, projectDetails, period, userId, "manual");
  const id = await make("result", head, { ...resultDetails, ...over }, none, userId);
  const item = await getItem(db, userId, id);
  if (!item) throw new Error("no item");
  await insertItemClaims(db, userId, id, findClaims(subjectOfItem(item, [])));
  return id;
}
const byQuote = async (itemId: string, part: string, userId = "u1") => {
  const found = (await listItemClaims(db, userId, itemId)).find((claim) => claim.quote.includes(part));
  if (!found) throw new Error(`주장 없음: ${part}`);
  return found;
};
const dutyByName = async (itemId: string, name: string) => {
  const found = (await listItems(db, "u1")).find((i) => i.parentId === itemId && (i.details as { name: string }).name === name);
  if (!found) throw new Error(`업무 없음: ${name}`);
  return found;
};

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
});

test("경력의 담당 업무 이름에서 찾은 주장이 저장되고 열린 수가 항목별로 센다", async () => {
  const { id: jobId } = await importJob();
  const projectId = await importProject();
  const claims = await listItemClaims(db, "u1", jobId);
  expect(claims.map((c) => [c.kind, c.quote, c.phrase, c.status])).toEqual([["metric", "주간 보고서 30건 작성 주도", "주도", "pending"]]);
  expect(await countOpenItemClaims(db, "u1")).toEqual({ [jobId]: 1, [projectId]: 1 });
  expect(await countOpenItemClaims(db, "u2")).toEqual({});
});

test("다른 사용자의 것은 읽히지 않고 답할 수도 없다", async () => {
  const { id } = await importJob();
  expect(await listItemClaims(db, "u2", id)).toEqual([]);
  const claim = await byQuote(id, "30건");
  expect(await answerItemClaim(db, "u2", claim.id, "confirm")).toEqual({ ok: false, reason: "not_found" });
  expect((await byQuote(id, "30건")).status).toBe("pending");
});

test("한 번에 읽은 주장은 항목별로 묶이고, 다른 사용자의 것은 읽히지 않는다", async () => {
  const { id: jobId } = await importJob();
  const projectId = await importProject();
  const otherJob = await importJob("u2");
  const byItem = await listItemClaimsByItem(db, "u1");
  expect([...byItem.keys()].sort()).toEqual([jobId, projectId].sort());
  expect(byItem.get(jobId)).toEqual(await listItemClaims(db, "u1", jobId));
  expect(byItem.get(projectId)).toEqual(await listItemClaims(db, "u1", projectId));
  expect(byItem.has(otherJob.id)).toBe(false);
  expect([...(await listItemClaimsByItem(db, "u2")).keys()]).toEqual([otherJob.id]);
});

test("경력 주장에 맞음 → confirmed, 모름 → needs_fix(수치 줄이 없다)", async () => {
  const { id } = await importJob();
  const claim = await byQuote(id, "30건");
  expect(await answerItemClaim(db, "u1", claim.id, "unknown")).toEqual({ ok: true, status: "needs_fix" });
  expect(await hasOpenItemClaims(db, id)).toBe(true);
  expect(await answerItemClaim(db, "u1", claim.id, "confirm")).toEqual({ ok: true, status: "confirmed" });
  expect(await hasOpenItemClaims(db, id)).toBe(false);
  expect(await answerItemClaim(db, "u1", claim.id, "wrong")).toEqual({ ok: false, reason: "not_allowed" });
});

test("경력 주장에 과장임 → 경력의 금지 표현에 들어가고 needs_fix", async () => {
  const { id } = await importJob();
  const claim = await byQuote(id, "30건");
  expect(await answerItemClaim(db, "u1", claim.id, "exaggerated")).toEqual({ ok: true, status: "needs_fix" });
  expect((await getItem(db, "u1", id))?.details).toMatchObject({ bannedPhrases: ["주도"] });
});

test("프로젝트 주장에 과장임도 같은 규칙이다", async () => {
  const id = await importProject("u1", { ...projectDetails, summary: "결제 승인 속도를 2배 높이는 일을 주도했다." });
  const claim = await byQuote(id, "2배");
  expect(await answerItemClaim(db, "u1", claim.id, "exaggerated")).toEqual({ ok: true, status: "needs_fix" });
  expect((await getItem(db, "u1", id))?.details).toMatchObject({ bannedPhrases: ["주도"] });
});

test("금지 표현이 가득 차면 banned_full", async () => {
  const full = Array.from({ length: 30 }, (_, i) => `표현${i}`);
  const { id } = await importJob("u1", duties, { bannedPhrases: full });
  const claim = await byQuote(id, "30건");
  expect(await answerItemClaim(db, "u1", claim.id, "exaggerated")).toEqual({ ok: false, reason: "banned_full" });
  expect((await byQuote(id, "30건")).status).toBe("pending");
});

test("경력 주장은 담당 업무 이름에서 찾는다: 구절을 지우는 업무 수정 뒤 그 주장이 removed", async () => {
  const { id, dutyIds } = await importJob();
  const duty = await getItem(db, "u1", dutyIds[1]);
  if (!duty) throw new Error("no duty");
  const claim = await byQuote(id, "30건");
  await answerItemClaim(db, "u1", claim.id, "confirm");
  // 업무 이름을 고쳐 구절이 사라진 뒤 직접 맞춘다
  await db.update(itemClaims).set({ status: "removed" }).where(eq(itemClaims.id, claim.id));
  await updateItem(db, "u1", duty.id, { period: none, details: { name: "주간 보고서 작성" } });
  expect((await listItemClaims(db, "u1", id)).map((c) => c.status)).toEqual(["removed"]);
});

test("담당 업무를 고치면 경력의 주장이 따라간다(고쳐야 함 → fixed, 미확인으로 남는다)", async () => {
  const { id, dutyIds } = await importJob();
  const claim = await byQuote(id, "30건");
  await answerItemClaim(db, "u1", claim.id, "wrong");
  await updateItem(db, "u1", dutyIds[1], { period: none, details: { name: "주간 보고서 작성" } });
  expect((await listItemClaims(db, "u1", id)).map((c) => c.status)).toEqual(["fixed"]);
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(false);
});

test("답하기 전인 주장의 구절을 업무에서 지우면 주장도 없어지고, 직접 호출한 sync도 같다", async () => {
  const { id, dutyIds } = await importJob();
  await updateItem(db, "u1", dutyIds[1], { period: none, details: { name: "주간 보고서 작성" } });
  expect(await listItemClaims(db, "u1", id)).toEqual([]);
  // 가져온 항목은 주장이 없어도 새 내용에서 주장을 찾는다
  await syncItemClaimsAfterEdit(db, id, { period: null, prose: ["거래처 12곳 발굴"], other: [], metrics: [] });
  expect((await listItemClaims(db, "u1", id)).map((c) => c.quote)).toEqual(["거래처 12곳 발굴"]);
});

test("가져온 경력에 주장이 없어도 담당 업무를 고쳐 숫자를 넣으면 주장이 생긴다. 지웠다 다시 쓰면 다시 묻는다", async () => {
  const { id, dutyIds } = await importJob("u1", ["물류센터 출고 일정 관리"]);
  expect(await listItemClaims(db, "u1", id)).toEqual([]);
  await updateItem(db, "u1", dutyIds[0], { period: none, details: { name: "거래처 12곳 발굴" } });
  expect((await listItemClaims(db, "u1", id)).map((c) => [c.quote, c.status])).toEqual([["거래처 12곳 발굴", "pending"]]);
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(false);
  await updateItem(db, "u1", dutyIds[0], { period: none, details: { name: "거래처 발굴" } });
  expect(await listItemClaims(db, "u1", id)).toEqual([]);
  await updateItem(db, "u1", dutyIds[0], { period: none, details: { name: "거래처 12곳 발굴" } });
  expect((await listItemClaims(db, "u1", id)).map((c) => c.status)).toEqual(["pending"]);
});

test("고친 뒤에도 열린 주장이 남으면 확인이 풀리고, 맞음을 눌러도 open_claims", async () => {
  const { id } = await importJob();
  const claim = await byQuote(id, "30건");
  await answerItemClaim(db, "u1", claim.id, "confirm");
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
  await make("duty", id, { name: "신규 거래처 12곳 발굴" });
  const newDuty = await dutyByName(id, "신규 거래처 12곳 발굴");
  await updateItem(db, "u1", newDuty.id, { period: none, details: { name: "신규 거래처 12곳 발굴" } });
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(false);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: false, reason: "open_claims" });
  expect(await confirmItem(db, "u2", id)).toEqual({ ok: false, reason: "not_found" });
});

test("마지막 주장을 닫으면 맞음을 누를 수 있다", async () => {
  const { id } = await importJob();
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: false, reason: "open_claims" });
  await answerItemClaim(db, "u1", (await byQuote(id, "30건")).id, "confirm");
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
});

test("직접 만든 경력은 고쳐도 주장을 만들지 않는다", async () => {
  const id = await make("job", null, jobDetails, period, "u1", "manual");
  const dutyId = await make("duty", id, { name: "주간 보고서 30건 작성 주도" }, none, "u1", "manual");
  await updateItem(db, "u1", dutyId, { period: none, details: { name: "주간 보고서 30건 작성 주도 2" } });
  expect(await db.select().from(itemClaims).where(eq(itemClaims.itemId, id))).toEqual([]);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
});

test("남의 항목에는 주장을 넣을 수 없다", async () => {
  const { id } = await importJob();
  await insertItemClaims(db, "u2", id, [{ kind: "metric", quote: "거래처 12곳", phrase: null, origin: "code" }]);
  expect(await db.select().from(itemClaims).where(eq(itemClaims.itemId, id))).toHaveLength(1);
  expect(await countOpenItemClaims(db, "u2")).toEqual({});
});

test("가져온 경력을 확인하면 미확인 담당 업무도 함께 확인된다(주장이 열려 있으면 아무것도 확인되지 않는다)", async () => {
  const { id, dutyIds } = await importJob("u1", ["물류센터 출고 일정 관리", "재고 실사"]);
  expect(await listItemClaims(db, "u1", id)).toEqual([]);
  for (const dutyId of dutyIds) expect((await getItem(db, "u1", dutyId))?.isConfirmed).toBe(false);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
  for (const dutyId of [id, ...dutyIds]) expect((await getItem(db, "u1", dutyId))?.isConfirmed).toBe(true);

  const open = await importJob("u1", duties);
  expect(await confirmItem(db, "u1", open.id)).toEqual({ ok: false, reason: "open_claims" });
  for (const dutyId of [open.id, ...open.dutyIds]) expect((await getItem(db, "u1", dutyId))?.isConfirmed).toBe(false);
});

// 성과에 딸린 주장
test("성과 주장에 unknown → 그 수치 줄이 지워지고 성과가 미확인·contentVersion+1", async () => {
  const id = await importResult();
  const claim = await byQuote(id, "30%");
  expect(claim.kind).toBe("metric");
  await db.update((await import("./schema")).items).set({ confirmedAt: new Date() }).where(eq((await import("./schema")).items.id, id));
  expect(await answerItemClaim(db, "u1", claim.id, "unknown")).toEqual({ ok: true, status: "removed" });
  const found = await getItem(db, "u1", id);
  expect((found?.details as ItemInputDetails["result"]).metrics).toEqual([{ text: "월 장애 5건에서 1건", basis: "보고서" }]);
  expect(found?.isConfirmed).toBe(false);
  expect(found?.contentVersion).toBe(1);
  expect((await listItemClaims(db, "u1", id)).find((c) => c.quote.includes("30%"))?.status).toBe("removed");
});

test("성과 본문에도 같은 구절이 남아 있으면 수치 줄만 지우고 주장은 고쳐야 함으로 둔다", async () => {
  const id = await importResult("u1", { result: "응답 속도 30% 개선" });
  const claim = await byQuote(id, "30%");
  expect(await answerItemClaim(db, "u1", claim.id, "unknown")).toEqual({ ok: true, status: "needs_fix" });
  expect(((await getItem(db, "u1", id))?.details as ItemInputDetails["result"]).metrics).toHaveLength(1);
});

test("성과 주장에 exaggerated → 금지 표현에 들어가고 내용은 그대로", async () => {
  const id = await importResult("u1", { result: "프로젝트를 주도하며 장애가 줄었다" });
  const roleClaim = (await listItemClaims(db, "u1", id)).find((c) => c.phrase);
  if (!roleClaim?.phrase) throw new Error("과장 주장 없음");
  expect(await answerItemClaim(db, "u1", roleClaim.id, "exaggerated")).toEqual({ ok: true, status: "needs_fix" });
  const found = await getItem(db, "u1", id);
  expect((found?.details as ItemInputDetails["result"]).bannedPhrases).toContain(roleClaim.phrase);
  expect(found?.contentVersion).toBe(0);
});

test("성과 주장의 confirm은 상태만 바꾸고, 수치가 아닌 주장의 unknown은 거절된다", async () => {
  const id = await importResult();
  const metric = await byQuote(id, "5건");
  expect(await answerItemClaim(db, "u1", metric.id, "confirm")).toEqual({ ok: true, status: "confirmed" });
  expect(await answerItemClaim(db, "u1", metric.id, "confirm")).toEqual({ ok: false, reason: "not_allowed" });
  const periodClaim = (await listItemClaims(db, "u1", id)).find((c) => c.kind === "period");
  if (periodClaim) expect(await answerItemClaim(db, "u1", periodClaim.id, "unknown")).toEqual({ ok: false, reason: "not_allowed" });
});

test("다른 사용자의 성과 주장은 not_found이고 성과는 그대로다", async () => {
  const id = await importResult();
  const claim = await byQuote(id, "30%");
  expect(await answerItemClaim(db, "u2", claim.id, "unknown")).toEqual({ ok: false, reason: "not_found" });
  expect(((await getItem(db, "u1", id))?.details as ItemInputDetails["result"]).metrics).toHaveLength(2);
});
