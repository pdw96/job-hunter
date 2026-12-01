import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { createTrack } from "@/modules/tracks/repo";
import type { SurveyInput } from "@/modules/tracks/survey";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import {
  confirmItem,
  countDescendants,
  countItems,
  createItem,
  deleteItem,
  getItem,
  listItems,
  moveItem,
  setItemTrackScope,
  updateItem,
} from "./items-repo";
import { itemClaims, items } from "./schema";

let db: Db;

const period: ItemPeriod = { startMonth: "2022-03", endMonth: "2024-08", isOngoing: false };
const none: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const jobDetails: ItemInputDetails["job"] = {
  company: "가나다 주식회사",
  department: null,
  title: "사원",
  employment: "regular",
  bannedPhrases: [],
};
const resultDetails: ItemInputDetails["result"] = {
  title: "결제 장애 대응",
  situation: "결제 장애가 잦았다",
  judgment: null,
  actions: "승인 API를 다시 설계했다",
  result: "장애가 줄었다",
  lessons: null,
  metrics: [],
  notDone: null,
  bannedPhrases: [],
  evidenceNote: null,
  tags: [],
};
const survey: SurveyInput = {
  name: "개발",
  majorCode: "20",
  jobs: [{ ncsCode: "20010202", customName: null }],
  applicantType: "new",
  experienceMonths: null,
  regions: ["seoul"],
  salaryMin: null,
  employmentTypes: ["regular"],
  importanceOrder: ["jobMatch", "location", "experience", "field", "preferred"],
  extraAnswers: {},
};

async function job(userId = "u1", source: "manual" | "import" = "manual") {
  const r = await createItem(db, userId, { kind: "job", parentId: null, period, details: jobDetails, source });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}
async function duty(parentId: string, name = "출고 관리", userId = "u1", source: "manual" | "import" = "manual") {
  const r = await createItem(db, userId, { kind: "duty", parentId, period: none, details: { name }, source });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}
async function result(parentId: string, over: Partial<ItemPeriod> = {}, userId = "u1") {
  const r = await createItem(db, userId, { kind: "result", parentId, period: { ...none, ...over }, details: resultDetails });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
});

test("직접 만든 항목은 바로 확인된다", async () => {
  const id = await job();
  const found = await getItem(db, "u1", id);
  expect(found?.isConfirmed).toBe(true);
  expect(found?.position).toBe(0);
  expect(found?.period).toEqual(period);
});

test("가져온 항목은 미확인이다", async () => {
  expect((await getItem(db, "u1", await job("u1", "import")))?.isConfirmed).toBe(false);
});

test("id를 정해서 만들 수 있다", async () => {
  const r = await createItem(db, "u1", { kind: "job", parentId: null, period, details: jobDetails, id: "fixed-id" });
  expect(r).toEqual({ ok: true, id: "fixed-id" });
});

test("담당 업무는 경력 아래에만 만든다", async () => {
  expect(await createItem(db, "u1", { kind: "duty", parentId: null, period: none, details: { name: "x" } })).toEqual({ ok: false, reason: "bad_parent" });
  const gap = await createItem(db, "u1", {
    kind: "gap",
    parentId: null,
    period,
    details: { reason: "other", note: null } as unknown as ItemInputDetails["gap"],
  });
  if (!gap.ok) throw new Error("gap");
  expect(await createItem(db, "u1", { kind: "result", parentId: gap.id, period: none, details: resultDetails })).toEqual({ ok: false, reason: "bad_parent" });
  expect(await countItems(db, "u1")).toBe(1);
});

test("남의 항목 아래에는 만들 수 없다", async () => {
  const other = await job("u2");
  expect(await createItem(db, "u1", { kind: "duty", parentId: other, period: none, details: { name: "x" } })).toEqual({ ok: false, reason: "bad_parent" });
  expect(await countItems(db, "u1")).toBe(0);
});

test("countItems: 담당 업무는 세지 않는다(옛 경력의 담당 업무 줄이 기록 수를 늘리지 않게)", async () => {
  const id = await job();
  await duty(id);
  await duty(id);
  expect(await countItems(db, "u1")).toBe(1);
  expect(await countItems(db, "u2")).toBe(0);
});

test("다른 사용자의 것은 읽히지 않는다", async () => {
  const id = await job();
  const d = await duty(id);
  expect(await listItems(db, "u2")).toEqual([]);
  expect(await getItem(db, "u2", id)).toBeNull();
  expect(await updateItem(db, "u2", id, { period, details: jobDetails })).toEqual({ ok: false, reason: "not_found" });
  expect(await deleteItem(db, "u2", id)).toEqual({ ok: false, reason: "not_found" });
  expect(await moveItem(db, "u2", d, { parentId: null, index: 0 })).toEqual({ ok: false, reason: "not_found" });
  expect(await confirmItem(db, "u2", id)).toEqual({ ok: false, reason: "not_found" });
  expect(await countDescendants(db, "u2", id)).toBeNull();
  expect(await getItem(db, "u1", d)).not.toBeNull();
});

test("내용을 고치면 버전이 오르고 위치만 바꾸면 오르지 않는다", async () => {
  const id = await job();
  expect((await getItem(db, "u1", id))?.contentVersion).toBe(0);
  await updateItem(db, "u1", id, { period, details: { ...jobDetails, title: "대리" } });
  expect((await getItem(db, "u1", id))?.contentVersion).toBe(1);
  await updateItem(db, "u1", id, { period, details: { ...jobDetails, title: "대리" } });
  expect((await getItem(db, "u1", id))?.contentVersion).toBe(1);
  await updateItem(db, "u1", id, { period: { ...period, endMonth: "2024-12" }, details: { ...jobDetails, title: "대리" } });
  expect((await getItem(db, "u1", id))?.contentVersion).toBe(2);
  const other = await job();
  await moveItem(db, "u1", other, { parentId: null, index: 0 });
  expect((await getItem(db, "u1", other))?.contentVersion).toBe(0);
});

test("주장이 남은 가져온 항목은 고쳐도 미확인", async () => {
  const id = await job("u1", "import");
  await duty(id, "신규 고객 73명 응대", "u1", "import");
  await db.insert(itemClaims).values({ id: "c1", userId: "u1", itemId: id, kind: "metric", quote: "신규 고객 73명 응대", origin: "code", status: "pending" });
  await updateItem(db, "u1", id, { period, details: { ...jobDetails, title: "대리" } });
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(false);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: false, reason: "open_claims" });

  const clean = await job("u1", "import");
  await updateItem(db, "u1", clean, { period, details: { ...jobDetails, title: "대리" } });
  expect((await getItem(db, "u1", clean))?.isConfirmed).toBe(true);
});

test("경력을 확인하면 미확인 담당 업무도 함께 확인된다. 열린 주장이 있으면 아무것도 확인되지 않는다", async () => {
  const id = await job("u1", "import");
  const d1 = await duty(id, "출고 관리", "u1", "import");
  const d2 = await duty(id, "재고 실사", "u1", "import");
  for (const x of [id, d1, d2]) expect((await getItem(db, "u1", x))?.isConfirmed).toBe(false);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
  for (const x of [id, d1, d2]) expect((await getItem(db, "u1", x))?.isConfirmed).toBe(true);

  const open = await job("u1", "import");
  const od = await duty(open, "신규 고객 73명 응대", "u1", "import");
  await db.insert(itemClaims).values({ id: "c2", userId: "u1", itemId: open, kind: "metric", quote: "신규 고객 73명 응대", origin: "code", status: "pending" });
  expect(await confirmItem(db, "u1", open)).toEqual({ ok: false, reason: "open_claims" });
  for (const x of [open, od]) expect((await getItem(db, "u1", x))?.isConfirmed).toBe(false);
});

test("확인하면 확인된다", async () => {
  const id = await job("u1", "import");
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(true);
});

test("자손 아래로는 옮기지 않는다", async () => {
  const a = await job();
  const p = await createItem(db, "u1", { kind: "project", parentId: a, period: none, details: { name: "P" } as unknown as ItemInputDetails["project"] });
  if (!p.ok) throw new Error("project");
  expect(await moveItem(db, "u1", a, { parentId: p.id, index: 0 })).toEqual({ ok: false, reason: "bad_parent" });
  expect((await getItem(db, "u1", a))?.parentId).toBeNull();
  expect(await moveItem(db, "u1", a, { parentId: a, index: 0 })).toEqual({ ok: false, reason: "bad_parent" });
  // 규칙표에 없는 부모
  expect(await moveItem(db, "u1", a, { parentId: null, index: 0 })).toEqual({ ok: true });
  const d = await duty(a);
  expect(await moveItem(db, "u1", d, { parentId: null, index: 0 })).toEqual({ ok: false, reason: "bad_parent" });
  expect((await getItem(db, "u1", d))?.parentId).toBe(a);
});

test("옮기면 형제 순서를 다시 매긴다", async () => {
  const a = await job();
  const [d1, d2, d3] = [await duty(a, "하나"), await duty(a, "둘"), await duty(a, "셋")];
  expect(await moveItem(db, "u1", d3, { parentId: a, index: 0 })).toEqual({ ok: true });
  const kids = (await listItems(db, "u1")).filter((i) => i.parentId === a);
  expect(kids.map((i) => [i.id, i.position])).toEqual([
    [d3, 0],
    [d1, 1],
    [d2, 2],
  ]);
});

test("다른 부모로 옮기면 옛 부모 아래 틈도 메운다", async () => {
  const a = await job();
  const b = await job();
  const [d1, d2, d3] = [await duty(a), await duty(a), await duty(a)];
  await moveItem(db, "u1", d1, { parentId: b, index: 5 });
  const all = await listItems(db, "u1");
  expect(all.filter((i) => i.parentId === a).map((i) => [i.id, i.position])).toEqual([
    [d2, 0],
    [d3, 1],
  ]);
  expect(all.filter((i) => i.parentId === b).map((i) => [i.id, i.position])).toEqual([[d1, 0]]);
});

test("지우면 자손도 지워지고 개수를 돌려준다", async () => {
  const a = await job();
  const d = await duty(a);
  await result(d);
  await result(d);
  expect(await countDescendants(db, "u1", a)).toBe(3);
  expect(await deleteItem(db, "u1", a)).toEqual({ ok: true, removed: 3 });
  expect(await listItems(db, "u1")).toEqual([]);
});

test("트랙 범위를 바꿔도 확인은 그대로", async () => {
  const created = await createTrack(db, "u1", survey);
  if (!created.ok) throw new Error(created.reason);
  const id = await job("u1", "import");
  expect(await setItemTrackScope(db, "u1", id, created.id, "summary")).toEqual({ ok: true });
  const found = await getItem(db, "u1", id);
  expect(found?.trackScopes).toEqual({ [created.id]: "summary" });
  expect(found?.isConfirmed).toBe(false);
  expect(await setItemTrackScope(db, "u2", id, created.id, "exclude")).toEqual({ ok: false, reason: "not_found" });
  const mine = await job();
  const other = await createTrack(db, "u2", survey);
  if (!other.ok) throw new Error(other.reason);
  expect(await setItemTrackScope(db, "u1", mine, other.id, "exclude")).toEqual({ ok: false, reason: "not_found" });
});

test("성과는 시스템 칸과 처음 루브릭을 갖고, 기간이 비면 부모 기간으로 판정한다", async () => {
  const a = await job();
  const d = await duty(a);
  const r = await getItem(db, "u1", await result(d));
  const details = r?.details as { rubric: { period: { status: string }; role: { status: string } }; phraseCandidates: unknown[]; judgedAt: unknown };
  expect(details.rubric.period.status).toBe("met");
  expect(details.rubric.role.status).toBe("unjudged");
  expect(details.phraseCandidates).toEqual([]);
  expect(details.judgedAt).toBeNull();
  const noParentPeriod = await createItem(db, "u1", { kind: "job", parentId: null, period: none, details: jobDetails });
  if (!noParentPeriod.ok) throw new Error("job");
  const r2 = await getItem(db, "u1", await result(noParentPeriod.id));
  expect((r2?.details as { rubric: { period: { status: string } } }).rubric.period.status).toBe("unmet");
});

test("성과를 고치면 시스템 칸을 지키고 루브릭을 다시 둔다", async () => {
  const a = await job();
  const id = await result(a);
  const before = (await getItem(db, "u1", id))?.details as { rubric: Record<string, { status: string; note: string | null }> };
  const rubric = { ...before.rubric, role: { status: "met", note: null } };
  await db
    .update(items)
    .set({ details: { ...resultDetails, rubric, phraseCandidates: ["x"], dismissedPhrases: ["y"], judgedAt: "2026-01-01T00:00:00.000Z" } })
    .where(eq(items.id, id));
  await updateItem(db, "u1", id, { period: none, details: { ...resultDetails, actions: "바뀐 내용" } });
  const after = await getItem(db, "u1", id);
  const d = after?.details as unknown as { rubric: Record<string, { status: string }>; phraseCandidates: string[]; dismissedPhrases: string[]; judgedAt: string | null };
  expect(after?.contentVersion).toBe(1);
  expect(d.rubric.role.status).toBe("unjudged");
  expect(d.phraseCandidates).toEqual([]);
  expect(d.dismissedPhrases).toEqual(["y"]);
  expect(d.judgedAt).toBeNull();
  // 내용이 같으면 시스템 칸 그대로
  await updateItem(db, "u1", id, { period: none, details: { ...resultDetails, actions: "바뀐 내용" } });
  expect((await getItem(db, "u1", id))?.contentVersion).toBe(1);
});

test("지운 뒤 새로 만들어도 순서가 겹치지 않는다", async () => {
  const a = await job();
  const [d1, d2, d3] = [await duty(a, "하나"), await duty(a, "둘"), await duty(a, "셋")];
  await deleteItem(db, "u1", d1);
  const d4 = await duty(a, "넷");
  const kids = (await listItems(db, "u1")).filter((i) => i.parentId === a);
  expect(kids.map((i) => [i.id, i.position])).toEqual([
    [d2, 0],
    [d3, 1],
    [d4, 2],
  ]);
});

const claimsOf = (itemId: string) => db.select().from(itemClaims).where(eq(itemClaims.itemId, itemId));

test("가져온 경력의 주장이 인용한 담당 업무를 지우면 주장이 사라지고 경력을 확인할 수 있다", async () => {
  const id = await job("u1", "import");
  const d = await duty(id, "신규 고객 73명 응대", "u1", "import");
  await db.delete(itemClaims).where(eq(itemClaims.itemId, id));
  await db.insert(itemClaims).values({ id: "c-del", userId: "u1", itemId: id, kind: "metric", quote: "신규 고객 73명 응대", origin: "code", status: "pending" });
  expect(await deleteItem(db, "u1", d)).toEqual({ ok: true, removed: 0 });
  expect(await claimsOf(id)).toEqual([]);
  expect(await confirmItem(db, "u1", id)).toEqual({ ok: true });
});

test("가져온 경력에 숫자가 든 담당 업무를 만들면 새 주장이 생기고 미확인이다", async () => {
  const id = await job("u1", "import");
  await confirmItem(db, "u1", id);
  expect(await claimsOf(id)).toEqual([]);
  await duty(id, "월 200건 처리", "u1", "import");
  const claims = await claimsOf(id);
  expect(claims.map((c) => [c.kind, c.status])).toEqual([["metric", "pending"]]);
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(false);
});

test("담당 업무를 가져온 경력 사이에서 옮기면 두 경력의 주장이 다시 맞춰진다", async () => {
  const a = await job("u1", "import");
  const b = await job("u1", "import");
  const d = await duty(a, "월 200건 처리", "u1", "import");
  expect((await claimsOf(a)).length).toBe(1);
  expect(await claimsOf(b)).toEqual([]);
  expect(await moveItem(db, "u1", d, { parentId: b, index: 0 })).toEqual({ ok: true });
  expect(await claimsOf(a)).toEqual([]);
  expect((await claimsOf(b)).map((c) => c.quote)).toEqual(["월 200건 처리"]);
  expect(await confirmItem(db, "u1", a)).toEqual({ ok: true });
  expect(await confirmItem(db, "u1", b)).toEqual({ ok: false, reason: "open_claims" });
});
