import { ITEM_KIND_LABELS, ITEM_KINDS, canPlace, SECTION_KINDS, type ItemKind } from "./item-kinds";
import type { Item } from "./items-repo";
import type { Scope } from "./options";
import { narrowerScope } from "./scene-rules";

// 경험 항목 나무에 대한 순수 함수. DB를 읽지 않고 Item[]만 본다.

export type ItemNode = { item: Item; children: ItemNode[] };

const GAP_NAME = "공백 기간";
const HEAD_KINDS: readonly ItemKind[] = ["job", "project", "activity", "education", "course"];
const MAX_DEPTH = 20;

const joined = (parts: (string | null | undefined)[], separator: string) => {
  const kept = parts.filter((part): part is string => typeof part === "string" && part !== "");
  return kept.length > 0 ? kept.join(separator) : null;
};

const byOrder = (a: Item, b: Item) => a.position - b.position || a.createdAt.getTime() - b.createdAt.getTime();

export function buildItemTree(items: Item[]): Record<ItemKind, ItemNode[]> {
  const nodes = new Map<string, ItemNode>(items.map((item) => [item.id, { item, children: [] }]));
  const tree = Object.fromEntries(ITEM_KINDS.map((kind) => [kind, [] as ItemNode[]])) as Record<ItemKind, ItemNode[]>;
  for (const item of [...items].sort(byOrder)) {
    const node = nodes.get(item.id)!;
    const parent = item.parentId === null ? undefined : nodes.get(item.parentId);
    if (parent) parent.children.push(node);
    else if (item.parentId === null || SECTION_KINDS.includes(item.kind)) tree[item.kind].push(node);
  }
  return tree;
}

// 가까운 조상부터. 순환이 있어도 멈춘다
export function ancestorsOf(byId: Map<string, Item>, id: string): Item[] {
  const result: Item[] = [];
  const seen = new Set<string>([id]);
  let cursor = byId.get(id)?.parentId ?? null;
  while (cursor !== null && result.length < MAX_DEPTH && !seen.has(cursor)) {
    const parent = byId.get(cursor);
    if (!parent) break;
    seen.add(cursor);
    result.push(parent);
    cursor = parent.parentId;
  }
  return result;
}

export function nearestHead(byId: Map<string, Item>, id: string): Item | null {
  return ancestorsOf(byId, id).find((item) => HEAD_KINDS.includes(item.kind)) ?? null;
}

export function effectiveScope(byId: Map<string, Item>, id: string, trackId: string): Scope {
  const self = byId.get(id);
  const chain = self ? [self, ...ancestorsOf(byId, id)] : [];
  return chain.reduce<Scope>((scope, item) => narrowerScope(scope, item.trackScopes[trackId] ?? "use"), "use");
}

export function itemName(item: Item): string {
  switch (item.kind) {
    case "gap":
      return GAP_NAME;
    case "job":
      return (item.details as Item<"job">["details"]).company;
    case "education":
      return (item.details as Item<"education">["details"]).schoolName;
    case "result":
      return (item.details as Item<"result">["details"]).title;
    default:
      return (item.details as { name: string }).name;
  }
}

// 머리 하나의 이름표(옛 sceneOrganization과 같은 규칙)
function headLabel(head: Item, byId: Map<string, Item>): string {
  switch (head.kind) {
    case "job": {
      const d = (head as Item<"job">).details;
      return joined([d.company, d.department], " · ") ?? d.company;
    }
    case "project": {
      const d = (head as Item<"project">).details;
      // 소속은 확인된 것만 쓴다. 미확인이면 개인 프로젝트처럼 다룬다
      const parent = head.parentId === null ? undefined : byId.get(head.parentId);
      const parentName = parent?.isConfirmed ? itemName(parent) : null;
      return joined([d.name, parentName], " · ") ?? d.name;
    }
    case "education": {
      const d = (head as Item<"education">).details;
      return joined([d.schoolName, d.major], " · ") ?? d.schoolName;
    }
    case "course": {
      const d = (head as Item<"course">).details;
      return joined([d.name, d.institution], " · ") ?? d.name;
    }
    default:
      return itemName(head);
  }
}

// 서류 원천의 organization과 AI 인터뷰 머리 칸. 담당 업무 아래면 끝에 업무 이름을 붙인다
export function orgLabel(byId: Map<string, Item>, id: string): string {
  const self = byId.get(id);
  if (!self) return "";
  const chain = [self, ...ancestorsOf(byId, id)];
  const head = chain.find((item) => HEAD_KINDS.includes(item.kind));
  if (!head) return "";
  const duty = chain.find((item) => item.kind === "duty");
  return joined([headLabel(head, byId), duty ? itemName(duty) : null], " · ") ?? "";
}

// 놓을 수 있는 부모 후보. 종류는 화면 섹션 순서(담당 업무는 경력 다음), 같은 종류는 position 순
const KIND_RANK = new Map<ItemKind, number>([...SECTION_KINDS, ...ITEM_KINDS].map((kind, index) => [kind, index] as const));
const rank = (kind: ItemKind) => KIND_RANK.get(kind) ?? 99;

export function placementOptions(items: Item[], id: string): { value: string; label: string }[] {
  const moving = items.find((item) => item.id === id);
  if (!moving) return [];
  const excluded = new Set<string>([id]);
  // 자손 모으기(부모를 따라 올라가 id를 만나면 자손)
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const item of items) if (ancestorsOf(byId, item.id).some((a) => a.id === id)) excluded.add(item.id);

  const options: { value: string; label: string }[] = [];
  if (canPlace(moving.kind, null)) options.push({ value: "", label: "맨 위" });
  const candidates = items
    .filter((item) => !excluded.has(item.id) && canPlace(moving.kind, item.kind))
    .sort((a, b) => rank(a.kind) - rank(b.kind) || byOrder(a, b));
  for (const parent of candidates) options.push({ value: parent.id, label: `${ITEM_KIND_LABELS[parent.kind]} · ${itemName(parent)}` });
  return options;
}
