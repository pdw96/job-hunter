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
