"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveItemAction } from "@/modules/experiences/item-actions";
import { canPlace, type ItemKind } from "@/modules/experiences/item-kinds";
import { ConfirmArea, FixQuotes, NeedsCheckBadge, ScopeChips, smallButton, useDeleteItem, useStartInterview } from "./item-controls";
import { ItemForm } from "./item-form";
import { addButtons, type ItemView } from "./item-view";
import { MoveDialog } from "./move-dialog";
import { ResultLine } from "./result-line";

// 항목 한 장. 누르면 그 자리에서 고치는 칸이 열리고, 아래 항목(담당 업무·프로젝트·성과 한 줄)은 들여 써서 position 순으로 보인다.
// 맨 위 항목은 테두리 상자, 다른 항목 아래의 항목(담당 업무·프로젝트)은 왼쪽 선으로 묶는다

type Props = {
  view: ItemView;
  tracks: { id: string; name: string }[];
  relatedOptions: { value: string; label: string }[];
};

export function ItemCard({ view, tracks, relatedOptions }: Props) {
  const router = useRouter();
  const startInterview = useStartInterview();
  const { remove, pending: removing, message: removeMessage } = useDeleteItem(view);
  const [mode, setMode] = useState<"view" | "edit" | "move">("view");
  const [adding, setAdding] = useState<ItemKind | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [starting, startTransition] = useTransition();
  const { item } = view;
  const adds = addButtons(item.kind);
  // 성과를 붙일 수 있는 항목(경력·학교·교육 과정·활동·프로젝트·담당 업무)은 AI 인터뷰로 성과를 찾을 수 있다
  const canInterview = canPlace("result", item.kind);

  function interview() {
    setMessage(null);
    startTransition(async () => {
      const result = await startInterview({ parentId: item.id });
      if (!result.ok) setMessage(result.message);
    });
  }

  const box = view.nested ? "space-y-2 border-l-2 border-foreground/15 pl-3" : "space-y-3 rounded-lg border border-foreground/15 p-4";

  return (
    <li id={`item-${item.id}`} className={`scroll-mt-20 ${box}`}>
      {mode === "edit" && <FixQuotes view={view} />}
      {mode === "edit" ? (
        <ItemForm
          kind={item.kind}
          initial={{ details: item.details as Record<string, unknown>, period: item.period, trackScopes: item.trackScopes }}
          tracks={tracks}
          relatedOptions={relatedOptions}
          save={(raw, scopes) => saveItemAction(item.kind, item.id, null, raw, scopes)}
          onSaved={() => {
            setMode("view");
            router.refresh();
          }}
          onCancel={() => setMode("view")}
        />
      ) : (
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <button
              type="button"
              onClick={() => setMode("edit")}
              className={`min-w-0 flex-1 break-words text-left hover:underline ${view.nested ? "text-sm font-semibold" : "font-semibold"}`}
            >
              {view.kindLabel && <span className="mr-1.5 text-xs font-normal text-foreground/60">{view.kindLabel} ·</span>}
              {view.title}
            </button>
            {!item.isConfirmed && <NeedsCheckBadge />}
            <ScopeChips scopes={item.trackScopes} tracks={tracks} />
          </div>
          {view.meta.length > 0 && <p className="break-words text-sm text-foreground/60">{view.meta.join(" · ")}</p>}
          {view.related && <p className="text-sm text-foreground/60">{view.related}</p>}
          <div className="-ml-1.5 flex flex-wrap gap-1">
            {canInterview && (
              <button type="button" disabled={starting} onClick={interview} className={smallButton}>
                {starting ? "준비 중…" : "AI 인터뷰로 성과 찾기"}
              </button>
            )}
            <button type="button" onClick={() => setMode("edit")} className={smallButton}>
              고치기
            </button>
            <button type="button" onClick={() => setMode(mode === "move" ? "view" : "move")} className={smallButton}>
              위치 바꾸기
            </button>
            <button type="button" disabled={removing} onClick={remove} className={smallButton}>
              지우기
            </button>
          </div>
        </div>
      )}
      {(message ?? removeMessage) && (
        <p role="alert" className="text-sm text-red-600">
          {message ?? removeMessage}
        </p>
      )}
      {mode === "move" && (
        <MoveDialog id={item.id} parentId={item.parentId} options={view.moveOptions} up={view.up} down={view.down} onClose={() => setMode("view")} />
      )}
      {mode !== "edit" && <ConfirmArea view={view} />}

      {(view.children.length > 0 || adds.length > 0) && (
        <div className={`space-y-3 ${view.nested ? "" : "pl-1"}`}>
          {view.children.length > 0 && (
            <ul className="space-y-3">
              {view.children.map((child) =>
                child.item.kind === "result" ? (
                  <ResultLine key={child.item.id} view={child} tracks={tracks} />
                ) : (
                  <ItemCard key={child.item.id} view={child} tracks={tracks} relatedOptions={relatedOptions} />
                ),
              )}
            </ul>
          )}
          {adding ? (
            <ItemForm
              kind={adding}
              tracks={tracks}
              relatedOptions={relatedOptions}
              save={(raw, scopes) => saveItemAction(adding, null, item.id, raw, scopes)}
              onSaved={() => {
                setAdding(null);
                router.refresh();
              }}
              onCancel={() => setAdding(null)}
            />
          ) : (
            adds.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {adds.map((add) => (
                  <button
                    key={add.kind}
                    type="button"
                    onClick={() => setAdding(add.kind)}
                    className="rounded-md border border-dashed border-foreground/25 px-2.5 py-1 text-xs text-foreground/70 hover:bg-foreground/5"
                  >
                    {add.label}
                  </button>
                ))}
              </div>
            )
          )}
        </div>
      )}
    </li>
  );
}

// 섹션 맨 아래의 `+ 경력 추가` 같은 단추. 누르면 그 자리에서 빈 칸이 열린다
export function SectionAdd({
  kind,
  label,
  tracks,
  relatedOptions,
}: {
  kind: ItemKind;
  label: string;
  tracks: { id: string; name: string }[];
  relatedOptions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <ItemForm
        kind={kind}
        tracks={tracks}
        relatedOptions={relatedOptions}
        save={(raw, scopes) => saveItemAction(kind, null, null, raw, scopes)}
        onSaved={() => {
          setOpen(false);
          router.refresh();
        }}
        onCancel={() => setOpen(false)}
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="block w-full rounded-lg border border-dashed border-foreground/30 px-4 py-3 text-center text-sm text-foreground/70 hover:bg-foreground/5"
    >
      {label}
    </button>
  );
}
