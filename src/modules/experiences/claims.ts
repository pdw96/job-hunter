import { numbersIn } from "./grounding";
import type { ExperienceInput, Metric } from "./input";
import type { Item } from "./items-repo";
import type { JobInput, ProjectInput, SceneInput } from "./record-input";

// 가져온 기록의 "주장" 규칙. 화면과 DB를 모르는 순수 함수만 둔다.
// 가져온 자료는 AI가 쓴 것일 수 있어, 내용을 사실이 아니라 확인이 필요한 주장으로 다룬다.

export type ClaimKind = "period" | "metric" | "role";
// pending 아직 답하지 않음 / confirmed 맞음 / needs_fix 고쳐야 함 / fixed 고쳐서 닫힘 / removed 지워서 닫힘
export type ClaimStatus = "pending" | "confirmed" | "needs_fix" | "fixed" | "removed";
export type ClaimOrigin = "code" | "ai";

// phrase는 "과장임"을 눌렀을 때 금지 표현에 넣을 글
export type FoundClaim = { kind: ClaimKind; quote: string; phrase: string | null; origin: ClaimOrigin };
export type Claim = FoundClaim & { id: string; status: ClaimStatus };

export const MAX_CLAIMS = 30;
const MAX_QUOTE = 200;

// 실제보다 역할이 크게 들리기 쉬운 낱말
const INFLATING = ["주도", "총괄", "리드", "리딩", "단독", "전담", "책임", "이끌", "혼자", "주관", "진두지휘"];

// 주장을 찾을 글 묶음. 기록 종류마다 칸이 달라도 같은 규칙으로 훑는다
// period 기간을 나타내는 글(없으면 null) / prose 숫자와 과장 낱말을 훑는 글 / other 훑지는 않지만 구절이 남았는지 볼 글 / metrics 수치 줄
export type ClaimSubject = { period: string | null; prose: (string | null)[]; other: (string | null)[]; metrics: Metric[] };

// 문장이나 줄 단위로 나눈다. 글머리 기호는 뗀다
export function sentences(text: string | null): string[] {
  if (!text) return [];
  return text
    .split(/\n|(?<=[.!?])\s+/)
    .map((part) => part.replace(/^\s*(?:[-•·*▪◦]|\d+[.)])\s+/, "").trim())
    .filter((part) => part !== "")
    .flatMap(quotePieces);
}

// 긴 문장은 잘라 버리지 않고 여러 조각으로 나눠, 뒤쪽의 숫자와 낱말도 빠지지 않게 한다. 되도록 띄어쓰기에서 나눈다
export function quotePieces(sentence: string): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > MAX_QUOTE) {
    const space = rest.lastIndexOf(" ", MAX_QUOTE);
    const cut = space > 0 ? space : MAX_QUOTE;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== "") parts.push(rest);
  return parts;
}

// 날짜 표기를 뺀 글. 전각 숫자(７３)도 숫자로 보도록 정규화한다(인용은 원문 그대로 둔다)
function withoutDates(sentence: string): string {
  return (
    sentence
      .normalize("NFKC")
      // 연도(19xx, 20xx)와 월(1~12)일 때만 날짜로 본다. "1200.50만원" 같은 소수는 숫자로 남긴다
      .replace(/(?<![\d.])(?:19|20)\d{2}\s*[-./]\s*(?:0?[1-9]|1[0-2])(?:\s*[-./]\s*\d{1,2})?(?!\d)/g, " ")
      // "2023년", "23년 3월"은 날짜다. "12년간", "3년 동안" 같은 기간은 숫자로 남긴다
      .replace(/(?<!\d)(?:(?:19|20)\d{2}\s*년(?!\s*(?:간|동안))(?:\s*\d{1,2}\s*월)?|\d{2}\s*년\s*\d{1,2}\s*월)(?:\s*\d{1,2}\s*일)?/g, " ")
      .replace(/(?<!\d)\d{1,2}\s*월(?!\s*(?:간|동안))(?:\s*\d{1,2}\s*일)?/g, " ")
  );
}

// 날짜가 아닌 숫자들
const numbersOf = (sentence: string) => numbersIn(withoutDates(sentence));
const hasNumber = (sentence: string) => /\d/.test(withoutDates(sentence));

function periodText(range: { startMonth: string | null; endMonth: string | null; isOngoing: boolean }): string | null {
  if (!range.startMonth) return null;
  if (range.isOngoing) return `${range.startMonth} ~ 진행 중`;
  return `${range.startMonth} ~ ${range.endMonth ?? "?"}`;
}

export function subjectOfExperience(input: ExperienceInput): ClaimSubject {
  return {
    period: input.kind === "certificate" ? (input.startMonth ? `${input.startMonth} 취득` : null) : periodText(input),
    prose: [input.situation, input.actions, input.result],
    other: [input.name, input.organization, input.role, input.notDone, input.evidenceNote],
    metrics: input.metrics,
  };
}

export function subjectOfScene(input: SceneInput): ClaimSubject {
  return {
    period: periodText(input),
    prose: [input.situation, input.judgment, input.actions, input.result, input.lessons],
    other: [input.title, input.notDone, input.evidenceNote],
    metrics: input.metrics,
  };
}

export const subjectOfJob = (input: JobInput): ClaimSubject => ({ period: null, prose: input.duties, other: [], metrics: [] });

export const subjectOfProject = (input: ProjectInput): ClaimSubject => ({ period: null, prose: [input.summary], other: [], metrics: [] });

// 항목의 주장 대상 글. 경력은 담당 업무 이름들(position 순으로 받은 자식 중 duty), 프로젝트·성과는 옛 규칙과 같은 칸. 나머지 종류는 주장이 없다
type SubjectItem = Pick<Item, "kind" | "period" | "details">;
export function subjectOfItem(item: SubjectItem, children: Pick<Item, "kind" | "details">[]): ClaimSubject {
  if (item.kind === "job") {
    const duties = children.filter((child) => child.kind === "duty").map((child) => (child.details as { name: string }).name);
    return { period: null, prose: duties, other: [], metrics: [] };
  }
  if (item.kind === "project") return subjectOfProject({ ...item.details, ...item.period } as ProjectInput);
  if (item.kind === "result") return subjectOfScene({ ...item.details, ...item.period } as unknown as SceneInput);
  return { period: null, prose: [], other: [], metrics: [] };
}

// 옛 기록(ExperienceInput)을 그대로 넘겨도 받는다
type SubjectLike = ClaimSubject | ExperienceInput;
const subjectOf = (value: SubjectLike): ClaimSubject => ("prose" in value ? value : subjectOfExperience(value));

const sameClaim = (a: { kind: ClaimKind; quote: string }, b: { kind: ClaimKind; quote: string }) =>
  a.kind === b.kind && a.quote === b.quote;

// 코드가 찾는 주장: 기간, 수치(수치 칸과 본문의 숫자), 과장되기 쉬운 낱말
export function findClaims(source: SubjectLike): FoundClaim[] {
  const input = subjectOf(source);
  const found: FoundClaim[] = [];
  const add = (claim: FoundClaim) => {
    if (!found.some((existing) => sameClaim(existing, claim))) found.push(claim);
  };

  const period = input.period;
  if (period) add({ kind: "period", quote: period, phrase: null, origin: "code" });

  for (const metric of input.metrics) {
    // 수치 줄은 숫자가 없어도 묻는다. 긴 줄은 조각으로 나눠, 첫 조각과 숫자가 든 조각을 묻는다
    quotePieces(metric.text).forEach((piece, index) => {
      if (index === 0 || hasNumber(piece)) add({ kind: "metric", quote: piece, phrase: null, origin: "code" });
    });
  }
  // 같은 내용을 두 번 묻지 않는다.
  // 문장의 숫자가 모두 수치 줄에 이미 있으면 그 문장의 숫자는 수치 줄로 묻고,
  // 숫자와 과장 낱말이 한 문장에 있으면 수치 주장 하나로 묻는다(과장임 답을 고를 수 있게 낱말을 함께 둔다)
  const asked = new Set(input.metrics.flatMap((metric) => numbersOf(metric.text)));
  for (const text of input.prose) {
    for (const sentence of sentences(text)) {
      const word = INFLATING.find((candidate) => sentence.includes(candidate)) ?? null;
      const numbers = numbersOf(sentence);
      const newNumber = numbers.some((number) => !asked.has(number)) || (numbers.length === 0 && hasNumber(sentence));
      if (newNumber) add({ kind: "metric", quote: sentence, phrase: word, origin: "code" });
      else if (word) add({ kind: "role", quote: sentence, phrase: word, origin: "code" });
    }
  }
  return found;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

// 주장으로 훑지는 않지만, 가져올 때 원본에 없던 숫자가 있으면 주장이 될 수 있는 옛 기록의 칸
export const OTHER_FIELDS = ["name", "organization", "role", "notDone", "evidenceNote"] as const;

export function proseContains(source: SubjectLike, quote: string): boolean {
  const subject = subjectOf(source);
  const needle = squash(quote);
  const texts = [...subject.prose, ...subject.other, ...subject.metrics.map((metric) => metric.text)];
  return texts.some((text) => text !== null && squash(text).includes(needle));
}

// AI가 짚은 구절을 더한다. 본문에 실제로 있는 구절만 받고, 이미 있는 것과 겹치면 넣지 않는다
export function mergeClaims(code: FoundClaim[], aiQuotes: string[], input: SubjectLike): FoundClaim[] {
  const merged = code.map((claim) => ({ ...claim }));
  for (const raw of aiQuotes) {
    const quote = raw.trim().slice(0, MAX_QUOTE);
    if (quote === "" || !proseContains(input, quote)) continue;
    // 코드가 이미 같은 낱말로 묻는 문장의 일부이면 다시 묻지 않는다
    if (merged.some((claim) => claim.phrase !== null && claim.quote.includes(quote) && quote.includes(claim.phrase))) continue;
    // 같은 구절을 이미 수치로 묻고 있으면 따로 묻지 않고, 그 주장에서 과장임도 고를 수 있게 표현을 붙인다
    const same = merged.find((claim) => claim.quote === quote);
    if (same) {
      if (same.kind === "metric" && same.phrase === null) same.phrase = quote.slice(0, 100);
      continue;
    }
    merged.push({ kind: "role", quote, phrase: quote.slice(0, 100), origin: "ai" });
  }
  return merged.slice(0, MAX_CLAIMS);
}

// 그 구절(기간이면 그 기간)이 기록에 아직 있는가
export function stillPresent(claim: { kind: ClaimKind; quote: string }, source: SubjectLike): boolean {
  const input = subjectOf(source);
  return claim.kind === "period" ? input.period === claim.quote : proseContains(input, claim.quote);
}

export function blocksConfirmation(claims: { status: ClaimStatus }[]): boolean {
  return claims.some((claim) => claim.status === "pending" || claim.status === "needs_fix");
}

// 기록을 고친 뒤 주장을 어떻게 바꿀지 정한다
export function claimsAfterEdit(
  existing: Claim[],
  source: SubjectLike,
): { updates: { id: string; status: ClaimStatus }[]; deletes: string[]; adds: FoundClaim[] } {
  const input = subjectOf(source);
  const updates: { id: string; status: ClaimStatus }[] = [];
  const deletes: string[] = [];

  for (const claim of existing) {
    const present = stillPresent(claim, input);
    if (claim.status === "needs_fix" && !present) updates.push({ id: claim.id, status: "fixed" });
    // 고쳐서 닫았던 구절을 다시 써 넣었으면 다시 물어본다
    else if ((claim.status === "fixed" || claim.status === "removed") && present) {
      updates.push({ id: claim.id, status: "pending" });
    }
    // 답하기 전이거나 맞다고 한 구절이 사라졌으면 주장도 없앤다
    else if ((claim.status === "pending" || claim.status === "confirmed") && !present) deletes.push(claim.id);
  }

  // 고쳐서 닫힌 옛 주장(fixed, removed)은 자리를 차지하지 않는다. 자리가 모자라면 오래된 것부터 지운다
  const statusAfter = (claim: Claim) => updates.find((update) => update.id === claim.id)?.status ?? claim.status;
  const kept = existing.filter((claim) => !deletes.includes(claim.id));
  const closed = kept.filter((claim) => ["fixed", "removed"].includes(statusAfter(claim)));
  const room = Math.max(0, MAX_CLAIMS - (kept.length - closed.length));
  const adds = findClaims(input)
    .filter((found) => !existing.some((claim) => sameClaim(claim, found)))
    .slice(0, room);
  const overflow = kept.length + adds.length - MAX_CLAIMS;
  if (overflow > 0) deletes.push(...closed.slice(0, overflow).map((claim) => claim.id));
  const gone = new Set(deletes);
  return { updates: updates.filter((update) => !gone.has(update.id)), deletes, adds };
}
