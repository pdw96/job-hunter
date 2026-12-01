import type { Db } from "@/db/types";
import { ownsTrack } from "@/modules/tracks/repo";
import type { EvidenceCandidate } from "./evidence";
import type { ItemPeriod } from "./item-input";
import type { ItemKind } from "./item-kinds";
import { ancestorsOf, effectiveScope, itemName, nearestHead, orgLabel } from "./item-tree";
import { type Item, listItems } from "./items-repo";
import type { Kind, Scope } from "./options";
import type { HeadKind } from "./record-options";
import { narrowerScope, versionHash } from "./scene-rules";
import {
  byRecent,
  type CareerItemSource,
  type CareerSource,
  courseLines,
  credentialLines,
  educationLines,
  gapLines,
  HEAD_RESUME_KIND,
  joined,
  scopeIn,
  unique,
} from "./source-lines";
import type { ResumeSource, WritingSource } from "./writing";

// 경험 항목(experiences_items)을 지금의 원천 모양(WritingSource·ResumeSource·EvidenceCandidate·CareerSource)으로 바꾼다.
// 루브릭은 보지 않는다. 확인은 사용자가 정한 것(confirmed_at)만 본다:
// - 자기소개서: 확인된 성과 중 조상이 모두 확인됐고 실제 범위(자기와 조상 중 가장 좁은 것)가 "사용"
// - 이력서: 확인된 경력·프로젝트·활동마다 하나(그 몫의 확인된 성과를 이어 붙임)와 확인된 학력·교육·자격·공백 하나씩
// - 채점 근거: 확인된 성과(조상 확인은 보지 않음)와 확인된 경력(담당 업무를 줄로)·학력·교육·자격
// - 경력기술서: 확인된 경력마다 하나. 항목은 경력 바로 아래와 그 업무 아래의 확인된 성과, 경력 아래 확인된 프로젝트
// 성과의 몫은 가장 가까운 머리(경력·프로젝트·활동·학교·교육 과정)다. 담당 업무는 머리가 아니라서 업무 아래 성과는 경력 몫이다.
// 담당 업무 이름은 서류에 그대로 쓰이므로(담당 업무 줄, 소속 이름표) 확인된 업무만 쓰고, 미확인 업무 아래 성과는 서류 몫에 넣지 않는다.
// 증빙 메모·연락처·학교 소재지는 담지 않는다.

type Ctx = { all: Item[]; byId: Map<string, Item>; children: Map<string, Item[]>; trackId: string };
type Sorted<T> = { item: T; start: string | null; createdAt: Date };
type Bundled = { result: Item<"result">; scope: Scope; between: Item[] };

const RESUME_HEAD_KINDS: readonly ItemKind[] = ["job", "project", "activity"];

async function load(db: Db, userId: string, trackId: string): Promise<Ctx> {
  const all = await listItems(db, userId); // position 순
  const byId = new Map(all.map((item) => [item.id, item]));
  const children = new Map<string, Item[]>();
  for (const item of all) if (item.parentId !== null) children.set(item.parentId, [...(children.get(item.parentId) ?? []), item]);
  return { all, byId, children, trackId };
}

const ofKind = <K extends ItemKind>(list: Item[], kind: K): Item<K>[] => list.filter((item): item is Item<K> => item.kind === kind);
const scopeOf = (ctx: Ctx, id: string): Scope => effectiveScope(ctx.byId, id, ctx.trackId);
const sourceScope = (scope: Scope): "use" | "summary" => (scope === "summary" ? "summary" : "use");

function headRole(head: Item): string | null {
  switch (head.kind) {
    case "job":
      return (head as Item<"job">).details.title;
    case "project":
      return (head as Item<"project">).details.role;
    case "activity":
      return (head as Item<"activity">).details.role;
    default:
      return null;
  }
}
// 머리(경력·프로젝트)의 금지 표현
function headBanned(head: Item): string[] {
  if (head.kind === "job") return (head as Item<"job">).details.bannedPhrases;
  if (head.kind === "project") return (head as Item<"project">).details.bannedPhrases;
  return [];
}
// 이력서 머리의 소속: 경력은 부서, 프로젝트는 확인된 소속의 이름, 활동은 기관
function resumeOrganization(ctx: Ctx, head: Item): string | null {
  switch (head.kind) {
    case "job":
      return (head as Item<"job">).details.department;
    case "project": {
      const parent = head.parentId === null ? undefined : ctx.byId.get(head.parentId);
      return parent?.isConfirmed ? itemName(parent) : null;
    }
    case "activity":
      return (head as Item<"activity">).details.organization;
    default:
      return null;
  }
}
const headKindOf = (head: Item): Kind => HEAD_RESUME_KIND[head.kind as HeadKind];

// 경력 바로 아래 확인됐고 그 트랙에서 제외하지 않은 담당 업무(position 순)
const dutiesOf = (ctx: Ctx, jobId: string): Item<"duty">[] =>
  ofKind(ctx.children.get(jobId) ?? [], "duty").filter((duty) => duty.isConfirmed && scopeOf(ctx, duty.id) !== "exclude");
// 회사 머리(경력기술서)와 경력 근거의 버전: 경력과 담당 업무 항목들의 (id, 버전)
const jobVersion = (job: Item<"job">, duties: Item<"duty">[]) => versionHash([job.id, job.contentVersion, ...duties.flatMap((duty) => [duty.id, duty.contentVersion])]);
// 조상마다 (id, 버전, 확인이면 "confirmed")
const ancestorParts = (ctx: Ctx, id: string) =>
  ancestorsOf(ctx.byId, id).flatMap((item) => [item.id, item.contentVersion, ...(item.isConfirmed ? ["confirmed"] : [])]);

// 성과의 기간이 비면 가장 가까운 머리의 기간을 빌린다
const resultPeriod = (result: Item<"result">, head: Item): ItemPeriod => (result.period.startMonth === null ? head.period : result.period);

// 확인된 성과와 그 머리. 머리가 없는 성과(놓이는 곳 규칙상 없다)는 건너뛴다
function confirmedResults(ctx: Ctx): { result: Item<"result">; head: Item }[] {
  return ofKind(ctx.all, "result")
    .filter((result) => result.isConfirmed)
    .flatMap((result) => {
      const head = nearestHead(ctx.byId, result.id);
      return head ? [{ result, head }] : [];
    });
}

// 자소서 원천과 채점 근거가 함께 쓰는 성과 칸. 판단은 한 일 앞에, 배운 점은 결과 뒤에 붙인다
function resultFields(ctx: Ctx, result: Item<"result">, head: Item) {
  const d = result.details;
  return {
    id: result.id,
    name: d.title,
    kind: headKindOf(head),
    organization: orgLabel(ctx.byId, result.id),
    role: headRole(head),
    ...resultPeriod(result, head),
    situation: d.situation,
    actions: joined([d.judgment ? `판단: ${d.judgment}` : null, d.actions], "\n"),
    result: joined([d.result, d.lessons ? `배운 점: ${d.lessons}` : null], "\n"),
    notDone: d.notDone,
    contentVersion: versionHash([result.id, result.contentVersion, ...ancestorParts(ctx, result.id)]),
  };
}

// 머리마다 그 몫의 확인된 성과(최근 순). 성과와 머리 사이(담당 업무)는 확인돼야 하고, 성과와 사이의 범위 중 좁은 것이 제외가 아니어야 한다.
// 범위에 머리 자신은 넣지 않는다(머리 범위는 원천의 scope로 따로 간다)
function bundledByHead(ctx: Ctx): Map<string, Bundled[]> {
  const usable: Sorted<Bundled & { headId: string }>[] = [];
  for (const { result, head } of confirmedResults(ctx)) {
    const ancestors = ancestorsOf(ctx.byId, result.id);
    const between = ancestors.slice(0, ancestors.findIndex((item) => item.id === head.id));
    if (!between.every((item) => item.isConfirmed)) continue;
    const scope = [result, ...between].reduce<Scope>((narrow, item) => narrowerScope(narrow, scopeIn(item.trackScopes, ctx.trackId)), "use");
    if (scope === "exclude") continue;
    usable.push({ item: { result, scope, between, headId: head.id }, start: resultPeriod(result, head).startMonth, createdAt: result.createdAt });
  }
  const byHead = new Map<string, Bundled[]>();
  for (const { headId, ...bundled } of byRecent(usable)) byHead.set(headId, [...(byHead.get(headId) ?? []), bundled]);
  return byHead;
}

// 묶은 성과를 이어 붙인 글: "[제목] 상황: … / 한 일: … / 결과: …", 요약만이면 끝에 " (요약만)"
function bundle(included: Bundled[]) {
  const chunks = included.map(({ result, scope }) => {
    const d = result.details;
    const body = joined([d.situation && `상황: ${d.situation}`, d.actions && `한 일: ${d.actions}`, d.result && `결과: ${d.result}`], " / ");
    return `[${d.title}]${body ? ` ${body}` : ""}${scope === "summary" ? " (요약만)" : ""}`;
  });
  return {
    actions: joined(chunks, "\n"),
    notDone: joined(
      included.map(({ result }) => (result.details.notDone ? `[${result.details.title}] ${result.details.notDone}` : null)),
      "\n",
    ),
    bannedPhrases: included.flatMap(({ result }) => result.details.bannedPhrases),
    metrics: included.flatMap(({ result }) => result.details.metrics),
    // 범위(사용·요약만)도 넣는다. 범위를 바꾸면 덩어리의 "(요약만)"이 바뀌므로 다시 써야 한다
    versionParts: included.flatMap(({ result, scope }) => [result.id, result.contentVersion, scope]),
  };
}

// 확인된 학력·교육·자격·공백을 코드가 쓴 줄로. withGaps가 아니면 공백은 뺀다(채점 근거)
type LineItem = ItemPeriod & { id: string; kind: Kind; name: string; codeLines: string[]; contentVersion: number; scope: Scope; createdAt: Date };
function lineItems(ctx: Ctx, withGaps: boolean): LineItem[] {
  const lines: LineItem[] = [];
  for (const item of ctx.all) {
    if (!item.isConfirmed) continue;
    const common = { id: item.id, name: itemName(item), contentVersion: item.contentVersion, scope: scopeOf(ctx, item.id), createdAt: item.createdAt };
    const { startMonth, endMonth } = item.period;
    switch (item.kind) {
      case "education":
        lines.push({ ...common, kind: "school", startMonth, endMonth, isOngoing: false, codeLines: educationLines((item as Item<"education">).details) });
        break;
      case "course":
        lines.push({ ...common, kind: "training", startMonth, endMonth, isOngoing: false, codeLines: courseLines((item as Item<"course">).details) });
        break;
      // 자격은 취득 월 하나. kind가 certificate라 formatPeriod가 "취득"으로 쓴다
      case "license":
      case "language":
      case "award":
        lines.push({ ...common, kind: "certificate", startMonth, endMonth: null, isOngoing: false, codeLines: credentialLines(item.kind, (item as Item<"license">).details) });
        break;
      // 공백은 끝 월이 없으면 진행 중, 두 월이 모두 없으면 기간 없음
      case "gap":
        if (withGaps) {
          lines.push({ ...common, kind: "gap", startMonth, endMonth, isOngoing: startMonth !== null && endMonth === null, codeLines: gapLines((item as Item<"gap">).details) });
        }
        break;
    }
  }
  return lines;
}

export async function listItemWritingSources(db: Db, userId: string, trackId: string): Promise<WritingSource[]> {
  if (!(await ownsTrack(db, userId, trackId))) return [];
  const ctx = await load(db, userId, trackId);
  const sources: Sorted<WritingSource>[] = [];
  for (const { result, head } of confirmedResults(ctx)) {
    if (!ancestorsOf(ctx.byId, result.id).every((item) => item.isConfirmed)) continue;
    if (scopeOf(ctx, result.id) !== "use") continue;
    const fields = resultFields(ctx, result, head);
    // 금지 표현은 성과와 머리(경력·프로젝트)의 합
    const source: WritingSource = { ...fields, bannedPhrases: unique([...result.details.bannedPhrases, ...headBanned(head)]), metrics: result.details.metrics };
    sources.push({ item: source, start: fields.startMonth, createdAt: result.createdAt });
  }
  return byRecent(sources);
}

export async function listItemResumeSources(db: Db, userId: string, trackId: string): Promise<ResumeSource[]> {
  if (!(await ownsTrack(db, userId, trackId))) return [];
  const ctx = await load(db, userId, trackId);
  const bundles = bundledByHead(ctx);
  const sources: Sorted<ResumeSource>[] = [];

  for (const head of ctx.all) {
    if (!head.isConfirmed || !RESUME_HEAD_KINDS.includes(head.kind)) continue;
    const scope = scopeOf(ctx, head.id);
    if (scope === "exclude") continue;
    const b = bundle(bundles.get(head.id) ?? []);
    const duties = head.kind === "job" ? dutiesOf(ctx, head.id) : null;
    const source: ResumeSource = {
      id: head.id,
      name: itemName(head),
      kind: headKindOf(head),
      organization: resumeOrganization(ctx, head),
      role: headRole(head),
      ...head.period,
      situation: null,
      actions: b.actions,
      result: null,
      notDone: b.notDone,
      bannedPhrases: unique([...headBanned(head), ...b.bannedPhrases]),
      // 머리, 그 조상(프로젝트의 소속 이름이 확인될 때 바뀌게), 담당 업무, 묶은 성과
      contentVersion: versionHash([
        head.id,
        head.contentVersion,
        ...ancestorParts(ctx, head.id),
        ...(duties ?? []).flatMap((duty) => [duty.id, duty.contentVersion]),
        ...b.versionParts,
      ]),
      metrics: b.metrics,
      scope: sourceScope(scope),
      ...(duties ? { duties: duties.map((duty) => duty.details.name) } : {}),
    };
    sources.push({ item: source, start: head.period.startMonth, createdAt: head.createdAt });
  }

  for (const line of lineItems(ctx, true)) {
    if (line.scope === "exclude") continue;
    sources.push({
      item: {
        id: line.id,
        name: line.name,
        kind: line.kind,
        organization: null,
        role: null,
        startMonth: line.startMonth,
        endMonth: line.endMonth,
        isOngoing: line.isOngoing,
        situation: null,
        actions: null,
        result: null,
        notDone: null,
        bannedPhrases: [],
        contentVersion: line.contentVersion,
        metrics: [],
        scope: sourceScope(line.scope),
        codeLines: line.codeLines,
      },
      start: line.startMonth,
      createdAt: line.createdAt,
    });
  }
  return byRecent(sources);
}

// 확인된 경력(제외 아님)마다 회사 하나. 항목은 ① 그 경력 몫의 확인된 성과(바로 아래와 확인된 업무 아래), ② 경력 바로 아래 확인된 프로젝트.
// 범위는 경력과 항목 중 좁은 것이고, 제외면 빠진다
export async function listItemCareerSources(db: Db, userId: string, trackId: string): Promise<CareerSource[]> {
  if (!(await ownsTrack(db, userId, trackId))) return [];
  const ctx = await load(db, userId, trackId);
  const bundles = bundledByHead(ctx);
  const careers: Sorted<CareerSource>[] = [];

  for (const job of ofKind(ctx.all, "job")) {
    const jobScope = scopeOf(ctx, job.id);
    if (!job.isConfirmed || jobScope === "exclude") continue;
    const v = job.details;
    const duties = dutiesOf(ctx, job.id);
    const items: Sorted<CareerItemSource>[] = [];

    // 항목의 버전은 항목 자신과, 경력 칸 중 그 항목이 보이거나 AI에 보내는 것만으로 만든다.
    // 담당 업무처럼 회사 머리에만 쓰는 칸을 고쳐도 항목이 "다시 써야 함"이 되지 않게 한다
    // 성과 항목: 소속(회사 · 부서 · 업무)과 역할(직급), 성과 기간이 비어 경력 기간을 빌려 쓰면 그 기간, 업무 아래면 그 업무
    for (const { result, scope: resultScope, between } of bundles.get(job.id) ?? []) {
      const scope = narrowerScope(jobScope, resultScope);
      if (scope === "exclude") continue;
      const fields = resultFields(ctx, result, job);
      const borrowedPeriod = result.period.startMonth === null ? [job.period.startMonth ?? "", job.period.endMonth ?? "", job.period.isOngoing ? 1 : 0] : [];
      const duty = between.find((item) => item.kind === "duty");
      items.push({
        item: {
          ...fields,
          contentVersion: versionHash([
            result.id,
            result.contentVersion,
            job.id,
            v.company,
            v.department ?? "",
            v.title ?? "",
            ...borrowedPeriod,
            ...(duty ? [duty.id, duty.contentVersion] : []),
          ]),
          itemKind: "scene",
          bannedPhrases: unique([...result.details.bannedPhrases, ...v.bannedPhrases]),
          metrics: result.details.metrics,
          tools: [],
          scope: sourceScope(scope),
        },
        start: fields.startMonth,
        createdAt: result.createdAt,
      });
    }

    // 프로젝트 항목: 소속(회사 이름)
    for (const project of ofKind(ctx.children.get(job.id) ?? [], "project")) {
      const scope = scopeOf(ctx, project.id);
      if (!project.isConfirmed || scope === "exclude") continue;
      const p = project.details;
      const b = bundle(bundles.get(project.id) ?? []);
      items.push({
        item: {
          id: project.id,
          itemKind: "project",
          name: p.name,
          kind: HEAD_RESUME_KIND.project,
          organization: v.company,
          role: p.role,
          ...project.period,
          situation: p.summary,
          actions: b.actions,
          result: null,
          notDone: b.notDone,
          bannedPhrases: unique([...p.bannedPhrases, ...b.bannedPhrases, ...v.bannedPhrases]),
          contentVersion: versionHash([project.id, project.contentVersion, job.id, v.company, ...b.versionParts]),
          metrics: b.metrics,
          tools: p.tools,
          scope: sourceScope(scope),
        },
        start: project.period.startMonth,
        createdAt: project.createdAt,
      });
    }

    careers.push({
      item: {
        id: job.id,
        company: v.company,
        department: v.department,
        title: v.title,
        ...job.period,
        duties: duties.map((duty) => duty.details.name),
        contentVersion: jobVersion(job, duties),
        scope: sourceScope(jobScope),
        items: byRecent(items),
      },
      start: job.period.startMonth,
      createdAt: job.createdAt,
    });
  }
  return byRecent(careers);
}

export async function listItemEvidence(db: Db, userId: string, trackId: string): Promise<EvidenceCandidate[]> {
  if (!(await ownsTrack(db, userId, trackId))) return [];
  const ctx = await load(db, userId, trackId);
  const candidates: Sorted<EvidenceCandidate>[] = [];

  // 성과: 확인됨이고 실제 범위가 제외가 아닌 것(조상 확인은 보지 않는다)
  for (const { result, head } of confirmedResults(ctx)) {
    if (scopeOf(ctx, result.id) === "exclude") continue;
    const fields = resultFields(ctx, result, head);
    candidates.push({ item: { ...fields, state: "confirmed" }, start: fields.startMonth, createdAt: result.createdAt });
  }

  // 확인된 경력: 확인된 담당 업무를 줄로
  for (const job of ofKind(ctx.all, "job")) {
    if (!job.isConfirmed || scopeOf(ctx, job.id) === "exclude") continue;
    const v = job.details;
    const duties = dutiesOf(ctx, job.id);
    candidates.push({
      item: {
        id: job.id,
        name: v.company,
        kind: "job",
        organization: v.department,
        role: v.title,
        ...job.period,
        situation: null,
        actions: joined(
          duties.map((duty) => duty.details.name),
          "\n",
        ),
        result: null,
        notDone: null,
        contentVersion: jobVersion(job, duties),
        state: "confirmed",
      },
      start: job.period.startMonth,
      createdAt: job.createdAt,
    });
  }

  // 확인된 학력·교육·자격: 코드 줄을 한 일 칸에
  for (const line of lineItems(ctx, false)) {
    if (line.scope === "exclude") continue;
    candidates.push({
      item: {
        id: line.id,
        name: line.name,
        kind: line.kind,
        organization: null,
        role: null,
        startMonth: line.startMonth,
        endMonth: line.endMonth,
        isOngoing: line.isOngoing,
        situation: null,
        actions: joined(line.codeLines, "\n"),
        result: null,
        notDone: null,
        contentVersion: line.contentVersion,
        state: "confirmed",
      },
      start: line.startMonth,
      createdAt: line.createdAt,
    });
  }
  return byRecent(candidates);
}

// 항목 id → 이름(성과는 제목). 제출본을 얼릴 때 근거의 이름을 남기려고 쓴다(확인 여부와 상관없이 모두)
export async function itemNames(db: Db, userId: string): Promise<Map<string, string>> {
  const all = await listItems(db, userId);
  return new Map(all.map((item) => [item.id, itemName(item)]));
}
