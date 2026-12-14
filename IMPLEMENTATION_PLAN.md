# InterviewBit Backend Implementation Plan

## Status legend
- NOT_STARTED
- IN_PROGRESS
- IMPLEMENTED
- TESTED
- BLOCKED

## Phase 1 — Repository, Configuration, and Infrastructure

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Environment audit | Complete variable inventory, startup validation, env checker | N/A | N/A | Zod-backed typed configuration, conditional providers | zod, tsx | env checker tests | IMPLEMENTED |
| Foundation | Express app, versioning, middleware, health, shutdown, Sentry, rate limits | /health, /api/v1 | N/A | IDs, logging, errors, CORS, limits | Express, Helmet, Pino, Sentry | unit/integration | IMPLEMENTED |
| Prisma foundation | PostgreSQL schema, migrations, authentication, core interview tables | /health, migrate status | V1 entities | Neon dual-URL Prisma setup and additive migrations | Prisma 7, Neon PostgreSQL | migration deploy executed | TESTED |

## Phase 2 — Auth, Taxonomy, Questions, Companies

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Authentication and users | Google login/callback, stable `sub` synchronization, JWT access tokens, rotating refresh sessions, logout/revocation, RBAC, ownership | /api/v1/auth/google, /callback, /refresh, /logout, /sessions, /me, /users/* | User, Identity, RefreshSession, RevokedToken | Passport provider adapter, Prisma persistence, HMAC/CSRF/OAuth state, JWT and session services | Passport, Google OIDC, Prisma, JWT, cookies | security unit tests; integration pending database | IMPLEMENTED |
| Taxonomy | Topic/subtopic/pattern CRUD and hierarchy validation | /taxonomy/* | Topic, Subtopic, Pattern | tree validation | Prisma | unit/integration | NOT_STARTED |
| Question bank | Validated JSON import, PostgreSQL-backed candidate search/filter/detail, taxonomy, hidden-test isolation | /api/v1/questions/*, /api/v1/questions/taxonomy | existing 160 JSON records | Zod validation; collision-safe slugs; transactional idempotent import; allowlisted DTO; visible only when isHidden=false | Prisma, Zod | validator and route tests added; clean branch verification pending | IN_PROGRESS |
| Test cases | visible/hidden cases and result aggregation | /api/v1/execution/run; /api/v1/submissions | QuestionTestCase | function harness for Python/JS; server-side hidden judging; reject empty/incomplete suites | OnlineCompiler | wrapper, provider and route regressions added; execution pending | IN_PROGRESS |
| Companies | profiles, mappings, frequencies, freshness | /companies/* | Company, CompanyQuestion, frequencies | readiness/frequency calculations | questions | unit/integration | NOT_STARTED |

## Phase 3 — Interviews and Execution

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Interviews | lifecycle, modes, sequencing, timing, reports | /api/v1/interviews/*, /:id/report | Interview, InterviewQuestion, Report | ownership-scoped transitions; pause-aware timer; active-question progression; expiry handling; aggregate report generation | auth, questions, submissions | metrics unit tests added; full branch verification pending; Neon integration pending | IN_PROGRESS |
| Submissions | save, run, submit, history, idempotency | /api/v1/submissions/* | CodeSubmission | RUN is exploratory; SUBMIT requires idempotency key; only visible diagnostics returned | OnlineCompiler | route regressions added; execution pending | IN_PROGRESS |
| OnlineCompiler execution | sync run API, run-tests API, compiler IDs, verdict normalization, key/quota/timeout handling | /api/v1/execution/run, /api/v1/execution/languages | execution lifecycle fields | provider adapter; compiler IDs verified from official docs; Free-plan 32-test request cap | OnlineCompiler REST API | provider contract/compiler tests added; execution pending; Python 3.14 live check previously passed | IN_PROGRESS |

## Phase 4 — Rating and Selection

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Rating | scoring, bounded updates, history, versioning | submission completion transaction | UserRatingHistory | performance policy rating-v1.0 | submissions/mastery | unit/integration pending | IMPLEMENTED |
| Mastery | topic/subtopic/pattern mastery | submission completion transaction | mastery entities | solved/attempt/score aggregates | submissions | unit/integration pending | IMPLEMENTED |
| Selection | adaptive/company/stress policies and explanations | /recommendations/next or interview routes | recommendation records | filtering and rarity policies | rating/mastery/history | unit/integration | NOT_STARTED |

## Phase 5 — Intelligence Analytics

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Company readiness | scores, freshness, weakness and preparation | /company-readiness/* | CompanyReadiness | frequency-weighted readiness | mastery/companies | unit/integration | NOT_STARTED |
| Behaviour analytics | consented events, history, privacy controls | /behavior-events/* | BehaviorEvent | event validation/retention | interviews/auth | unit/integration | NOT_STARTED |
| Stress evaluation | pressure, recovery, clutch, panic | /stress/* | derived report fields | transparent formulas | behavior/submissions | unit/integration | NOT_STARTED |

## Phase 6 — Recommendations and Reports

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| Recommendations | next question, weaknesses, sequences, explanations | /recommendations/* | Recommendation | deterministic ranking | selection/mastery | unit/integration | NOT_STARTED |
| Reports | complete interview and historical reports | /reports/* | Report | evidence-based generation | all interview engines | unit/integration | NOT_STARTED |
| Analytics | question/user/system metrics and trends | /analytics/* | QuestionAnalytics | rebuildable aggregates | source records | unit/integration | NOT_STARTED |

## Phase 7 — AI

| Module | Required functionality | APIs | Models | Services / logic | Dependencies | Tests | Status |
|---|---|---|---|---|---|---|---|
| AI adapters | provider-independent chat/code/hint interface | internal | N/A | timeout/retry/error adapter | AI_PROVIDER credentials | unit; live BLOCKED | NOT_STARTED |
| AI interviewer | personas, sessions, follow-ups, hints | /ai/interviews/* | AIInterviewSession/Message | context assembly | AI adapter | unit/integration | NOT_STARTED |
| AI code review and explanations | structured review/error/complexity explanations | /ai/reviews/*, /ai/explain/* | CodeReview | deterministic context plus provider | AI adapter/submissions | unit/integration | NOT_STARTED |
| AI question generation/report intelligence | drafts, duplicate checks, approval, narratives | /ai/questions/*, /ai/reports/* | generation entities | human approval | AI adapter | unit/integration | NOT_STARTED |
| Gemini AI adapter | explanation and code-review prompts with verified model selection | /api/v1/ai/explain, /review | N/A | provider timeout/retry, deterministic verdict separation | Gemini REST API | live model discovery verified; live generation pending | IMPLEMENTED |

## Phases 8–10 — Interview Types, ML, and Operations

| Module | Required functionality | APIs | Models | Status |
|---|---|---|---|---|
| System design | questions, submissions, criteria, feedback | /system-design/* | SystemDesignSubmission | NOT_STARTED |
| Behavioural | question bank, STAR answers, competency feedback | /behavioral/* | BehavioralAnswer | NOT_STARTED |
| Voice | provider adapter, consent, transcripts, summaries | /voice/* | VoiceTranscript | NOT_STARTED |
| Multi-round | round configuration and progression | /interview-rounds/* | InterviewRound | NOT_STARTED |
| ML personalization | deterministic baselines, model interface, logs, drift | /ml/* | ModelVersion, PredictionLog, Experiment | NOT_STARTED |
| Admin | users, questions, companies, taxonomy, moderation | /admin/* | AuditLog | NOT_STARTED |
| Notifications | in-app and provider-backed email | /notifications/* | Notification | NOT_STARTED |
| Audit | actor/change history | /audit/* | AuditLog | NOT_STARTED |
| Community | profiles, groups, contests, peer interviews | /community/* | community entities | NOT_STARTED |
| Institutions | profiles, cohorts, progress analytics | /institutions/* | institution entities | NOT_STARTED |
| Employers | organizations, assessments, evaluations | /employers/* | employer entities | NOT_STARTED |
| Entitlements | feature checks and usage limits | /entitlements/* | entitlement entities | NOT_STARTED |

## Current repository snapshot
- 160 question JSON records across 8 topic files.
- Backend and frontend source trees are present.
- Prisma schema and migration history are present; no migration was applied by this Phase 1 branch.
- Existing security commits 752053d and 293a429 are preserved on main.
- Phase 1 implementation work is on `phase-1-secure-question-judging`; tests/typechecks/builds have not yet been run against this branch.
- Current question bank supplies function starter templates for Python and JavaScript. C, C++, and Java compiler IDs are verified, but function-based question wrappers for those languages are not yet implemented; the API rejects unsupported question-language combinations rather than pretending they work.

## Phase 1 implementation scope
- Question list/detail responses use candidate-safe test projections; only explicit `isHidden: false` tests are public.
- Interview detail and submission history use allowlisted candidate DTOs; reference solutions, interviewer notes, and raw execution diagnostics are excluded.
- RUN evaluates visible sample tests and does not update official attempts, question status, or rating.
- SUBMIT evaluates all test cases, requires an idempotency key, and exposes only visible per-test diagnostics plus aggregate hidden-test counts.
- Function-based question harnesses map the actual question-bank signatures and test inputs into Python/JavaScript function calls.
- Empty, oversized, malformed, or incomplete test suites cannot produce Accepted.
- Verification and frontend API-contract integration remain pending.


## Phase 2 implementation snapshot — 2026-12-14

- Work is isolated on `phase-2-interview-lifecycle`, based on the latest Phase 1 feature-branch commit. `main` remains untouched.
- Start transitions the first pending interview question to IN_PROGRESS.
- Pause stores the pause timestamp in the existing Interview.configuration JSON and accumulates the active question's elapsed time. Resume extends expiresAt by the paused duration and restarts the active question clock.
- Timed-out interviews transition to EXPIRED when fetched or when a lifecycle action detects expiry; pending questions become SKIPPED and the active question becomes FAILED with elapsed time preserved.
- Accepted official submissions finish the current question and activate the next pending question. Only IN_PROGRESS questions can receive submissions.
- Completion finalizes remaining pending/active questions and creates or updates a versioned aggregate Report in the same database transaction.
- Added candidate-owned `GET /api/v1/interviews/:id/report`; report is unavailable until completion.
- Report includes question counts, attempts, accuracy, active elapsed duration, time spent, verdict counts, topic breakdown, and rating deltas. It excludes source code and hidden-test diagnostics.
- No Prisma schema change or migration was introduced. Pause metadata uses the existing JSON configuration field. No migration was applied and no database was accessed.
- Verification is pending; Claude/local CI must run clean install, typecheck, tests, and build before this phase is considered complete.


## Question Bank v1 implementation snapshot — 2026-12-14

- Confirmed eight committed JSON datasets under `question/`, 20 records each (160 total).
- Dataset scan found 20 records marked active and 140 marked DRAFT. Only active/published records are exposed by candidate APIs; draft records remain unavailable until explicitly promoted.
- All 160 records have Python and JavaScript starter code and eight test cases each. C, C++, and Java starter templates are not present in this initial bank.
- Found three duplicate source question slugs and three pattern slugs reused across topics. Import validation now namespaces collisions deterministically by topic without editing source JSON.
- Added Zod validation for JSON shape, required metadata, executable starter code, test inputs/expected outputs, unique test positions, and duplicate normalized slugs.
- Import command defaults to a no-database dry run. Explicit writes require `npm run questions:import:apply` from `backend/`.
- Import writes are transactional and synchronize test cases. Only an explicit `isHidden: false` is imported as visible.
- Candidate question list, detail, and taxonomy endpoints now query PostgreSQL and use allowlisted DTOs. Hidden tests and reference/interviewer data are excluded.
- No database connection, migration, seed import, deployment, or Neon write was performed. Typecheck and tests remain pending on a clean checkout.
