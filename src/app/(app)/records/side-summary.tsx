import type { ItemKind } from "@/modules/experiences/item-kinds";

// 섹션별 개수와 확인이 필요한 항목. 넓은 화면에서는 목차 아래(오른쪽), 좁은 화면에서는 목록 위에 놓인다
export function SideSummary({
  counts,
  needsCheck,
}: {
  counts: { kind: ItemKind; label: string; count: number }[];
  needsCheck: { id: string; label: string }[];
}) {
  return (
    <div className="space-y-3 text-sm">
      <ul className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border border-foreground/10 px-3 py-2 xl:block xl:space-y-0.5">
        {counts.map(({ kind, label, count }) => (
          <li key={kind}>
            <a href={`#sec-${kind}`} className={`flex justify-between gap-2 ${count === 0 ? "text-foreground/40" : "text-foreground/70"}`}>
              <span>{label}</span>
              <span className="tabular-nums">{count}</span>
            </a>
          </li>
        ))}
      </ul>
      {needsCheck.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-600/40 bg-amber-600/5 px-3 py-2">
          <p className="font-medium text-amber-800 dark:text-amber-300">확인이 필요한 것 {needsCheck.length}개</p>
          <ul className="space-y-0.5">
            {needsCheck.map(({ id, label }) => (
              <li key={id}>
                <a href={`#item-${id}`} className="block break-words text-foreground/70 underline-offset-2 hover:underline">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
