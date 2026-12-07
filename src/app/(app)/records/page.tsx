import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import type { Claim } from "@/modules/experiences/claims";
import { countOpenItemClaims, listItemClaimsByItem } from "@/modules/experiences/item-claims-repo";
import { listItems } from "@/modules/experiences/items-repo";
import { newRecordsOn } from "@/modules/experiences/switch";
import { listTracks } from "@/modules/tracks/repo";
import { ItemCard, SectionAdd } from "./item-card";
import { buildSectionViews, itemSummary, RELATED_KINDS, RELATED_NOUNS, SECTIONS } from "./item-view";
import { RecordTabs } from "./record-tabs";
import { SectionNav } from "./section-nav";
import { SideSummary } from "./side-summary";

// 옛 탭 주소(?tab=school 등)는 이력 탭의 그 섹션 자리로 보낸다
const OLD_TABS: Record<string, string> = { school: "education", job: "job", credential: "credential" };

export default async function RecordsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  if (!newRecordsOn()) notFound();
  const user = await requireUser();
  const { tab } = await searchParams;
  if (tab && OLD_TABS[tab]) redirect(`/records#sec-${OLD_TABS[tab]}`);

  const title = (
    <div className="flex items-center gap-3">
      <h1 className="text-2xl font-bold">경험 기록</h1>
      <Link href="/records/import" className="ml-auto rounded-lg border border-foreground/20 px-3 py-1.5 text-sm font-medium">
        가져오기
      </Link>
    </div>
  );

  if (tab === "basic") {
    return (
      <div className="space-y-6">
        {title}
        <RecordTabs current="basic" />
        <Link href="/settings/contact" className="block space-y-1 rounded-lg border border-foreground/15 p-4">
          <p className="font-medium">이름·연락처·주소·생년월일</p>
          <p className="text-sm text-foreground/70">AI에 보내지 않음. 지원서 파일을 만들 때만 쓰입니다</p>
        </Link>
      </div>
    );
  }

  const [items, openClaims, allClaims, tracks] = await Promise.all([
    listItems(db, user.id),
    countOpenItemClaims(db, user.id),
    listItemClaimsByItem(db, user.id),
    listTracks(db, user.id),
  ]);
  // 주장 패널은 닫지 않은 주장이 남은 항목에만 그린다
  const claims: Record<string, Claim[]> = Object.fromEntries(Object.keys(openClaims).map((id) => [id, allClaims.get(id) ?? []]));
  const { sections, needsCheck } = buildSectionViews(items, openClaims, claims);
  const trackList = tracks.map((track) => ({ id: track.id, name: track.name }));
  const relatedOptions = items
    .filter((item) => RELATED_KINDS.includes(item.kind))
    .map((item) => ({ value: item.id, label: `${RELATED_NOUNS[item.kind]} · ${itemSummary(item).title}` }));
  const summary = (
    <SideSummary counts={sections.map((section) => ({ id: section.id, label: section.label, count: section.items.length }))} needsCheck={needsCheck} />
  );

  return (
    <div className="space-y-6">
      {title}
      <RecordTabs current="history" />

      <div className="relative">
        <SectionNav sections={SECTIONS} aside={summary} />
        <div className="space-y-10 pt-6 xl:pt-0">
          <div className="xl:hidden">{summary}</div>
          {sections.map((section) => (
            <section key={section.id} id={`sec-${section.id}`} className="scroll-mt-16 space-y-3 xl:scroll-mt-8">
              <h2 className="text-lg font-semibold">{section.label}</h2>
              {section.items.length > 0 && (
                <ul className="space-y-4">
                  {section.items.map((view) => (
                    <ItemCard key={view.item.id} view={view} tracks={trackList} relatedOptions={relatedOptions} />
                  ))}
                </ul>
              )}
              <div className="space-y-2">
                {section.add.map((add) => (
                  <SectionAdd key={add.kind} kind={add.kind} label={add.label} tracks={trackList} relatedOptions={relatedOptions} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
