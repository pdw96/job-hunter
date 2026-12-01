"use client";

import { useState, useTransition } from "react";
import type { ItemKind } from "@/modules/experiences/item-kinds";
import { LIMITS, SCOPE_LABELS, SCOPES, type Scope } from "@/modules/experiences/options";
import { endLocked, factFormState, factRaw, type ItemFormInitial, ONGOING_LABEL, SPECS } from "./item-fields";

export type { ItemFormInitial } from "./item-fields";

// 항목 하나의 고치기 칸. 종류마다 칸이 다르고, 값은 문자열로 들고 있다가 저장할 때 서버가 읽는 모양({ details, period })으로 바꾼다.
// 서버가 한 번 더 검사한다. 저장은 부모가 넘긴 save가 하고, 성공하면 onSaved로 id를 알린다.

type SaveResult = { ok: true; id: string } | { ok: false; errors: Record<string, string>; message?: string };
type Option = { value: string; label: string };
type Values = Record<string, string>;

const inputClass = "w-full rounded-lg border border-foreground/20 bg-transparent px-3 py-2";

// ---- 성과 한 줄 ----

type ResultValues = {
  title: string;
  startMonth: string;
  endMonth: string;
  isOngoing: boolean;
  situation: string;
  judgment: string;
  actions: string;
  result: string;
  lessons: string;
  metrics: { text: string; basis: string }[];
  notDone: string;
  bannedPhrases: string[];
  evidenceNote: string;
  tags: string;
};

const str = (value: unknown) => (typeof value === "string" ? value : "");

function resultValues(initial: ItemFormInitial | undefined): ResultValues {
  const d = initial?.details ?? {};
  const metrics = Array.isArray(d.metrics) ? (d.metrics as { text?: unknown; basis?: unknown }[]) : [];
  return {
    title: str(d.title),
    startMonth: initial?.period.startMonth ?? "",
    endMonth: initial?.period.endMonth ?? "",
    isOngoing: initial?.period.isOngoing ?? false,
    situation: str(d.situation),
    judgment: str(d.judgment),
    actions: str(d.actions),
    result: str(d.result),
    lessons: str(d.lessons),
    metrics: metrics.map((m) => ({ text: str(m.text), basis: str(m.basis) })),
    notDone: str(d.notDone),
    bannedPhrases: Array.isArray(d.bannedPhrases) ? (d.bannedPhrases as string[]) : [],
    evidenceNote: str(d.evidenceNote),
    tags: Array.isArray(d.tags) ? (d.tags as string[]).join(", ") : "",
  };
}

function resultRaw(v: ResultValues) {
  const { startMonth, endMonth, isOngoing, tags, ...details } = v;
  return {
    details: { ...details, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean) },
    period: { startMonth, endMonth: isOngoing ? "" : endMonth, isOngoing },
  };
}

const STORY: { key: "situation" | "judgment" | "actions" | "result" | "lessons"; label: string; hint?: string }[] = [
  { key: "situation", label: "상황", hint: "어떤 배경과 문제가 있었나요" },
  { key: "judgment", label: "판단", hint: "왜 그렇게 하기로 했나요" },
  { key: "actions", label: "본인이 한 일", hint: "팀이 한 일과 구분해서 본인이 한 일만" },
  { key: "result", label: "결과" },
  { key: "lessons", label: "배운 점" },
];

function Field({ label, hint, error, warning, children }: { label: string; hint?: string; error?: string; warning?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {hint && <span className="block text-xs text-foreground/60">{hint}</span>}
      {children}
      {warning && <span className="block text-sm text-amber-700 dark:text-amber-400">{warning}</span>}
      {error && (
        <span role="alert" className="block text-sm text-red-600">
          {error}
        </span>
      )}
    </label>
  );
}

const MORE_KEYS = ["startMonth", "endMonth", "metrics", "notDone", "bannedPhrases", "evidenceNote", "tags"];

function ResultFields({
  v,
  set,
  errors,
  warnings,
}: {
  v: ResultValues;
  set: <K extends keyof ResultValues>(key: K, value: ResultValues[K]) => void;
  errors: Record<string, string>;
  warnings: Record<string, string | undefined>;
}) {
  const [phrase, setPhrase] = useState("");
  // `더 적기`는 처음 한 번만 내용·경고로 펼칠지 정하고, 그 뒤로는 사용자가 연 대로 둔다(쓰는 중에 접히지 않게).
  // 저장했더니 그 안의 칸에 오류가 나면 다시 펼친다
  const hasMoreError = (e: Record<string, string>) => MORE_KEYS.some((key) => e[key]);
  const [moreOpen, setMoreOpen] = useState(
    () =>
      hasMoreError(errors) ||
      MORE_KEYS.some((key) => warnings[key]) ||
      v.startMonth !== "" ||
      v.metrics.length > 0 ||
      v.notDone !== "" ||
      v.bannedPhrases.length > 0 ||
      v.evidenceNote !== "" ||
      v.tags !== "",
  );
  const [seenErrors, setSeenErrors] = useState(errors);
  if (errors !== seenErrors) {
    setSeenErrors(errors);
    if (hasMoreError(errors)) setMoreOpen(true);
  }

  function addPhrase() {
    const value = phrase.trim();
    if (value === "" || v.bannedPhrases.includes(value)) return;
    set("bannedPhrases", [...v.bannedPhrases, value]);
    setPhrase("");
  }
  const setMetric = (index: number, key: "text" | "basis", value: string) =>
    set(
      "metrics",
      v.metrics.map((m, i) => (i === index ? { ...m, [key]: value } : m)),
    );

  return (
    <div className="space-y-4">
      <Field label="성과 한 줄" hint="예: 원재료 로스 원인을 찾아 월말 재고 오차를 줄임" error={errors.title} warning={warnings.title}>
        <input value={v.title} onChange={(e) => set("title", e.target.value)} maxLength={LIMITS.shortText} className={inputClass} />
      </Field>
      <div className="space-y-3">
        <p className="text-sm font-medium">이야기</p>
        {STORY.map(({ key, label, hint }) => (
          <Field key={key} label={label} hint={hint} error={errors[key]} warning={warnings[key]}>
            <textarea value={v[key]} onChange={(e) => set(key, e.target.value)} rows={2} maxLength={LIMITS.longText} className={inputClass} />
          </Field>
        ))}
      </div>
      <details open={moreOpen} onToggle={(e) => setMoreOpen(e.currentTarget.open)} className="space-y-3 rounded-lg border border-foreground/10 p-3">
        <summary className="cursor-pointer text-sm font-medium">더 적기 (기간·수치·하지 않은 것·쓰면 안 되는 표현·증빙·태그)</summary>
        <div className="mt-3 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="시작 월" error={errors.startMonth} warning={warnings.startMonth}>
              <input type="month" min="1950-01" max="2099-12" value={v.startMonth} onChange={(e) => set("startMonth", e.target.value)} className={inputClass} />
            </Field>
            <Field label="끝 월" error={errors.endMonth} warning={warnings.endMonth}>
              <input
                type="month"
                min="1950-01"
                max="2099-12"
                value={v.isOngoing ? "" : v.endMonth}
                disabled={v.isOngoing}
                onChange={(e) => set("endMonth", e.target.value)}
                className={`${inputClass} disabled:opacity-40`}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={v.isOngoing} onChange={(e) => set("isOngoing", e.target.checked)} />
            진행 중
          </label>
          <p className="text-xs text-foreground/60">기간을 비우면 위 항목의 기간을 씁니다</p>

          <div className="space-y-2">
            <p className="text-sm font-medium">수치</p>
            <p className="text-xs text-foreground/60">무엇을 기준으로 어떻게 계산했는지 함께 적어 주세요</p>
            {v.metrics.map((metric, index) => (
              <div key={index} className="space-y-2 rounded-lg border border-foreground/10 p-3">
                <input
                  value={metric.text}
                  onChange={(e) => setMetric(index, "text", e.target.value)}
                  placeholder="예: 월 장애 5건에서 1건으로"
                  aria-label={`수치 ${index + 1} 내용`}
                  className={inputClass}
                />
                <input
                  value={metric.basis}
                  onChange={(e) => setMetric(index, "basis", e.target.value)}
                  placeholder="기준·근거. 예: 개편 전후 3개월 평균"
                  aria-label={`수치 ${index + 1} 기준·근거`}
                  className={inputClass}
                />
                <button type="button" onClick={() => set("metrics", v.metrics.filter((_, i) => i !== index))} className="text-sm underline">
                  이 수치 지우기
                </button>
              </div>
            ))}
            {v.metrics.length < LIMITS.metrics && (
              <button type="button" onClick={() => set("metrics", [...v.metrics, { text: "", basis: "" }])} className="rounded-lg border border-foreground/20 px-3 py-1.5 text-sm">
                수치 추가
              </button>
            )}
            {warnings.metrics && <p className="text-sm text-amber-700 dark:text-amber-400">{warnings.metrics}</p>}
            {errors.metrics && (
              <p role="alert" className="text-sm text-red-600">
                {errors.metrics}
              </p>
            )}
          </div>

          <Field label="하지 않은 것" hint="AI가 이 범위를 넘겨 쓰지 않습니다" error={errors.notDone} warning={warnings.notDone}>
            <textarea value={v.notDone} onChange={(e) => set("notDone", e.target.value)} rows={2} maxLength={LIMITS.longText} className={inputClass} />
          </Field>

          <div className="space-y-2">
            <p className="text-sm font-medium">쓰면 안 되는 표현</p>
            <div className="flex gap-2">
              <input
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    addPhrase();
                  }
                }}
                maxLength={LIMITS.shortText}
                placeholder="예: 혼자 구축"
                aria-label="쓰면 안 되는 표현 입력"
                className={`${inputClass} min-w-0 flex-1`}
              />
              <button type="button" onClick={addPhrase} className="shrink-0 rounded-lg border border-foreground/20 px-3 py-2 text-sm">
                추가
              </button>
            </div>
            {v.bannedPhrases.length > 0 && (
              <ul className="flex flex-wrap gap-2">
                {v.bannedPhrases.map((item) => (
                  <li key={item} className="flex items-center gap-1 rounded-full bg-foreground/10 py-1 pl-3 pr-1 text-sm">
                    {item}
                    <button
                      type="button"
                      onClick={() => set("bannedPhrases", v.bannedPhrases.filter((p) => p !== item))}
                      aria-label={`${item} 지우기`}
                      className="rounded-full px-2 hover:bg-foreground/10"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {errors.bannedPhrases && (
              <p role="alert" className="text-sm text-red-600">
                {errors.bannedPhrases}
              </p>
            )}
          </div>

          <Field label="증빙·확인 메모" hint="뒷받침할 자료가 무엇이고 어디에 있는지" error={errors.evidenceNote} warning={warnings.evidenceNote}>
            <textarea value={v.evidenceNote} onChange={(e) => set("evidenceNote", e.target.value)} rows={2} maxLength={LIMITS.longText} className={inputClass} />
          </Field>
          <Field label="태그" hint={`쉼표로 구분, ${LIMITS.tags}개까지`} error={errors.tags}>
            <input value={v.tags} onChange={(e) => set("tags", e.target.value)} placeholder="예: 재고, ERP" className={inputClass} />
          </Field>
        </div>
      </details>
    </div>
  );
}

// ---- 폼 ----

type Props = {
  kind: ItemKind;
  initial?: ItemFormInitial;
  tracks: { id: string; name: string }[]; // 비우면 트랙별 사용 범위 칸을 보이지 않는다
  relatedOptions?: Option[]; // 수상의 `관련 항목` 후보
  warnings?: Record<string, string | undefined>; // 인터뷰 초안의 "대화에 없던 숫자" 경고
  save: (raw: unknown, scopes: Record<string, Scope>) => Promise<SaveResult>;
  onSaved: (id: string) => void;
  onCancel?: () => void;
};

export function ItemForm({ kind, initial, tracks, relatedOptions = [], warnings = {}, save, onSaved, onCancel }: Props) {
  // 처음 값은 한 번만 셈한다(학교·교육 과정·공백은 진행 중을 폼이 들지 않는다. 지워진 관련 항목은 비운다)
  const [start] = useState(() => (kind === "result" ? { values: {}, ongoing: false } : factFormState(kind, initial, relatedOptions.map((o) => o.value))));
  const [values, setValues] = useState<Values>(start.values);
  const [result, setResult] = useState<ResultValues>(() => resultValues(initial));
  const [ongoing, setOngoing] = useState(start.ongoing);
  const [scopes, setScopes] = useState<Record<string, Scope>>(() =>
    Object.fromEntries(tracks.map((track) => [track.id, initial?.trackScopes?.[track.id] ?? ("use" as Scope)])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const set = (key: string, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const setResultField = <K extends keyof ResultValues>(key: K, value: ResultValues[K]) => setResult((current) => ({ ...current, [key]: value }));
  const noEnd = kind !== "result" && endLocked(kind, values, ongoing);

  function submit() {
    setMessage(null);
    const raw = kind === "result" ? resultRaw(result) : factRaw(kind, values, ongoing, initial);
    startTransition(async () => {
      const saved = await save(raw, scopes);
      if (!saved.ok) {
        setErrors(saved.errors);
        setMessage(saved.message ?? "입력한 내용을 다시 확인해 주세요");
        return;
      }
      setErrors({});
      onSaved(saved.id);
    });
  }

  return (
    <form
      className="space-y-5 rounded-lg border border-foreground/20 bg-background p-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset disabled={pending} className="m-0 min-w-0 space-y-5 border-0 p-0 disabled:opacity-70">
        {kind === "result" ? (
          <ResultFields v={result} set={setResultField} errors={errors} warnings={warnings} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {SPECS[kind].map((spec) => {
              const error = errors[spec.key];
              if (spec.type === "choice" || spec.type === "related") {
                const options = spec.type === "related" ? relatedOptions : spec.options;
                const empty = spec.type === "related" ? "없음" : spec.optional ? "고르지 않음" : "고르기";
                return (
                  <div key={spec.key} className={`space-y-1 ${spec.type === "related" ? "sm:col-span-2" : ""}`}>
                    <p className="text-sm font-medium">{spec.label}</p>
                    <select aria-label={spec.label} value={values[spec.key]} onChange={(e) => set(spec.key, e.target.value)} className={inputClass}>
                      <option value="">{empty}</option>
                      {options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {spec.type === "related" && <p className="text-xs text-foreground/60">이 상을 받은 프로젝트·활동·교육 과정이 있으면 고릅니다</p>}
                    {error && (
                      <p role="alert" className="text-sm text-red-600">
                        {error}
                      </p>
                    )}
                  </div>
                );
              }
              if (spec.type === "month") {
                const disabled = spec.end === true && noEnd;
                return (
                  <Field key={spec.key} label={spec.label} hint={spec.hint} error={error}>
                    <input
                      type="month"
                      min="1950-01"
                      max="2099-12"
                      value={disabled ? "" : values[spec.key]}
                      disabled={disabled}
                      onChange={(e) => set(spec.key, e.target.value)}
                      className={`${inputClass} disabled:opacity-40`}
                    />
                  </Field>
                );
              }
              return (
                <div key={spec.key} className={spec.wide ? "sm:col-span-2" : ""}>
                  <Field label={spec.label} hint={spec.hint} error={error}>
                    <input
                      type={spec.type === "number" ? "number" : "text"}
                      inputMode={spec.type === "number" ? "numeric" : undefined}
                      value={values[spec.key]}
                      onChange={(e) => set(spec.key, e.target.value)}
                      maxLength={spec.type === "text" ? (spec.max ?? LIMITS.shortText) : undefined}
                      className={inputClass}
                    />
                  </Field>
                </div>
              );
            })}
            {ONGOING_LABEL[kind] && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" checked={ongoing} onChange={(e) => setOngoing(e.target.checked)} />
                {ONGOING_LABEL[kind]}
              </label>
            )}
          </div>
        )}

        {tracks.length > 0 && (
          <section className="space-y-2">
            <p className="text-sm font-medium">트랙별 사용 범위</p>
            <p className="text-xs text-foreground/60">사용: 이력서와 자소서 모두 · 요약만: 이력서에 한두 줄만 · 제외: 그 트랙에서 쓰지 않음</p>
            {tracks.map((track) => (
              <fieldset key={track.id} className="flex flex-wrap items-center gap-2">
                <legend className="float-left mr-2 min-w-0 text-sm">{track.name}</legend>
                {SCOPES.map((scope) => {
                  const on = (scopes[track.id] ?? "use") === scope;
                  return (
                    <button
                      key={scope}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setScopes({ ...scopes, [track.id]: scope })}
                      className={`rounded-full border px-3 py-1 text-sm ${on ? "border-foreground bg-foreground text-background" : "border-foreground/20"}`}
                    >
                      {SCOPE_LABELS[scope]}
                    </button>
                  );
                })}
              </fieldset>
            ))}
          </section>
        )}
      </fieldset>

      {message && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="rounded-lg bg-foreground px-4 py-2 font-medium text-background disabled:opacity-50">
          {pending ? "저장 중…" : "저장"}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={pending} className="rounded-lg px-3 py-2 text-sm text-foreground/70">
            닫기
          </button>
        )}
      </div>
    </form>
  );
}
