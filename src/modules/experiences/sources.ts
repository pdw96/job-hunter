import { eq } from "drizzle-orm";
import type { Db } from "@/db/types";
import { type EvidenceCandidate, listEvidenceCandidates as listOldEvidence } from "./evidence";
import { itemNames, listItemCareerSources, listItemEvidence, listItemResumeSources, listItemWritingSources } from "./item-sources";
import { recordNames } from "./record-sources";
import { listExperiences } from "./repo";
import { experiences } from "./schema";
import type { CareerItemSource, CareerSource } from "./source-lines";
import { newRecordsOn } from "./switch";
import { listResumeSources as listOldResumeSources, listWritingSources as listOldWritingSources, type ResumeSource, type WritingSource } from "./writing";

// 자소서·이력서·채점·제출이 경험 원천을 읽는 한 곳. 원천은 경험 항목(experiences_items)에서 읽는다.
// 스위치(newRecordsOn)는 운영에서 늘 켜져 있다. 꺼짐은 옛 표(experiences_experiences)로 예시를 만드는 서류 쪽 테스트의
// 모의만 쓰며, 그 모의와 함께 Task 13에서 걷어 낸다

export type { CareerItemSource, CareerSource, EvidenceCandidate, ResumeSource, WritingSource };

export async function listWritingSources(db: Db, userId: string, trackId: string): Promise<WritingSource[]> {
  return newRecordsOn() ? listItemWritingSources(db, userId, trackId) : listOldWritingSources(db, userId, trackId);
}

export async function listResumeSources(db: Db, userId: string, trackId: string): Promise<ResumeSource[]> {
  return newRecordsOn() ? listItemResumeSources(db, userId, trackId) : listOldResumeSources(db, userId, trackId);
}

// 경력기술서는 늘 항목에서 읽는다(옛 표에는 경력 아래 항목이 없다)
export async function listCareerSources(db: Db, userId: string, trackId: string): Promise<CareerSource[]> {
  return listItemCareerSources(db, userId, trackId);
}

export async function listEvidenceCandidates(db: Db, userId: string, trackId: string): Promise<EvidenceCandidate[]> {
  return newRecordsOn() ? listItemEvidence(db, userId, trackId) : listOldEvidence(db, userId, trackId);
}

// 원천 id → 이름(제출본을 얼릴 때 쓴다). 아직 옛 기록을 가리키는 답이 "지운 경험"으로 얼려지지 않게
// 옛 경험 표와 메뉴 표(옮기기가 id를 그대로 두었다)의 이름도 함께 담는다. 겹치면 뒤의 것(항목 이름)이 이긴다
export async function sourceNames(db: Db, userId: string): Promise<Map<string, string>> {
  const [legacy, records, current] = await Promise.all([listExperiences(db, userId), recordNames(db, userId), itemNames(db, userId)]);
  const names = new Map(legacy.map((record) => [record.id, record.name]));
  for (const [id, name] of records) names.set(id, name);
  for (const [id, name] of current) names.set(id, name);
  return names;
}

// 옛 표(experiences_experiences)의 그 사용자 기록 id. 바꾼 뒤 답·이력서가 옛 기록을 가리키는지 볼 때 쓴다.
// 스위치가 꺼져 있으면 옛 기록이 지금의 원천이므로 빈 집합(DB를 읽지 않는다)
export async function oldRecordIds(db: Db, userId: string): Promise<Set<string>> {
  if (!newRecordsOn()) return new Set();
  const rows = await db.select({ id: experiences.id }).from(experiences).where(eq(experiences.userId, userId));
  return new Set(rows.map((row) => row.id));
}
