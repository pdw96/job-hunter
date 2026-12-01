-- 메뉴 표(experiences_education·courses·activities·gaps·credentials·jobs·projects·scenes·record_claims)의 기록을
-- 항목 표(experiences_items·experiences_item_claims)로 복사한다. 설계 docs/superpowers/specs/2026-12-01-baseline-items-design.md 7절.
-- AI 없이 늘 같은 결과. 옛 행의 id를 그대로 써서 서류 쪽 JSON이 같은 경험을 가리킨다(새 duty만 새 id).
-- 옛 표는 읽기만 한다. details 칸은 item-input.ts의 ItemDetails와 같다(camelCase).
-- 앞뒤 공백 지우기는 JS String.prototype.trim과 같은 글자 묶음을 쓴다:
--   E' \t\n\r\f\u000b                 　﻿'

-- 1) 학력. is_ongoing은 educationPeriod 규칙(재학·휴학, 또는 졸업 예정이면서 끝 월 없음)
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT e."id", e."user_id", 'education', NULL, 0, e."start_month", e."end_month",
  (e."status" IN ('enrolled', 'leave') OR (e."status" = 'expected' AND e."end_month" IS NULL)),
  jsonb_build_object('schoolName', e."school_name", 'location', e."location", 'degree', e."degree", 'major', e."major", 'status', e."status", 'gpa', e."gpa", 'gpaScale', e."gpa_scale"),
  e."confirmed_at", e."source", e."content_version", e."track_scopes", e."moved_from", e."created_at", e."updated_at"
FROM "experiences_education" e;
--> statement-breakpoint
-- 2) 교육 과정. is_ongoing은 coursePeriod 규칙(시작 월이 있고 끝 월 없음)
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT c."id", c."user_id", 'course', NULL, 0, c."start_month", c."end_month",
  (c."start_month" IS NOT NULL AND c."end_month" IS NULL),
  jsonb_build_object('name', c."name", 'institution', c."institution", 'hours', c."hours", 'learned', c."learned"),
  c."confirmed_at", c."source", c."content_version", c."track_scopes", c."moved_from", c."created_at", c."updated_at"
FROM "experiences_courses" c;
--> statement-breakpoint
-- 3) 대외활동
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT a."id", a."user_id", 'activity', NULL, 0, a."start_month", a."end_month", a."is_ongoing",
  jsonb_build_object('name', a."name", 'organization', a."organization", 'role', a."role"),
  a."confirmed_at", a."source", a."content_version", a."track_scopes", a."moved_from", a."created_at", a."updated_at"
FROM "experiences_activities" a;
--> statement-breakpoint
-- 4) 공백. 진행 중 = 시작 월이 있고 끝 월 없음
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT g."id", g."user_id", 'gap', NULL, 0, g."start_month", g."end_month",
  (g."start_month" IS NOT NULL AND g."end_month" IS NULL),
  jsonb_build_object('note', g."note"),
  g."confirmed_at", g."source", g."content_version", g."track_scopes", g."moved_from", g."created_at", g."updated_at"
FROM "experiences_gaps" g;
--> statement-breakpoint
-- 5) 자격·어학·수상. kind = 옛 type, start_month = 취득 월. 수상은 relatedItemId(비어 있음)도 갖는다
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT c."id", c."user_id", c."type", NULL, 0, c."month", NULL, false,
  CASE WHEN c."type" = 'award'
    THEN jsonb_build_object('name', c."name", 'issuer', c."issuer", 'score', c."score", 'relatedItemId', NULL)
    ELSE jsonb_build_object('name', c."name", 'issuer', c."issuer", 'score', c."score")
  END,
  c."confirmed_at", c."source", c."content_version", c."track_scopes", c."moved_from", c."created_at", c."updated_at"
FROM "experiences_credentials" c;
--> statement-breakpoint
-- 6) 경력. duties는 details에 넣지 않고 아래 9)에서 duty 항목이 된다
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT j."id", j."user_id", 'job', NULL, 0, j."start_month", j."end_month", j."is_ongoing",
  jsonb_build_object('company', j."company", 'department', j."department", 'title', j."title", 'employment', j."employment", 'bannedPhrases', j."banned_phrases"),
  j."confirmed_at", j."source", j."content_version", j."track_scopes", j."moved_from", j."created_at", j."updated_at"
FROM "experiences_jobs" j;
--> statement-breakpoint
-- 7) 프로젝트. 소속 칸 중 찬 것(많아야 하나)이 부모
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT p."id", p."user_id", 'project', COALESCE(p."job_id", p."education_id", p."course_id", p."activity_id"), 0, p."start_month", p."end_month", p."is_ongoing",
  jsonb_build_object('name', p."name", 'role', p."role", 'tools', p."tools", 'summary', p."summary", 'bannedPhrases', p."banned_phrases"),
  p."confirmed_at", p."source", p."content_version", p."track_scopes", p."moved_from", p."created_at", p."updated_at"
FROM "experiences_projects" p;
--> statement-breakpoint
-- 8) 사례 → 성과(result). 머리 칸 중 찬 것(꼭 하나)이 부모.
-- 앞뒤 공백을 지운 제목이 부모 이름과 같으면, 한 줄(title)을 결과로 바꾼다(결과가 비면 제목 그대로).
-- 결과는 긴 글일 수 있어 한 줄로 만든다: 안쪽 공백을 한 칸으로 줄이고, 제목 칸 한도(100자)를 넘으면 99자 + "…"
-- judgedAt은 앱이 쓰는 것과 같은 Date.toISOString() 모양의 글
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT s."id", s."user_id", 'result', h."id", 0, s."start_month", s."end_month", s."is_ongoing",
  jsonb_build_object(
    'title', CASE
      WHEN btrim(s."title", E' \t\n\r\f\u000b                 　﻿')
           = btrim(h."name", E' \t\n\r\f\u000b                 　﻿')
        AND r."line" <> ''
      THEN CASE WHEN char_length(r."line") <= 100 THEN r."line" ELSE left(r."line", 99) || '…' END
      ELSE s."title"
    END,
    'situation', s."situation", 'judgment', s."judgment", 'actions', s."actions", 'result', s."result", 'lessons', s."lessons",
    'metrics', s."metrics", 'notDone', s."not_done", 'bannedPhrases', s."banned_phrases", 'evidenceNote', s."evidence_note", 'tags', s."tags",
    'rubric', s."rubric", 'phraseCandidates', s."phrase_candidates", 'dismissedPhrases', s."dismissed_phrases",
    'judgedAt', to_char(s."judged_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ),
  s."confirmed_at", s."source", s."content_version", s."track_scopes", s."moved_from", s."created_at", s."updated_at"
FROM "experiences_scenes" s
CROSS JOIN LATERAL (
  SELECT COALESCE(s."job_id", s."project_id", s."activity_id", s."education_id", s."course_id") AS "id",
    COALESCE(
      (SELECT x."company" FROM "experiences_jobs" x WHERE x."id" = s."job_id"),
      (SELECT x."name" FROM "experiences_projects" x WHERE x."id" = s."project_id"),
      (SELECT x."name" FROM "experiences_activities" x WHERE x."id" = s."activity_id"),
      (SELECT x."school_name" FROM "experiences_education" x WHERE x."id" = s."education_id"),
      (SELECT x."name" FROM "experiences_courses" x WHERE x."id" = s."course_id")
    ) AS "name"
) h
CROSS JOIN LATERAL (
  SELECT COALESCE(regexp_replace(
    btrim(s."result", E' \t\n\r\f\u000b                 　﻿'),
    '\s+', ' ', 'g'), '') AS "line"
) r;
--> statement-breakpoint
-- 9) 확인 규칙. 원래 확인된 것은 그대로. 아니면 직접 쓴 것(manual·interview)과,
-- 직접 쓴 옛 기록(experiences_experiences.source가 manual·interview)에서 옮긴 것(migrate)을 지금 시각으로 확인한다.
-- 가져온 것(import, 옛 기록이 import였거나 없는 migrate)은 미확인 그대로
UPDATE "experiences_items" i SET "confirmed_at" = now()
WHERE i."confirmed_at" IS NULL
  AND (
    i."source" IN ('manual', 'interview')
    OR (i."source" = 'migrate' AND EXISTS (
      SELECT 1 FROM "experiences_experiences" o
      WHERE o."id" = i."moved_from" AND o."user_id" = i."user_id" AND o."source" IN ('manual', 'interview')
    ))
  );
--> statement-breakpoint
-- 10) 경력의 담당 업무 글마다 duty 항목(새 id). 앞뒤 공백을 지운 글이 비면 건너뛴다.
-- 출처·확인은 확인 규칙을 거친 경력과 같게, 만든 때는 경력의 것. position은 우선 배열 순서이고 11)이 빈칸 없이 다시 매긴다
INSERT INTO "experiences_items" ("id", "user_id", "kind", "parent_id", "position", "start_month", "end_month", "is_ongoing", "details", "confirmed_at", "source", "content_version", "track_scopes", "moved_from", "created_at", "updated_at")
SELECT gen_random_uuid()::text, j."user_id", 'duty', j."id", (d."ord" - 1)::integer, NULL, NULL, false,
  jsonb_build_object('name', d."name"),
  it."confirmed_at", it."source", 0, '{}'::jsonb, NULL, j."created_at", j."updated_at"
FROM "experiences_jobs" j
JOIN "experiences_items" it ON it."id" = j."id"
CROSS JOIN LATERAL (
  SELECT btrim(e."value", E' \t\n\r\f\u000b                 　﻿') AS "name", e."ord"
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(j."duties") = 'array' THEN j."duties" ELSE '[]'::jsonb END) WITH ORDINALITY AS e("value", "ord")
) d
WHERE d."name" <> '';
--> statement-breakpoint
-- 11) 순서. 같은 사용자·같은 부모끼리 0부터 빈칸 없이.
-- 맨 위: 섹션 순서(item-kinds.ts의 SECTION_KINDS) → 시작 월 최근 순(없으면 뒤) → 만든 때 최근 순(source-lines.ts의 byRecent와 같다).
-- 맨 위 항목 전체에 한 줄로 매겨 moveItem(형제 = 부모가 같은 모든 항목)과 맞춘다. 섹션 안 순서는 kind 안 순서와 같다.
-- 자식: 담당 업무가 먼저(배열 순서), 그다음 나머지를 만든 순서로
UPDATE "experiences_items" i SET "position" = o."rank" - 1
FROM (
  SELECT x."id", row_number() OVER (
    PARTITION BY x."user_id", x."parent_id"
    ORDER BY
      CASE WHEN x."parent_id" IS NULL THEN array_position(ARRAY['job', 'education', 'course', 'activity', 'project', 'license', 'language', 'award', 'gap'], x."kind") END,
      CASE WHEN x."parent_id" IS NULL THEN x."start_month" END COLLATE "C" DESC NULLS LAST,
      CASE WHEN x."parent_id" IS NULL THEN x."created_at" END DESC,
      CASE WHEN x."kind" = 'duty' THEN 0 ELSE 1 END,
      CASE WHEN x."kind" = 'duty' THEN x."position" END,
      x."created_at",
      x."id" COLLATE "C"
  ) AS "rank"
  FROM "experiences_items" x
) o
WHERE i."id" = o."id";
--> statement-breakpoint
-- 12) 주장. 같은 id, 주인은 장면·경력·프로젝트 칸 중 찬 것(꼭 하나)
INSERT INTO "experiences_item_claims" ("id", "user_id", "item_id", "kind", "quote", "phrase", "status", "origin", "position", "created_at", "updated_at")
SELECT c."id", c."user_id", COALESCE(c."scene_id", c."job_id", c."project_id"), c."kind", c."quote", c."phrase", c."status", c."origin", c."position", c."created_at", c."updated_at"
FROM "experiences_record_claims" c;
--> statement-breakpoint
-- 13) 인터뷰의 대상. 장면이면 scene_id, 머리면 head_id(외래 키가 없어 항목에 있는 것만)
UPDATE "experiences_interviews" iv SET "item_id" = it."id"
FROM "experiences_items" it
WHERE iv."item_id" IS NULL
  AND it."id" = COALESCE(iv."scene_id", iv."head_id")
  AND it."user_id" = iv."user_id";
