"use client";

import { useRouter } from "next/navigation";
import { answerItemInterviewAction, draftResultAction, saveResultFromInterviewAction } from "@/modules/experiences/item-actions";
import type { ResultDraft } from "@/modules/experiences/item-interview";
import type { InterviewMessage } from "@/modules/experiences/schema";
import { Chat, DraftNotice } from "../_shared/chat";
import { ItemForm } from "../item-form";

type Props = {
  interviewId: string;
  itemId: string; // 인터뷰가 가리키는 항목: 새 성과를 붙일 부모, 또는 보완할 성과
  supplement: boolean; // 이미 있는 성과를 보완하는 인터뷰인가
  headName: string;
  initialMessages: InterviewMessage[];
  finished: boolean;
};

// 성과 인터뷰. 대화한 뒤 정리하면 성과 칸 폼에 초안을 채우고, `저장`하면 경험 기록의 그 항목으로 돌아간다
export function ItemInterviewChat({ interviewId, itemId, supplement, headName, initialMessages, finished }: Props) {
  const router = useRouter();
  const back = `/records#item-${itemId}`;
  return (
    <Chat<ResultDraft>
      interviewId={interviewId}
      initialMessages={initialMessages}
      finished={finished}
      title={supplement ? `성과 보완 인터뷰 · ${headName}` : `성과 인터뷰 · ${headName}`}
      draftLabel="성과로 정리하기"
      exitHref={back}
      doneHref={back}
      doneLabel="경험 기록으로 돌아가기"
      answer={answerItemInterviewAction}
      draft={draftResultAction}
      renderDraft={(draft, toChat) => (
        <div className="max-w-2xl space-y-6">
          <DraftNotice warned={Object.keys(draft.warnings).length > 0} onBack={toChat} />
          <ItemForm
            kind="result"
            initial={{ details: draft.draft.details as unknown as Record<string, unknown>, period: draft.draft.period }}
            tracks={[]}
            warnings={draft.warnings}
            save={(raw) => saveResultFromInterviewAction(interviewId, raw)}
            onSaved={(id) => router.push(`/records#item-${id}`)}
          />
        </div>
      )}
    />
  );
}
