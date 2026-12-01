import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { createFakeAi } from "@/modules/ai/fake-client";
import { user } from "@/modules/auth/schema";
import { createTrack } from "@/modules/tracks/repo";
import type { SurveyInput } from "@/modules/tracks/survey";
import { getInterview } from "./interview";
import {
  answerItemClaimCommand,
  confirmItemCommand,
  deleteItemCommand,
  draftResultCommand,
  moveItemCommand,
  saveItem,
  saveResultFromInterview,
  setItemScopeCommand,
  startItemInterviewCommand,
} from "./item-commands";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import { createItem, getItem, listItems } from "./items-repo";
import { answerItemInterview } from "./item-interview";
import { interviews } from "./schema";

let db: Db;
const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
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
const jobDetails = { company: "○○전자", department: null, title: null, employment: "regular", bannedPhrases: [] };
const resultDetails: ItemInputDetails["result"] = {
  title: "출고 지연 대응",
  situation: "출고가 늦었다",
  judgment: null,
  actions: "대기 순서를 바꿨다",
  result: "지연이 줄었다",
  lessons: null,
  metrics: [],
  notDone: null,
  bannedPhrases: [],
  evidenceNote: null,
  tags: [],
};
const jobInput = (company = "○○전자") => ({
  details: { ...jobDetails, company },
  period: { startMonth: "2021-03", endMonth: "2023-08", isOngoing: false },
});
const eduInput = {
  details: { schoolName: "한국대학교", location: null, degree: "bachelor", major: "경영", status: "graduated", gpa: null, gpaScale: null },
  period: { startMonth: "2015-03", endMonth: "2019-02", isOngoing: false },
};
const resultInput = (title = "재고 오차 줄이기") => ({ details: { ...resultDetails, title }, period: NO_PERIOD });

async function addTrack(userId: string) {
  const t = await createTrack(db, userId, survey);
  if (!t.ok) throw new Error(t.reason);
  return t;
}

async function addJob(userId = "u1") {
  const r = await createItem(db, userId, { kind: "job", parentId: null, details: jobDetails as never, period: { startMonth: "2021-03", endMonth: "2023-08", isOngoing: false } });
  if (!r.ok) throw new Error();
  return r.id;
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
});

test("저장 오류는 칸별로 돌려준다", async () => {
  const bad = await saveItem(db, "u1", "job", null, null, { ...jobInput(" ") }, {});
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.errors.company).toBeTruthy();
  expect(await saveItem(db, "u1", "nope" as never, null, null, jobInput(), {})).toEqual({ ok: false, errors: {}, message: "기록을 찾을 수 없습니다" });
  expect(await saveItem(db, "u1", "job", null, null, jobInput(), { t: "nope" })).toMatchObject({ ok: false, message: "트랙별 사용 범위를 다시 골라 주세요" });
  expect(await listItems(db, "u1")).toHaveLength(0);
});

test("새로 저장하면 manual, 고치면 같은 id. 종류가 다르면 찾을 수 없음. 남의 트랙은 무시한다", async () => {
  const track = await addTrack("u1");
  const other = await addTrack("u2");
  const saved = await saveItem(db, "u1", "job", null, null, jobInput(), { [track.id]: "use", [other.id]: "use" });
  expect(saved.ok).toBe(true);
  if (!saved.ok) return;
  const item = await getItem(db, "u1", saved.id);
  expect(item).toMatchObject({ source: "manual", trackScopes: { [track.id]: "use" } });
  expect(item?.trackScopes).not.toHaveProperty(other.id);

  expect(await saveItem(db, "u1", "job", saved.id, null, jobInput("바뀐회사"), {})).toEqual({ ok: true, id: saved.id });
  expect((await getItem(db, "u1", saved.id))?.details).toMatchObject({ company: "바뀐회사" });
  expect(await saveItem(db, "u1", "education", saved.id, null, eduInput, {})).toMatchObject({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await saveItem(db, "u2", "job", saved.id, null, jobInput(), {})).toMatchObject({ ok: false, message: "기록을 찾을 수 없습니다" });

  const child = await saveItem(db, "u1", "result", null, saved.id, resultInput(), {});
  expect(child.ok).toBe(true);
});

test("놓을 수 없는 곳이면 문구를 돌려준다", async () => {
  const job = await addJob();
  expect(await saveItem(db, "u1", "result", null, null, resultInput(), {})).toEqual({ ok: false, errors: {}, message: "여기에는 둘 수 없습니다" });
  const res = await saveItem(db, "u1", "result", null, job, resultInput(), {});
  if (!res.ok) throw new Error();
  expect(await moveItemCommand(db, "u1", res.id, null, 0)).toEqual({ ok: false, message: "여기에는 둘 수 없습니다" });
  expect(await moveItemCommand(db, "u1", job, res.id, 0)).toEqual({ ok: false, message: "여기에는 둘 수 없습니다" });
  expect(await moveItemCommand(db, "u2", res.id, job, 0)).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await moveItemCommand(db, "u1", res.id, job, 0)).toEqual({ ok: true });
});

test("지우기·확인·범위는 본인 것만, 문구는 지금과 같다", async () => {
  const job = await addJob();
  const track = await addTrack("u1");
  expect(await setItemScopeCommand(db, "u1", job, track.id, "exclude")).toEqual({ ok: true });
  expect((await getItem(db, "u1", job))?.trackScopes).toEqual({ [track.id]: "exclude" });
  expect(await setItemScopeCommand(db, "u2", job, track.id, "exclude")).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await confirmItemCommand(db, "u1", job)).toEqual({ ok: true });
  expect(await confirmItemCommand(db, "u2", job)).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await answerItemClaimCommand(db, "u1", "없는-id", "confirm")).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await answerItemClaimCommand(db, "u1", "x", "nope" as never)).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await deleteItemCommand(db, "u2", job)).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await deleteItemCommand(db, "u1", job)).toEqual({ ok: true });
  expect(await listItems(db, "u1")).toHaveLength(0);
});

const q = (message: string, enough = false) => ({ message, enough });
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

test("인터뷰 초안을 저장하면 확인되고 인터뷰가 끝난다", async () => {
  const job = await addJob();
  const started = await startItemInterviewCommand(db, createFakeAi([q("어떤 일이었나요?")]), "u1", { parentId: job }, null);
  expect(started.ok).toBe(true);
  if (!started.ok) return;
  await answerItemInterview(db, createFakeAi([q("더?")]), "u1", started.id, "재고 오차를 줄였어요");
  const drafted = await draftResultCommand(db, createFakeAi([aiDraft]), "u1", started.id);
  expect(drafted).toMatchObject({ ok: true, parentId: job, resultId: null });
  if (!drafted.ok) return;

  expect(await saveResultFromInterview(db, "u2", started.id, drafted.draft)).toMatchObject({ ok: false, message: "기록을 찾을 수 없습니다" });
  expect(await saveResultFromInterview(db, "u1", started.id, { details: { ...drafted.draft.details, title: "" }, period: drafted.draft.period })).toMatchObject({ ok: false });
  expect((await getInterview(db, "u1", started.id))?.status).toBe("active");

  const saved = await saveResultFromInterview(db, "u1", started.id, drafted.draft);
  expect(saved.ok).toBe(true);
  if (!saved.ok) return;
  expect(await getItem(db, "u1", saved.id)).toMatchObject({ kind: "result", parentId: job, source: "interview", isConfirmed: true });
  expect((await getInterview(db, "u1", started.id))?.status).toBe("done");
  expect(await saveResultFromInterview(db, "u1", started.id, drafted.draft)).toMatchObject({ ok: false, message: "이미 끝난 인터뷰입니다" });
  expect((await listItems(db, "u1")).filter((i) => i.kind === "result")).toHaveLength(1);
});

test("성과를 보완하는 인터뷰는 그 성과를 고치고 끝난다", async () => {
  const job = await addJob();
  const res = await saveItem(db, "u1", "result", null, job, resultInput("출고 지연 대응"), {});
  if (!res.ok) throw new Error();
  const started = await startItemInterviewCommand(db, createFakeAi([q("?")]), "u1", { resultId: res.id }, null);
  if (!started.ok) throw new Error();
  const saved = await saveResultFromInterview(db, "u1", started.id, resultInput("보완한 제목"));
  expect(saved).toEqual({ ok: true, id: res.id });
  expect((await getItem(db, "u1", res.id))?.details).toMatchObject({ title: "보완한 제목" });
  expect((await listItems(db, "u1")).filter((i) => i.kind === "result")).toHaveLength(1);
  const [row] = await db.select().from(interviews).where(eq(interviews.id, started.id));
  expect(row.status).toBe("done");
});

test("인터뷰 시작은 대상이 없으면 안내 문구, 남의 항목이면 찾을 수 없음", async () => {
  const job = await addJob("u2");
  expect(await startItemInterviewCommand(db, createFakeAi([]), "u1", {}, null)).toEqual({ ok: false, message: "성과를 붙일 곳을 골라 주세요" });
  expect(await startItemInterviewCommand(db, createFakeAi([q("?")]), "u1", { parentId: job }, null)).toEqual({ ok: false, message: "기록을 찾을 수 없습니다" });
});
