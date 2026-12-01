import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { createTrack } from "@/modules/tracks/repo";
import type { SurveyInput } from "@/modules/tracks/survey";
import { createFact } from "./facts-repo";
import type { ExperienceInput } from "./input";
import { createItem } from "./items-repo";
import { confirmExperience, createExperience } from "./repo";
import { listCareerSources, listEvidenceCandidates, listResumeSources, listWritingSources, oldRecordIds, sourceNames } from "./sources";

let db: Db;
let t1: string;
let oldId: string;

const school: ExperienceInput = {
  name: "옛 한국대학교",
  kind: "school",
  organization: null,
  role: null,
  startMonth: "2015-03",
  endMonth: "2019-02",
  isOngoing: false,
  situation: null,
  actions: null,
  result: null,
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
const must = (r: { ok: true; id: string } | { ok: false; reason: string }) => {
  if (!r.ok) throw new Error(r.reason);
  return r.id;
};

// 확인된(직접 쓴) 경력 하나와 그 아래 성과 하나
async function jobWithResult(userId = "u1") {
  const jobId = must(
    await createItem(db, userId, {
      kind: "job",
      parentId: null,
      period: { startMonth: "2022-03", endMonth: "2024-08", isOngoing: false },
      details: { company: "가나다 주식회사", department: "개발팀", title: "사원", employment: "regular", bannedPhrases: [] },
    }),
  );
  const resultId = must(
    await createItem(db, userId, {
      kind: "result",
      parentId: jobId,
      period: { startMonth: "2023-03", endMonth: "2023-11", isOngoing: false },
      details: {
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
      },
    }),
  );
  return { jobId, resultId };
}

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
  t1 = must(await createTrack(db, "u1", survey));
  // 옛 표(experiences_experiences)의 확인된 학력 하나
  oldId = await createExperience(db, "u1", school);
  await confirmExperience(db, "u1", oldId);
});

test("원천은 항목에서 읽는다", async () => {
  const { jobId, resultId } = await jobWithResult();
  expect((await listWritingSources(db, "u1", t1)).map((s) => s.id)).toEqual([resultId]);
  expect((await listResumeSources(db, "u1", t1)).map((s) => s.id)).toEqual([jobId]);
  expect((await listEvidenceCandidates(db, "u1", t1)).map((s) => s.id).sort()).toEqual([jobId, resultId].sort());
  expect((await listCareerSources(db, "u1", t1)).map((s) => s.id)).toEqual([jobId]);
});

test("옛 메뉴 표의 기록은 원천에 나오지 않는다", async () => {
  must(
    await createFact(
      db,
      "u1",
      "education",
      { schoolName: "메뉴 표 대학교", location: null, degree: "bachelor", major: null, startMonth: "2016-03", endMonth: "2020-02", status: "graduated", gpa: null, gpaScale: null },
      { confirmed: true },
    ),
  );
  expect(await listResumeSources(db, "u1", t1)).toEqual([]);
  expect(await listEvidenceCandidates(db, "u1", t1)).toEqual([]);
});

test("옛 이름도 제출본 이름에 남는다", async () => {
  const { resultId } = await jobWithResult();
  const factId = must(
    await createFact(
      db,
      "u1",
      "education",
      { schoolName: "메뉴 표 대학교", location: null, degree: "bachelor", major: null, startMonth: "2016-03", endMonth: "2020-02", status: "graduated", gpa: null, gpaScale: null },
      { confirmed: true },
    ),
  );
  const names = await sourceNames(db, "u1");
  expect(names.get(resultId)).toBe("결제 장애 대응");
  // 옛 기록을 가리키는 답이 "지운 경험"으로 얼려지지 않도록 옛 이름도 담는다
  expect(names.get(oldId)).toBe("옛 한국대학교");
  expect(names.get(factId)).toBe("메뉴 표 대학교");
});

test("sourceNames: 같은 id면 항목 이름이 이긴다", async () => {
  // 옮기기는 id를 그대로 두므로 메뉴 표와 항목에 같은 id가 있을 수 있다
  const factId = must(
    await createFact(
      db,
      "u1",
      "education",
      { schoolName: "옛 이름 대학교", location: null, degree: "bachelor", major: null, startMonth: "2016-03", endMonth: "2020-02", status: "graduated", gpa: null, gpaScale: null },
      { confirmed: true },
    ),
  );
  must(
    await createItem(db, "u1", {
      id: factId,
      kind: "education",
      parentId: null,
      period: { startMonth: "2016-03", endMonth: "2020-02", isOngoing: false },
      details: { schoolName: "새 이름 대학교", location: null, degree: "bachelor", major: null, status: "graduated", gpa: null, gpaScale: null },
    }),
  );
  expect((await sourceNames(db, "u1")).get(factId)).toBe("새 이름 대학교");
});

test("sourceNames: 남의 기록 이름은 담지 않는다", async () => {
  const theirs = await createExperience(db, "u2", { ...school, name: "남의 옛 기록" });
  const { resultId: theirResult } = await jobWithResult("u2");
  const names = await sourceNames(db, "u1");
  expect(names.has(theirs)).toBe(false);
  expect(names.has(theirResult)).toBe(false);
});

test("oldRecordIds: 그 사용자의 옛 표 id(확인 여부 상관없이)", async () => {
  const draft = await createExperience(db, "u1", { ...school, name: "미확인 옛 기록" });
  const theirs = await createExperience(db, "u2", { ...school, name: "남의 옛 기록" });
  const { resultId } = await jobWithResult();
  const ids = await oldRecordIds(db, "u1");
  expect([...ids].sort()).toEqual([oldId, draft].sort());
  expect(ids.has(theirs)).toBe(false);
  expect(ids.has(resultId)).toBe(false);
});
