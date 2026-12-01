import { notFound } from "next/navigation";
import { db } from "@/db";
import { requireUser } from "@/lib/session";
import { getInterview } from "@/modules/experiences/interview";
import { orgLabel } from "@/modules/experiences/item-tree";
import { listItems } from "@/modules/experiences/items-repo";
import { newRecordsOn } from "@/modules/experiences/switch";
import { ItemInterviewChat } from "../scene-chat";

export default async function ItemInterviewPage({ params }: { params: Promise<{ interviewId: string }> }) {
  if (!newRecordsOn()) notFound();
  const user = await requireUser();
  const { interviewId } = await params;
  // 없는 인터뷰, 남의 인터뷰, 항목이 아닌 옛 인터뷰를 구분하지 않고 404로 보낸다
  const interview = await getInterview(db, user.id, interviewId);
  if (!interview || interview.itemId === null) notFound();

  const items = await listItems(db, user.id);
  const target = items.find((item) => item.id === interview.itemId);
  if (!target) notFound();
  const byId = new Map(items.map((item) => [item.id, item]));

  return (
    <ItemInterviewChat
      interviewId={interview.id}
      itemId={target.id}
      supplement={target.kind === "result"}
      headName={orgLabel(byId, target.id) || "지워진 곳"}
      initialMessages={interview.messages}
      finished={interview.status === "done"}
    />
  );
}
