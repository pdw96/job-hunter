import type { CourseInput, EducationInput } from "./record-input";
import { DEGREE_LABELS, type HeadRef } from "./record-options";
import type { HeadPeriod } from "./scene-rules";

// AI에게 보낼 머리의 이름 칸과 기간 규칙. DB를 읽지 않는 순수 함수라 옛 표(scene-head)와 항목(item-interview)이 함께 쓴다.
// 연락처·증빙 메모·학교 소재지·학점은 담지 않는다.

export type HeadLabels = [string, string | null][];

// 장면이 딸린 머리를 AI에게 보일 모양. 옛 표(scene-head)와 항목(item-interview)이 함께 쓴다
export type SceneHead = {
  ref: HeadRef;
  isConfirmed: boolean;
  contentVersion: number; // 머리의 내용 버전. 판정하는 사이 머리가 바뀌었는지 본다
  period: HeadPeriod;
  labels: HeadLabels; // AI에게 보낼 머리의 이름 칸(연락처는 없다)
};

export const jobLabels = (row: { company: string; department: string | null; title: string | null }): HeadLabels => [
  ["회사", row.company],
  ["부서", row.department],
  ["직급", row.title],
];
export const projectLabels = (row: { name: string; role: string | null }): HeadLabels => [
  ["프로젝트", row.name],
  ["역할", row.role],
];
export const educationLabels = (row: { schoolName: string; major: string | null; degree: EducationInput["degree"] }): HeadLabels => [
  ["학교", row.schoolName],
  ["전공", row.major],
  ["학위", DEGREE_LABELS[row.degree]],
];
export const courseLabels = (row: { name: string; institution: string | null }): HeadLabels => [
  ["과정", row.name],
  ["기관", row.institution],
];
export const activityLabels = (row: { name: string; organization: string | null }): HeadLabels => [
  ["활동", row.name],
  ["기관", row.organization],
];

// 학교·교육 과정 표에는 isOngoing 칸이 없어 머리 기간을 규칙으로 만든다.
// 학교: 재학·휴학이면 진행 중, 졸업 예정이면서 끝 월이 없어도 진행 중. 교육 과정: 시작 월이 있고 끝 월이 없으면 진행 중(공백과 같은 규칙)
export const educationPeriod = (v: Pick<EducationInput, "startMonth" | "endMonth" | "status">): HeadPeriod => ({
  startMonth: v.startMonth,
  endMonth: v.endMonth,
  isOngoing: v.status === "enrolled" || v.status === "leave" || (v.status === "expected" && v.endMonth === null),
});
export const coursePeriod = (v: Pick<CourseInput, "startMonth" | "endMonth">): HeadPeriod => ({
  startMonth: v.startMonth,
  endMonth: v.endMonth,
  isOngoing: v.startMonth !== null && v.endMonth === null,
});
