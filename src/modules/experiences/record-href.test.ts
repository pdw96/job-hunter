import { beforeEach, expect, test } from "vitest";
import { createTestDb } from "@/db/test-db";
import type { Db } from "@/db/types";
import { user } from "@/modules/auth/schema";
import { createFact } from "./facts-repo";
import { createItem } from "./items-repo";
import { recordHrefs } from "./record-href";

let db: Db;
let schoolId: string;
let jobId: string;
let resultId: string;
let theirJobId: string;

const ok = (r: { ok: true; id: string } | { ok: false; reason: string }) => {
  if (!r.ok) throw new Error(r.reason);
  return r.id;
};
const job = { company: "가나다상사", department: null, title: null, employment: "regular" as const, bannedPhrases: [] };
const JOB_PERIOD = { startMonth: "2022-01", endMonth: null, isOngoing: true };

beforeEach(async () => {
  db = await createTestDb();
  await db.insert(user).values([
    { id: "u1", name: "A", email: "u1@example.com" },
    { id: "u2", name: "B", email: "u2@example.com" },
  ]);
  schoolId = ok(
    await createItem(db, "u1", {
      kind: "education",
      parentId: null,
      period: { startMonth: "2016-03", endMonth: "2020-02", isOngoing: false },
      details: { schoolName: "한국대학교", location: null, degree: "bachelor", major: null, status: "graduated", gpa: null, gpaScale: null },
    }),
  );
  jobId = ok(await createItem(db, "u1", { kind: "job", parentId: null, period: JOB_PERIOD, details: job }));
  theirJobId = ok(await createItem(db, "u2", { kind: "job", parentId: null, period: JOB_PERIOD, details: job }));
  resultId = ok(
    await createItem(db, "u1", {
      kind: "result",
      parentId: jobId,
      period: { startMonth: null, endMonth: null, isOngoing: false },
      details: {
        title: "주문 조회 개선",
        situation: null,
        judgment: null,
        actions: "쿼리를 고쳤다",
        result: null,
        lessons: null,
        metrics: [],
        notDone: null,
        bannedPhrases: [],
        evidenceNote: null,
        tags: [],
      },
    }),
  );
});

test("recordHrefs: 항목은 경험 기록 화면의 그 항목 자리로 잇는다", async () => {
  const hrefs = await recordHrefs(db, "u1", [schoolId, jobId, resultId]);
  expect(hrefs.get(resultId)).toBe(`/records#item-${resultId}`);
  expect(hrefs.get(schoolId)).toBe(`/records#item-${schoolId}`);
  expect(hrefs.get(jobId)).toBe(`/records#item-${jobId}`);
});

test("recordHrefs: 모르는 id(옛 메뉴 표에만 있는 것)와 다른 사용자의 것은 잇지 않는다", async () => {
  const menuOnly = ok(
    await createFact(db, "u1", "job", {
      company: "옛 메뉴 표 회사",
      department: null,
      title: null,
      employment: "regular",
      startMonth: "2020-01",
      endMonth: null,
      isOngoing: true,
      duties: [],
      bannedPhrases: [],
    }),
  );
  const hrefs = await recordHrefs(db, "u1", [menuOnly, theirJobId, "없는 id"]);
  expect(hrefs.size).toBe(0);
  expect((await recordHrefs(db, "u1", [])).size).toBe(0);
});
