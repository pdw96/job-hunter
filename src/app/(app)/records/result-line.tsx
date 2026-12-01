"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { decideResultPhraseAction, judgeResultAction, saveItemAction, setResultRubricClosedAction } from "@/modules/experiences/item-actions";
import type { ItemDetails } from "@/modules/experiences/item-input";
import { RUBRIC_ITEM_LABELS, RUBRIC_ITEM_QUESTIONS, RUBRIC_ITEMS } from "@/modules/experiences/options";
import { canClose, type ItemStatus } from "@/modules/experiences/verification";
import { ConfirmArea, FixQuotes, NeedsCheckBadge, ScopeChips, smallButton, useDeleteItem, useStartInterview } from "./item-controls";
import { ItemForm } from "./item-form";
import type { ItemView } from "./item-view";
import { MoveDialog } from "./move-dialog";

// 성과 한 줄: 한 줄, 접힌 이야기(상황·판단·행동·결과·배운 점), AI 인터뷰로 채우기, 점검 받기.
// 점검(루브릭)은 비었거나 약한 곳을 알려 주는 안내일 뿐이고 확인이나 지원서 사용을 막지 않는다

const STORY: { key: "situation" | "judgment" | "actions" | "result" | "lessons"; label: string }[] = [
  { key: "situation", label: "상황" },
  { key: "judgment", label: "판단" },
  { key: "actions", label: "행동" },
  { key: "result", label: "결과" },
  { key: "lessons", label: "배운 점" },
];

const STATUS_LABELS: Record<ItemStatus, string> = {
  unjudged: "아직 안 봄",
  met: "충분함",
  unmet: "보완하면 좋음",
  closed: "해당 없음",
  na: "보지 않음",
};
const STATUS_STYLES: Record<ItemStatus, string> = {
  unjudged: "text-foreground/50",
  met: "text-emerald-700 dark:text-emerald-400",
  unmet: "text-amber-700 dark:text-amber-400",
  closed: "text-foreground/50",
  na: "text-foreground/40",
};

function RubricGuide({ id, details }: { id: string; details: ItemDetails["result"] }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  function run(action: () => Promise<{ ok: true } | { ok: false; message: string }>) {
    setMessage(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setMessage(result.message);
      else router.refresh();
    });
  }
  return (
    <div className="space-y-2 rounded-md border border-foreground/10 p-3">
      <p className="text-xs font-medium text-foreground">점검 결과 · 안내일 뿐이고 확인이나 지원서 사용에는 영향이 없습니다</p>
      <ul className="space-y-2">
        {RUBRIC_ITEMS.map((key) => {
          const { status, note } = details.rubric[key];
          return (
            <li key={key} className="space-y-0.5">
              <div className="flex items-baseline gap-2">
                <span className="font-medium text-foreground">{RUBRIC_ITEM_LABELS[key]}</span>
                <span className={`ml-auto text-xs ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>
              </div>
              {status === "unmet" && <p className="text-xs">{note ?? RUBRIC_ITEM_QUESTIONS[key]}</p>}
              {canClose("project", key) && (status === "unmet" || status === "closed") && (
                <button type="button" disabled={pending} onClick={() => run(() => setResultRubricClosedAction(id, key, status !== "closed"))} className="text-xs underline disabled:opacity-50">
                  {status === "closed" ? "다시 보기" : "해당 없음"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {details.phraseCandidates.length > 0 && (
        <div className="space-y-1 border-t border-foreground/10 pt-2">
          <p className="text-xs font-medium text-foreground">과장으로 읽힐 수 있는 표현</p>
          {details.phraseCandidates.map((phrase) => (
            <div key={phrase} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-foreground">“{phrase}”</span>
              <button type="button" disabled={pending} onClick={() => run(() => decideResultPhraseAction(id, phrase, true))} className="underline disabled:opacity-50">
                쓰지 않기
              </button>
              <button type="button" disabled={pending} onClick={() => run(() => decideResultPhraseAction(id, phrase, false))} className="underline disabled:opacity-50">
                괜찮아요
              </button>
            </div>
          ))}
        </div>
      )}
      {message && (
        <p role="alert" className="text-xs text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}

export function ResultLine({ view, tracks }: { view: ItemView; tracks: { id: string; name: string }[] }) {
  const router = useRouter();
  const startInterview = useStartInterview();
  const { remove, pending: removing, message: removeMessage } = useDeleteItem(view);
  const [mode, setMode] = useState<"view" | "edit" | "move">("view");
  const [storyOpen, setStoryOpen] = useState(false);
  const [busy, setBusy] = useState<"interview" | "judge" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const { item } = view;
  const details = item.details as ItemDetails["result"];
  const story = STORY.filter(({ key }) => details[key]);

  function run(kind: "interview" | "judge", action: () => Promise<{ ok: true } | { ok: false; message: string }>) {
    setMessage(null);
    setBusy(kind);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setMessage(result.message);
      else if (kind === "judge") {
        setStoryOpen(true);
        router.refresh();
      }
      setBusy(null);
    });
  }

  return (
    <li id={`item-${item.id}`} className="scroll-mt-20 space-y-1 text-sm">
      {mode === "edit" && <FixQuotes view={view} />}
      {mode === "edit" ? (
        <ItemForm
          kind="result"
          initial={{ details: item.details as Record<string, unknown>, period: item.period, trackScopes: item.trackScopes }}
          tracks={tracks}
          save={(raw, scopes) => saveItemAction("result", item.id, null, raw, scopes)}
          onSaved={() => {
            setMode("view");
            router.refresh();
          }}
          onCancel={() => setMode("view")}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span aria-hidden className="text-foreground/40">
              ·
            </span>
            <button type="button" onClick={() => setMode("edit")} className="min-w-0 flex-1 break-words text-left hover:underline">
              {view.title}
            </button>
            {!item.isConfirmed && <NeedsCheckBadge />}
            <ScopeChips scopes={item.trackScopes} tracks={tracks} />
          </div>
          <details open={storyOpen} onToggle={(e) => setStoryOpen(e.currentTarget.open)} className="pl-3 text-foreground/70">
            <summary className="w-fit cursor-pointer text-xs text-foreground/60">이야기 보기</summary>
            <div className="mt-2 space-y-2">
              {story.length > 0 ? (
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md bg-foreground/5 p-3">
                  {story.map(({ key, label }) => (
                    <div key={key} className="contents">
                      <dt className="font-medium text-foreground">{label}</dt>
                      <dd className="whitespace-pre-wrap break-words">{details[key]}</dd>
                    </div>
                  ))}
                  {details.metrics.length > 0 && (
                    <div className="contents">
                      <dt className="font-medium text-foreground">수치</dt>
                      <dd>{details.metrics.map((m) => m.text).join(" · ")}</dd>
                    </div>
                  )}
                </dl>
              ) : (
                <p className="text-xs">아직 이야기가 없습니다. AI 인터뷰로 채우거나 눌러서 적어 주세요</p>
              )}
              {details.judgedAt !== null && <RubricGuide id={item.id} details={details} />}
            </div>
          </details>
          <div className="flex flex-wrap gap-1 pl-2">
            <button type="button" disabled={busy !== null} onClick={() => run("interview", () => startInterview({ resultId: item.id }))} className={smallButton}>
              {busy === "interview" ? "준비 중…" : "AI 인터뷰로 채우기"}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => run("judge", () => judgeResultAction(item.id))} className={smallButton}>
              {busy === "judge" ? "점검 중…" : "점검 받기"}
            </button>
            {view.suggestDutyMove && (
              <button type="button" onClick={() => setMode("move")} className={smallButton}>
                담당 업무로 옮기기
              </button>
            )}
            <button type="button" onClick={() => setMode(mode === "move" ? "view" : "move")} className={smallButton}>
              위치 바꾸기
            </button>
            <button type="button" disabled={removing} onClick={remove} className={smallButton}>
              지우기
            </button>
          </div>
          {mode === "move" && (
            <MoveDialog id={item.id} parentId={item.parentId} options={view.moveOptions} up={view.up} down={view.down} onClose={() => setMode("view")} />
          )}
          <ConfirmArea view={view} />
        </>
      )}
      {(message ?? removeMessage) && (
        <p role="alert" className="text-sm text-red-600">
          {message ?? removeMessage}
        </p>
      )}
    </li>
  );
}
