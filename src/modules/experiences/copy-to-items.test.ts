import { asc, eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDbBefore } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { validateItem } from "./item-input";
import type { ItemKind } from "./item-kinds";
import {
  activities,
  courses,
  credentials,
  education,
  experiences,
  gaps,
  interviews,
  itemClaims,
  items,
  jobs,
  projects,
  recordClaims,
  scenes,
  type StoredRubric,
} from "./schema";

// 0027 마이그레이션: 메뉴 표의 기록을 항목 표로 복사한다(설계 7절)

let db: Db;
let migrateRest: () => Promise<void>;

const rubric: StoredRubric = {
  period: { status: "met", note: null },
  role: { status: "unmet", note: "역할을 적어 주세요" },
  level: { status: "met", note: null },
  metrics: { status: "unmet", note: null },
  evidence: { status: "met", note: null },
};
const at = (iso: string) => new Date(iso);

beforeEach(async () => {
  ({ db, migrateRest } = await createTestDbBefore("0027"));
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
});

const jobRow = (id: string, extra: Partial<typeof jobs.$inferInsert> = {}): typeof jobs.$inferInsert => ({
  id,
  userId: "u1",
  company: "가나 전자",
  department: "생산관리팀",
  title: "사원",
  employment: "regular",
  startMonth: "2020-03",
  endMonth: "2023-06",
  isOngoing: false,
  duties: [],
  bannedPhrases: ["주도"],
  ...extra,
});
const projectRow = (id: string, extra: Partial<typeof projects.$inferInsert> = {}): typeof projects.$inferInsert => ({
  id,
  userId: "u1",
  name: "ERP 구축 TF",
  startMonth: "2021-01",
  endMonth: "2021-06",
  role: "현업 담당",
  tools: ["SAP"],
  summary: "재고 모듈 시험",
  bannedPhrases: [],
  ...extra,
});
const sceneRow = (id: string, extra: Partial<typeof scenes.$inferInsert> = {}): typeof scenes.$inferInsert => ({
  id,
  userId: "u1",
  title: "재고 오차 줄이기",
  situation: "재고가 맞지 않았다",
  judgment: null,
  actions: "매일 실사했다",
  result: "오차가 줄었다",
  lessons: null,
  metrics: [{ text: "오차 3%→1%", basis: "월말 실사" }],
  notDone: null,
  bannedPhrases: [],
  evidenceNote: "실사표",
  tags: ["재고"],
  rubric,
  ...extra,
});
const legacyRow = (id: string, source: "manual" | "interview" | "import"): typeof experiences.$inferInsert => ({
  id,
  userId: "u1",
  name: "옛 기록",
  kind: "project",
  metrics: [],
  bannedPhrases: [],
  tags: [],
  rubric,
  source,
});

const allItems = (userId = "u1") => db.select().from(items).where(eq(items.userId, userId)).orderBy(asc(items.position), asc(items.id));
async function item(id: string) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  if (!row) throw new Error(`항목 없음: ${id}`);
  return row;
}

test("경력과 담당 업무", async () => {
  const created = at("2024-01-02T03:04:05.000Z");
  await db.insert(jobs).values(jobRow("j1", { duties: ["재고 관리", " ", "생산계획 "], source: "import", contentVersion: 3, createdAt: created, updatedAt: created, trackScopes: { t1: "summary" }, movedFrom: "old-1" }));
  await migrateRest();

  const job = await item("j1");
  expect(job).toMatchObject({
    kind: "job",
    parentId: null,
    startMonth: "2020-03",
    endMonth: "2023-06",
    isOngoing: false,
    source: "import",
    contentVersion: 3,
    trackScopes: { t1: "summary" },
    movedFrom: "old-1",
    confirmedAt: null,
    createdAt: created,
    updatedAt: created,
  });
  expect(job.details).toEqual({ company: "가나 전자", department: "생산관리팀", title: "사원", employment: "regular", bannedPhrases: ["주도"] });

  const duties = (await allItems()).filter((row) => row.kind === "duty");
  expect(duties.map((row) => [row.position, row.details, row.parentId])).toEqual([
    [0, { name: "재고 관리" }, "j1"],
    [1, { name: "생산계획" }, "j1"],
  ]);
  for (const duty of duties) {
    expect(duty).toMatchObject({ source: "import", confirmedAt: null, contentVersion: 0, trackScopes: {}, movedFrom: null, startMonth: null, endMonth: null, isOngoing: false, createdAt: created });
    expect(duty.id).not.toBe("j1");
  }
});

test("직접 쓴 경력의 담당 업무는 경력처럼 확인되고, 그 아래 프로젝트·사례는 업무 뒤에 온다", async () => {
  await db.insert(jobs).values(jobRow("j1", { duties: ["재고 관리"], createdAt: at("2024-01-01T00:00:00Z") }));
  await db.insert(projects).values(projectRow("p1", { jobId: "j1", createdAt: at("2024-03-01T00:00:00Z") }));
  await db.insert(scenes).values(sceneRow("s1", { jobId: "j1", createdAt: at("2024-02-01T00:00:00Z") }));
  await migrateRest();

  const children = (await allItems()).filter((row) => row.parentId === "j1");
  expect(children.map((row) => [row.kind, row.position])).toEqual([
    ["duty", 0],
    ["result", 1],
    ["project", 2],
  ]);
  expect(children[0]!.confirmedAt).toEqual((await item("j1")).confirmedAt);
  expect(children[0]!.confirmedAt).not.toBeNull();
});

test("이름이 같은 사례는 결과를 한 줄로", async () => {
  const judged = at("2024-05-06T07:08:09.123Z");
  await db.insert(projects).values(projectRow("p1"));
  await db.insert(scenes).values([
    sceneRow("s1", { projectId: "p1", title: " ERP 구축 TF ", result: "오픈 전 오류를 잡음", phraseCandidates: ["혁신"], dismissedPhrases: ["최고"], judgedAt: judged, startMonth: "2021-02", endMonth: "2021-03" }),
    sceneRow("s2", { projectId: "p1", title: "ERP 구축 TF", result: "  " }),
    sceneRow("s3", { projectId: "p1", title: "재고 모듈 시험" }),
    sceneRow("s4", { projectId: "p1", title: "ERP 구축 TF", result: `첫 줄\n  둘째 줄 ${"가".repeat(120)}` }),
  ]);
  await migrateRest();

  const s1 = await item("s1");
  expect(s1).toMatchObject({ kind: "result", parentId: "p1", startMonth: "2021-02", endMonth: "2021-03", isOngoing: false });
  expect(s1.details).toEqual({
    title: "오픈 전 오류를 잡음",
    situation: "재고가 맞지 않았다",
    judgment: null,
    actions: "매일 실사했다",
    result: "오픈 전 오류를 잡음",
    lessons: null,
    metrics: [{ text: "오차 3%→1%", basis: "월말 실사" }],
    notDone: null,
    bannedPhrases: [],
    evidenceNote: "실사표",
    tags: ["재고"],
    rubric,
    phraseCandidates: ["혁신"],
    dismissedPhrases: ["최고"],
    judgedAt: "2024-05-06T07:08:09.123Z",
  });
  expect((await item("s2")).details.title).toBe("ERP 구축 TF");
  expect((await item("s3")).details).toMatchObject({ title: "재고 모듈 시험", judgedAt: null });
  // 긴 결과는 한 줄로 줄이고 제목 칸 한도(100자)에 맞춘다. 이야기의 결과 칸은 그대로
  const s4 = (await item("s4")).details;
  expect(s4.title).toBe(`첫 줄 둘째 줄 ${"가".repeat(90)}…`);
  expect(String(s4.title)).toHaveLength(100);
  expect(s4.result).toBe(`첫 줄\n  둘째 줄 ${"가".repeat(120)}`);
});

test("직접 쓴 것과 직접 쓴 옛 기록에서 옮긴 것은 확인된다", async () => {
  const confirmed = at("2023-01-01T00:00:00Z");
  await db.insert(experiences).values([legacyRow("old-manual", "manual"), legacyRow("old-import", "import")]);
  await db.insert(jobs).values([jobRow("j-import", { source: "import" }), jobRow("j-done", { source: "import", confirmedAt: confirmed })]);
  await db.insert(projects).values([
    projectRow("p-manual-old", { source: "migrate", movedFrom: "old-manual" }),
    projectRow("p-import-old", { source: "migrate", movedFrom: "old-import" }),
    projectRow("p-gone-old", { source: "migrate", movedFrom: "old-missing" }),
  ]);
  await db.insert(scenes).values(sceneRow("s-manual", { jobId: "j-import", source: "manual" }));
  const before = new Date();
  await migrateRest();

  for (const id of ["s-manual", "p-manual-old"]) {
    const row = await item(id);
    expect(row.confirmedAt, id).not.toBeNull();
    expect(row.confirmedAt!.getTime(), id).toBeGreaterThanOrEqual(before.getTime() - 1000);
  }
  for (const id of ["p-import-old", "p-gone-old", "j-import"]) expect((await item(id)).confirmedAt, id).toBeNull();
  expect((await item("j-done")).confirmedAt).toEqual(confirmed);
});

test("주장과 인터뷰가 따라온다", async () => {
  await db.insert(jobs).values(jobRow("j1", { source: "import" }));
  await db.insert(scenes).values(sceneRow("s1", { jobId: "j1", source: "import" }));
  await db.insert(recordClaims).values([
    { id: "c-scene", userId: "u1", sceneId: "s1", kind: "metric", quote: "오차 3%→1%", phrase: null, status: "pending", origin: "code", position: 2 },
    { id: "c-job", userId: "u1", jobId: "j1", kind: "role", quote: "주도", phrase: "주도", status: "confirmed", origin: "ai", position: 0 },
  ]);
  await db.insert(interviews).values([
    { id: "i-scene", userId: "u1", sceneId: "s1", messages: [] },
    { id: "i-head", userId: "u1", headKind: "job", headId: "j1", messages: [] },
    { id: "i-gone", userId: "u1", headKind: "job", headId: "j-missing", messages: [] },
  ]);
  await migrateRest();

  const claims = await db.select().from(itemClaims).orderBy(asc(itemClaims.id));
  expect(claims.map((c) => [c.id, c.userId, c.itemId, c.kind, c.quote, c.phrase, c.status, c.origin, c.position])).toEqual([
    ["c-job", "u1", "j1", "role", "주도", "주도", "confirmed", "ai", 0],
    ["c-scene", "u1", "s1", "metric", "오차 3%→1%", null, "pending", "code", 2],
  ]);
  const rows = await db.select({ id: interviews.id, itemId: interviews.itemId }).from(interviews).orderBy(asc(interviews.id));
  expect(rows).toEqual([
    { id: "i-gone", itemId: null },
    { id: "i-head", itemId: "j1" },
    { id: "i-scene", itemId: "s1" },
  ]);
});

test("종류별 개수가 맞는다", async () => {
  await db.insert(education).values([
    { id: "e1", userId: "u1", schoolName: "가나대", degree: "bachelor", status: "graduated", startMonth: "2014-03", endMonth: "2018-02" },
    { id: "e2", userId: "u1", schoolName: "다라대학원", degree: "master", status: "expected", startMonth: "2024-03" },
  ]);
  await db.insert(courses).values({ id: "co1", userId: "u1", name: "SQL 과정", startMonth: "2024-01", hours: 40 });
  await db.insert(activities).values({ id: "a1", userId: "u1", name: "봉사단", isOngoing: true, startMonth: "2019-01" });
  await db.insert(gaps).values([
    { id: "g1", userId: "u1", startMonth: "2023-07", note: "준비" },
    { id: "g2", userId: "u1", startMonth: "2018-03", endMonth: "2019-02" },
  ]);
  await db.insert(credentials).values([
    { id: "cr1", userId: "u1", type: "license", name: "정보처리기사", month: "2019-05" },
    { id: "cr2", userId: "u1", type: "language", name: "TOEIC", score: "900", month: "2020-01" },
    { id: "cr3", userId: "u1", type: "award", name: "우수상", issuer: "가나대", month: "2017-11" },
  ]);
  await db.insert(jobs).values(jobRow("j1", { duties: ["재고 관리", "생산계획"] }));
  await db.insert(projects).values([projectRow("p1", { activityId: "a1" }), projectRow("p2", { name: "개인 앱" })]);
  await db.insert(scenes).values([sceneRow("s1", { projectId: "p1" }), sceneRow("s2", { educationId: "e1" }), sceneRow("s3", { courseId: "co1" })]);
  await migrateRest();

  const rows = await allItems();
  const count = (kind: ItemKind) => rows.filter((row) => row.kind === kind).length;
  expect([count("education"), count("course"), count("activity"), count("gap"), count("job"), count("project"), count("result"), count("duty")]).toEqual([2, 1, 1, 2, 1, 2, 3, 2]);
  expect(count("license") + count("language") + count("award")).toBe(3);
  expect(rows).toHaveLength(2 + 1 + 1 + 2 + 3 + 1 + 2 + 3 + 2);

  expect(await item("e2")).toMatchObject({ isOngoing: true, endMonth: null });
  expect(await item("e1")).toMatchObject({ isOngoing: false });
  expect(await item("co1")).toMatchObject({ isOngoing: true });
  expect(await item("g1")).toMatchObject({ isOngoing: true });
  expect(await item("g2")).toMatchObject({ isOngoing: false });
  expect(await item("a1")).toMatchObject({ isOngoing: true });
  expect(await item("cr3")).toMatchObject({ kind: "award", startMonth: "2017-11", endMonth: null, details: { name: "우수상", issuer: "가나대", score: null, relatedItemId: null } });
  expect((await item("cr2")).details).toEqual({ name: "TOEIC", issuer: null, score: "900" });
  expect((await item("p1")).parentId).toBe("a1");
  expect((await item("p2")).parentId).toBeNull();
  expect((await item("s2")).parentId).toBe("e1");
  expect((await item("s3")).parentId).toBe("co1");

  // 복사한 details는 앱의 입력 검사를 그대로 통과한다
  for (const row of rows) {
    const r = validateItem(row.kind, { details: row.details, period: { startMonth: row.startMonth, endMonth: row.endMonth, isOngoing: row.isOngoing } });
    expect(r.ok, `${row.id} ${JSON.stringify(r)}`).toBe(true);
  }
});

test("맨 위 항목은 섹션 순서와 시작 월 최근 순으로, 형제는 만든 순으로 놓인다", async () => {
  await db.insert(jobs).values([
    jobRow("j-old", { startMonth: "2015-01", createdAt: at("2024-01-01T00:00:00Z") }),
    jobRow("j-none", { startMonth: null, createdAt: at("2024-01-02T00:00:00Z") }),
    jobRow("j-new", { startMonth: "2020-01", createdAt: at("2024-01-03T00:00:00Z") }),
    jobRow("j-new-later", { startMonth: "2020-01", createdAt: at("2024-01-04T00:00:00Z") }),
  ]);
  await db.insert(education).values({ id: "e1", userId: "u1", schoolName: "가나대", degree: "bachelor", status: "graduated", startMonth: "2030-01" });
  await db.insert(credentials).values({ id: "cr1", userId: "u1", type: "license", name: "정보처리기사", month: "2019-05" });
  await db.insert(projects).values([projectRow("p-b", { createdAt: at("2024-02-02T00:00:00Z") }), projectRow("p-a", { createdAt: at("2024-02-01T00:00:00Z") })]);
  await db.insert(scenes).values([
    sceneRow("s-2", { projectId: "p-a", createdAt: at("2024-03-02T00:00:00Z") }),
    sceneRow("s-1", { projectId: "p-a", createdAt: at("2024-03-01T00:00:00Z") }),
  ]);
  await migrateRest();

  const top = (await allItems()).filter((row) => row.parentId === null);
  expect(top.map((row) => [row.id, row.position])).toEqual([
    ["j-new-later", 0],
    ["j-new", 1],
    ["j-old", 2],
    ["j-none", 3],
    ["e1", 4],
    ["p-b", 5], // 시작 월이 같으면 만든 때 최근 순
    ["p-a", 6],
    ["cr1", 7],
  ]);
  const scenesUnderA = (await allItems()).filter((row) => row.parentId === "p-a");
  expect(scenesUnderA.map((row) => [row.id, row.position])).toEqual([
    ["s-1", 0],
    ["s-2", 1],
  ]);
});

test("다른 사용자 기록이 섞이지 않는다", async () => {
  await db.insert(jobs).values([jobRow("j1", { duties: ["재고 관리"] }), jobRow("j2", { userId: "u2", duties: ["출고"] })]);
  await db.insert(scenes).values(sceneRow("s2", { userId: "u2", jobId: "j2" }));
  await db.insert(recordClaims).values({ id: "c2", userId: "u2", sceneId: "s2", kind: "metric", quote: "3%", origin: "code" });
  await migrateRest();

  const mine = await allItems("u1");
  const theirs = await allItems("u2");
  expect(mine.map((row) => row.kind).sort()).toEqual(["duty", "job"]);
  expect(theirs.map((row) => row.kind).sort()).toEqual(["duty", "job", "result"]);
  expect(theirs.find((row) => row.kind === "duty")!.parentId).toBe("j2");
  expect(mine.find((row) => row.kind === "job")!.position).toBe(0);
  expect(theirs.find((row) => row.kind === "job")!.position).toBe(0);
  expect((await db.select().from(itemClaims)).map((c) => [c.userId, c.itemId])).toEqual([["u2", "s2"]]);
});

test("빈 DB에서도 돈다", async () => {
  await migrateRest();
  expect(await db.select().from(items)).toEqual([]);
  expect(await db.select().from(itemClaims)).toEqual([]);
});
