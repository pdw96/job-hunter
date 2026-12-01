import type { ItemPeriod } from "@/modules/experiences/item-input";
import type { ItemKind } from "@/modules/experiences/item-kinds";
import type { Scope } from "@/modules/experiences/options";
import {
  DEGREE_LABELS,
  DEGREES,
  EMPLOYMENT_LABELS,
  EMPLOYMENTS,
  GPA_SCALES,
  RECORD_LIMITS,
  SCHOOL_STATUS_LABELS,
  SCHOOL_STATUSES,
} from "@/modules/experiences/record-options";

// 항목 고치기 칸(성과 한 줄 제외)의 칸 목록과 값 바꾸기. 화면을 모르는 순수 함수라 item-form.tsx가 쓰고 따로 테스트한다.

export type Option = { value: string; label: string };
export type Values = Record<string, string>;
export type FactKind = Exclude<ItemKind, "result">;

export type Spec =
  | { key: string; label: string; type: "text" | "number"; hint?: string; max?: number; wide?: boolean }
  | { key: string; label: string; type: "month"; end?: boolean; hint?: string }
  | { key: string; label: string; type: "choice"; options: Option[]; optional?: boolean }
  | { key: string; label: string; type: "related" };

const toOptions = <T extends string>(values: readonly T[], labels: Record<T, string>): Option[] => values.map((value) => ({ value, label: labels[value] }));

const START = { key: "startMonth", label: "시작 월", type: "month" } as const;
const END = { key: "endMonth", label: "끝 월", type: "month", end: true } as const;
const credential = (nameLabel: string, scoreLabel: string): Spec[] => [
  { key: "name", label: nameLabel, type: "text", wide: true },
  { key: "issuer", label: "발급 기관", type: "text" },
  { key: "startMonth", label: "취득 월", type: "month" },
  { key: "score", label: scoreLabel, type: "text" },
];

export const SPECS: Record<FactKind, Spec[]> = {
  job: [
    { key: "company", label: "회사 이름", type: "text", wide: true },
    { key: "department", label: "부서", type: "text" },
    { key: "title", label: "직위·직무", type: "text" },
    { key: "employment", label: "고용 형태", type: "choice", options: toOptions(EMPLOYMENTS, EMPLOYMENT_LABELS) },
    START,
    END,
  ],
  duty: [{ key: "name", label: "업무 이름", type: "text", max: RECORD_LIMITS.dutyLength, wide: true, hint: "예: 원자재 재고 관리" }],
  education: [
    { key: "schoolName", label: "학교 이름", type: "text", wide: true },
    { key: "degree", label: "학위", type: "choice", options: toOptions(DEGREES, DEGREE_LABELS) },
    { key: "status", label: "상태", type: "choice", options: toOptions(SCHOOL_STATUSES, SCHOOL_STATUS_LABELS) },
    { key: "major", label: "전공", type: "text", hint: "고등학교는 비워도 됩니다" },
    { key: "location", label: "소재지", type: "text", hint: "예: 서울" },
    START,
    END,
    { key: "gpa", label: "학점", type: "text", hint: "예: 3.8" },
    { key: "gpaScale", label: "학점 기준", type: "choice", optional: true, options: GPA_SCALES.map((s) => ({ value: s, label: s })) },
  ],
  course: [
    { key: "name", label: "과정 이름", type: "text", wide: true },
    { key: "institution", label: "기관", type: "text" },
    { key: "hours", label: "시간", type: "number", hint: "총 교육 시간" },
    START,
    END,
    { key: "learned", label: "배운 것", type: "text", hint: "한 줄로", wide: true },
  ],
  activity: [
    { key: "name", label: "활동 이름", type: "text", wide: true },
    { key: "organization", label: "단체·기관", type: "text" },
    { key: "role", label: "역할", type: "text" },
    START,
    END,
  ],
  project: [
    { key: "name", label: "프로젝트 이름", type: "text", wide: true },
    { key: "role", label: "역할", type: "text" },
    { key: "tools", label: "사용 도구", type: "text", hint: `쉼표로 구분, ${RECORD_LIMITS.tools}개까지` },
    START,
    END,
    { key: "summary", label: "한 줄 소개", type: "text", max: RECORD_LIMITS.summary, wide: true },
  ],
  license: credential("자격증 이름", "등급"),
  language: credential("시험 이름", "점수·등급"),
  award: [...credential("상 이름", "등급"), { key: "relatedItemId", label: "관련 항목", type: "related" }],
  gap: [
    { key: "note", label: "한 일", type: "text", hint: "예: 이직 준비", wide: true },
    START,
    { key: "endMonth", label: "끝 월", type: "month", end: true, hint: "비우면 진행 중" },
  ],
};

export const ONGOING_LABEL: Partial<Record<FactKind, string>> = { job: "재직 중", project: "진행 중", activity: "진행 중" };
const PERIOD_KEYS = ["startMonth", "endMonth"];


export type ItemFormInitial = { details: Record<string, unknown>; period: ItemPeriod; trackScopes?: Record<string, Scope> };

// 재직·진행 중 칸이 있는 종류만 저장된 isOngoing을 따른다. 학교·교육 과정·공백의 진행 중은 서버가 끝 월과 상태로 셈하므로
// 폼의 진행 중으로 두면 끝 월을 다시 넣을 수 없다
export function initialOngoing(kind: FactKind, period: ItemPeriod | undefined): boolean {
  return ONGOING_LABEL[kind] !== undefined && period?.isOngoing === true;
}

// 끝 월 칸을 막는가: 재직·진행 중, 재학·휴학
export function endLocked(kind: FactKind, values: Values, ongoing: boolean): boolean {
  return ongoing || (kind === "education" && (values.status === "enrolled" || values.status === "leave"));
}

// 폼의 처음 값. relatedIds: 지금 고를 수 있는 관련 항목 id(지워진 항목을 가리키던 값은 비운다)
export function factFormState(kind: FactKind, initial: ItemFormInitial | undefined, relatedIds: readonly string[] = []): { values: Values; ongoing: boolean } {
  const values: Values = {};
  for (const spec of SPECS[kind]) {
    const raw = PERIOD_KEYS.includes(spec.key) ? initial?.period[spec.key as "startMonth"] : initial?.details[spec.key];
    if (spec.key === "tools") values[spec.key] = Array.isArray(raw) ? raw.join(", ") : "";
    else if (spec.type === "related") values[spec.key] = typeof raw === "string" && relatedIds.includes(raw) ? raw : "";
    else values[spec.key] = raw === null || raw === undefined ? "" : String(raw);
  }
  return { values, ongoing: initialOngoing(kind, initial?.period) };
}

// 서버가 읽는 모양으로. 서버가 고치지 않는 칸(쓰면 안 되는 표현)은 처음 값을 그대로 보낸다
export function factRaw(kind: FactKind, values: Values, ongoing: boolean, initial: ItemFormInitial | undefined) {
  const noEnd = endLocked(kind, values, ongoing);
  const details: Record<string, unknown> = {};
  for (const spec of SPECS[kind]) {
    if (PERIOD_KEYS.includes(spec.key)) continue;
    const raw = values[spec.key] ?? "";
    if (spec.key === "tools") details.tools = raw.split(",");
    else if (spec.type === "related") details.relatedItemId = raw === "" ? null : raw;
    else details[spec.key] = raw;
  }
  if (Array.isArray(initial?.details.bannedPhrases)) details.bannedPhrases = initial.details.bannedPhrases;
  return { details, period: { startMonth: values.startMonth ?? "", endMonth: noEnd ? "" : (values.endMonth ?? ""), isOngoing: ongoing } };
}

