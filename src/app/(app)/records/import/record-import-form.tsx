"use client";

import Link from "next/link";
import { ITEM_KIND_LABELS, type ItemKind } from "@/modules/experiences/item-kinds";
import type { CreatedImportItem } from "@/modules/experiences/record-import";
import { importRecordsAction } from "@/modules/experiences/record-actions";
import { type ImportKit, ImportScreen } from "../_shared/import-form";

// 담당 업무와 성과는 바로 앞의 경력·프로젝트 등에 딸려 만들어진다(만든 순서대로 보인다)
const isChild = (kind: ItemKind) => kind === "duty" || kind === "result";

// 경험 항목으로 가져오기. 만든 순서(경력 다음에 그 업무·성과)대로 종류 이름을 붙여 보인다
const RECORD_KIT: ImportKit<CreatedImportItem> = {
  run: importRecordsAction,
  Item: ({ item }) => (
    <>
      <span className={`flex min-w-0 flex-1 items-center gap-2 ${isChild(item.kind) ? "pl-5" : ""}`}>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${
            isChild(item.kind) ? "border-foreground/15 text-foreground/60" : "border-foreground/30 text-foreground/80"
          }`}
        >
          {isChild(item.kind) ? `└ ${ITEM_KIND_LABELS[item.kind]}` : ITEM_KIND_LABELS[item.kind]}
        </span>
        <span className="min-w-0 truncate font-medium">{item.name}</span>
      </span>
      <Link href={`/records#item-${item.id}`} className="text-sm underline">
        열기
      </Link>
    </>
  ),
  headline: (items) => `기록 ${items.length}개를 만들었습니다`,
  summary: (items) => {
    const counts = new Map<string, number>();
    for (const item of items) counts.set(ITEM_KIND_LABELS[item.kind], (counts.get(ITEM_KIND_LABELS[item.kind]) ?? 0) + 1);
    return [...counts].map(([label, n]) => `${label} ${n}`).join(" · ");
  },
  note: "모두 “확인 필요” 상태입니다. 경험 기록에서 가져온 구절을 하나씩 확인하고 “맞음”을 누르거나, 실제에 맞게 고쳐 저장해야 지원서에 쓸 수 있습니다",
  intro: "이력서, 자기소개서, 메모를 붙여 넣거나 파일로 올리면, AI가 학력·경력·자격과 성과로 나눠 기록 초안을 만듭니다",
  backHref: "/records",
  backLabel: "경험 기록으로",
};

export function RecordImportForm() {
  return <ImportScreen kit={RECORD_KIT} />;
}
