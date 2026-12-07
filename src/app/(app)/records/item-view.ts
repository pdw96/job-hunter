import type { Claim } from "@/modules/experiences/claims";
import type { ItemDetails } from "@/modules/experiences/item-input";
import { ITEM_KIND_LABELS, isMixedKind, type ItemKind, SECTION_GROUPS, SECTION_KINDS, type SectionGroupId, sectionGroupOf } from "@/modules/experiences/item-kinds";
import { buildItemTree, type ItemNode, placementGroups } from "@/modules/experiences/item-tree";
import type { Item } from "@/modules/experiences/items-repo";
import {
  DEGREE_LABELS,
  EMPLOYMENT_LABELS,
  SCHOOL_STATUS_LABELS,
} from "@/modules/experiences/record-options";

// 경험 기록 한 페이지가 쓰는 순수 함수. DB와 화면을 모른다.

// 화면 섹션은 4묶음(SECTION_GROUPS). HTML id는 `sec-<id>`
export const SECTIONS: { id: SectionGroupId; label: string }[] = SECTION_GROUPS.map((group) => ({ id: group.id, label: group.label }));

const SECTION_ADD = new Map<ItemKind, string>(SECTION_GROUPS.flatMap((group) => group.add.map((add) => [add.kind, add.label] as const)));

const DUTY = { kind: "duty", label: "+ 담당 업무" } as const;
const PROJECT = { kind: "project", label: "+ 프로젝트" } as const;
const RESULT = { kind: "result", label: "+ 성과 한 줄" } as const;

const CHILD_ADD: Record<ItemKind, readonly { kind: ItemKind; label: string }[]> = {
  job: [DUTY, PROJECT],
  education: [RESULT, PROJECT],
  course: [RESULT, PROJECT],
  activity: [RESULT, PROJECT],
  duty: [RESULT],
  project: [RESULT],
  result: [],
  license: [],
  language: [],
  award: [],
  gap: [],
};

// kind 항목 아래의 추가 단추. null이면 섹션 맨 아래 단추(섹션마다 하나, 섹션 순서)
export function addButtons(kind: ItemKind | null): { kind: ItemKind; label: string }[] {
  if (kind === null) return SECTION_KINDS.map((section) => ({ kind: section, label: SECTION_ADD.get(section) as string }));
  return CHILD_ADD[kind].map((button) => ({ ...button }));
}

// 지우기 확인 창의 문구. descendants: 함께 지워질 아래 항목 수
export function deleteMessage(descendants: number): string {
  return descendants > 0 ? `아래 항목 ${descendants}개도 함께 지워집니다. 지울까요?` : "지울까요?";
}

// `위로`·`아래로`에 넘길 moveItem의 index(자기를 뺀 형제 목록에서의 자리). 움직일 수 없으면 null.
// 맨 위 형제는 모든 섹션이 함께 쓰므로(sameGroupOnly) 같은 묶음끼리만 자리를 바꾼다. 자식은 종류와 상관없이 형제 순서대로다
export function moveIndexes(
  siblings: { id: string; kind: ItemKind }[],
  id: string,
  sameGroupOnly: boolean,
): { up: number | null; down: number | null } {
  const self = siblings.find((sibling) => sibling.id === id);
  if (!self) return { up: null, down: null };
  const group = sectionGroupOf(self.kind);
  const visible = sameGroupOnly ? siblings.filter((sibling) => sectionGroupOf(sibling.kind) === group) : siblings;
  const at = visible.findIndex((sibling) => sibling.id === id);
  const rest = siblings.filter((sibling) => sibling.id !== id).map((sibling) => sibling.id);
  const before = visible[at - 1];
  const after = visible[at + 1];
  return {
    up: before ? rest.indexOf(before.id) : null,
    down: after ? rest.indexOf(after.id) + 1 : null,
  };
}

// 경력 바로 아래에 놓인 성과 한 줄에는 `담당 업무로 옮기기`를 권한다(성과는 담당 업무 아래에 두는 것이 기본)
export function suggestDutyMove(item: { kind: ItemKind }, parentKind: ItemKind | null): boolean {
  return item.kind === "result" && parentKind === "job";
}

// ---- 한 줄 요약 ----

const dot = (month: string) => month.replace("-", ".");

export function periodText(start: string | null, end: string | null, ongoing = false): string | null {
  if (!start && !end) return null;
  if (!start) return `~ ${dot(end as string)}`;
  if (ongoing) return `${dot(start)} ~ 진행 중`;
  return end ? `${dot(start)} ~ ${dot(end)}` : `${dot(start)} ~`;
}

const compact = (parts: (string | null | undefined)[]) => parts.filter((part): part is string => typeof part === "string" && part !== "");

// 다른 항목 안에 놓일 때 이름 앞에 붙는 말(담당 업무 · 원자재 재고 관리)
const NESTED_PREFIX: Partial<Record<ItemKind, string>> = { duty: "담당 업무", project: "프로젝트" };

// 수상의 `관련 항목`으로 고를 수 있는 종류와 그 이름표
export const RELATED_KINDS: readonly ItemKind[] = ["project", "activity", "course"];
export const RELATED_NOUNS: Partial<Record<ItemKind, string>> = { project: "프로젝트", activity: "활동", course: "교육 과정" };

// 카드 머리 줄. title은 굵게, meta는 작은 글씨로 이어 쓴다
export function itemSummary(item: Item, nested = false): { title: string; meta: string[] } {
  const p = item.period;
  const period = periodText(p.startMonth, p.endMonth, p.isOngoing);
  const prefix = nested ? NESTED_PREFIX[item.kind] : undefined;
  const titled = (name: string) => (prefix ? `${prefix} · ${name}` : name);
  switch (item.kind) {
    case "job": {
      const d = item.details as ItemDetails["job"];
      return { title: compact([d.company, d.department, d.title]).join(" · "), meta: compact([EMPLOYMENT_LABELS[d.employment], period]) };
    }
    case "duty":
      return { title: titled((item.details as ItemDetails["duty"]).name), meta: [] };
    case "education": {
      const d = item.details as ItemDetails["education"];
      return {
        title: compact([d.schoolName, d.major]).join(" · "),
        meta: compact([DEGREE_LABELS[d.degree], SCHOOL_STATUS_LABELS[d.status], period, d.gpa ? `${d.gpa} / ${d.gpaScale}` : null]),
      };
    }
    case "course": {
      const d = item.details as ItemDetails["course"];
      return { title: compact([d.name, d.institution]).join(" · "), meta: compact([period, d.hours ? `${d.hours}시간` : null, d.learned]) };
    }
    case "activity": {
      const d = item.details as ItemDetails["activity"];
      return { title: compact([d.name, d.organization]).join(" · "), meta: compact([d.role, period]) };
    }
    case "project": {
      const d = item.details as ItemDetails["project"];
      return { title: titled(d.name), meta: compact([d.role, period, d.tools.join(", "), d.summary]) };
    }
    case "result":
      return { title: (item.details as ItemDetails["result"]).title, meta: compact([period]) };
    case "license":
    case "language":
    case "award": {
      const d = item.details as ItemDetails["license"];
      return { title: d.name, meta: compact([d.issuer, p.startMonth ? dot(p.startMonth) : null, d.score]) };
    }
    case "gap": {
      const d = item.details as ItemDetails["gap"];
      return { title: d.note ?? ITEM_KIND_LABELS.gap, meta: compact([period ?? "기간 없음"]) };
    }
  }
}

// 수상 줄의 `연결: 프로젝트 · 이름`. 관련 항목이 없거나 지워졌으면 null
export function relatedLabel(award: Item, byId: Map<string, Item>): string | null {
  if (award.kind !== "award") return null;
  const relatedId = (award.details as ItemDetails["award"]).relatedItemId;
  const related = relatedId ? byId.get(relatedId) : undefined;
  if (!related || !RELATED_NOUNS[related.kind]) return null;
  return `연결: ${RELATED_NOUNS[related.kind]} · ${itemSummary(related).title}`;
}

// ---- 화면에 넘길 나무 ----

export type ItemView = {
  item: Item;
  nested: boolean; // 다른 항목 아래에 놓였는가
  title: string;
  kindLabel: string | null; // 여러 종류가 섞이는 묶음의 맨 위 카드 제목 앞에 작게 붙는 종류 이름
  meta: string[];
  related: string | null; // 수상의 `연결: …`
  children: ItemView[];
  descendants: number; // 함께 지워질 아래 항목 수
  openClaims: number; // 닫지 않은 주장 수
  claims: Claim[]; // 열린 주장이 있는 항목만 채운다
  suggestDutyMove: boolean; // 경력 바로 아래의 성과 한 줄
  moveOptions: ReturnType<typeof placementGroups>;
  up: number | null;
  down: number | null;
};

export type SectionView = { id: SectionGroupId; label: string; add: { kind: ItemKind; label: string }[]; items: ItemView[] };

const byOrder = (a: Item, b: Item) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime();

// 항목 목록을 섹션별 화면 나무로. 확인이 필요한 항목(미확인)은 화면 순서대로 따로 모은다
export function buildSectionViews(
  items: Item[],
  openClaims: Record<string, number>,
  claims: Record<string, Claim[]>,
): { sections: SectionView[]; needsCheck: { id: string; label: string }[] } {
  const tree = buildItemTree(items);
  const byId = new Map(items.map((item) => [item.id, item]));
  const roots = items.filter((item) => item.parentId === null).sort(byOrder);
  const needsCheck: { id: string; label: string }[] = [];

  function toView(node: ItemNode, siblings: Item[], nested: boolean, parentKind: ItemKind | null): ItemView {
    const { item } = node;
    const summary = itemSummary(item, nested);
    // 다른 항목 아래의 담당 업무·프로젝트는 제목에 이미 종류가 붙어 있다
    // 제목이 종류 이름 그대로(이름 없는 공백)이면 한 번만
    const label = (nested && NESTED_PREFIX[item.kind]) || summary.title === ITEM_KIND_LABELS[item.kind] ? summary.title : `${ITEM_KIND_LABELS[item.kind]} · ${summary.title}`;
    if (!item.isConfirmed) needsCheck.push({ id: item.id, label });
    const children = node.children.map((child) => toView(child, node.children.map((c) => c.item), true, item.kind));
    const { up, down } = moveIndexes(siblings, item.id, !nested);
    // 제목이 이미 종류 이름이면(이름 없는 공백) 앞에 또 붙이지 않는다
    const kindLabel = !nested && isMixedKind(item.kind) && summary.title !== ITEM_KIND_LABELS[item.kind] ? ITEM_KIND_LABELS[item.kind] : null;
    return {
      item,
      nested,
      title: summary.title,
      kindLabel,
      meta: summary.meta,
      related: relatedLabel(item, byId),
      children,
      descendants: children.reduce((sum, child) => sum + 1 + child.descendants, 0),
      openClaims: openClaims[item.id] ?? 0,
      claims: claims[item.id] ?? [],
      suggestDutyMove: suggestDutyMove(item, parentKind),
      moveOptions: placementGroups(items, item.id),
      up,
      down,
    };
  }

  const sections = SECTION_GROUPS.map((group) => ({
    id: group.id,
    label: group.label,
    add: group.add.map((add) => ({ ...add })),
    // 묶음의 맨 위 항목은 종류를 섞어 position 순서로
    items: group.kinds
      .flatMap((kind) => tree[kind])
      .sort((a, b) => byOrder(a.item, b.item))
      .map((node) => toView(node, roots, false, null)),
  }));
  return { sections, needsCheck };
}
