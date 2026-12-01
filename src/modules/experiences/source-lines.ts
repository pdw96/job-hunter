import type { Kind, Scope } from "./options";
import type { CourseInput, EducationInput, GapInput } from "./record-input";
import { CREDENTIAL_TYPE_LABELS, type CredentialType, DEGREE_LABELS, type HeadKind, SCHOOL_STATUS_LABELS } from "./record-options";
import type { WritingSource } from "./writing";

// 서류 원천(옛 표의 record-sources.ts와 항목 표의 item-sources.ts)이 함께 쓰는 작은 도구와 코드 줄 규칙.

// 머리의 종류를 원천의 kind로
export const HEAD_RESUME_KIND: Record<HeadKind, Kind> = { job: "job", project: "project", activity: "other", education: "other", course: "training" };

export const unique = (list: string[]) => [...new Set(list)];

export const scopeIn = (trackScopes: Record<string, Scope>, trackId: string): Scope => trackScopes[trackId] ?? "use";

export const joined = (parts: (string | null | undefined)[], separator: string) => {
  const kept = parts.filter((part): part is string => typeof part === "string" && part !== "");
  return kept.length > 0 ? kept.join(separator) : null;
};

// 시작 월 최근 순, 시작 월이 없는 것은 아래, 같으면 만든 때 최근 순(옛 원천과 같다)
export function byRecent<T>(items: { item: T; start: string | null; createdAt: Date }[]): T[] {
  return [...items]
    .sort((a, b) => {
      if (a.start !== b.start) {
        if (a.start === null) return 1;
        if (b.start === null) return -1;
        return a.start < b.start ? 1 : -1;
      }
      return b.createdAt.getTime() - a.createdAt.getTime();
    })
    .map(({ item }) => item);
}

// 이력서 코드 줄(AI에 보내지 않는다). 학교 소재지는 담지 않는다
export function educationLines(v: Pick<EducationInput, "major" | "degree" | "status" | "gpa" | "gpaScale">): string[] {
  const gpa = v.gpa ? ` · 학점 ${v.gpaScale ? `${v.gpa}/${v.gpaScale}` : v.gpa}` : "";
  return [`${joined([v.major, DEGREE_LABELS[v.degree], SCHOOL_STATUS_LABELS[v.status]], " · ")}${gpa}`];
}
export function courseLines(v: Pick<CourseInput, "institution" | "hours" | "learned">): string[] {
  const first = joined([v.institution, v.hours !== null ? `${v.hours}시간` : null], " · ");
  return [first, v.learned].filter((line): line is string => line !== null && line !== "");
}
// 자격의 유형(항목 표에서는 kind: license·language·award가 그대로 유형이다)
export const credentialLines = (type: CredentialType, v: { issuer: string | null; score: string | null }): string[] => [
  joined([CREDENTIAL_TYPE_LABELS[type], v.issuer, v.score], " · ") as string,
];
export const gapLines = (v: Pick<GapInput, "note">): string[] => (v.note ? [v.note] : []);

// 경력기술서의 항목 하나. WritingSource 칸을 그대로 가져 describeSource·knownNumbers·emphasisText에 넘길 수 있다
export type CareerItemSource = WritingSource & { itemKind: "scene" | "project"; tools: string[]; scope: "use" | "summary" };
export type CareerSource = {
  id: string; // 경력 id
  company: string;
  department: string | null;
  title: string | null;
  startMonth: string | null;
  endMonth: string | null;
  isOngoing: boolean;
  duties: string[];
  contentVersion: number; // 옛 원천: 경력의 contentVersion(머리만). 항목 원천: 경력과 그 트랙에서 쓰는 담당 업무들의 (id, 버전) 해시
  scope: "use" | "summary";
  items: CareerItemSource[]; // 최근 순
};
