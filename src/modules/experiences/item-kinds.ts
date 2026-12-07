// 경험 항목(experiences_items)의 종류와 놓이는 곳 규칙표. DB는 부모가 본인 항목인지만 지키고, 어느 종류가 어디 놓이는지는 여기가 정한다.

export const ITEM_KINDS = ["job", "duty", "education", "course", "activity", "project", "result", "license", "language", "award", "gap"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_KIND_LABELS: Record<ItemKind, string> = {
  job: "경력",
  duty: "담당 업무",
  education: "학력",
  course: "교육",
  activity: "대외활동",
  project: "개인 프로젝트",
  result: "성과 한 줄",
  license: "자격",
  language: "어학",
  award: "수상",
  gap: "공백",
};

// 놓일 수 있는 부모의 종류. null = 맨 위
export const PLACEMENT: Record<ItemKind, readonly (ItemKind | null)[]> = {
  job: [null],
  duty: ["job"],
  education: [null],
  course: [null],
  activity: [null],
  project: [null, "job", "education", "course", "activity"],
  result: ["duty", "project", "course", "activity", "job", "education"],
  license: [null],
  language: [null],
  award: [null],
  gap: [null],
};

export const canPlace = (kind: ItemKind, parentKind: ItemKind | null): boolean => PLACEMENT[kind].includes(parentKind);

// 화면의 섹션 순서(HTML id는 `sec-<kind>`). 섹션 안 순서는 position
export const SECTION_KINDS: readonly ItemKind[] = ["job", "education", "course", "activity", "project", "license", "language", "award", "gap"];

// 화면의 섹션 묶음(사람인처럼 4묶음. HTML id는 `sec-<묶음 id>`). 묶음 안 순서는 position이고, 여러 종류가 섞인다
export type SectionGroupId = "job" | "education" | "experience" | "credential";

export const SECTION_GROUPS: readonly {
  id: SectionGroupId;
  label: string;
  kinds: readonly ItemKind[];
  add: readonly { kind: ItemKind; label: string }[];
}[] = [
  { id: "job", label: "경력", kinds: ["job"], add: [{ kind: "job", label: "+ 경력 추가" }] },
  { id: "education", label: "학력", kinds: ["education"], add: [{ kind: "education", label: "+ 학교 추가" }] },
  {
    id: "experience",
    label: "경험·활동·교육",
    kinds: ["course", "activity", "project", "gap"],
    add: [
      { kind: "course", label: "+ 교육 과정 추가" },
      { kind: "activity", label: "+ 활동 추가" },
      { kind: "project", label: "+ 프로젝트 추가" },
      { kind: "gap", label: "+ 공백 추가" },
    ],
  },
  {
    id: "credential",
    label: "자격·어학·수상",
    kinds: ["license", "language", "award"],
    add: [
      { kind: "license", label: "+ 자격증 추가" },
      { kind: "language", label: "+ 어학 추가" },
      { kind: "award", label: "+ 수상 추가" },
    ],
  },
];

// 맨 위에 올 수 없는 종류(담당 업무·성과 한 줄)는 null
export const sectionGroupOf = (kind: ItemKind): SectionGroupId | null => SECTION_GROUPS.find((group) => group.kinds.includes(kind))?.id ?? null;

// 여러 종류가 섞이는 묶음에 속한 종류(카드 제목·목록에 종류 이름을 붙인다)
export const isMixedKind = (kind: ItemKind): boolean => (SECTION_GROUPS.find((group) => group.kinds.includes(kind))?.kinds.length ?? 0) > 1;
