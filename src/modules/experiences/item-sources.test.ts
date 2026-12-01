import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { createTrack } from "@/modules/tracks/repo";
import type { SurveyInput } from "@/modules/tracks/survey";
import type { ItemInputDetails, ItemPeriod } from "./item-input";
import type { ItemKind } from "./item-kinds";
import { itemNames, listItemCareerSources, listItemEvidence, listItemResumeSources, listItemWritingSources } from "./item-sources";
import { confirmItem, createItem, deleteItem, listItems, moveItem, setItemTrackScope, updateItem } from "./items-repo";
import { items, type StoredRubric } from "./schema";

let db: Db;
let t1: string;
let t2: string;

type Opts = { confirmed?: boolean; userId?: string };
type JobDetails = ItemInputDetails["job"];
type ProjectDetails = ItemInputDetails["project"];
type ResultInput = ItemInputDetails["result"] & ItemPeriod;

const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const JOB_PERIOD: ItemPeriod = { startMonth: "2022-03", endMonth: "2024-08", isOngoing: false };
const job: JobDetails = { company: "가나다 주식회사", department: "개발팀", title: "사원", employment: "regular", bannedPhrases: ["주도"] };
const DUTIES = ["결제 서버 운영", "장애 대응"];
const project: ProjectDetails = { name: "사내 정산 도구", role: "백엔드", tools: [], summary: null, bannedPhrases: [] };
const PROJECT_PERIOD: ItemPeriod = { startMonth: "2023-01", endMonth: "2023-06", isOngoing: false };
const school: ItemInputDetails["education"] = {
  schoolName: "한국대학교",
  location: "서울",
  degree: "bachelor",
  major: "산업공학과",
  status: "graduated",
  gpa: "3.8",
  gpaScale: "4.5",
};
const SCHOOL_PERIOD: ItemPeriod = { startMonth: "2016-03", endMonth: "2020-02", isOngoing: false };
const baseResult: ResultInput = {
  title: "결제 장애 대응",
  startMonth: "2023-03",
  endMonth: "2023-11",
  isOngoing: false,
  situation: "결제 장애가 잦았다",
  judgment: null,
  actions: "승인 API를 다시 설계했다",
  result: "장애가 줄었다",
  lessons: null,
  metrics: [{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }],
  notDone: null,
  bannedPhrases: ["혼자 구축"],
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

async function track(userId: string) {
  const result = await createTrack(db, userId, survey);
  if (!result.ok) throw new Error(result.reason);
  return result.id;
}

// 항목 만들기. 직접 쓴 것(manual)은 확인됨, 가져온 것(import)은 미확인
async function add<K extends ItemKind>(kind: K, parentId: string | null, details: ItemInputDetails[K], period: ItemPeriod = NO_PERIOD, opts: Opts = {}) {
  const r = await createItem(db, opts.userId ?? "u1", { kind, parentId, period, details, source: opts.confirmed === false ? "import" : "manual" });
  if (!r.ok) throw new Error(r.reason);
  return r.id;
}
// 경력과 그 담당 업무(같은 확인 상태)
async function addJob(over: Partial<JobDetails> = {}, period: ItemPeriod = JOB_PERIOD, opts: Opts & { duties?: string[] } = {}) {
  const id = await add("job", null, { ...job, ...over }, period, opts);
  for (const name of opts.duties ?? DUTIES) await add("duty", id, { name }, NO_PERIOD, opts);
  return id;
}
const addDuty = (jobId: string, name: string, opts: Opts = {}) => add("duty", jobId, { name }, NO_PERIOD, opts);
const addProject = (parentId: string | null, over: Partial<ProjectDetails> = {}, period: ItemPeriod = PROJECT_PERIOD, opts: Opts = {}) =>
  add("project", parentId, { ...project, ...over }, period, opts);
const addSchool = (over: Partial<ItemInputDetails["education"]> = {}, opts: Opts = {}) => add("education", null, { ...school, ...over }, SCHOOL_PERIOD, opts);
function splitResult(input: ResultInput): { details: ItemInputDetails["result"]; period: ItemPeriod } {
  const { startMonth, endMonth, isOngoing, ...details } = input;
  return { details, period: { startMonth, endMonth, isOngoing } };
}
async function addResult(parentId: string, over: Partial<ResultInput> = {}, opts: Opts = {}) {
  const { details, period } = splitResult({ ...baseResult, ...over });
  return add("result", parentId, details, period, opts);
}
const editResult = (id: string, over: Partial<ResultInput>) => updateItem(db, "u1", id, splitResult({ ...baseResult, ...over }));
// AI 판정이 미달인 것처럼 루브릭을 바꾼다(항목 원천은 루브릭을 보지 않는다)
async function failRubric(id: string) {
  const [row] = await db.select().from(items).where(eq(items.id, id));
  const details = row.details as { rubric: StoredRubric };
  const rubric: StoredRubric = { ...details.rubric, role: { status: "unmet", note: null }, metrics: { status: "unmet", note: null } };
  await db.update(items).set({ details: { ...details, rubric } }).where(eq(items.id, id));
}

const writing = (trackId = t1, userId = "u1") => listItemWritingSources(db, userId, trackId);
const resume = (trackId = t1, userId = "u1") => listItemResumeSources(db, userId, trackId);
const evidence = (trackId = t1, userId = "u1") => listItemEvidence(db, userId, trackId);
const careers = (trackId = t1, userId = "u1") => listItemCareerSources(db, userId, trackId);

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
  t1 = await track("u1");
  t2 = await track("u2");
});

// 자기소개서 원천

test("확인된 장면이라도 머리가 미확인이면 자소서 원천에 없고 채점 근거에는 있다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { confirmed: false });
  const id = await addResult(jobId);
  expect(await writing()).toEqual([]);
  expect((await evidence()).map((c) => c.id)).toEqual([id]);
});

test("미확인 경력 아래 직접 쓴 성과는 자소서에 없고 채점 근거에는 있다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { confirmed: false, duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리", { confirmed: false });
  const direct = await addResult(jobId, { title: "경력 아래 성과" });
  const underDuty = await addResult(dutyId, { title: "업무 아래 성과" });
  expect(await writing()).toEqual([]);
  const byId = new Map((await evidence()).map((c) => [c.id, c]));
  expect(new Set(byId.keys())).toEqual(new Set([direct, underDuty]));
  expect(byId.get(underDuty)).toMatchObject({ state: "confirmed", kind: "job", organization: "가나다 주식회사 · 개발팀 · 재고 관리" });
});

test("머리를 확인하면 자소서 원천에 있고 소속은 회사 · 부서다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { confirmed: false, duties: [] });
  await confirmItem(db, "u1", jobId);
  const id = await addResult(jobId, { judgment: "재시도보다 설계 변경", lessons: "작게 나눠 배포" });
  const [source] = await writing();
  expect(source).toMatchObject({
    id,
    name: "결제 장애 대응",
    kind: "job",
    organization: "가나다 주식회사 · 개발팀",
    role: "사원",
    startMonth: "2023-03",
    endMonth: "2023-11",
    isOngoing: false,
    situation: "결제 장애가 잦았다",
    actions: "판단: 재시도보다 설계 변경\n승인 API를 다시 설계했다",
    result: "장애가 줄었다\n배운 점: 작게 나눠 배포",
    notDone: null,
    metrics: [{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }],
  });
});

test("업무 아래 성과는 소속에 업무 이름이 붙는다", async () => {
  const jobId = await addJob({ company: "○○전자", department: "생산관리팀", title: "주임" }, JOB_PERIOD, { duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리");
  const id = await addResult(dutyId, { title: "안전 재고 다시 잡기" });
  const [source] = await writing();
  expect(source).toMatchObject({ id, kind: "job", organization: "○○전자 · 생산관리팀 · 재고 관리", role: "주임" });
});

test("자소서 원천의 금지 표현은 장면과 머리의 합이고 겹치면 한 번만 담는다", async () => {
  const jobId = await addJob({ bannedPhrases: ["주도", "혼자 구축"] });
  await addResult(jobId);
  const projectId = await addProject(null, { bannedPhrases: ["전담"] });
  await addResult(projectId, { title: "정산 자동화", bannedPhrases: [] });
  const byName = new Map((await writing()).map((s) => [s.name, s]));
  expect([...byName.get("결제 장애 대응")!.bannedPhrases].sort()).toEqual(["주도", "혼자 구축"].sort());
  expect(byName.get("정산 자동화")?.bannedPhrases).toEqual(["전담"]);
});

test("장면의 기간이 비면 머리의 기간을 쓰고, 프로젝트의 소속은 프로젝트 이름 · 소속 이름이다", async () => {
  const schoolId = await addSchool();
  const projectId = await addProject(schoolId);
  await addResult(projectId, { startMonth: null, endMonth: null });
  const [source] = await writing();
  expect(source).toMatchObject({ kind: "project", organization: "사내 정산 도구 · 한국대학교", role: "백엔드", startMonth: "2023-01", endMonth: "2023-06" });
});

test("머리 범위가 요약만이면 장면 범위가 사용이어도 자소서 원천에 없다", async () => {
  const jobId = await addJob();
  await addResult(jobId);
  await setItemTrackScope(db, "u1", jobId, t1, "summary");
  expect(await writing()).toEqual([]);
});

test("루브릭이 미달이어도 확인된 성과는 자소서에 쓴다", async () => {
  const jobId = await addJob();
  const id = await addResult(jobId);
  await failRubric(id);
  const [source] = await writing();
  expect(source.id).toBe(id);
  expect(source.metrics).toEqual([{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }]);
});

test("머리 이름을 고치면 그 장면의 contentVersion이 바뀐다", async () => {
  const jobId = await addJob();
  await addResult(jobId);
  const before = (await writing())[0].contentVersion;
  await updateItem(db, "u1", jobId, { period: JOB_PERIOD, details: { ...job, company: "라마바 주식회사" } });
  const after = (await writing())[0].contentVersion;
  expect(after).not.toBe(before);
});

test("업무 이름을 바꾸면 그 아래 성과의 버전이 바뀐다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리");
  await addResult(dutyId);
  const before = { writing: (await writing())[0].contentVersion, career: (await careers())[0].items[0].contentVersion };
  await updateItem(db, "u1", dutyId, { period: NO_PERIOD, details: { name: "재고·발주 관리" } });
  const [after] = await writing();
  expect(after.organization).toBe("가나다 주식회사 · 개발팀 · 재고·발주 관리");
  expect(after.contentVersion).not.toBe(before.writing);
  expect((await careers())[0].items[0].contentVersion).not.toBe(before.career);
});

test("자소서 원천은 기간 시작 월 최근 순이다", async () => {
  const jobId = await addJob();
  const old = await addResult(jobId, { title: "옛 일", startMonth: "2022-04", endMonth: "2022-05" });
  const recent = await addResult(jobId, { title: "최근 일", startMonth: "2024-01", endMonth: "2024-02" });
  expect((await writing()).map((s) => s.id)).toEqual([recent, old]);
});

// 조상이 모두 확인돼야 자소서에 쓰므로, 미확인 소속 아래 성과는 확인하기 전에는 자소서 원천에 없다(옛 규칙은 소속 이름만 뺐다)
test("소속 조직이 미확인이면 그 이름을 원천에 담지 않고, 확인하면 담으며 contentVersion이 바뀐다", async () => {
  const jobId = await addJob({ company: "미확인 회사", department: null }, JOB_PERIOD, { confirmed: false, duties: [] });
  const projectId = await addProject(jobId);
  const resultId = await addResult(projectId);
  const resumeSource = (await resume()).find((s) => s.id === projectId)!;
  expect(await writing()).toEqual([]);
  expect(resumeSource.organization).toBeNull();
  expect(JSON.stringify(resumeSource)).not.toContain("미확인 회사");

  await confirmItem(db, "u1", jobId);
  const [writingAfter] = await writing();
  const resumeAfter = (await resume()).find((s) => s.id === projectId)!;
  expect(writingAfter.id).toBe(resultId);
  expect(writingAfter.organization).toBe("사내 정산 도구 · 미확인 회사");
  expect(resumeAfter.organization).toBe("미확인 회사");
  expect(resumeAfter.contentVersion).not.toBe(resumeSource.contentVersion);
});

test("장면 범위를 사용과 요약만 사이에서 바꾸면 이력서 머리 원천의 contentVersion이 바뀐다", async () => {
  const jobId = await addJob();
  const resultId = await addResult(jobId);
  const [before] = await resume();
  await setItemTrackScope(db, "u1", resultId, t1, "summary");
  const [after] = await resume();
  expect(after.contentVersion).not.toBe(before.contentVersion);
});

// 이력서 원천

test("확인된 학교 아래 확인된 사례는 자소서 원천에 소속과 함께 오른다", async () => {
  const schoolId = await addSchool({ schoolName: "가나대", major: "컴퓨터공학" });
  const id = await addResult(schoolId);
  const [source] = await writing();
  expect(source).toMatchObject({ id, organization: "가나대 · 컴퓨터공학", kind: "other", role: null, bannedPhrases: ["혼자 구축"] });
});

test("교육 과정 아래 사례의 소속은 과정 · 기관", async () => {
  const courseId = await add("course", null, { name: "백엔드 부트캠프", institution: "다라캠프", hours: null, learned: null }, { startMonth: "2021-03", endMonth: "2021-08", isOngoing: false });
  await addResult(courseId);
  const [source] = await writing();
  expect(source).toMatchObject({ organization: "백엔드 부트캠프 · 다라캠프", kind: "training" });
});

test("소속 학교가 미확인이면 자소서 원천에 없고 채점 근거에는 있다", async () => {
  const schoolId = await addSchool({}, { confirmed: false });
  const id = await addResult(schoolId);
  expect(await writing()).toEqual([]);
  expect((await evidence()).map((c) => c.id)).toContain(id);
});

test("학교를 그 트랙에서 제외하면 그 아래 사례도 자소서 원천에서 빠진다", async () => {
  const schoolId = await addSchool();
  await addResult(schoolId);
  await setItemTrackScope(db, "u1", schoolId, t1, "exclude");
  expect(await writing()).toEqual([]);
});

test("학교·교육 과정 머리는 이력서 머리 항목을 만들지 않는다", async () => {
  const schoolId = await addSchool();
  await addResult(schoolId);
  const sources = (await resume()).filter((s) => s.id === schoolId);
  expect(sources).toHaveLength(1);
  expect(sources[0].codeLines).toBeDefined();
  expect(sources[0].actions).toBeNull();
});

test("대내외활동 소속 프로젝트의 이력서 소속은 활동 이름, 활동이 미확인이면 null", async () => {
  const activity: ItemInputDetails["activity"] = { name: "□□ 동아리", organization: null, role: null };
  const period: ItemPeriod = { startMonth: "2020-03", endMonth: "2020-12", isOngoing: false };
  const confirmed = await add("activity", null, activity, period);
  const unconfirmed = await add("activity", null, { ...activity, name: "미확인 모임" }, period, { confirmed: false });
  const a = await addProject(confirmed, { name: "동아리 프로젝트" });
  const b = await addProject(unconfirmed, { name: "모임 프로젝트" });
  const byId = new Map((await resume()).map((s) => [s.id, s]));
  expect(byId.get(a)?.organization).toBe("□□ 동아리");
  expect(byId.get(b)?.organization).toBeNull();
});

test("확인된 경력과 장면 2개(하나는 요약만)는 원천 하나로 모인다", async () => {
  const jobId = await addJob();
  const a = await addResult(jobId);
  const b = await addResult(jobId, { title: "배포 자동화", bannedPhrases: ["전담"], metrics: [] });
  await setItemTrackScope(db, "u1", b, t1, "summary");
  const sources = await resume();
  expect(sources).toHaveLength(1);
  const [source] = sources;
  expect(source).toMatchObject({
    id: jobId,
    kind: "job",
    name: "가나다 주식회사",
    role: "사원",
    startMonth: "2022-03",
    endMonth: "2024-08",
    scope: "use",
    duties: ["결제 서버 운영", "장애 대응"],
    metrics: [{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }],
  });
  expect(source.actions).toContain("[결제 장애 대응] 상황: 결제 장애가 잦았다 / 한 일: 승인 API를 다시 설계했다 / 결과: 장애가 줄었다");
  expect(source.actions).toContain("[배포 자동화]");
  expect(source.actions).toMatch(/\[배포 자동화\][^\n]*\(요약만\)/);
  expect(source.actions).not.toMatch(/\[결제 장애 대응\][^\n]*\(요약만\)/);
  expect([...source.bannedPhrases].sort()).toEqual(["전담", "주도", "혼자 구축"].sort());
  expect(source.codeLines).toBeUndefined();

  const before = source.contentVersion;
  await deleteItem(db, "u1", a);
  const [after] = await resume();
  expect(after.contentVersion).not.toBe(before);
});

// 부분 확인(partial)은 항목에 없으므로 그 경우는 뺐다
test("확인되지 않은 장면과 제외한 장면은 이력서 원천에 들어가지 않는다", async () => {
  const jobId = await addJob();
  await addResult(jobId, { title: "미확인 일" }, { confirmed: false });
  const excluded = await addResult(jobId, { title: "뺀 일" });
  await setItemTrackScope(db, "u1", excluded, t1, "exclude");
  const [source] = await resume();
  expect(source.actions).toBeNull();
  expect(source.metrics).toEqual([]);
});

test("업무 아래 성과는 경력 몫이고, 경력 안 프로젝트 아래 성과는 그 프로젝트 몫이다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리");
  await addResult(dutyId, { title: "업무 아래 일" });
  const projectId = await addProject(jobId);
  await addResult(projectId, { title: "프로젝트 아래 일" });
  const byId = new Map((await resume()).map((s) => [s.id, s]));
  expect(byId.get(jobId)?.actions).toContain("[업무 아래 일]");
  expect(byId.get(jobId)?.actions).not.toContain("[프로젝트 아래 일]");
  expect(byId.get(projectId)?.actions).toContain("[프로젝트 아래 일]");
  expect(byId.get(projectId)?.actions).not.toContain("[업무 아래 일]");
});

test("제외한 경력 안의 프로젝트는 이력서에 없다", async () => {
  const jobId = await addJob();
  const inner = await addProject(jobId);
  const solo = await addProject(null, { name: "개인 블로그" });
  await setItemTrackScope(db, "u1", jobId, t1, "exclude");
  const ids = (await resume()).map((s) => s.id);
  expect(ids).not.toContain(jobId);
  expect(ids).not.toContain(inner);
  expect(ids).toContain(solo);
});

test("업무 범위가 요약만이면 그 아래 성과에 (요약만)이 붙고, 제외면 빠진다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리");
  const id = await addResult(dutyId, { title: "업무 아래 일" });
  await setItemTrackScope(db, "u1", dutyId, t1, "summary");
  const [source] = await resume();
  expect(source.actions).toMatch(/\[업무 아래 일\][^\n]*\(요약만\)/);
  const [career] = await careers();
  expect(career.items.map((item) => [item.id, item.scope])).toEqual([[id, "summary"]]);

  await setItemTrackScope(db, "u1", dutyId, t1, "exclude");
  expect((await resume())[0].actions).toBeNull();
  expect((await careers())[0].items).toEqual([]);
});

test("장면 없는 확인된 프로젝트도 나오고, 소속은 소속 조직 이름이다", async () => {
  const jobId = await addJob();
  const projectId = await addProject(jobId);
  const solo = await addProject(null, { name: "개인 블로그" }, { startMonth: "2021-01", endMonth: "2021-02", isOngoing: false });
  const byId = new Map((await resume()).map((s) => [s.id, s]));
  expect(byId.get(projectId)).toMatchObject({ kind: "project", name: "사내 정산 도구", organization: "가나다 주식회사", role: "백엔드", actions: null });
  expect(byId.get(solo)?.organization).toBeNull();
});

test("확인된 학력은 코드 줄로, 미확인 학력과 제외한 머리는 없다", async () => {
  const schoolId = await addSchool();
  await addSchool({ schoolName: "미확인 대학교" }, { confirmed: false });
  const jobId = await addJob();
  await setItemTrackScope(db, "u1", jobId, t1, "exclude");
  const sources = await resume();
  expect(sources.map((s) => s.id)).toEqual([schoolId]);
  expect(sources[0]).toMatchObject({ kind: "school", name: "한국대학교", codeLines: ["산업공학과 · 학사 · 졸업 · 학점 3.8/4.5"], scope: "use" });
});

test("교육 과정·자격·공백의 코드 줄과 기간", async () => {
  const course = await add("course", null, { name: "웹 개발 과정", institution: "한국교육원", hours: 600, learned: "스프링" }, { startMonth: "2021-03", endMonth: "2021-08", isOngoing: false });
  const credential = await add("license", null, { name: "정보처리기사", issuer: "한국산업인력공단", score: null }, { startMonth: "2021-06", endMonth: null, isOngoing: false });
  const gap = await add("gap", null, { note: "자격 공부" }, { startMonth: "2024-09", endMonth: null, isOngoing: true });
  const empty = await add("gap", null, { note: null }, NO_PERIOD);
  const byId = new Map((await resume()).map((s) => [s.id, s]));
  expect(byId.get(course)).toMatchObject({ kind: "training", name: "웹 개발 과정", codeLines: ["한국교육원 · 600시간", "스프링"] });
  expect(byId.get(credential)).toMatchObject({ kind: "certificate", name: "정보처리기사", startMonth: "2021-06", codeLines: ["자격증 · 한국산업인력공단"] });
  expect(byId.get(gap)).toMatchObject({ kind: "gap", name: "공백 기간", startMonth: "2024-09", endMonth: null, isOngoing: true, codeLines: ["자격 공부"] });
  expect(byId.get(empty)).toMatchObject({ startMonth: null, isOngoing: false, codeLines: [] });
});

test("요약만인 머리는 scope가 summary다", async () => {
  const jobId = await addJob();
  await setItemTrackScope(db, "u1", jobId, t1, "summary");
  const [source] = await resume();
  expect(source.scope).toBe("summary");
});

// 채점 근거

// 부분 확인(partial)은 항목에 없다. 미확인 경력 아래 확인된 성과가 state "confirmed"로 들어간다
test("확인된 학력·자격과 확인된 성과가 들어가고 제외한 것은 없다", async () => {
  const schoolId = await addSchool();
  const credential = await add("language", null, { name: "TOEIC", issuer: null, score: "900" }, { startMonth: "2022-01", endMonth: null, isOngoing: false });
  await add("language", null, { name: "미확인 TOEIC", issuer: null, score: "800" }, { startMonth: "2022-01", endMonth: null, isOngoing: false }, { confirmed: false });
  const excludedSchool = await addSchool({ schoolName: "뺀 대학교" });
  await setItemTrackScope(db, "u1", excludedSchool, t1, "exclude");
  const jobId = await addJob({}, JOB_PERIOD, { confirmed: false });
  const kept = await addResult(jobId);
  await failRubric(kept);
  await addResult(jobId, { title: "미확인 장면" }, { confirmed: false });
  const excludedResult = await addResult(jobId, { title: "뺀 장면" });
  await setItemTrackScope(db, "u1", excludedResult, t1, "exclude");

  const byId = new Map((await evidence()).map((c) => [c.id, c]));
  expect(new Set(byId.keys())).toEqual(new Set([schoolId, credential, kept]));
  expect(byId.get(kept)).toMatchObject({ state: "confirmed", kind: "job", organization: "가나다 주식회사 · 개발팀" });
  expect(byId.get(schoolId)).toMatchObject({ state: "confirmed", kind: "school", actions: "산업공학과 · 학사 · 졸업 · 학점 3.8/4.5", situation: null, result: null });
  expect(byId.get(credential)).toMatchObject({ kind: "certificate", actions: "어학 · 900" });
});

test("확인된 경력 머리는 담당 업무를 줄로 담아 근거가 된다", async () => {
  const jobId = await addJob();
  const [candidate] = await evidence();
  expect(candidate).toMatchObject({
    id: jobId,
    kind: "job",
    name: "가나다 주식회사",
    actions: "결제 서버 운영\n장애 대응",
    situation: null,
    result: null,
    state: "confirmed",
  });
});

// 본인 것만

test("다른 사용자의 트랙이면 셋 모두 빈 목록이다", async () => {
  const jobId = await addJob();
  await addResult(jobId);
  await addSchool();
  expect(await writing(t2)).toEqual([]);
  expect(await resume(t2)).toEqual([]);
  expect(await evidence(t2)).toEqual([]);
});

test("다른 사용자의 트랙이면 빈 값", async () => {
  const jobId = await addJob();
  await addResult(jobId);
  await addProject(jobId);
  await addSchool();
  for (const list of [writing, resume, evidence, careers]) expect(await list(t2)).toEqual([]);
  // 남의 사용자 id로 내 트랙을 물어도 빈 값
  for (const list of [writing, resume, evidence, careers]) expect(await list(t1, "u2")).toEqual([]);
});

test("다른 사용자의 기록은 읽히지 않는다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { userId: "u2" });
  await addResult(jobId, {}, { userId: "u2" });
  await addSchool({}, { userId: "u2" });
  expect(await writing()).toEqual([]);
  expect(await resume()).toEqual([]);
  expect(await evidence()).toEqual([]);
  expect((await itemNames(db, "u1")).size).toBe(0);
});

test("itemNames는 성과 제목과 항목 이름을 준다(확인 여부와 상관없이)", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { confirmed: false, duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리", { confirmed: false });
  const resultId = await addResult(jobId, {}, { confirmed: false });
  const schoolId = await addSchool();
  const gap = await add("gap", null, { note: null }, { startMonth: "2024-09", endMonth: null, isOngoing: true });
  const names = await itemNames(db, "u1");
  expect(names.get(resultId)).toBe("결제 장애 대응");
  expect(names.get(jobId)).toBe("가나다 주식회사");
  expect(names.get(dutyId)).toBe("재고 관리");
  expect(names.get(schoolId)).toBe("한국대학교");
  expect(names.get(gap)).toBe("공백 기간");
});

// 경력기술서 원천

test("확인된 경력마다 하나, 입사 월 최근 순", async () => {
  const old = await addJob();
  const recent = await addJob({ company: "라마바 주식회사", department: null, title: null }, { startMonth: "2024-09", endMonth: null, isOngoing: true }, { duties: [] });
  const noStart = await addJob({ company: "기간 없는 회사" }, NO_PERIOD);
  const list = await careers();
  expect(list.map((c) => c.id)).toEqual([recent, old, noStart]);
  // 회사 머리의 버전은 경력과 담당 업무 항목으로 만든 수다(담당 업무가 따로 된 항목이라 경력의 contentVersion만으로는 모자란다)
  expect(list[1]).toEqual({
    id: old,
    company: "가나다 주식회사",
    department: "개발팀",
    title: "사원",
    startMonth: "2022-03",
    endMonth: "2024-08",
    isOngoing: false,
    duties: ["결제 서버 운영", "장애 대응"],
    contentVersion: expect.any(Number),
    scope: "use",
    items: [],
  });
  expect(list[0]).toMatchObject({ department: null, title: null, endMonth: null, isOngoing: true, duties: [] });
});

test("트랙에서 제외한 담당 업무는 그 트랙의 담당 업무 줄에 없고 다른 트랙에는 있다", async () => {
  const t3 = await track("u1");
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  await addDuty(jobId, "재고 관리");
  const hidden = await addDuty(jobId, "생산계획");
  const before = (await careers())[0].contentVersion;
  await setItemTrackScope(db, "u1", hidden, t1, "exclude");
  expect((await careers())[0].duties).toEqual(["재고 관리"]);
  expect((await resume())[0].duties).toEqual(["재고 관리"]);
  expect((await evidence())[0].actions).toBe("재고 관리");
  expect((await careers())[0].contentVersion).not.toBe(before);
  expect((await careers(t3))[0].duties).toEqual(["재고 관리", "생산계획"]);
  expect((await resume(t3))[0].duties).toEqual(["재고 관리", "생산계획"]);
  expect((await evidence(t3))[0].actions).toBe("재고 관리\n생산계획");
});

test("경력 원천의 담당 업무는 업무 항목 이름이다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  await addDuty(jobId, "생산계획");
  const stock = await addDuty(jobId, "재고 관리");
  await addDuty(jobId, "미확인 업무", { confirmed: false });
  await moveItem(db, "u1", stock, { parentId: jobId, index: 0 });
  const [career] = await careers();
  expect(career.duties).toEqual(["재고 관리", "생산계획"]);
  const [source] = await resume();
  expect(source.duties).toEqual(["재고 관리", "생산계획"]);
  expect((await evidence())[0].actions).toBe("재고 관리\n생산계획");
});

test("미확인 경력과 트랙에서 제외한 경력은 넣지 않는다", async () => {
  const kept = await addJob();
  const unconfirmed = await addJob({ company: "미확인 회사" }, JOB_PERIOD, { confirmed: false });
  await addResult(unconfirmed);
  const excluded = await addJob({ company: "뺀 회사" });
  await setItemTrackScope(db, "u1", excluded, t1, "exclude");
  expect((await careers()).map((c) => c.id)).toEqual([kept]);
});

test("경력 바로 아래 확인된 사례는 scene 항목이고 역할은 직급, 기간이 비면 경력 기간", async () => {
  const jobId = await addJob();
  const dated = await addResult(jobId, { judgment: "재시도보다 설계 변경" });
  const undated = await addResult(jobId, { title: "온보딩 문서", startMonth: null, endMonth: null, metrics: [] });
  const [career] = await careers();
  const byId = new Map(career.items.map((item) => [item.id, item]));
  expect(byId.get(dated)).toEqual({
    id: dated,
    itemKind: "scene",
    name: "결제 장애 대응",
    kind: "job",
    organization: "가나다 주식회사 · 개발팀",
    role: "사원",
    startMonth: "2023-03",
    endMonth: "2023-11",
    isOngoing: false,
    situation: "결제 장애가 잦았다",
    actions: "판단: 재시도보다 설계 변경\n승인 API를 다시 설계했다",
    result: "장애가 줄었다",
    notDone: null,
    bannedPhrases: expect.arrayContaining(["혼자 구축", "주도"]),
    metrics: [{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }],
    contentVersion: expect.any(Number),
    tools: [],
    scope: "use",
  });
  expect(byId.get(undated)).toMatchObject({ itemKind: "scene", name: "온보딩 문서", role: "사원", startMonth: "2022-03", endMonth: "2024-08" });
});

test("업무 아래 확인된 성과도 scene 항목이고, 미확인 업무 아래 성과는 넣지 않는다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { duties: [] });
  const dutyId = await addDuty(jobId, "재고 관리");
  const openDuty = await addDuty(jobId, "가져온 업무", { confirmed: false });
  const id = await addResult(dutyId, { title: "안전 재고 다시 잡기" });
  await addResult(openDuty, { title: "미확인 업무 아래 일" });
  const [career] = await careers();
  expect(career.items.map((item) => item.id)).toEqual([id]);
  expect(career.items[0]).toMatchObject({ itemKind: "scene", organization: "가나다 주식회사 · 개발팀 · 재고 관리", role: "사원" });
  expect(JSON.stringify(career)).not.toContain("가져온 업무");
});

// 부분 확인(partial)은 항목에 없으므로 미확인만 남겼다
test("미확인 사례는 넣지 않는다", async () => {
  const jobId = await addJob();
  await addResult(jobId, { title: "미확인 일" }, { confirmed: false });
  const [career] = await careers();
  expect(career.items).toEqual([]);
});

test("소속이 그 경력인 확인된 프로젝트는 project 항목이고 tools를 담는다", async () => {
  const jobId = await addJob();
  const projectId = await addProject(jobId, { tools: ["Java", "Spring"], summary: "정산 업무를 자동화한 사내 도구" });
  await addProject(jobId, { name: "미확인 프로젝트" }, PROJECT_PERIOD, { confirmed: false });
  const [career] = await careers();
  expect(career.items).toHaveLength(1);
  expect(career.items[0]).toMatchObject({
    id: projectId,
    itemKind: "project",
    kind: "project",
    name: "사내 정산 도구",
    organization: "가나다 주식회사",
    role: "백엔드",
    startMonth: "2023-01",
    endMonth: "2023-06",
    isOngoing: false,
    tools: ["Java", "Spring"],
    situation: "정산 업무를 자동화한 사내 도구",
    actions: null,
    result: null,
    notDone: null,
    metrics: [],
    scope: "use",
  });
});

test("항목은 사례와 프로젝트를 섞어 시작 월 최근 순이다", async () => {
  const jobId = await addJob();
  const projectId = await addProject(jobId); // 2023-01
  const recent = await addResult(jobId, { title: "최근 일", startMonth: "2024-01", endMonth: "2024-02" });
  const old = await addResult(jobId, { title: "옛 일", startMonth: "2022-04", endMonth: "2022-05" });
  const [career] = await careers();
  expect(career.items.map((item) => item.id)).toEqual([recent, projectId, old]);
});

test("소속 경력이 미확인인 프로젝트는 넣지 않는다", async () => {
  const unconfirmed = await addJob({ company: "미확인 회사" }, JOB_PERIOD, { confirmed: false });
  const other = await addJob({ company: "라마바 주식회사" });
  const projectId = await addProject(unconfirmed);
  await addResult(projectId);
  const list = await careers();
  expect(list.map((c) => c.id)).toEqual([other]);
  expect(list[0].items).toEqual([]);
  expect(JSON.stringify(list)).not.toContain("미확인 회사");

  // 확인된 다른 경력 아래로 옮기면 그 경력 아래 항목이 된다
  await moveItem(db, "u1", projectId, { parentId: other, index: 0 });
  const [moved] = await careers();
  expect(moved.items.map((item) => item.id)).toEqual([projectId]);
  expect(moved.items[0].organization).toBe("라마바 주식회사");
});

test("개인·학교·교육 과정 프로젝트와 활동은 넣지 않는다", async () => {
  const jobId = await addJob();
  const schoolId = await addSchool();
  const courseId = await add("course", null, { name: "웹 개발 과정", institution: "한국교육원", hours: 600, learned: null }, { startMonth: "2021-03", endMonth: "2021-08", isOngoing: false });
  const solo = await addProject(null, { name: "개인 블로그" });
  await addProject(schoolId, { name: "졸업 작품" });
  await addProject(courseId, { name: "과정 프로젝트" });
  const activity = await add("activity", null, { name: "개발 동아리", organization: "한국대학교", role: "회장" }, { startMonth: "2019-03", endMonth: "2019-12", isOngoing: false });
  await addResult(solo, { title: "블로그 글" });
  await addResult(activity, { title: "동아리 행사" });
  const list = await careers();
  expect(list.map((c) => c.id)).toEqual([jobId]);
  expect(list[0].items).toEqual([]);
});

// 부분 확인(partial)은 항목에 없으므로 그 경우는 뺐다
test("프로젝트 항목은 확인된 사례를 이어 붙이고, 요약만 사례에는 (요약만)을 붙이고 제외 사례는 뺀다", async () => {
  const jobId = await addJob();
  const projectId = await addProject(jobId);
  await addResult(projectId, { notDone: "결제사 협상은 하지 않았다" });
  const summary = await addResult(projectId, {
    title: "배포 자동화",
    situation: null,
    result: null,
    metrics: [{ text: "배포 30분에서 5분", basis: "배포 기록" }],
    startMonth: "2023-02",
    endMonth: "2023-02",
  });
  await setItemTrackScope(db, "u1", summary, t1, "summary");
  const excluded = await addResult(projectId, { title: "뺀 일", metrics: [{ text: "뺀 수치", basis: "x" }] });
  await setItemTrackScope(db, "u1", excluded, t1, "exclude");
  await addResult(projectId, { title: "미확인 일" }, { confirmed: false });

  const [career] = await careers();
  const [item] = career.items;
  expect(item.id).toBe(projectId);
  expect(item.actions).toBe(
    "[결제 장애 대응] 상황: 결제 장애가 잦았다 / 한 일: 승인 API를 다시 설계했다 / 결과: 장애가 줄었다\n[배포 자동화] 한 일: 승인 API를 다시 설계했다 (요약만)",
  );
  expect(item.notDone).toBe("[결제 장애 대응] 결제사 협상은 하지 않았다");
  expect(item.metrics).toEqual([
    { text: "월 장애 5건에서 1건", basis: "장애 보고서" },
    { text: "배포 30분에서 5분", basis: "배포 기록" },
  ]);
  expect(item.scope).toBe("use");
});

test("범위는 경력과 항목 중 좁은 것: 경력이 요약만이면 항목도 summary, 항목이 제외면 빠진다", async () => {
  const jobId = await addJob();
  const resultId = await addResult(jobId);
  const projectId = await addProject(jobId);
  const scopes = async () => {
    const [career] = await careers();
    return { career: career.scope, items: Object.fromEntries(career.items.map((item) => [item.id, item.scope])) };
  };
  expect(await scopes()).toEqual({ career: "use", items: { [resultId]: "use", [projectId]: "use" } });

  await setItemTrackScope(db, "u1", resultId, t1, "summary");
  expect(await scopes()).toEqual({ career: "use", items: { [resultId]: "summary", [projectId]: "use" } });

  await setItemTrackScope(db, "u1", resultId, t1, "use");
  await setItemTrackScope(db, "u1", jobId, t1, "summary");
  expect(await scopes()).toEqual({ career: "summary", items: { [resultId]: "summary", [projectId]: "summary" } });

  await setItemTrackScope(db, "u1", resultId, t1, "exclude");
  await setItemTrackScope(db, "u1", projectId, t1, "exclude");
  expect(await scopes()).toEqual({ career: "summary", items: {} });
});

test("프로젝트 아래 사례를 고치면 프로젝트 항목의 contentVersion이 바뀐다", async () => {
  const jobId = await addJob();
  const projectId = await addProject(jobId);
  const resultId = await addResult(projectId);
  const [before] = (await careers())[0].items;

  await editResult(resultId, { result: "장애가 크게 줄었다" });
  const [after] = (await careers())[0].items;
  expect(after.id).toBe(projectId);
  expect(after.actions).toContain("결과: 장애가 크게 줄었다");
  expect(after.contentVersion).not.toBe(before.contentVersion);

  await setItemTrackScope(db, "u1", resultId, t1, "summary");
  const [summarized] = (await careers())[0].items;
  expect(summarized.contentVersion).not.toBe(after.contentVersion);
});

// 경력과 그 아래 사례·프로젝트 하나씩을 만들고, 경력(또는 담당 업무)을 고친 뒤 버전을 비교한다
async function careerVersionsAfterJobEdit(edit: Partial<JobDetails>, period: ItemPeriod = JOB_PERIOD, editDuties?: (jobId: string) => Promise<void>) {
  const jobId = await addJob();
  const resultId = await addResult(jobId);
  const projectId = await addProject(jobId);
  await addResult(projectId, { title: "정산 배치 개선" });
  const versions = async () => {
    const [career] = await careers();
    const byId = new Map(career.items.map((item) => [item.id, item.contentVersion]));
    return { company: career.contentVersion, scene: byId.get(resultId), project: byId.get(projectId), duties: career.duties };
  };
  const before = await versions();
  await updateItem(db, "u1", jobId, { period, details: { ...job, ...edit } });
  if (editDuties) await editDuties(jobId);
  return { before, after: await versions() };
}

// 담당 업무는 따로 된 항목이라, 업무 하나의 이름을 바꾸고 하나를 더한다(금지 표현도 함께 고친다)
test("경력의 담당 업무를 고쳐도 항목의 contentVersion은 그대로", async () => {
  const { before, after } = await careerVersionsAfterJobEdit({ bannedPhrases: ["주도", "전담"] }, JOB_PERIOD, async (jobId) => {
    const fault = (await listItems(db, "u1")).find((item) => item.parentId === jobId && item.kind === "duty" && (item.details as { name: string }).name === "장애 대응")!;
    await updateItem(db, "u1", fault.id, { period: NO_PERIOD, details: { name: "장애 대응·회고" } });
    await addDuty(jobId, "정산 배치 운영");
  });
  expect(after.duties).toEqual(["결제 서버 운영", "장애 대응·회고", "정산 배치 운영"]);
  expect(after.company).not.toBe(before.company);
  expect(after.scene).toBe(before.scene);
  expect(after.project).toBe(before.project);
});

test("담당 업무 이름만 바꿔도 회사 머리의 contentVersion이 바뀐다", async () => {
  const { before, after } = await careerVersionsAfterJobEdit({}, JOB_PERIOD, async (jobId) => {
    const duty = (await listItems(db, "u1")).find((item) => item.parentId === jobId && item.kind === "duty")!;
    await updateItem(db, "u1", duty.id, { period: NO_PERIOD, details: { name: "결제 서버 운영·개선" } });
  });
  expect(after.company).not.toBe(before.company);
  expect(after.scene).toBe(before.scene);
  expect(after.project).toBe(before.project);
});

test("경력의 직급을 고치면 사례 항목의 contentVersion이 바뀐다", async () => {
  const { before, after } = await careerVersionsAfterJobEdit({ title: "선임" });
  expect(after.scene).not.toBe(before.scene);
  expect(after.project).toBe(before.project);
});

test("경력의 부서를 고치면 사례 항목의 contentVersion이 바뀐다", async () => {
  const { before, after } = await careerVersionsAfterJobEdit({ department: "플랫폼팀" });
  expect(after.scene).not.toBe(before.scene);
  expect(after.project).toBe(before.project);
});

test("회사 이름을 고치면 프로젝트 항목의 contentVersion이 바뀐다", async () => {
  const { before, after } = await careerVersionsAfterJobEdit({ company: "라마바 주식회사" });
  expect(after.project).not.toBe(before.project);
  expect(after.scene).not.toBe(before.scene);
});

test("기간이 빈 사례 항목은 경력 기간을 고치면 contentVersion이 바뀌고, 기간이 있는 사례는 그대로", async () => {
  const jobId = await addJob();
  const dated = await addResult(jobId);
  const undated = await addResult(jobId, { title: "온보딩 문서", startMonth: null, endMonth: null });
  const versions = async () => new Map((await careers())[0].items.map((item) => [item.id, item.contentVersion]));
  const before = await versions();
  await updateItem(db, "u1", jobId, { period: { ...JOB_PERIOD, endMonth: "2024-10" }, details: job });
  const after = await versions();
  expect(after.get(undated)).not.toBe(before.get(undated));
  expect(after.get(dated)).toBe(before.get(dated));
});

test("금지 표현은 항목과 경력의 합", async () => {
  const jobId = await addJob(); // 주도
  const resultId = await addResult(jobId); // 혼자 구축
  const projectId = await addProject(jobId, { bannedPhrases: ["전담"] });
  await addResult(projectId, { bannedPhrases: ["최초", "주도"] });
  const byId = new Map((await careers())[0].items.map((item) => [item.id, item]));
  expect([...byId.get(resultId)!.bannedPhrases].sort()).toEqual(["주도", "혼자 구축"].sort());
  expect([...byId.get(projectId)!.bannedPhrases].sort()).toEqual(["전담", "최초", "주도"].sort());
});

// 루브릭은 보지 않으므로 확인된 성과의 수치는 모두 담는다(옛 이름: "수치는 rubric이 met인 것만")
test("수치는 확인된 성과의 것을 루브릭과 상관없이 담는다", async () => {
  const jobId = await addJob();
  const resultId = await addResult(jobId);
  await failRubric(resultId);
  const projectId = await addProject(jobId);
  await addResult(projectId);
  const unmet = await addResult(projectId, { title: "미충족 수치", metrics: [{ text: "근거 없는 수치", basis: "없음" }] });
  await failRubric(unmet);
  const byId = new Map((await careers())[0].items.map((item) => [item.id, item]));
  expect(byId.get(resultId)!.metrics).toEqual([{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }]);
  expect(byId.get(projectId)!.metrics).toEqual(
    expect.arrayContaining([
      { text: "월 장애 5건에서 1건", basis: "장애 보고서" },
      { text: "근거 없는 수치", basis: "없음" },
    ]),
  );
});

test("남의 트랙이면 빈 배열", async () => {
  const jobId = await addJob();
  await addResult(jobId);
  expect(await careers(t2)).toEqual([]);
});

test("다른 사용자의 경력은 나오지 않는다", async () => {
  const jobId = await addJob({}, JOB_PERIOD, { userId: "u2" });
  await addResult(jobId, {}, { userId: "u2" });
  await addProject(jobId, {}, PROJECT_PERIOD, { userId: "u2" });
  expect(await careers()).toEqual([]);
  expect((await careers(t2, "u2")).map((c) => c.id)).toEqual([jobId]);
});
