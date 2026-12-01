import { beforeEach, describe, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { createTrack } from "@/modules/tracks/repo";
import type { SurveyInput } from "@/modules/tracks/survey";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import type { ItemKind } from "./item-kinds";
import { createItem, setItemTrackScope } from "./items-repo";
import { listMotiveHooks } from "./motive-hooks";

let db: Db;
let t1: string;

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

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
  const mine = await createTrack(db, "u1", survey);
  if (!mine.ok) throw new Error(mine.reason);
  t1 = mine.id;
});

// 묻기의 질문 거리는 경험 항목(experiences_items)에서 읽는다
describe("항목", () => {
  const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
  const jobDetails: ItemInputDetails["job"] = { company: "가나다 주식회사", department: "개발팀", title: "사원", employment: "regular", bannedPhrases: [] };
  const schoolDetails: ItemInputDetails["education"] = {
    schoolName: "한국대학교",
    location: "서울",
    degree: "bachelor",
    major: "산업공학과",
    status: "graduated",
    gpa: "3.8",
    gpaScale: "4.5",
  };
  const courseDetails: ItemInputDetails["course"] = { name: "Kotlin 백엔드 개발 과정", institution: "나다아카데미", hours: 600, learned: "Spring Boot로 주문 API를 만들었다" };
  const licenseDetails: ItemInputDetails["license"] = { name: "정보처리기사", issuer: "한국산업인력공단", score: null };
  const resultDetails = (over: Partial<ItemInputDetails["result"]> = {}): ItemInputDetails["result"] => ({
    title: "결제 장애 대응",
    situation: "결제 장애가 잦았다",
    judgment: null,
    actions: "승인 API를 다시 설계했다",
    result: "장애가 줄었다",
    lessons: null,
    metrics: [],
    notDone: null,
    bannedPhrases: [],
    evidenceNote: "비밀 증빙 메모",
    tags: [],
    ...over,
  });

  // 직접 쓴 것(manual)은 확인됨, 가져온 것(import)은 미확인
  async function add<K extends ItemKind>(kind: K, parentId: string | null, details: ItemInputDetails[K], confirmed = true, userId = "u1", period = NO_PERIOD) {
    const r = await createItem(db, userId, { kind, parentId, period, details, source: confirmed ? "manual" : "import" });
    if (!r.ok) throw new Error(r.reason);
    return r.id;
  }
  const addJob = (confirmed = true) => add("job", null, jobDetails, confirmed, "u1", { startMonth: "2022-03", endMonth: "2024-08", isOngoing: false });
  const addResult = (parentId: string, over: Partial<ItemInputDetails["result"]> = {}, confirmed = true) =>
    add("result", parentId, resultDetails(over), confirmed, "u1", { startMonth: "2023-03", endMonth: "2023-11", isOngoing: false });
  const hooks = (userId = "u1", trackId = t1) => listMotiveHooks(db, userId, trackId);

  test("확인된 사례·학력·교육·자격만 나온다", async () => {
    const jobId = await addJob();
    await addResult(jobId);
    await addResult(jobId, { title: "미확인 사례" }, false);
    await add("education", null, schoolDetails);
    await add("course", null, courseDetails);
    await add("license", null, licenseDetails);
    await add("course", null, { ...courseDetails, name: "미확인 과정" }, false);
    const list = await hooks();
    expect(list).toEqual([
      { kind: "scene", label: "결제 장애 대응", detail: "결제 장애가 잦았다 / 승인 API를 다시 설계했다 / 장애가 줄었다" },
      { kind: "education", label: "한국대학교", detail: "한국대학교 · 산업공학과" },
      { kind: "course", label: "Kotlin 백엔드 개발 과정", detail: "Kotlin 백엔드 개발 과정 · 나다아카데미 · Spring Boot로 주문 API를 만들었다" },
      { kind: "credential", label: "정보처리기사", detail: "정보처리기사 · 자격증" },
    ]);
    // 경력 머리 자체, 학점, 증빙 메모는 담지 않는다
    const all = JSON.stringify(list);
    expect(all).not.toContain("3.8");
    expect(all).not.toContain("비밀 증빙");
  });

  test("어학·수상도 자격으로 나온다", async () => {
    await add("language", null, { name: "TOEIC", issuer: null, score: "900" });
    await add("award", null, { name: "공모전 대상", issuer: null, score: null, relatedItemId: null });
    expect(await hooks()).toEqual([
      { kind: "credential", label: "TOEIC", detail: "TOEIC · 어학" },
      { kind: "credential", label: "공모전 대상", detail: "공모전 대상 · 수상" },
    ]);
  });

  test("머리가 미확인인 사례는 빠진다", async () => {
    const jobId = await addJob(false);
    await addResult(jobId);
    expect(await hooks()).toEqual([]);
  });

  test("트랙에서 제외한 기록은 빠진다", async () => {
    const jobId = await addJob();
    const resultId = await addResult(jobId);
    await setItemTrackScope(db, "u1", resultId, t1, "exclude");
    const courseId = await add("course", null, courseDetails);
    await setItemTrackScope(db, "u1", courseId, t1, "exclude");
    await add("license", null, licenseDetails);
    expect((await hooks()).map((h) => h.label)).toEqual(["정보처리기사"]);
  });

  test("사례가 이력 사실보다 먼저, 20개까지", async () => {
    for (let i = 0; i < 18; i++) await add("course", null, { ...courseDetails, name: `과정 ${i}` });
    const jobId = await addJob();
    for (let i = 0; i < 4; i++) await addResult(jobId, { title: `사례 ${i}` });
    const list = await hooks();
    expect(list).toHaveLength(20);
    expect(list.slice(0, 4).every((h) => h.kind === "scene")).toBe(true);
    expect(list.slice(4).every((h) => h.kind === "course")).toBe(true);
  });

  test("사례의 내용은 300자로 자른다", async () => {
    const jobId = await addJob();
    await addResult(jobId, { situation: "가".repeat(400) });
    const [hook] = await hooks();
    expect([...hook.detail]).toHaveLength(300);
  });

  test("다른 사용자의 기록은 나오지 않는다", async () => {
    await add("course", null, courseDetails, true, "u2");
    expect(await hooks()).toEqual([]);
    // 남의 트랙으로 물어도 아무것도 없다
    await add("course", null, courseDetails);
    expect(await hooks("u2")).toEqual([]);
  });
});
