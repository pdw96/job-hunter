"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { answerItemClaimAction, confirmItemAction, deleteItemAction, startItemInterviewAction } from "@/modules/experiences/item-actions";
import { SCOPE_LABELS } from "@/modules/experiences/options";
import { ClaimsPanel } from "./_shared/claims-panel";
import { deleteMessage, type ItemView } from "./item-view";

// 항목 카드와 성과 줄이 같이 쓰는 조각: 확인 필요 표시, 주장 확인과 `맞음`, 작은 단추 줄, 인터뷰 시작.

export const smallButton = "rounded px-1.5 py-0.5 text-xs text-foreground/60 hover:bg-foreground/5 hover:text-foreground disabled:opacity-40";

export function NeedsCheckBadge() {
  return <span className="shrink-0 rounded-full border border-amber-600/50 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-400">확인 필요</span>;
}

// 트랙에서 `사용`이 아닌 것만 작게 보인다
export function ScopeChips({ scopes, tracks }: { scopes: Record<string, string>; tracks: { id: string; name: string }[] }) {
  const shown = tracks.filter((track) => scopes[track.id] === "summary" || scopes[track.id] === "exclude");
  if (shown.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((track) => (
        <span key={track.id} className="rounded border border-foreground/20 px-1.5 text-xs text-foreground/60">
          {track.name}: {SCOPE_LABELS[scopes[track.id] as "summary"]}
        </span>
      ))}
    </span>
  );
}

// AI 인터뷰를 시작하고 인터뷰 화면으로 간다. target은 새 성과를 물을 부모 또는 보완할 성과
export function useStartInterview() {
  const router = useRouter();
  return async (target: { parentId?: string; resultId?: string }): Promise<{ ok: true } | { ok: false; message: string }> => {
    const result = await startItemInterviewAction(target, null);
    if (!result.ok) return result;
    router.push(`/records/interview/${result.id}`);
    return { ok: true };
  };
}

// 가져온 미확인 항목: 주장을 하나씩 확인하고, 남은 주장이 없으면 `맞음`
export function ConfirmArea({ view }: { view: ItemView }) {
  const router = useRouter();
  const startInterview = useStartInterview();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { item } = view;
  if (item.isConfirmed) return null;

  function confirm() {
    setMessage(null);
    startTransition(async () => {
      const result = await confirmItemAction(item.id);
      if (!result.ok) setMessage(result.message);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <ClaimsPanel
        experienceId={item.id}
        fixHint="고치기에서 이 구절을 고쳐 저장하면 닫힙니다"
        claims={view.claims}
        actions={{
          answer: async (_owner, claimId, answer) => {
            const result = await answerItemClaimAction(claimId, answer);
            if (result.ok) router.refresh();
            return result;
          },
          startInterview: item.kind === "result" ? (owner) => startInterview({ resultId: owner }) : undefined,
        }}
      />
      {view.openClaims === 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-600/5 px-3 py-2">
          <p className="min-w-0 flex-1 text-xs text-foreground/70">가져온 내용입니다. 실제와 맞으면 눌러 주세요. 다르면 고쳐 저장하면 됩니다</p>
          <button
            type="button"
            onClick={confirm}
            disabled={pending}
            className="rounded-lg bg-foreground px-3 py-1.5 text-sm font-medium text-background disabled:opacity-50"
          >
            맞음
          </button>
        </div>
      )}
      {message && (
        <p role="alert" className="text-sm text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}

// 고치는 동안 폼 위에 보이는 `고쳐야 할 것` 구절. 이 구절을 고쳐 저장하면 닫힌다
export function FixQuotes({ view }: { view: ItemView }) {
  const toFix = view.claims.filter((claim) => claim.status === "needs_fix");
  if (toFix.length === 0) return null;
  return (
    <div className="space-y-1 rounded-lg border border-amber-600/40 px-3 py-2 text-sm">
      <p className="font-medium">고쳐야 할 것 {toFix.length}개</p>
      <ul className="space-y-0.5">
        {toFix.map((claim) => (
          <li key={claim.id}>“{claim.quote}”</li>
        ))}
      </ul>
      <p className="text-xs text-foreground/60">아래 칸에서 이 구절을 실제에 맞게 고쳐 저장하면 닫힙니다</p>
    </div>
  );
}

// 지우기: 아래 항목 수를 알리고 함께 지운다
export function useDeleteItem(view: ItemView) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  function remove() {
    if (!window.confirm(deleteMessage(view.descendants))) return;
    setMessage(null);
    startTransition(async () => {
      const result = await deleteItemAction(view.item.id);
      if (!result.ok) setMessage(result.message);
      else router.refresh();
    });
  }
  return { remove, pending, message };
}
