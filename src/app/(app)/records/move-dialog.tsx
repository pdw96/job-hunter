"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { moveItemAction } from "@/modules/experiences/item-actions";
import type { placementGroups } from "@/modules/experiences/item-tree";

// 항목의 `위치 바꾸기`. 부모를 고르거나(맨 위 포함) 같은 자리에서 위아래로 옮긴다.
// options는 placementGroups(자기와 자손은 빠져 있다. 지금 자리, 맨 위, 섹션별 묶음 순서), up·down은 moveIndexes가 셈한 index(null이면 그쪽으로는 못 간다)
export function MoveDialog({
  id,
  parentId,
  options,
  up,
  down,
  onClose,
}: {
  id: string;
  parentId: string | null;
  options: ReturnType<typeof placementGroups>;
  up: number | null;
  down: number | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const current = parentId ?? "";
  const [target, setTarget] = useState(current);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function move(to: string | null, index: number, close: boolean) {
    setMessage(null);
    startTransition(async () => {
      const result = await moveItemAction(id, to, index);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      router.refresh();
      if (close) onClose();
    });
  }

  return (
    <div role="dialog" aria-label="위치 바꾸기" className="space-y-3 rounded-lg border border-foreground/20 bg-background p-3 text-sm">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 space-y-1">
          <span className="block font-medium">어디 아래에 둘까요</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={pending} className="w-full rounded-lg border border-foreground/20 bg-transparent px-3 py-2">
            <option value={options.current.value}>{options.current.label}</option>
            {options.top && <option value={options.top.value}>{options.top.label}</option>}
            {options.groups.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={pending || target === current}
          onClick={() => move(target === "" ? null : target, Number.MAX_SAFE_INTEGER, true)}
          className="rounded-lg bg-foreground px-3 py-2 font-medium text-background disabled:opacity-40"
        >
          옮기기
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending || up === null}
          onClick={() => up !== null && move(parentId, up, false)}
          className="rounded-lg border border-foreground/20 px-3 py-1.5 disabled:opacity-40"
        >
          위로
        </button>
        <button
          type="button"
          disabled={pending || down === null}
          onClick={() => down !== null && move(parentId, down, false)}
          className="rounded-lg border border-foreground/20 px-3 py-1.5 disabled:opacity-40"
        >
          아래로
        </button>
        <button type="button" onClick={onClose} className="ml-auto px-2 py-1.5 text-foreground/70">
          닫기
        </button>
      </div>
      {message && (
        <p role="alert" className="text-red-600">
          {message}
        </p>
      )}
    </div>
  );
}
