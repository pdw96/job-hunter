import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { createFakeAi } from "@/modules/ai/fake-client";
import { user } from "@/modules/auth/schema";
import { decideResultPhrase, judgeResult, setResultRubricClosed } from "./item-judge";
import type { ItemDetails, ItemInputDetails, ItemPeriod } from "./item-input";
import { confirmItem, createItem, getItem, updateItem } from "./items-repo";
import { items } from "./schema";

let db: Db;
let jobId: string;
const now = new Date("2026-11-17T03:00:00Z");
const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const JOB_PERIOD: ItemPeriod = { startMonth: "2022-03", endMonth: "2024-08", isOngoing: false };
const job: ItemInputDetails["job"] = { company: "가나다 주식회사", department: "결제팀", title: "사원", employment: "regular", bannedPhrases: [] };
const body: ItemInputDetails["result"] = {
  title: "결제 장애 대응",
  situation: "장애가 잦았다",
  judgment: "원인을 먼저 가렸다",
  actions: "승인 API를 다시 설계했다",
  result: "장애가 줄었다",
  lessons: null,
  metrics: [{ text: "월 장애 5건에서 1건", basis: "사내 장애 보고서" }],
  notDone: "프론트엔드는 하지 않았다",
  bannedPhrases: ["혼자 구축"],
  evidenceNote: "보고서는 공유 드라이브에 있음",
  tags: [],
};
const met = { status: "met", note: "" };
const allMet = { role: met, level: met, metrics: met, evidence: met, phraseCandidates: [] as string[] };
const mixed = {
  role: met,
  level: { status: "unmet", note: "어디까지 직접 했는지 알려 주세요" },
  metrics: met,
  evidence: { status: "unmet", note: "장애 보고서가 어디에 있는지 적어 주세요" },
  phraseCandidates: ["혼자 구축", "풀스택 개발", " 풀스택 개발 ", "전체 설계"],
};

async function make(over: Partial<ItemInputDetails["result"]> = {}, userId = "u1", parent = jobId) {
  const r = await createItem(db, userId, { kind: "result", parentId: parent, details: { ...body, ...over }, period: NO_PERIOD });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}
const details = async (id: string) => (await getItem(db, "u1", id))?.details as ItemDetails["result"];

beforeEach(async () => {
  delete process.env.AI_MONTHLY_LIMIT_USD;
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "홍길동", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
  const r = await createItem(db, "u1", { kind: "job", parentId: null, details: job, period: JOB_PERIOD });
  if (!r.ok) throw new Error();
  jobId = r.id;
});

test("판정은 확인을 바꾸지 않는다", async () => {
  const id = await make();
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(true);
  const [before] = await db.select().from(items).where(eq(items.id, id));
  expect(await judgeResult(db, createFakeAi([mixed]), "u1", id, now)).toEqual({ ok: true });
  const found = await getItem(db, "u1", id);
  expect(found?.isConfirmed).toBe(true);
  const [after] = await db.select().from(items).where(eq(items.id, id));
  expect(after.confirmedAt).toEqual(before.confirmedAt);
  expect(after.contentVersion).toBe(before.contentVersion);
  const d = await details(id);
  expect(d.rubric.level).toEqual({ status: "unmet", note: "어디까지 직접 했는지 알려 주세요" });
  expect(d.rubric.evidence.status).toBe("unmet");
  expect(d.rubric.role).toEqual({ status: "met", note: null });
  expect(d.judgedAt).toBe(now.toISOString());
  expect(d.phraseCandidates).toEqual(["풀스택 개발", "전체 설계"]);
});

test("판정이 미달이면 rubric.result가 아닌 해당 항목이 unmet이다", async () => {
  const id = await make();
  await judgeResult(db, createFakeAi([{ ...allMet, metrics: { status: "unmet", note: "기준을 적어 주세요" } }]), "u1", id, now);
  expect((await details(id)).rubric.metrics).toEqual({ status: "unmet", note: "기준을 적어 주세요" });
});

test("닫은 항목은 판정이 덮어쓰지 않고, AI 요청에 증빙 메모가 간다", async () => {
  const id = await make();
  await setResultRubricClosed(db, "u1", id, "evidence", true);
  const ai = createFakeAi([mixed]);
  await judgeResult(db, ai, "u1", id, now);
  const d = await details(id);
  expect(d.rubric.evidence.status).toBe("closed");
  expect(d.rubric.level.status).toBe("unmet");
  expect(ai.requests[0].messages[0].text).toContain("가나다 주식회사");
  expect(ai.requests[0].messages[0].text).toContain("결제 장애 대응");
  expect(ai.requests[0].messages[0].text).toContain("보고서는 공유 드라이브에 있음");
});

test("판정 중에 고쳐졌으면 반영하지 않는다", async () => {
  const id = await make();
  const ai = createFakeAi([
    async () => {
      await updateItem(db, "u1", id, { period: NO_PERIOD, details: { ...body, actions: "다르게 적었다" } });
      return mixed;
    },
  ]);
  expect(await judgeResult(db, ai, "u1", id, now)).toEqual({ ok: false, reason: "changed" });
  const d = await details(id);
  expect(d.rubric.level.status).toBe("unjudged");
  expect(d.judgedAt).toBeNull();
  expect(d.phraseCandidates).toEqual([]);
});

test("증빙 메모만 고쳐도 반영하지 않는다", async () => {
  const id = await make();
  const ai = createFakeAi([
    async () => {
      await updateItem(db, "u1", id, { period: NO_PERIOD, details: { ...body, evidenceNote: "새 증빙 위치" } });
      return mixed;
    },
  ]);
  expect(await judgeResult(db, ai, "u1", id, now)).toEqual({ ok: false, reason: "changed" });
  expect((await details(id)).judgedAt).toBeNull();
});

test("판정하는 사이 머리나 업무가 바뀌면 반영하지 않는다", async () => {
  const duty = await createItem(db, "u1", { kind: "duty", parentId: jobId, details: { name: "재고 관리" }, period: NO_PERIOD });
  if (!duty.ok) throw new Error();
  const id = await make({}, "u1", duty.id);
  const headChanged = createFakeAi([
    async () => {
      await updateItem(db, "u1", jobId, { period: JOB_PERIOD, details: { ...job, company: "다른 회사" } });
      return mixed;
    },
  ]);
  expect(await judgeResult(db, headChanged, "u1", id, now)).toEqual({ ok: false, reason: "changed" });
  const dutyChanged = createFakeAi([
    async () => {
      await updateItem(db, "u1", duty.id, { period: NO_PERIOD, details: { name: "출고 관리" } });
      return mixed;
    },
  ]);
  expect(await judgeResult(db, dutyChanged, "u1", id, now)).toEqual({ ok: false, reason: "changed" });
  const d = await details(id);
  expect(d.rubric.role.status).toBe("unjudged");
  expect(d.judgedAt).toBeNull();
});

test("남의 성과나 성과가 아닌 항목은 판정하지 않는다", async () => {
  const id = await make();
  const ai = createFakeAi([mixed]);
  expect(await judgeResult(db, ai, "u2", id, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await judgeResult(db, ai, "u1", jobId, now)).toEqual({ ok: false, reason: "not_found" });
  expect(ai.requests).toHaveLength(0);
});

test("AI가 실패하면 그 이유를 돌려주고 아무것도 바꾸지 않는다", async () => {
  const id = await make();
  expect(await judgeResult(db, createFakeAi([{ fail: "unavailable" }]), "u1", id, now)).toMatchObject({ ok: false });
  expect((await details(id)).judgedAt).toBeNull();
});

test("항목 닫기와 다시 열기, 남의 성과·닫을 수 없는 항목", async () => {
  const id = await make();
  expect(await setResultRubricClosed(db, "u1", id, "metrics", true)).toEqual({ ok: true });
  expect((await details(id)).rubric.metrics).toEqual({ status: "closed", note: null });
  expect(await setResultRubricClosed(db, "u1", id, "metrics", false)).toEqual({ ok: true });
  expect((await details(id)).rubric.metrics.status).toBe("unjudged");
  expect(await setResultRubricClosed(db, "u1", id, "role", true)).toEqual({ ok: false, reason: "not_allowed" });
  expect(await setResultRubricClosed(db, "u2", id, "metrics", true)).toEqual({ ok: false, reason: "not_found" });
  expect((await details(id)).rubric.metrics.status).toBe("unjudged");
});

test("후보를 승인하면 금지 표현이 되고 거절하면 기억하며 확인은 유지된다", async () => {
  const id = await make();
  await judgeResult(db, createFakeAi([mixed]), "u1", id, now);
  await confirmItem(db, "u1", id);
  expect(await decideResultPhrase(db, "u1", id, "풀스택 개발", true)).toEqual({ ok: true });
  let d = await details(id);
  expect(d.bannedPhrases).toEqual(["혼자 구축", "풀스택 개발"]);
  expect(d.phraseCandidates).toEqual(["전체 설계"]);
  expect(d.rubric.level.status).toBe("unmet");
  expect((await getItem(db, "u1", id))?.isConfirmed).toBe(true);
  expect(await decideResultPhrase(db, "u1", id, "전체 설계", false)).toEqual({ ok: true });
  d = await details(id);
  expect(d.dismissedPhrases).toEqual(["전체 설계"]);
  expect(d.phraseCandidates).toEqual([]);
  expect(await decideResultPhrase(db, "u1", id, "없는 후보", true)).toEqual({ ok: false, reason: "not_found" });
  // 거절한 표현은 다음 판정에서 다시 제안하지 않는다
  await judgeResult(db, createFakeAi([mixed]), "u1", id, now);
  expect((await details(id)).phraseCandidates).toEqual([]);
});

test("남의 성과의 후보는 결정할 수 없다", async () => {
  const id = await make();
  await judgeResult(db, createFakeAi([mixed]), "u1", id, now);
  expect(await decideResultPhrase(db, "u2", id, "전체 설계", true)).toEqual({ ok: false, reason: "not_found" });
  expect(await decideResultPhrase(db, "u2", id, "전체 설계", false)).toEqual({ ok: false, reason: "not_found" });
  expect((await details(id)).phraseCandidates).toContain("전체 설계");
});
