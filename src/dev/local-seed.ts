// 로컬 미리보기 전용. LOCAL_SEED=career일 때 트랙 하나와 경험 항목(지어낸 자료), 지원으로 고른 공고 하나를 넣는다
// (경험 기록·경력기술서·맞춤본 화면을 설문과 기록 입력 없이 바로 볼 수 있게). 실제 배포에는 들어가지 않는다.
// 항목: 경력 1 — 담당 업무 2 — 성과 3, 교육 과정 1 — 프로젝트 1 — 성과 1, 학교 1, 자격·어학·수상 각 1, 공백 1,
// 가져온(미확인) 성과 1과 그 주장 1. 직접 쓴 것은 저장소 규칙대로 확인됨이다
import type { Db } from "@/db/types";
import { insertItemClaims } from "@/modules/experiences/item-claims-repo";
import type { ItemInputDetails, ItemPeriod } from "@/modules/experiences/item-input";
import type { ItemKind } from "@/modules/experiences/item-kinds";
import { createItem } from "@/modules/experiences/items-repo";
import type { RecordSource } from "@/modules/experiences/record-options";
import { applyWithCurrentScore } from "@/modules/postings/apply";
import { validatePosting } from "@/modules/postings/input";
import { createPosting, saveAnalysis } from "@/modules/postings/repo";
import { todayInKorea } from "@/modules/postings/today";
import { createTrack } from "@/modules/tracks/repo";

const must = (result: { ok: true; id: string } | { ok: false; reason: string }): string => {
  if (!result.ok) throw new Error(`미리보기 씨앗을 넣지 못했습니다: ${result.reason}`);
  return result.id;
};

const NO_PERIOD: ItemPeriod = { startMonth: null, endMonth: null, isOngoing: false };
const period = (startMonth: string | null, endMonth: string | null = null, isOngoing = false): ItemPeriod => ({ startMonth, endMonth, isOngoing });

function result(title: string, body: Partial<ItemInputDetails["result"]>): ItemInputDetails["result"] {
  return {
    title,
    situation: null,
    judgment: null,
    actions: null,
    result: null,
    lessons: null,
    metrics: [],
    notDone: null,
    bannedPhrases: [],
    evidenceNote: null,
    tags: [],
    ...body,
  };
}

export async function seedCareer(db: Db, userId: string): Promise<void> {
  const trackId = must(
    await createTrack(db, userId, {
      name: "백엔드 개발",
      majorCode: "20",
      jobs: [{ ncsCode: "20010202", customName: null }],
      applicantType: "experienced",
      experienceMonths: 30,
      regions: ["seoul"],
      salaryMin: null,
      employmentTypes: ["regular"],
      importanceOrder: ["jobMatch", "location", "experience", "field", "preferred"],
      extraAnswers: {},
    }),
  );
  const add = async <K extends ItemKind>(kind: K, parentId: string | null, at: ItemPeriod, details: ItemInputDetails[K], source: RecordSource = "manual") =>
    must(await createItem(db, userId, { kind, parentId, period: at, details, source }));

  // 경력 — 담당 업무 2 — 성과 3
  const jobId = await add("job", null, period("2022-03", "2024-08"), {
    company: "가나다 주식회사",
    department: "결제개발팀",
    title: "사원",
    employment: "regular",
    bannedPhrases: [],
  });
  const operate = await add("duty", jobId, NO_PERIOD, { name: "결제 서버 운영" });
  const settle = await add("duty", jobId, NO_PERIOD, { name: "정산 배치 관리" });
  await add(
    "result",
    operate,
    period("2023-03", "2023-11"),
    result("결제 장애 대응", {
      situation: "결제 승인 장애가 잦았다",
      actions: "승인 API의 재시도 방식을 다시 설계했다",
      result: "장애가 줄었다",
      metrics: [{ text: "월 장애 5건에서 1건", basis: "장애 보고서" }],
    }),
  );
  await add(
    "result",
    operate,
    period("2022-09", "2022-12"),
    result("승인 지연 알림 만들기", {
      situation: "승인이 늦어져도 고객 문의가 들어온 뒤에야 알았다",
      actions: "승인 시간이 길어지면 담당자에게 알림을 보내는 감시 작업을 붙였다",
      result: "문의가 오기 전에 지연을 알게 됐다",
    }),
  );
  await add(
    "result",
    settle,
    period("2024-01", "2024-04"),
    result("정산 배치 시간 줄이기", {
      situation: "새벽 정산 배치가 출근 시간까지 이어졌다",
      actions: "가맹점별로 나눠 동시에 돌리도록 배치를 고쳤다",
      result: "출근 전에 정산이 끝났다",
    }),
  );
  // 가져온 미확인 성과와 그 주장(확인 필요 표시와 주장 확인 화면용)
  const imported = await add(
    "result",
    settle,
    NO_PERIOD,
    result("정산 오류 알림", { actions: "정산 오류 알림 기능을 혼자 만들었다", result: "오류를 다음 날 아침에 바로 알게 됐다" }),
    "import",
  );
  await insertItemClaims(db, userId, imported, [{ kind: "role", quote: "정산 오류 알림 기능을 혼자 만들었다", phrase: "혼자", origin: "code" }]);

  // 교육 과정 — 프로젝트 — 성과
  const courseId = await add("course", null, period("2021-03", "2021-08"), {
    name: "Kotlin 백엔드 개발 과정",
    institution: "나다아카데미",
    hours: 600,
    learned: "Spring Boot로 주문 API를 만들었다",
  });
  const projectId = await add("project", courseId, period("2021-06", "2021-08"), {
    name: "주문 API 만들기",
    role: "백엔드",
    tools: ["Kotlin", "PostgreSQL"],
    summary: "수강생 넷이 작은 쇼핑몰의 주문 API를 만든 팀 과제",
    bannedPhrases: [],
  });
  await add(
    "result",
    projectId,
    NO_PERIOD,
    result("주문 조회 속도 개선", {
      situation: "주문 목록 조회가 느렸다",
      actions: "자주 쓰는 조건에 색인을 더했다",
      result: "목록이 바로 떴다",
    }),
  );

  // 학교, 자격·어학·수상, 공백
  await add("education", null, period("2016-03", "2020-02"), {
    schoolName: "한국대학교",
    location: "서울",
    degree: "bachelor",
    major: "산업공학과",
    status: "graduated",
    gpa: null,
    gpaScale: null,
  });
  await add("license", null, period("2021-11"), { name: "정보처리기사", issuer: "한국산업인력공단", score: null });
  await add("language", null, period("2021-05"), { name: "TOEIC", issuer: null, score: "900" });
  await add("award", null, period("2023-12"), { name: "사내 개선 아이디어 우수상", issuer: "가나다 주식회사", score: null, relatedItemId: jobId });
  await add("gap", null, period("2020-03", "2021-02"), { note: "취업 준비와 교육 과정 수강" });

  await seedApplyPosting(db, userId, trackId);
}

// 점수를 본 뒤 지원으로 고른 공고(맞춤본·제출 화면용)
async function seedApplyPosting(db: Db, userId: string, trackId: string): Promise<void> {
  const rawText = "라마바 페이 백엔드 개발자 채용\n자격 요건\n- 결제 서버 운영 경력 2년 이상\n- 장애 대응 경험\n제출 서류: 이력서, 경력기술서";
  const checked = validatePosting({
    company: "라마바 페이",
    title: "백엔드 개발자",
    deadline: todayInKorea(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
    isRolling: false,
    locationText: "서울 강남구",
    regions: ["seoul"],
    careerType: "experienced",
    minYears: 2,
    employmentType: "regular",
    url: null,
    rawText,
    companyNote: null,
  });
  if (!checked.ok) throw new Error("미리보기 씨앗을 넣지 못했습니다: 공고 입력");
  const postingId = must(await createPosting(db, userId, trackId, checked.value));
  const analyzed = await saveAnalysis(
    db,
    userId,
    postingId,
    {
      target: "개발",
      requirements: [
        { kind: "required", text: "결제 서버 운영 경력 2년 이상", quote: "결제 서버 운영 경력 2년 이상", quoteFound: true, evidence: [] },
        { kind: "preferred", text: "장애 대응 경험", quote: "장애 대응 경험", quoteFound: true, evidence: [] },
      ],
      field: { level: "same_job", reason: "분야가 같다" },
      analyzedAt: new Date().toISOString(),
    },
    { rawText, companyNote: null },
  );
  if (!analyzed.ok) throw new Error(`미리보기 씨앗을 넣지 못했습니다: ${analyzed.reason}`);
  const applied = await applyWithCurrentScore(db, userId, postingId);
  if (!applied.ok) throw new Error(`미리보기 씨앗을 넣지 못했습니다: ${applied.reason}`);
}
