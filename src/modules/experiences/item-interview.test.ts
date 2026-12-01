import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { createFakeAi } from "@/modules/ai/fake-client";
import { user } from "@/modules/auth/schema";
import { answerItemInterview, draftResultFromInterview, itemHead, startItemInterview } from "./item-interview";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import type { ItemKind } from "./item-kinds";
import { createItem, listItems } from "./items-repo";
import { answerInterview, draftFromInterview, getInterview } from "./interview";
import { answerSceneInterview } from "./scene-interview";
import { interviews, items } from "./schema";

let db: Db;
const now = new Date("2026-11-20T03:00:00Z");
const q = (message: string, enough = false) => ({ message, enough });
const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };

const aiDraft = {
  title: "재고 오차 줄이기",
  startMonth: "",
  endMonth: "",
  isOngoing: false,
  situation: "재고 오차가 잦았다",
  judgment: "",
  actions: "실사 주기를 바꿨다",
  result: "오차가 30% 줄었다",
  lessons: "",
  metrics: [],
  notDone: "",
  evidenceNote: "",
  tags: [],
};
const result: ItemInputDetails["result"] = {
  title: "출고 지연 대응",
  situation: "출고가 늦었다",
  judgment: null,
  actions: "대기 순서를 바꿨다",
  result: "지연이 줄었다",
  lessons: null,
  metrics: [],
  notDone: null,
  bannedPhrases: [],
  evidenceNote: "비밀보관함 위치는 010-1234-5678 담당자가 안다",
  tags: [],
};

async function add<K extends ItemKind>(kind: K, parentId: string | null, details: ItemInputDetails[K], period: ItemPeriod = NO_PERIOD, userId = "u1") {
  const r = await createItem(db, userId, { kind, parentId, details, period });
  if (!r.ok) throw new Error(`${kind}: ${r.reason}`);
  return r.id;
}
const addJob = (userId = "u1") =>
  add("job", null, { company: "○○전자", department: "물류팀", title: "사원", employment: "regular", bannedPhrases: [] }, { startMonth: "2021-03", endMonth: "2023-08", isOngoing: false }, userId);
const addSchool = () =>
  add("education", null, { schoolName: "한국대학교", location: "서울특별시 관악구", degree: "bachelor", major: "산업공학과", status: "enrolled", gpa: "3.8", gpaScale: "4.5" }, { startMonth: "2020-03", endMonth: null, isOngoing: false });

beforeEach(async () => {
  delete process.env.AI_MONTHLY_LIMIT_USD;
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
});

test("업무 아래에서 시작한 인터뷰는 경력과 업무를 머리로 보낸다", async () => {
  const job = await addJob();
  const duty = await add("duty", job, { name: "재고 관리" });
  await add("result", duty, result, { startMonth: "2022-01", endMonth: "2022-06", isOngoing: false });
  const ai = createFakeAi([q("어떤 일이었나요?")]);
  const started = await startItemInterview(db, ai, "u1", { parentId: duty }, null, now);
  expect(started).toMatchObject({ ok: true, message: "어떤 일이었나요?" });
  const text = ai.requests[0].messages[0].text;
  expect(text).toContain("○○전자");
  expect(text).toContain("재고 관리");
  expect(text).toContain("물류팀");
  expect(text).toContain("장면 하나");
  expect(text).not.toContain("010-1234-5678");
  expect(text).not.toContain("비밀보관함");
  if (!started.ok) return;
  const [row] = await db.select().from(interviews).where(eq(interviews.id, started.id));
  expect(row).toMatchObject({ itemId: duty, sceneId: null, headKind: null, headId: null });
  expect((await getInterview(db, "u1", started.id))?.itemId).toBe(duty);
});

test("학교 머리는 학교·전공·학위만 보내고 소재지와 학점은 보내지 않는다", async () => {
  const school = await addSchool();
  const ai = createFakeAi([q("?")]);
  expect(await startItemInterview(db, ai, "u1", { parentId: school }, null, now)).toMatchObject({ ok: true });
  const text = ai.requests[0].messages[0].text;
  expect(text).toContain("한국대학교");
  expect(text).toContain("산업공학과");
  expect(text).toContain("학사");
  expect(text).toContain("기간: 2020-03 ~ 진행 중");
  expect(text).not.toContain("관악구");
  expect(text).not.toContain("3.8");
});

test("itemHead는 성과면 부모에서, 담당 업무 아래면 업무 이름을 덧붙여 가장 가까운 머리를 준다", async () => {
  const job = await addJob();
  const duty = await add("duty", job, { name: "재고 관리" });
  const res = await add("result", duty, result);
  const all = await listItems(db, "u1");
  const head = itemHead(all, res);
  expect(head).toMatchObject({ ref: { kind: "job", id: job }, period: { startMonth: "2021-03", endMonth: "2023-08", isOngoing: false } });
  expect(head?.labels).toEqual([["회사", "○○전자"], ["부서", "물류팀"], ["직급", "사원"], ["담당 업무", "재고 관리"]]);
  expect(itemHead(all, job)?.labels).toHaveLength(3);
  expect(itemHead(all, "없는 id")).toBeNull();
  const gap = await add("gap", null, { name: "쉬는 기간", reason: null } as never);
  expect(itemHead(await listItems(db, "u1"), gap)).toBeNull();
});

test("초안은 저장하지 않는다", async () => {
  const job = await addJob();
  const started = await startItemInterview(db, createFakeAi([q("?")]), "u1", { parentId: job }, null, now);
  if (!started.ok) throw new Error();
  expect(await draftResultFromInterview(db, createFakeAi([]), "u1", started.id, now)).toEqual({ ok: false, reason: "empty" });
  await answerItemInterview(db, createFakeAi([q("더?")]), "u1", started.id, "재고 오차를 줄였어요", now);
  const before = await listItems(db, "u1");
  const drafted = await draftResultFromInterview(db, createFakeAi([aiDraft]), "u1", started.id, now);
  expect(drafted).toMatchObject({
    ok: true,
    resultId: null,
    parentId: job,
    draft: { details: { title: "재고 오차 줄이기", actions: "실사 주기를 바꿨다" }, period: { startMonth: null, endMonth: null, isOngoing: false } },
  });
  if (drafted.ok) expect(drafted.draft.details).not.toHaveProperty("head");
  const after = await listItems(db, "u1");
  expect(after).toHaveLength(before.length);
  expect(after.filter((item) => item.kind === "result")).toHaveLength(0);
});

test("성과를 보완하는 인터뷰는 기존 내용을 배경으로 주고 성과 id를 저장하며 초안에 그 성과 id를 돌려준다", async () => {
  const job = await addJob();
  const res = await add("result", job, result, { startMonth: "2022-01", endMonth: "2022-06", isOngoing: false });
  const ai = createFakeAi([q("지연은 몇 건이었나요?")]);
  const started = await startItemInterview(db, ai, "u1", { resultId: res }, null, now);
  if (!started.ok) throw new Error();
  const text = ai.requests[0].messages[0].text;
  expect(text).toContain("보완하는 인터뷰");
  expect(text).toContain("출고 지연 대응");
  expect(text).toContain("○○전자");
  expect((await getInterview(db, "u1", started.id))?.itemId).toBe(res);
  await answerItemInterview(db, createFakeAi([q("?")]), "u1", started.id, "하루 20건이었어요", now);
  const drafted = await draftResultFromInterview(db, createFakeAi([aiDraft]), "u1", started.id, now);
  expect(drafted).toMatchObject({ ok: true, resultId: res, parentId: job });
});

test("남의 항목으로는 인터뷰를 시작하지 않는다", async () => {
  const theirs = await addJob("u2");
  const theirResult = await add("result", theirs, result, NO_PERIOD, "u2");
  const ai = createFakeAi([q("?")]);
  expect(await startItemInterview(db, ai, "u1", { parentId: theirs }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await startItemInterview(db, ai, "u1", { resultId: theirResult }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await startItemInterview(db, ai, "u1", { parentId: "없는 id" }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(ai.requests).toHaveLength(0);
  expect(await db.select().from(interviews)).toHaveLength(0);
});

test("성과를 둘 수 없는 부모나 성과 아닌 보완 대상으로는 시작하지 않는다", async () => {
  const gap = await add("gap", null, { name: "쉬는 기간", reason: null } as never);
  const job = await addJob();
  const res = await add("result", job, result);
  const ai = createFakeAi([q("?")]);
  expect(await startItemInterview(db, ai, "u1", { parentId: gap }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await startItemInterview(db, ai, "u1", { parentId: res }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await startItemInterview(db, ai, "u1", { resultId: job }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(ai.requests).toHaveLength(0);
});

test("남의 직무 트랙으로는 시작하지 않는다", async () => {
  const job = await addJob();
  const ai = createFakeAi([q("?")]);
  expect(await startItemInterview(db, ai, "u1", { parentId: job }, "남의-트랙", now)).toEqual({ ok: false, reason: "not_found" });
  expect(ai.requests).toHaveLength(0);
});

test("첫 질문을 받는 사이 항목이 지워지면 not_found이고 인터뷰를 만들지 않는다", async () => {
  const job = await addJob();
  const duty = await add("duty", job, { name: "재고 관리" });
  const ai = createFakeAi([
    async () => {
      await db.delete(items).where(eq(items.id, duty));
      return q("?");
    },
  ]);
  expect(await startItemInterview(db, ai, "u1", { parentId: duty }, null, now)).toEqual({ ok: false, reason: "not_found" });
  expect(await db.select().from(interviews)).toHaveLength(0);
});

test("답은 본인 인터뷰에만 쌓이고, 옛 인터뷰 함수로는 다룰 수 없다", async () => {
  const job = await addJob();
  const started = await startItemInterview(db, createFakeAi([q("?")]), "u1", { parentId: job }, null, now);
  if (!started.ok) throw new Error();
  const ai = createFakeAi([q("본인이 한 일은요?")]);
  expect(await answerItemInterview(db, ai, "u1", started.id, "재고를 맡았어요", now)).toEqual({ ok: true, message: "본인이 한 일은요?", suggestFinish: false });
  expect(ai.requests[0].messages[0].text).toContain("○○전자");
  expect((await getInterview(db, "u1", started.id))?.messages).toHaveLength(3);
  expect(await answerItemInterview(db, ai, "u2", started.id, "침입", now)).toEqual({ ok: false, reason: "not_found" });
  expect(await draftResultFromInterview(db, ai, "u2", started.id, now)).toEqual({ ok: false, reason: "not_found" });
  const old = createFakeAi([q("?")]);
  expect(await answerSceneInterview(db, old, "u1", started.id, "답", now)).toEqual({ ok: false, reason: "not_found" });
  expect(await answerInterview(db, old, "u1", started.id, "답", now)).toEqual({ ok: false, reason: "not_found" });
  expect(await draftFromInterview(db, old, "u1", started.id, now)).toEqual({ ok: false, reason: "not_found" });
  expect(old.requests).toHaveLength(0);
});
