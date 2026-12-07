# 기준점 항목 표 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 경험 기록을 `experiences_items` 한 표(종류·부모·순서 + 종류별 칸 JSON)로 옮기고, 사람인식 한 페이지에서 보고 그 자리에서 고친다. 직접 적은 것은 저장하면 확인된다.

**Architecture:** 항목 표와 코드 규칙표(어느 종류가 어디 아래에 오는지)를 만들고, 저장소·나무 함수·서류 원천을 그 위에 새로 쓴다. 서류 원천의 모양(`WritingSource`·`ResumeSource`·`EvidenceCandidate`·`CareerSource`)과 AI가 주고받는 모양(가져오기 답, 인터뷰 초안, 판정)은 그대로 두고 저장하는 곳만 바꾼다. 지금 기록은 SQL 마이그레이션으로 옛 id를 그대로 써서 복사하고, 같은 배포에서 화면과 서류 원천을 새 표로 바꾼다. 옛 표는 사용자가 결과를 확인한 뒤 지운다.

**Tech Stack:** Next.js 16(App Router, 서버 액션), Drizzle + Postgres(테스트는 PGlite `createTestDb()`), Vitest, Tailwind, zod

**Spec:** `docs/superpowers/specs/2026-12-01-baseline-items-design.md`

## 정한 것 (설계가 빌더에게 맡긴 것)

- **PR 셋**: PR A = Task 1~5(표·규칙·저장소·나무·원천, 아직 아무 데서도 부르지 않음). PR B = Task 6~12(주장·가져오기·인터뷰·판정·복사 마이그레이션·화면·전환). 복사와 전환이 같은 배포에 들어가야 하므로 Task 9와 Task 12는 반드시 같은 PR이다. PR C = Task 13(옛 표 지우기, 사용자가 옮긴 결과를 확인한 뒤). 셋 다 `schema.ts`·`drizzle/**`를 바꾸므로 합치기 전에 묻는다(판단표 ②)
- **표 두 개를 새로 만든다**: `experiences_items`(설계 1절 칸 그대로)와 `experiences_item_claims`(`experiences_record_claims`와 같은 칸, 주인은 `item_id` 하나 → `experiences_items(id) on delete cascade`). `experiences_interviews`에 `item_id`(→ `experiences_items(id) on delete cascade`, null 허용) 칸을 더한다. `experiences_items.parent_id`는 `experiences_items(id) on delete cascade`. 색인은 `(user_id)`, `(parent_id)`
- **검사는 손으로 쓴 함수**: 새 의존성을 더하지 않는다. 지금 `validateFact`·`validateScene`을 그대로 불러 쓴다
- **`details` 모양**(지금 입력 타입에서 기간 칸을 뺀 것. 기간은 표의 칸):

  | kind | `details` | 기간 칸 |
  |---|---|---|
  | `job` | `Omit<JobInput, "startMonth"\|"endMonth"\|"isOngoing"\|"duties">` | 시작·끝·진행 중 |
  | `duty` | `{ name: string }`(1~100자) | 모두 null/false |
  | `education` | `Omit<EducationInput, "startMonth"\|"endMonth">` | 시작·끝, `is_ongoing`은 `educationPeriod` 규칙으로 저장 때 계산 |
  | `course` | `Omit<CourseInput, "startMonth"\|"endMonth">` | 시작·끝, `is_ongoing`은 `coursePeriod` 규칙 |
  | `activity` | `Omit<ActivityInput, 기간 3칸>` | 시작·끝·진행 중 |
  | `project` | `Omit<ProjectInput, 기간 3칸 \| "parent">` | 시작·끝·진행 중 |
  | `result` | `Omit<SceneInput, "head"\|기간 3칸>` + `{ rubric: StoredRubric; phraseCandidates: string[]; dismissedPhrases: string[]; judgedAt: string \| null }` | 시작·끝·진행 중(비면 부모 기간을 빌림) |
  | `license`·`language`·`award` | `Omit<CredentialInput, "type"\|"month">`, `award`는 `relatedItemId: string \| null`도 | `start_month` = 취득 월 |
  | `gap` | `Omit<GapInput, "startMonth"\|"endMonth">` | 시작·끝, 진행 중 = 시작 있고 끝 없음 |

  `result`의 `rubric`·`phraseCandidates`·`dismissedPhrases`·`judgedAt`은 시스템 칸이라 입력 검사가 받지 않고 저장소가 넣는다(새 성과는 `initialRubric("scene" 규칙)`과 같은 값)
- **놓이는 곳 규칙표**(`PLACEMENT`, `null` = 맨 위): `job`·`education`·`course`·`activity`·`license`·`language`·`award`·`gap` → `[null]`, `duty` → `["job"]`, `project` → `[null, "job", "education", "course", "activity"]`, `result` → `["duty", "project", "course", "activity", "job", "education"]`
- **섹션**(화면 순서, HTML id `sec-<kind>`): `job` 경력, `education` 학력, `course` 교육, `activity` 대외활동, `project` 개인 프로젝트, `license` 자격, `language` 어학, `award` 수상, `gap` 공백. 섹션 안 순서는 `position`
- **확인 규칙**(저장소가 지킨다): 새로 만들 때 `source`가 `manual`·`interview`면 `confirmed_at = now`, `import`면 null. 고쳐 저장할 때는 주장이 남아 있으면 `confirmed_at`을 바꾸지 않고(미확인이면 그대로), 남은 주장이 없으면 `now`로 채운다. `moveItem`·트랙 범위 바꾸기는 확인을 바꾸지 않는다. `source`는 고쳐도 바꾸지 않는다
- **나무 이름표**(서류 원천의 `organization`, AI 인터뷰 머리 칸): 가장 가까운 머리(`job`·`project`·`activity`·`education`·`course`)의 지금 규칙(`record-sources.ts`의 `sceneOrganization`: "회사 · 부서", "프로젝트 · 소속 이름"(소속이 확인됐을 때), "활동 이름", "학교 · 전공", "과정 · 기관")에, 담당 업무 아래면 끝에 `" · 업무 이름"`을 붙인다
- **실제 범위**: 자기와 조상들의 `track_scopes[trackId] ?? "use"` 중 가장 좁은 것(`narrowerScope`)
- **주장의 대상 글**(`subjectOfItem`): `job`은 자식 `duty` 이름들(옛 `subjectOfJob`이 담당 업무 글을 썼으므로 옮겨 온 경력 주장이 그대로 맞는다), `project`는 `subjectOfProject`, `result`는 `subjectOfScene`과 같은 칸
- **복사 마이그레이션**: `npx drizzle-kit generate --custom --name copy_to_items`로 빈 파일을 만들고 SQL을 손으로 쓴다(INSERT … SELECT, `gen_random_uuid()`, `jsonb_array_elements_text(duties) WITH ORDINALITY`). 테스트는 Task 9의 `createTestDbBefore()`로 한다
- **옛 화면 경로**: `/records/facts/**`·`/records/scenes/**`는 Task 12에서 지운다(옛 표에 쓰므로 남기면 안 된다). `/moving`과 `layout.tsx`의 `needsMove` 넘기기는 Task 12에서 넘기기만 없애고, 파일은 Task 13에서 지운다
- **문구**: 추가 단추 `+ 경력 추가`·`+ 학교 추가`·`+ 교육 과정 추가`·`+ 활동 추가`·`+ 프로젝트 추가`·`+ 자격증 추가`·`+ 어학 추가`·`+ 수상 추가`·`+ 공백 추가`. 자식 추가: 경력 아래 `+ 담당 업무`·`+ 프로젝트`, 학교·교육 과정·활동 아래 `+ 성과 한 줄`·`+ 프로젝트`, 담당 업무·프로젝트 아래 `+ 성과 한 줄`. 성과 줄: `이야기 보기`(접힘), `AI 인터뷰로 채우기`, `점검 받기`. 머리 항목: `AI 인터뷰로 성과 찾기`. 지우기 확인: 자손이 있으면 `아래 항목 N개도 함께 지워집니다. 지울까요?`, 없으면 `지울까요?`. 위치: `위치 바꾸기`(부모 고르기 + `위로`·`아래로`). 확인 필요 표시: `확인 필요`(가져온 미확인), 오른쪽 상자 제목 `확인이 필요한 것 N개`

## Global Constraints

- `CLAUDE.md`, `docs/conventions.md`의 데이터 접근 규칙: repo 함수의 첫 두 인자 `(db, userId)`, 모든 쿼리에 `userId` 조건, 부모가 본인 항목인지 확인, repo마다 "다른 사용자의 것은 읽히지 않는다" 테스트
- AI 호출은 `runAi()`로만, 모델 `claude-sonnet-5-5`. AI 지시문(`prompts.ts`)과 AI 답 모양(가져오기 `importSchema`, 인터뷰 `sceneDraftSchema`, 판정)은 바꾸지 않는다
- 연락처·증빙 메모·학교 소재지는 서류 원천과 AI 머리 칸에 담지 않는다(지금 규칙)
- 서류 쪽(`applications`·`postings` 모듈)은 원천 모양이 그대로라 고치지 않는다. 고쳐야 하면 멈추고 묻는다
- 옮기기에 AI를 부르지 않는다. 옮긴 뒤 옛 표에 쓰는 길이 남으면 안 된다
- 화면을 바꾸면 `LOCAL_PREVIEW=1`로 띄워 390px·1440px 사진을 사용자에게 보낸다

## Review Focus

1. 항목을 자기 자손 아래로 `위치 바꾸기` → 거절되고 아무것도 바뀌지 않는다 (Task 2 테스트 "자손 아래로는 옮기지 않는다")
2. 남의 항목 id나 규칙표에 없는 부모(예: 공백 아래 성과)로 만들기·옮기기 → `bad_parent`, 저장 안 됨 (Task 2 테스트)
3. 가져온 항목에 주장이 남은 채 칸을 고쳐 저장 → 미확인 그대로. 주장 없는 미확인 항목을 고쳐 저장 → 확인됨 (Task 2·6 테스트)
4. 가져와서 미확인인 경력 아래 직접 쓴 성과 → 자소서 원천에는 없고 채점 근거에는 있다 (Task 4 테스트)
5. 옛 경력의 담당 업무가 빈 배열이거나 공백뿐인 글 → 담당 업무 항목을 만들지 않는다. 사례 제목과 부모 이름은 앞뒤 공백을 지우고 비교한다 (Task 9 테스트)

---

### Task 1: 항목 표와 규칙표

**Files:**
- Modify: `src/modules/experiences/schema.ts` (`items`, `itemClaims`, `interviews.itemId`)
- Create: `drizzle/0026_*.sql` (+ `drizzle/meta/*`, `npm run db:generate`)
- Create: `src/modules/experiences/item-kinds.ts`, `src/modules/experiences/item-input.ts`
- Modify: `src/modules/experiences/record-input.ts` (`validateSceneBody` 내보내기: `validateScene`에서 머리 검사만 뺀 것)
- Test: `src/modules/experiences/item-kinds.test.ts`, `src/modules/experiences/item-input.test.ts`

**Interfaces:**
- Produces: `ITEM_KINDS`, `type ItemKind`, `PLACEMENT: Record<ItemKind, readonly (ItemKind | null)[]>`, `canPlace(kind: ItemKind, parentKind: ItemKind | null): boolean`, `SECTION_KINDS: readonly ItemKind[]`(섹션 순서), `ITEM_KIND_LABELS: Record<ItemKind, string>`, `type ItemDetails = { [K in ItemKind]: … }`(위 표), `type ItemPeriod = { startMonth: string | null; endMonth: string | null; isOngoing: boolean }`, `validateItem<K>(kind: K, raw: unknown): { ok: true; value: { details: ItemDetails[K]; period: ItemPeriod } } | { ok: false; errors: Record<string, string> }`, `ITEM_CONTENT_FIELDS: { [K in ItemKind]: readonly string[] }`(바뀌면 `content_version`을 올리는 칸: 지금 `FACT_CONTENT_FIELDS`·`SCENE_CONTENT_FIELDS`에서 `head`·`parent`·`duties`를 뺀 것 + 기간)

- [ ] **Step 1: 실패하는 테스트**
- `item-kinds.test.ts` `"규칙표대로 놓을 수 있다"`: `canPlace("duty","job") === true`, `canPlace("duty", null) === false`, `canPlace("result","gap") === false`, `canPlace("project","activity") === true`, `canPlace("job","job") === false`
- `item-input.test.ts` `"경력은 회사가 있어야 한다"`: `validateItem("job", { details: { company: " ", employment: "regular", … }, period: … })` → `ok: false`, `errors.company`가 지금 `validateFact("job")`의 문구와 같다
- `"학교는 상태로 진행 중을 계산한다"`: `status: "enrolled"`, 끝 월 null → `value.period.isOngoing === true`
- `"자격의 취득 월은 시작 월이다"`: `validateItem("license", { details: { name: "정보처리기사", issuer: null, score: null }, period: { startMonth: "2023-11", … } })` → `period.startMonth === "2023-11"`, `endMonth === null`
- `"담당 업무 이름은 1~100자"`: `""` → 오류, 101자 → 오류, `"재고 관리"` → ok
- `"성과는 머리 없이 검사한다"`: `validateItem("result", { details: { title: "재고 오차를 줄임", situation: "…", metrics: [], … }, period })` → ok, `details`에 `rubric` 칸 없음

- [ ] **Step 2: 실패 확인** — `npx vitest run src/modules/experiences/item-kinds.test.ts src/modules/experiences/item-input.test.ts` → FAIL(모듈 없음)

- [ ] **Step 3: 구현** — 스키마 세 곳, `npm run db:generate` 뒤 생성된 SQL이 표 둘 만들기·칸 하나 더하기·외래 키·색인뿐인지 본다. `validateItem`은 `details`와 `period`를 합쳐 지금 입력 타입을 만들고 `validateFact`/`validateSceneBody`에 넘긴 뒤 다시 나눈다(자격 3종은 `type`을 kind로 채워 넘긴다)

- [ ] **Step 4: 통과 확인** — 같은 명령 PASS, `npx tsc --noEmit`

- [ ] **Step 5: 커밋** — `feat: 경험 항목 표와 놓이는 곳 규칙을 더한다`

### Task 2: 항목 저장소

**Files:**
- Create: `src/modules/experiences/items-repo.ts`
- Test: `src/modules/experiences/items-repo.test.ts`

**Interfaces:**
- Consumes: Task 1의 표·`canPlace`·`validateItem`이 돌려주는 모양·`ITEM_CONTENT_FIELDS`
- Produces:
  - `type Item<K extends ItemKind = ItemKind> = { id: string; kind: K; parentId: string | null; position: number; period: ItemPeriod; details: ItemDetails[K]; isConfirmed: boolean; source: RecordSource; contentVersion: number; trackScopes: Record<string, Scope>; movedFrom: string | null; createdAt: Date; updatedAt: Date }`
  - `listItems(db, userId): Promise<Item[]>`, `getItem(db, userId, id): Promise<Item | null>`
  - `createItem(db: Tx, userId, input: { kind; parentId: string | null; period; details; source?: RecordSource; trackScopes?: Record<string, Scope>; id?: string }): Promise<{ ok: true; id: string } | { ok: false; reason: "bad_parent" }>` — 맨 뒤 `position`, 확인 규칙(위 "정한 것")
  - `updateItem(db, userId, id, value: { period; details }): Promise<{ ok: true } | { ok: false; reason: "not_found" }>` — 내용 칸이 바뀌면 `content_version + 1`, `result`면 `sceneContentResetFields`처럼 루브릭을 다시 둔다, 가져온 항목이면 `syncItemClaimsAfterEdit`(Task 6 전까지는 주장 표를 직접 읽어 "남은 주장 있음"만 본다), 확인 규칙
  - `moveItem(db, userId, id, to: { parentId: string | null; index: number }): Promise<{ ok: true } | { ok: false; reason: "not_found" | "bad_parent" }>` — 새 부모 아래 `index` 자리에 끼우고 형제 `position`을 0부터 다시 매긴다
  - `countDescendants(db, userId, id): Promise<number | null>`, `deleteItem(db, userId, id): Promise<{ ok: true; removed: number } | { ok: false; reason: "not_found" }>`
  - `confirmItem(db, userId, id): Promise<{ ok: true } | { ok: false; reason: "not_found" | "open_claims" }>`
  - `setItemTrackScope(db, userId, id, trackId, scope): Promise<{ ok: true } | { ok: false; reason: "not_found" }>` (남의 트랙이면 not_found, `ownsTrack`)
  - `countItems(db, userId): Promise<number>`

- [ ] **Step 1: 실패하는 테스트** (`items-repo.test.ts`)
- `"직접 만든 항목은 바로 확인된다"`: `createItem(…, { kind: "job", parentId: null, source: "manual" … })` → `getItem().isConfirmed === true`
- `"가져온 항목은 미확인이다"`: `source: "import"` → `false`
- `"담당 업무는 경력 아래에만 만든다"`: 부모 없이 `duty` → `bad_parent`. 공백 아래 `result` → `bad_parent`
- `"남의 항목 아래에는 만들 수 없다"`: 다른 사용자의 경력 id → `bad_parent`
- `"다른 사용자의 것은 읽히지 않는다"`: `listItems(db, other)`가 빈 배열, `getItem(db, other, id) === null`, `updateItem`·`deleteItem`·`moveItem`이 `not_found`
- `"내용을 고치면 버전이 오르고 위치만 바꾸면 오르지 않는다"`
- `"주장이 남은 가져온 항목은 고쳐도 미확인"`: `source: "import"` 경력 + 주장 표에 `pending` 행 하나 → `updateItem` 뒤 `isConfirmed === false`. 주장이 없으면 `true`
- `"자손 아래로는 옮기지 않는다"`: 경력 A → 프로젝트 P(A 아래). `moveItem(A, { parentId: P })` → `bad_parent`, A의 부모 그대로. 자기 자신 아래도 `bad_parent`
- `"옮기면 형제 순서를 다시 매긴다"`: 경력 아래 업무 3개(0,1,2)에서 셋째를 `index: 0`으로 → 순서가 [셋째, 첫째, 둘째], position 0,1,2
- `"지우면 자손도 지워지고 개수를 돌려준다"`: 경력 → 업무 → 성과 2개. `countDescendants(경력) === 3`, `deleteItem` → `removed: 3`, `listItems` 빈 배열
- `"트랙 범위를 바꿔도 확인은 그대로"`

- [ ] **Step 2: 실패 확인** — `npx vitest run src/modules/experiences/items-repo.test.ts` → FAIL

- [ ] **Step 3: 구현** — 쓰기는 트랜잭션 안에서. 부모 검사: 같은 사용자의 항목이고 `canPlace(kind, parent.kind)`, 옮길 때는 새 부모의 조상 사슬에 자기 id가 없을 것(한 사람 항목 전부를 읽어 사슬을 따라가도 된다)

- [ ] **Step 4: 통과 확인** — 같은 명령 PASS

- [ ] **Step 5: 커밋** — `feat: 경험 항목 저장소`

### Task 3: 나무 함수

**Files:**
- Create: `src/modules/experiences/item-tree.ts`
- Test: `src/modules/experiences/item-tree.test.ts`

**Interfaces:**
- Consumes: Task 2의 `Item`
- Produces (모두 순수 함수):
  - `type ItemNode = { item: Item; children: ItemNode[] }`, `buildItemTree(items: Item[]): Record<ItemKind, ItemNode[]>`(섹션 kind별 맨 위 항목, 자식은 `position` 순. 부모를 못 찾은 항목은 버리지 않고 그 kind의 섹션 맨 위에 둔다. `duty`·`result`처럼 섹션이 없는 kind가 부모를 잃으면 버린다)
  - `ancestorsOf(byId: Map<string, Item>, id: string): Item[]`(가까운 것부터)
  - `nearestHead(byId, id): Item | null`(`job`·`project`·`activity`·`education`·`course` 중 가까운 것)
  - `effectiveScope(byId, id, trackId): Scope`
  - `itemName(item: Item): string`(회사·학교·과정·이름·업무 이름·성과 한 줄·자격 이름, 공백은 `"공백 기간"`)
  - `orgLabel(byId, id): string`(위 "정한 것"의 나무 이름표)
  - `placementOptions(items: Item[], id: string): { value: string; label: string }[]`(그 항목을 놓을 수 있는 부모 후보. `""` = 맨 위(놓을 수 있을 때만), 자기와 자손 제외, 라벨 `"경력 · ○○전자"`, `"담당 업무 · 재고 관리"` 꼴)

- [ ] **Step 1: 실패하는 테스트**
- `"섹션별로 나누고 자식은 순서대로"`: 경력 1(업무 2개, 프로젝트 1개), 학교 1, 개인 프로젝트 1 → `job`에 1개, 자식 kind 순서가 position대로, `project` 섹션에는 개인 프로젝트만
- `"업무 아래 성과의 이름표"`: 경력(○○전자, 생산관리팀) → 업무(재고 관리) → 성과 → `orgLabel === "○○전자 · 생산관리팀 · 재고 관리"`
- `"확인 안 된 소속의 프로젝트 이름표는 프로젝트 이름만"`: 미확인 경력 아래 프로젝트(ERP 구축 TF) 아래 성과 → `"ERP 구축 TF"`
- `"실제 범위는 가장 좁은 것"`: 경력 `summary`, 업무 없음, 성과 `use` → `summary`. 경력 `exclude` → `exclude`
- `"자기와 자손은 부모 후보가 아니다"`: 경력 A의 업무 D를 옮길 후보 → 경력들만(공백·학교 없음), 맨 위 없음. A를 옮길 후보 → `[{ value: "", label: "맨 위" }]`만

- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/item-tree.test.ts` FAIL → 구현 → PASS

- [ ] **Step 5: 커밋** — `feat: 경험 항목 나무 함수`

### Task 4: 항목으로 만드는 서류 원천

**Files:**
- Create: `src/modules/experiences/item-sources.ts`
- Test: `src/modules/experiences/item-sources.test.ts` (지금 `record-sources.test.ts`의 경우를 항목으로 옮겨 쓴다. 기대 모양은 그대로)

**Interfaces:**
- Consumes: Task 2 `listItems`, Task 3 `ancestorsOf`·`nearestHead`·`effectiveScope`·`orgLabel`·`itemName`, 지금 `versionHash`·`byRecent` 규칙, `educationLines`·`courseLines`·`credentialLines`·`gapLines`(지금 `record-sources.ts`에서 내보내 함께 쓴다)
- Produces: `listItemWritingSources(db, userId, trackId): Promise<WritingSource[]>`, `listItemResumeSources(db, userId, trackId): Promise<ResumeSource[]>`, `listItemCareerSources(db, userId, trackId): Promise<CareerSource[]>`, `listItemEvidence(db, userId, trackId): Promise<EvidenceCandidate[]>`, `itemNames(db, userId): Promise<Map<string, string>>`. 모두 남의 트랙이면 빈 값

규칙(설계 6절, 지금 함수와 다른 곳만):
- 자소서: 확인된 `result` 중 조상이 모두 확인됐고 실제 범위가 `use`. 루브릭은 보지 않는다. `metrics`는 확인됐으면 모두. `kind`는 가장 가까운 머리의 지금 `HEAD_RESUME_KIND`, `role`은 머리의 역할, 금지 표현은 성과 + 머리(경력·프로젝트)
- 채점 근거: 확인된 `result`(실제 범위 제외 아님, 조상 확인은 보지 않음, `state: "confirmed"`)와 확인된 경력(`actions` = 자식 업무 이름을 줄바꿈으로)·학력·교육·자격 3종. `partial`은 더 이상 나오지 않는다
- 이력서: 확인된 `job`·`project`·`activity`마다 하나. 묶는 성과는 그 항목의 자손 중 확인된 `result`이되, 사이에 다른 `project`가 끼면 그 프로젝트 몫이다. `duties` = 자식 업무 이름. 코드 줄 항목은 확인된 학력·교육·자격 3종(`credentialLines`의 유형 라벨은 kind로)·공백
- 경력기술서: 확인된 경력마다 하나. 항목 = 경력 바로 아래와 그 업무 아래의 확인된 `result`(`itemKind: "scene"`) + 경력 아래 확인된 `project`(`itemKind: "project"`, 그 프로젝트의 성과를 묶음). 버전은 지금 규칙에 업무 아래면 업무 (id, `contentVersion`)을 더한다
- 버전(자소서·채점): `versionHash([id, contentVersion, ...조상마다 (id, contentVersion, 확인이면 "confirmed")])`

- [ ] **Step 1: 실패하는 테스트** — 지금 `record-sources.test.ts`의 경우마다 같은 이름으로 옮기되 사례 → 성과, 머리 → 부모 항목으로 만든다(만들기는 `createItem`). 더할 것:
- `"업무 아래 성과는 소속에 업무 이름이 붙는다"` → `organization === "○○전자 · 생산관리팀 · 재고 관리"`
- `"루브릭이 미달이어도 확인된 성과는 자소서에 쓴다"`(지금은 빠지던 경우) → 원천에 있고 `metrics`도 담긴다
- `"미확인 경력 아래 직접 쓴 성과는 자소서에 없고 채점 근거에는 있다"`(Review Focus 4)
- `"경력 원천의 담당 업무는 업무 항목 이름이다"` → `duties: ["재고 관리", "생산계획"]`(position 순)
- `"업무 이름을 바꾸면 그 아래 성과의 버전이 바뀐다"`
- `"다른 사용자의 트랙이면 빈 값"`

- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/item-sources.test.ts` FAIL → 구현 → PASS

- [ ] **Step 5: 커밋** — `feat: 경험 항목으로 서류 원천을 만든다`

### Task 5: 지원동기 묻기 재료를 항목으로

**Files:**
- Modify: `src/modules/experiences/motive-hooks.ts` (`listItemMotiveHooks(db, userId, trackId): Promise<MotiveHook[]>`를 더한다. 지금 함수는 Task 12에서 바꿔 끼울 때까지 둔다)
- Test: `src/modules/experiences/motive-hooks.test.ts`

**Interfaces:**
- Consumes: Task 4 `listItemWritingSources`, Task 2 `listItems`, Task 3 `effectiveScope`
- Produces: `listItemMotiveHooks`. `MotiveHook.kind`는 그대로(`"scene"` = 성과, `"credential"` = 자격 3종)

- [ ] **Step 1~4** — 지금 테스트를 항목으로 옮긴 같은 이름의 테스트(`describe("항목")` 아래) FAIL → 구현 → PASS. `npx vitest run src/modules/experiences/motive-hooks.test.ts`
- [ ] **Step 5: 커밋** — `feat: 지원동기 묻기 재료를 항목에서 읽는다`
- [ ] **PR A**: `npm test`, `npx tsc --noEmit`, `npm run lint` 뒤 `/ship`. 아직 아무 화면도 새 표를 쓰지 않는다고 PR 본문에 적는다

### Task 6: 항목 주장

**Files:**
- Create: `src/modules/experiences/item-claims-repo.ts` (`record-claims-repo.ts`를 주인 `itemId` 하나로 옮긴 것)
- Modify: `src/modules/experiences/claims.ts` (`subjectOfItem(item: Item, children: Item[]): ClaimSubject`)
- Modify: `src/modules/experiences/items-repo.ts` (`updateItem`이 `syncItemClaimsAfterEdit`를 부른다)
- Test: `src/modules/experiences/item-claims-repo.test.ts`, `src/modules/experiences/items-repo.test.ts`

**Interfaces:**
- Produces: `listItemClaims(db, userId, itemId): Promise<Claim[]>`, `insertItemClaims(tx, userId, itemId, claims: PreparedClaims): Promise<void>`, `syncItemClaimsAfterEdit(tx, itemId, subject: ClaimSubject): Promise<void>`, `hasOpenItemClaims(tx, itemId): Promise<boolean>`, `countOpenItemClaims(tx, userId): Promise<Record<string, number>>`, `answerItemClaim(db, userId, claimId, answer: ClaimAnswer): Promise<…지금 answerRecordClaim과 같은 결과>`

- [ ] **Step 1: 실패하는 테스트** — 지금 `record-claims-repo.test.ts`의 경우를 항목으로. 더할 것: `"경력 주장은 담당 업무 이름에서 찾는다"`(업무 이름에 있던 구절을 지우는 업무 수정 뒤 `syncItemClaimsAfterEdit` → 그 주장 `removed`), `"마지막 주장을 닫으면 맞음을 누를 수 있다"`(`confirmItem` 전에는 `open_claims`, 닫은 뒤 ok)
- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/item-claims-repo.test.ts src/modules/experiences/items-repo.test.ts`
- [ ] **Step 5: 커밋** — `feat: 경험 항목의 주장`

### Task 7: 가져오기를 항목으로 저장

**Files:**
- Modify: `src/modules/experiences/record-import.ts` (`saveImportPlanAsItems(db, userId, plan: ImportPlan): Promise<CreatedItem[]>`를 더한다. `requestRecordImport`·`ImportPlan`·AI 답 모양은 그대로)
- Test: `src/modules/experiences/record-import.test.ts`

**Interfaces:**
- Consumes: Task 2 `createItem`(`source: "import"`), Task 6 `insertItemClaims`
- Produces: `saveImportPlanAsItems`. `CreatedItem.kind`는 `ItemKind`. Task 12에서 `importRecords`가 이것을 부른다

바꾸는 규칙: 경력 → `job` + `duties` 글마다 `duty`(순서대로), 경력 주장은 `job`에. 장면 → 그 머리 아래 `result`(경력 장면은 경력 바로 아래). 프로젝트의 `parentIndex` → 같은 계획에서 만든 항목 id. 자격 `type` → kind. 모두 미확인

- [ ] **Step 1: 실패하는 테스트** — `"가져온 경력은 업무 항목과 경력 아래 성과로 저장된다"`(업무 2개·장면 1개 → `duty` 2개, `result` 1개의 부모가 경력, 모두 `isConfirmed false`, 주장이 경력에 붙음), `"교육 과정 소속 프로젝트는 그 과정 아래"`, `"어학은 language 항목"`
- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/record-import.test.ts`
- [ ] **Step 5: 커밋** — `feat: 가져온 기록을 항목으로 저장한다`

### Task 8: 인터뷰와 판정을 항목으로

**Files:**
- Create: `src/modules/experiences/item-interview.ts`, `src/modules/experiences/item-judge.ts`
- Modify: `src/modules/experiences/scene-interview.ts`, `src/modules/experiences/scene-judge.ts` (머리를 읽는 부분과 AI를 부르는 부분을 나눠, 새 파일이 `SceneHead`를 넘겨 AI 부분을 다시 쓴다)
- Test: `src/modules/experiences/item-interview.test.ts`, `src/modules/experiences/item-judge.test.ts`

**Interfaces:**
- Consumes: Task 2·3. 지금 `SceneHead`(`labels`·`period`), `sceneDraftSchema`, `sceneJudgeRequest`
- Produces:
  - `itemHead(items: Item[], id: string): SceneHead | null` — 가장 가까운 머리의 지금 `loadHead` 칸(학교·교육 과정 규칙 포함), 업무 아래면 `["담당 업무", 업무 이름]`을 덧붙인다
  - `startItemInterview(db, ai, userId, target: { parentId: string } | { resultId: string }, trackId: string | null, now: Date)`: 결과는 지금 `startSceneInterview`와 같은 모양. `interviews.item_id`에 부모 또는 성과 id
  - `answerItemInterview(...)`: 지금 `answerSceneInterview`와 같은 모양
  - `draftResultFromInterview(db, ai, userId, interviewId, now)`: `{ ok: true; draft: { details; period }; warnings; resultId: string | null; parentId: string }` 또는 지금 실패 모양. 저장하지 않는다(설계 3절: 초안)
  - `judgeResult(db, ai, userId, id): Promise<{ ok: true } | { ok: false; reason: … }>` — `details.rubric`·`phraseCandidates`·`judgedAt`만 바꾸고 `confirmed_at`은 건드리지 않는다. `contentVersion` 규칙(읽었을 때의 내용일 때만 반영)
  - `setResultRubricClosed(db, userId, id, item: RubricItem, closed: boolean)`, `decideResultPhrase(db, userId, id, phrase, approve: boolean)`

- [ ] **Step 1: 실패하는 테스트** (`createFakeAi()`)
- `"업무 아래에서 시작한 인터뷰는 경력과 업무를 머리로 보낸다"`: AI에 간 요청에 `"○○전자"`, `"재고 관리"`가 있고 연락처·증빙 메모가 없다
- `"초안은 저장하지 않는다"`: `draftResultFromInterview` 뒤 `listItems`에 새 성과가 없다
- `"판정은 확인을 바꾸지 않는다"`: 확인된 성과에 `judgeResult`(가짜 AI가 미달) → `isConfirmed` 그대로, `details.rubric.result.status === "unmet"`
- `"판정 중에 고쳐졌으면 반영하지 않는다"`
- `"남의 항목으로는 인터뷰를 시작하지 않는다"` → `not_found`

- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/item-interview.test.ts src/modules/experiences/item-judge.test.ts`, 지금 `scene-interview`·`scene-judge` 테스트도 PASS
- [ ] **Step 5: 커밋** — `feat: 성과 인터뷰와 점검을 항목으로`

### Task 9: 지금 기록을 항목으로 복사하는 마이그레이션

**Files:**
- Create: `drizzle/0027_copy_to_items.sql` (+ meta, `npx drizzle-kit generate --custom --name copy_to_items`)
- Modify: `src/db/test-db.ts` (`createTestDbBefore(tag: string): Promise<{ db: Db; migrateRest(): Promise<void> }>` — 저널에서 `tag` 앞까지만 담은 임시 폴더로 마이그레이션하고, `migrateRest`는 전체 폴더로 나머지를 적용)
- Test: `src/modules/experiences/copy-to-items.test.ts`

**Interfaces:**
- Produces: 마이그레이션 뒤 모든 사용자의 기록이 `experiences_items`·`experiences_item_claims`에 있고 `experiences_interviews.item_id`가 채워져 있다

SQL 규칙(설계 7절):
- 학력·교육·활동·공백·자격(유형 → kind)·경력·프로젝트·사례를 같은 id로. `moved_from`·`source`·`content_version`·`track_scopes`·`created_at`·`updated_at`을 그대로, `details`는 위 표의 칸
- 경력 `duties`의 글마다 `duty`(`gen_random_uuid()`, `position` = 순서 - 1, `source` = 경력의 `source`, 확인 = 경력과 같게). 앞뒤 공백을 지워 빈 글은 건너뛴다
- 부모: 프로젝트는 찬 소속 칸, 사례는 찬 머리 칸. 맨 위 항목의 `position`은 kind 안에서 시작 월 최근 순(없으면 뒤, 지금 `byRecent`와 같다), 형제는 `created_at` 순
- 사례의 `title`이 앞뒤 공백을 지운 부모 이름과 같으면 `details.title`을 `result`(비면 그대로)로
- `confirmed_at`: 원래 값이 있으면 그대로. 없으면 `source in ('manual','interview')`이거나, `source = 'migrate'`이고 `moved_from`의 `experiences_experiences.source in ('manual','interview')`이면 마이그레이션 시각
- `experiences_record_claims` → `experiences_item_claims`(같은 id, `item_id` = 찬 주인 칸). `experiences_interviews.item_id` = `scene_id` 또는 `head_id`

- [ ] **Step 1: 실패하는 테스트** (`createTestDbBefore("0027")`로 옛 표에 넣고 `migrateRest()`)
- `"경력과 담당 업무"`: 업무 `["재고 관리", " ", "생산계획"]` → `duty` 2개, position 0·1, 부모가 같은 id의 경력
- `"이름이 같은 사례는 결과를 한 줄로"`: 프로젝트 `"ERP 구축 TF"` 아래 제목 `" ERP 구축 TF "`, 결과 `"오픈 전 오류를 잡음"` → 같은 id의 `result`, `details.title === "오픈 전 오류를 잡음"`
- `"직접 쓴 것과 직접 쓴 옛 기록에서 옮긴 것은 확인된다"`: `manual` 미확인 사례, `migrate` 미확인 프로젝트(옛 기록 `manual`) → 둘 다 확인. 옛 기록이 `import`인 `migrate` 프로젝트와 `import` 경력 → 미확인
- `"주장과 인터뷰가 따라온다"`: 사례 주장 1, 경력 주장 1, 사례 인터뷰 1 → `item_claims` 2개(주인 맞음), 인터뷰 `item_id` = 사례 id
- `"종류별 개수가 맞는다"`: 각 표 행 수 = 그 kind 항목 수(자격은 3종 합), 업무만 더 있다
- `"다른 사용자 기록이 섞이지 않는다"`: 두 사용자 → 각자의 `user_id`

- [ ] **Step 2~4** — `npx vitest run src/modules/experiences/copy-to-items.test.ts` FAIL → SQL → PASS. 전체 `npm test`(빈 DB에서도 마이그레이션이 돈다)
- [ ] **Step 5: 커밋** — `feat: 지금 기록을 항목으로 복사한다`

### Task 10: 항목 명령과 서버 액션

**Files:**
- Create: `src/modules/experiences/item-commands.ts`, `src/modules/experiences/item-actions.ts`
- Test: `src/modules/experiences/item-commands.test.ts`

**Interfaces:**
- Consumes: Task 2·6·7·8
- Produces (액션은 모두 `requireUser()`, 명령은 `(db, userId, …)`, 결과는 지금 `SimpleResult`·`SaveFactResult` 모양):
  - `saveItemAction(kind: ItemKind, id: string | null, parentId: string | null, raw: unknown, scopes: unknown): Promise<SaveFactResult>` — 새로 만들면 `source: "manual"`
  - `saveResultFromInterviewAction(interviewId: string, raw: unknown): Promise<SaveFactResult>` — `source: "interview"`, 인터뷰를 `done`으로
  - `moveItemAction(id, parentId: string | null, index: number)`, `deleteItemAction(id)`, `confirmItemAction(id)`, `setItemScopeAction(id, trackId, scope)`
  - `answerItemClaimAction(claimId, answer)`, `startItemInterviewAction(target, trackId)`, `answerItemInterviewAction(...)`, `draftResultAction(interviewId)`, `judgeResultAction(id)`, `setResultRubricClosedAction(...)`, `decideResultPhraseAction(...)`
  - 오류 문구: `bad_parent` → `"여기에는 둘 수 없습니다"`, `open_claims` → `"확인이 필요한 주장을 먼저 닫아 주세요"`, `not_found` → 지금 문구

- [ ] **Step 1~4** — 명령 테스트: `"저장 오류는 칸별로 돌려준다"`, `"놓을 수 없는 곳이면 문구를 돌려준다"`, `"인터뷰 초안을 저장하면 확인되고 인터뷰가 끝난다"`. `npx vitest run src/modules/experiences/item-commands.test.ts`
- [ ] **Step 5: 커밋** — `feat: 경험 항목 명령과 서버 액션`

### Task 11: 사람인식 한 페이지

**Files:**
- Rewrite: `src/app/(app)/records/page.tsx` (탭 `basic`·`history` 유지. `history`는 섹션 9개)
- Create: `src/app/(app)/records/item-card.tsx`(항목 한 줄 + 그 자리 고치기 + 자식 + 추가 단추), `item-form.tsx`(kind별 칸. 지금 `fact-form.tsx`·`scene-form.tsx`의 칸 컴포넌트를 옮겨 쓴다), `result-line.tsx`(성과 한 줄·접힌 이야기·인터뷰·점검·루브릭 안내), `move-dialog.tsx`, `side-summary.tsx`
- Modify: `src/app/(app)/records/section-nav.tsx` (섹션 목록을 `SECTION_KINDS`로)
- Modify: `src/app/(app)/records/interview/[interviewId]/page.tsx`, `interview/scene-chat.tsx` (항목 인터뷰, 초안 → `result` 칸 폼 → `저장`)
- Delete: `record-tree.ts(.test)`, `fact-card.tsx`, `head-confirm.tsx`, `head-claims.tsx`, `parent-options.ts`, `reset-moves-button.tsx`(다시 옮기기는 없앤다)
- Test: `src/app/(app)/records/item-view.test.ts` (화면에 쓰는 순수 함수: 섹션별 추가 단추, 자식 추가 단추, 지우기 확인 문구)

**Interfaces:**
- Consumes: Task 3 `buildItemTree`·`placementOptions`·`orgLabel`, Task 6 `countOpenItemClaims`·`listItemClaims`, Task 10 액션
- Produces: `addButtons(kind: ItemKind | null): { kind: ItemKind; label: string }[]`(null = 섹션 맨 아래), `deleteMessage(descendants: number): string`

- [ ] **Step 1: 실패하는 테스트** — `"경력 아래 추가 단추는 담당 업무와 프로젝트"`, `"담당 업무 아래는 성과 한 줄"`, `"지우기 문구"`(0 → `"지울까요?"`, 3 → `"아래 항목 3개도 함께 지워집니다. 지울까요?"`)
- [ ] **Step 2~3** — FAIL → 구현. 항목을 누르면 그 자리에서 `item-form`이 열리고 저장하면 닫힌다(새로고침은 `router.refresh()`). 가져온 미확인 항목은 `확인 필요` 표시와 주장 패널(`claims-panel.tsx`), 주장이 없으면 `맞음`. 수상 폼에는 `관련 항목`(같은 사용자의 프로젝트·활동·교육 과정 중 고르기, 비울 수 있음)을 두고, 수상 줄에 `연결: 프로젝트 · 이름`을 보인다. 트랙 범위는 고치기 폼 안에 지금처럼 트랙마다 고른다. 오른쪽(휴대폰은 위) `side-summary`: 섹션별 개수, `확인이 필요한 것 N개`(누르면 그 항목으로)
- [ ] **Step 4: 확인** — 테스트 PASS, `npx tsc --noEmit`, `npm run lint`. 로컬 미리보기(Task 12의 가짜 자료 뒤에 다시 찍는다)
- [ ] **Step 5: 커밋** — `feat: 경험 기록을 사람인식 한 페이지로`

### Task 12: 새 표로 바꾸기

**Files:**
- Modify: `src/modules/experiences/sources.ts` (네 원천·`sourceNames`를 Task 4 함수로. `sourceNames`는 옛 이름 + `itemNames`)
- Modify: `src/modules/experiences/motive-hooks.ts` (`listMotiveHooks`가 `listItemMotiveHooks`)
- Modify: `src/modules/experiences/record-import.ts` (`importRecords`가 `saveImportPlanAsItems`)
- Modify: `src/app/(app)/page.tsx` (`countItems`), `src/app/(app)/layout.tsx` (`needsMove` 넘기기 없앰), `src/app/(app)/records/import/*` (항목 가져오기)
- Delete: `src/app/(app)/records/facts/**`, `src/app/(app)/records/scenes/**`
- Modify: `src/dev/local-seed.ts` (가짜 자료를 항목으로: 경력 1 — 업무 2 — 성과 3, 교육 과정 1 — 프로젝트 1 — 성과 1, 학교 1, 자격·어학·수상 각 1, 공백 1, 가져온 미확인 성과 1과 주장 1)
- Modify: `docs/conventions.md` (experiences 표 줄, AI 규칙 3 "사용자가 보고 저장하기 전까지 미확인")
- Test: `src/modules/experiences/sources.test.ts`(없으면 만든다)

- [ ] **Step 1: 실패하는 테스트** — `"원천은 항목에서 읽는다"`: 항목만 있는 사용자 → `listWritingSources`에 그 성과. `"옛 이름도 제출본 이름에 남는다"`: 옛 기록 id → 이름
- [ ] **Step 2~3** — FAIL → 구현. `grep -rn "facts-repo\|scenes-repo\|record-claims-repo\|record-sources" src --include=*.tsx --include=*.ts | grep -v test`에 옛 모듈 안(그리고 Task 13에서 지울 파일)만 남는지 본다
- [ ] **Step 4: 확인** — `npm test`, `npx tsc --noEmit`, `npm run lint`. 로컬 미리보기에서 390px·1440px 사진: 경력 펼침, 성과 이야기 펼침, 고치기 열림, 위치 바꾸기 창, 지우기 확인. 업무를 다른 경력으로 옮기고, 성과를 하나 직접 써서 바로 `확인` 표시가 나는지 본다. 사진을 사용자에게 보낸다
- [ ] **Step 5: 커밋** — `feat: 경험 기록과 서류 원천을 항목 표로 바꾼다`
- [ ] **PR B**: 이 문서 끝에 "구현하며 달라진 점"을 적고 `/ship`. 합친 뒤 배포 확인(판단표 ④): 빌드 기록에 0026·0027 적용, 오류 없음. 사용자에게 부탁: `/records`에서 기록이 다 있는지, 잘못 이어진 것을 `위치 바꾸기`로 고칠 수 있는지, 지원 공고 하나의 자소서·이력서 화면이 깨지지 않는지

### Task 13: 옛 표 지우기 (PR C, 사용자 확인 뒤)

**Files:**
- Modify: `src/modules/experiences/schema.ts`, Create: `drizzle/0028_*.sql`(`npm run db:generate`: 옛 표 12개 drop, `experiences_interviews`의 `experience_id`·`scene_id`·`head_kind`·`head_id` drop)
- Delete: 옛 표 코드와 테스트(`repo`, `claims-repo`, `judge`, `import`, `import-text`의 옛 쓰기, `interview`, `writing`, `evidence`(타입만 남길 것은 `item-sources.ts`로 옮김), `facts-repo`, `scenes-repo`, `record-claims-repo`, `record-sources`, `record-commands`, `record-actions`, `scene-head`, `move*`, `switch`), `src/app/moving/**`, `src/app/(app)/experiences/**`, 옮기기 프롬프트 점검 줄(`MOVE_SPLIT_SAMPLE`·`AFFILIATE_SAMPLE`·`CLASSIFY_SAMPLE`)과 관리 화면의 그 줄, `newRecordsOn`을 꺼 둔 테스트 모의
- Modify: `sources.ts`(`sourceNames`의 옛 이름 읽기, `oldRecordIds`를 없앰. 그 전에 운영 DB에서 서류 쪽 자료가 옛 기록 id만 가리키는지 Neon(읽기 전용)으로 센다. 있으면 멈추고 사용자에게 묻는다), `docs/conventions.md`

- [ ] **Step 1** — 운영 DB 확인(개수만 적는다). 0이 아니면 멈춤
- [ ] **Step 2** — 지우기, `npm test`, `npx tsc --noEmit`, `npm run lint`
- [ ] **Step 3: 커밋** — `chore: 옛 경험 기록 표와 옮기기를 지운다`
- [ ] **PR C**: `/ship`(자료를 지우므로 반드시 묻는다). 합친 뒤 `docs/status.md`를 고치고 판단표 점검을 이 문서 끝에 적는다

## 구현하면서 달라진 점

- 사용자 결정(2026-12-01): 주장은 새 표 `experiences_item_claims`에 둔다
- Task 1: `validateItem`은 시스템 칸 없는 입력 모양(`ItemInputDetails`)을 돌려주고, 저장 모양(`ItemDetails`)은 `result`에 시스템 칸을 더한다. 자격의 `month` 오류는 `startMonth`로 옮겨 보인다. 수상의 `relatedItemId`는 내용 칸이 아니다(프로젝트 소속처럼 바꿔도 확인이 풀리지 않는다)
- Task 2: `createItem`은 `Db`를 받아 스스로 트랜잭션을 연다(트랜잭션 안에서 불러도 savepoint로 동작). 성과 기간이 비면 시작 월이 있는 가장 가까운 조상의 기간을 빌려 루브릭 기간을 판정한다. (검토) 위치는 형제 중 최대값 다음으로 매기고, 지우면 남은 형제 순서를 0부터 다시 매긴다
- Task 4: 두 파일이 함께 쓰는 도구(코드 줄, 정렬, 범위, 경력기술서 타입)를 `source-lines.ts`로 옮겼다(옛 `record-sources.ts`를 Task 13에서 지울 수 있게). 확인되지 않은 담당 업무는 서류의 담당 업무 줄·묶음에서 빠진다(채점 근거의 성과는 남는다). 이력서 머리도 실제 범위(조상 포함)를 쓴다. 경력기술서 회사 머리 버전은 경력과 쓰는 담당 업무의 (id, 버전)으로 만든다. (검토) 트랙에서 제외한 담당 업무는 담당 업무 줄에서도 빠진다
- 바꾼 뒤(Task 12) 지금 서류는 버전 식이 달라져 한 번 "다시 써야 함"으로 보인다. PR B에서 사용자에게 알린다
- Task 11: 옛 화면 파일 중 `record-tree.ts(.test)`·`head-confirm.tsx`·`head-claims.tsx`·`parent-options.ts`는 남겨 둔 `/records/facts/**`·`/records/scenes/**`가 아직 불러 써서 Task 12에서 그 경로와 함께 지운다(`fact-card.tsx`·`reset-moves-button.tsx`만 지움). 이력 탭에서 `/moving` 안내 띠도 뺐다. 이력 탭과 경험 사례 탭이 같이 쓰던 탭 줄에서 `경험 사례`를 뺐다. 카드·성과 줄이 함께 쓰는 조각(확인 필요 표시, 주장·`맞음`, 지우기, 인터뷰 시작)은 `item-controls.tsx`에 두고, 화면 나무 만들기(`buildSectionViews`)와 `위로`·`아래로`의 index 계산(`moveIndexes`, 맨 위 형제는 모든 섹션이 함께 쓰므로 같은 종류끼리만 바꾼다)은 `item-view.ts`의 순수 함수로 테스트한다. 점검(루브릭)은 이야기 안의 안내로만 보이고 확인 단추가 없다. 인터뷰 초안 안내의 "저장해도 미확인" 문구를 뺐다(인터뷰로 저장한 성과는 바로 확인됨)
- Task 11 (검토): 학교·교육 과정·공백을 고칠 때 저장된 `is_ongoing`(서버가 셈한 값)으로 끝 월이 막히던 것을 고쳤다. 진행 중은 그 칸이 있는 경력·프로젝트·활동만 따른다(칸 목록과 값 바꾸기를 순수 모듈 `item-fields.ts`로 옮겨 테스트). `더 적기`는 쓰는 중에 접히지 않는다. 고치는 동안 `고쳐야 할 것` 구절을 폼 위에 보인다. 지워진 관련 항목을 가리키던 수상은 관련 항목을 비운다. 주장은 `listItemClaimsByItem`으로 한 번에 읽는다
- Task 12: `sources.ts`는 항목 원천을 읽되, 스위치를 끈 테스트 모의(`newRecordsOn: () => false`, 옛 `experiences_experiences` 예시)만 옛 `writing.ts`·`evidence.ts`로 간다(운영은 늘 켜짐. Task 13에서 모의와 함께 걷어 냄). 메뉴 표 갈래는 없앴다. 메뉴 표로 예시를 만들던 서류 쪽 테스트(경력기술서 셋, 제출, 이력서 둘의 켬 부분, 묻기)는 테스트 도우미 `test-items.ts`(옛 입력 모양 → 항목)로 옮겼다. `recordHrefs`는 항목 표를 읽어 `/records#item-<id>`로 잇는다(지운 옛 화면을 가리키지 않게). `/moving`은 `/records`로 보내기만 하는 화면으로 줄이고 `mover.tsx`를 지웠다(옮기기 서버 액션이 공개 끝점으로 남지 않게. 빌드의 server-reference-manifest로 확인). (검토) 홈의 기록 수(`countItems`)는 담당 업무를 세지 않는다. 지운 화면만 쓰던 `fact-summary`·`confirm-badge`·`_shared/rubric-panel`·`_shared/state-badge`도 지웠다. 자소서 문항의 "경험 사례 추가"는 `/records`로 간다(`경험 기록에 성과 추가`)
- Task 6: 고친 뒤에도 열린 주장이 남으면 확인이 풀린다(옛 주장 규칙과 같음, 가져온 항목만). 경력을 `맞음`하면 그 아래 미확인 담당 업무도 함께 확인된다(담당 업무는 자기 주장이 없고 경력 주장이 업무 이름을 본다). (검토) 주장 맞추기는 "주장이 있는가"가 아니라 출처(가져옴·옮김)로 정한다
- Task 7: 가져온 기록의 결과 목록 타입은 `CreatedImportItem`. 경력 장면은 경력 바로 아래 성과가 된다(어느 업무인지 AI가 말하지 않음)
- Task 8: 머리 칸 만드는 순수 함수와 `SceneHead`를 `head-labels.ts`로 옮겼다(항목 쪽이 `scene-head`를 직접 부르지 않게). 점검은 성과를 고쳤거나 그 위 업무·머리가 바뀌었으면 결과를 버린다
- Task 9: 맨 위 항목의 순서는 섹션 순서 → 시작 월 최근 순 → 만든 때로 한 줄로 매긴다(옮기기 함수가 같은 부모를 모두 형제로 보므로). 성과 한 줄을 결과 글로 바꿀 때 한 줄로 줄이고 100자로 자른다. 마이그레이션은 drizzle이 한 트랜잭션으로 돌려 중간에 실패하면 아무것도 남지 않는다
- Task 10: 명령 결과 타입은 `item-commands.ts`에 따로 둔다. 인터뷰 시작은 이동하지 않고 id를 돌려준다(화면이 이동). 끝난 인터뷰로는 다시 저장하지 않는다
- 진행 방식: 사용자가 PR A 합치기에 답하기 전에 Task 9(복사)에 이르러, 복사와 전환이 한 배포여야 하므로 PR A·B를 PR #60 하나로 합쳤다
- (전체 검토) 담당 업무를 만들거나 지우거나 옮기면 위 경력의 주장을 다시 맞춘다. 경력 바로 아래 성과에 `담당 업무로 옮기기`를 보인다. 가져오기 서버 액션을 따로 떼어 화면이 옛 `record-actions.ts`를 부르지 않게 했다

## 판단표 점검 (2026-12-01, PR #60 배포 뒤)

- ③ 계획 승인: 설계 승인 뒤 새 표(`experiences_item_claims`)만 물었다. 맞았다
- ② 합치기: PR A만 먼저 합치자고 물었지만 답이 오기 전에 복사(Task 9)에 이르렀다. 복사와 전환은 한 배포여야 해서 PR을 하나로 합치고, 합치기 전에 다시 물었다. 사용자는 합친 PR을 바로 승인했다. 판단표는 바꾸지 않는다. 다음부터는 "앞 PR 합치기에 답이 없으면 뒤 작업을 같은 PR에 싣는다"를 계획 단계에서 미리 적는다(진행 방식)
- ④ 배포 확인: 빌드에서 0026·0027 적용, 운영 개수가 미리 센 예상과 같음(항목 42, 홈 34, 미확인 23, 주장 71), 배포 뒤 오류 없음
- 놓친 것: 하위 에이전트 하나가 이미 올린 커밋을 고쳐 써서 브랜치가 갈라졌다(`-s ours`로 합침). 이후 지시마다 "고쳐 쓰지 말고 새 커밋만"을 넣었다. 마지막 수정 묶음이 CI에서 테스트 5개를 깨뜨렸고(담당 업무 생성이 주장을 만들게 되어 손수 넣던 예시와 겹침), 고치다가 가져오기에서 주장이 사라질 수 있는 실제 버그를 함께 찾았다. 전체 테스트를 올리기 전에 돌리는 규칙은 이미 있다(그 묶음은 전체 테스트 전에 푸시됐다: 푸시 훅이 재촉해 커밋을 올린 탓). 판단표는 바꾸지 않는다
- 직접 만든 장치: `related-test.sh`, `/ship`, `vercel-ignore` 모두 그대로 쓸모 있다
- 대화 언어: 사용자가 "한글로"라고 바로잡았다. 묻는 글은 늘 한국어로 쓴다(CLAUDE.md에 이미 있음)


## 배포 뒤 고친 것

- (사용자, 2026-12-02) 위치 바꾸기의 부모 목록이 평평하게 20개쯤 나와 고르기 어렵다 → `placementGroups`로 섹션별 묶음(`optgroup`), 부모 아래 들여쓰기(`└ 담당 업무 · …`), 맨 앞에 `지금 자리: …`, 32자에서 자르기. 다른 곳 아래의 프로젝트는 `프로젝트 · …`로 보인다
- (사용자, 2026-12-07) 섹션 9개가 많다 → 사람인처럼 4묶음(경력·학력·경험·활동·교육·자격·어학·수상). 공백은 경험·활동·교육 안. `SECTION_GROUPS`·`sectionGroupOf`, 묶음 안은 position 순서로 섞고 카드 제목 앞에 종류 이름, 위로·아래로와 위치 바꾸기 목록도 묶음 기준. DB·kind·PLACEMENT·서류 원천은 그대로
