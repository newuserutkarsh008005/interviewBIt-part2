# InterviewBit Backend Implementation Log

## Current status

- Current phase: Phase 1 — environment and authentication foundation
- Current module: Google OIDC authentication and session security
- Overall progress: Foundation and authentication implemented; database/live verification pending
- Last updated: 2026-12-14

## Completed work

- Inspected the repository and recorded the original 160-question bank state.
- Added typed environment validation and `npm run env:check`.
- Added `ENV_SETUP.md`, `.env.example`, and local `.env` setup.
- Added Passport.js and Google OAuth 2.0 / OpenID Connect dependencies.
- Added Prisma models for `User`, `Identity`, `RefreshSession`, and `RevokedToken`.
- Added an initial authentication migration.
- Implemented Google stable-`sub` synchronization without email-only identity linking.
- Implemented short-lived JWT access tokens and rotating refresh-session families.
- Added secure hashing for refresh tokens at rest.
- Implemented logout, session listing, individual revocation, and revoke-all sessions.
- Implemented RBAC and resource ownership middleware.
- Implemented signed OAuth state and CSRF token validation.
- Added HttpOnly access/refresh cookies, secure-cookie configuration, SameSite support, Helmet, CORS, and rate limiting.
- Updated the README and implementation plan for Passport/Google authentication.

## Verification

- `npm ci` completed with 349 packages and no vulnerabilities.
- Backend TypeScript typecheck passed.
- Prisma authentication client generated successfully.
- Backend security unit tests passed: 4/4.
- `npm run env:check` reported:
  - Application configuration: VALID
  - Database configuration: VALID
  - Google OAuth configuration: VALID
  - JWT configuration: MISSING
  - Judge0: OPTIONAL
  - AI: DISABLED
  - Email: DISABLED
  - Voice: DISABLED
  - OneCompiler: DISABLED

## Known issues

- `JWT_ACCESS_SECRET` and `CSRF_SECRET` are blank and must be set with independent high-entropy values.
- Google OAuth credentials are configured for local callback use.
- PostgreSQL migration has not been applied because the database service is not confirmed running.
- Live OAuth, refresh reuse, logout, and database integration tests remain pending.

## Current blockers

- JWT and CSRF secrets are needed for secure production session operation.
- PostgreSQL must be running to apply the migration and execute database integration tests.
- Google callback is provider-credential-dependent live testing.

## Next actions

1. Set stable `JWT_ACCESS_SECRET` and `CSRF_SECRET` values.
2. Start PostgreSQL and apply `202612140001_init_auth`.
3. Add database-backed authentication integration tests.
4. Continue independent backend foundation and module implementation.

## Resume instructions

Read this log and `IMPLEMENTATION_PLAN.md`. The authentication foundation is complete; continue with database verification and integration tests before extending domain modules.

---

## 2026-12-14 — Judge0 replaced by OneCompiler

- Removed Judge0 variables, scripts, Docker profile, and environment validation.
- Added `EXECUTION_PROVIDER=onecompiler` and OneCompiler configuration variables.
- Implemented official identifier support for `c`, `cpp`, `java`, `python`, and `javascript`.
- Implemented the `/v1/run` provider adapter using `X-API-Key`, files array, and string/array stdin.
- Added official `/api/v1/languages` verification support.
- Added separate provider success and program verdict handling.
- Added batch hidden-test evaluation and server-side expected-output comparison.
- Added normalized Accepted, Wrong Answer, Compilation Error, Runtime Error, Time Limit Exceeded, Provider Error, and Internal Error verdicts.
- Added request limits, source/stdin/test-case validation, execution-specific rate limiting, and provider error mapping.
- Added unit tests and a live-test gate for one small Python execution.
- Removed the real API key from `.env.example`; the live test requires a key in `.env` or process environment.

## Verification status

- OneCompiler unit tests are included and pending execution.
- Live integration is intentionally opt-in through `ONECOMPILER_LIVE_TEST=true`.
- No live batch or paid billing operation is enabled.

## Known issues

- OneCompiler API key and available credit balance were not available for a live execution in the local `.env` during this batch.
- Live testing must be run with `npm run onecompiler:live` only after verifying free credits in the OneCompiler API Console.

---

## 2026-12-14 — Final platform handoff audit

- Audited configured Neon, Google, JWT, OneCompiler, Gemini, Sentry, email, Groq, local storage, analytics and ML variables.
- Added Gemini to typed provider validation and implemented a modular Gemini REST adapter.
- Added provider-verified Gemini model discovery; available generateContent models include `gemini-2.5-flash`.
- Added backend Sentry initialization and frontend Sentry SDK integration scaffold.
- Added candidate-safe question listing/detail APIs from the existing 160-question JSON bank.
- Added React/Vite candidate dashboard, question browser, Monaco workspace, interview mode screen, and report empty state.
- Confirmed Neon connectivity and existing database tables; applied the additive auth migration successfully.
- Preserved existing Neon `User` and core interview/question tables; did not reset or drop data.
- Existing migration history is incomplete in the workspace, so additional core schema migrations are pending careful reconciliation.

## Verification

- Backend and frontend TypeScript typechecks pass.
- 8 unit/security/provider tests pass; 1 live integration test is skipped.
- Neon migration `202612140001_init_auth` applied successfully.
- Gemini model discovery returned HTTP 200.
- OneCompiler language verification returned HTTP 200.
- No live OneCompiler code execution or paid/API top-up operation was performed.

## Known issues

- Additional core modules are not yet persisted through the workspace migration history.
- Frontend authentication UI, interview lifecycle, rating/mastery, reports, and advanced modules remain incomplete.
- Existing Neon core schema differs from the workspace Prisma schema and needs reconciliation before applying further migrations.
- Live Gemini and OneCompiler operations should use small test quotas and no large batches.

## Next actions

1. Reconcile the workspace Prisma schema with the read-only Neon database pull.
2. Implement database-backed interview, submission, rating, mastery and selection services.
3. Implement remaining frontend interview/report workflows and API state.
4. Add remaining provider adapters and module tests.

---

## 2026-12-14 — Final verification batch

- Enabled existing local OneCompiler runtime configuration in `.env`; credentials were not printed or modified.
- `npm run env:check` passed with:
  - Application: VALID
  - Database: VALID
  - Google OAuth: VALID
  - JWT: VALID
  - OneCompiler: VALID
  - AI: VALID
  - Email: DISABLED
  - Voice: VALID
- `npm run build` passed for backend and frontend.
- Backend tests pass: 8; live OneCompiler test remains skipped.
- Neon migration deploy applied `202612140001_init_auth` successfully.
- Gemini model discovery and OneCompiler language verification both returned HTTP 200.

---

## 2026-12-14 — Question import deferred; interview implementation started

- The new Neon project migrations `202612140001_init_auth` and `202612140002_interview_workflow` were applied successfully.
- The question-bank import was cancelled before completion and is paused so it cannot block core implementation.
- Existing question JSON remains preserved under `question/`.
- Migration state is confirmed against the new database.
- Next batch: implement database-backed interview creation, lifecycle, sequencing, pause/resume/complete/abandon, history, and ownership.

---

## 2026-12-14 — Core interview and submission implementation

- Applied migration `202612140003_execution_languages` to add C, C++, and Java submission languages.
- Implemented database-backed interview creation and lifecycle routes:
  - create, history, detail, start, pause, resume, complete, abandon
- Added Adaptive, Company, and Stress selection configuration and question sequencing.
- Added active-interview conflict protection and ownership checks.
- Implemented submission persistence with idempotency and server-side ownership verification.
- Added OneCompiler RUN and SUBMIT execution paths with hidden-test result aggregation.
- Added three interview policy unit tests.
- Deferred question-bank import to avoid blocking core implementation.

## Verification

- Backend and frontend workspace typechecks pass.
- Migration deploy for C/C++/Java language support passed.
- Interview and submission routes compile under strict TypeScript.

---

## 2026-12-14 — Core implementation batch completed

- New Neon project migration state is up to date: 3 migrations found and applied.
- Added database-backed interview lifecycle creation, start, pause, resume, complete, abandon, history, and ownership.
- Added Adaptive, Company, and Stress selection configuration.
- Added submission persistence and idempotency through `CodeSubmission`.
- Added C, C++, Java, Python, and JavaScript language persistence support.
- Added versioned deterministic rating and topic/subtopic/pattern mastery updates.
- Connected dashboard to authenticated profile/interview history when available.
- Added real Google sign-in link and real interview/report React workflows.
- Question-bank database import remains deferred.

## Verification

- `npm run env:check`: all configured providers valid; email disabled.
- `npm run typecheck`: backend and frontend pass.
- `npm test`: 11 backend tests pass, 1 live OneCompiler test skipped, frontend has no test files and passes with no tests.
- `npm run build`: backend and frontend builds pass.
- Prisma migration status: database schema up to date.

---

## 2026-12-14 — Google OAuth access diagnosis

- Verified `npm run env:check` reports Google OAuth configuration as VALID.
- Verified `GET /api/v1/auth/google` returns HTTP 302 to Google Accounts.
- Found duplicate/stale Vite servers on ports 5173 and 5174.
- Stopped stale frontend processes and restarted the current frontend on port 5173.
- Found the current frontend Google control was a button without an OAuth `href` and has been replaced with a real link to `/api/v1/auth/google`.
- Replaced the dashboard's nonexistent `/api/v1/user` call with `/api/v1/auth/me` and persisted `/api/v1/interviews` history calls.
- Frontend and backend typechecks pass after the fix.

## Current OAuth browser check

- Google route: reachable.
- Callback: `http://localhost:4000/api/v1/auth/google/callback`.
- Register this exact callback URI as an authorized redirect in the Google OAuth credential if Google reports redirect URI mismatch.

## 2026-12-14 — Google OAuth Neon transaction fix

- A callback failed with `Unable to start a transaction in the given time` during Google user synchronization.
- The failure came from an unnecessary Prisma interactive `$transaction` around user/identity synchronization.
- Replaced synchronization with sequential, idempotent Neon operations.
- Existing Google identities are updated by provider + stable `sub`.
- Existing users are recovered by `authSubject` if identity synchronization is retried.
- Backend and frontend typechecks pass after the fix.
- `/health` returns HTTP 200 and `/api/v1/auth/google` returns HTTP 302 to Google Accounts.

---

## 2026-12-14 — Submission troubleshooting batch

- Confirmed active question API returns 20 active records and backend health is HTTP 200.
- The browser was signed out; protected interview/submission requests return 401 until Google OAuth completes.
- Added OAuth `/auth/callback` handling in the React router.
- Hardened submit operations to require an ACTIVE, unexpired interview.
- Disabled the frontend Submit button until an interview is started.
- Improved OneCompiler hidden-test stdin and expected-output normalization.

---

## 2026-12-14 — Reverse Linked List execution test

- Fixed frontend API header merging so POST requests preserve `Content-Type: application/json` alongside CSRF headers.
- Signed in through Google and confirmed the dashboard returns an authenticated CANDIDATE profile.
- Browser-tested `/api/v1/execution/run` with Python and confirmed request parsing/authentication succeed.
- OneCompiler returned `E003: invalid access_token` (HTTP 502), so the execution provider currently cannot run code with the configured key.
- No further live OneCompiler calls should be made until `ONECOMPILER_API_KEY` is verified and updated in `.env`.

---

## 2026-12-14 — OnlineCompiler provider cleanup

- Retired the legacy OneCompiler and Judge0 provider modules, scripts, tests, and duplicate environment schema.
- Kept `environment.ts` as the active environment schema and standardized execution on `EXECUTION_PROVIDER=onlinecompiler` with `ONLINECOMPILER_*` settings.
- Consolidated OnlineCompiler result and verdict types; unit tests cover success, wrong answer, compilation/runtime errors, timeout, invalid key, and outage.
- Changed Prisma UUID IDs to `uuid()` defaults so Prisma Client can generate fixture IDs without callers supplying them.
- Renamed the opt-in live test command to `onlinecompiler:live`.
- Live verification is restricted to one tiny Python 3.14 run. C, C++, Java, and JavaScript remain unverified.
- `npm run env:check`, `npm run typecheck`, `npm test`, and `npm run build` all pass; tests report 20 backend and 3 frontend passes, with the opt-in live case excluded from the standard suite.
- `npm run onlinecompiler:live` passed one Python 3.14 execution.
- Read-only Prisma migration status found five migration files and two unapplied migrations: `20261214000000_init` and `20261214010000_question_source_fields`. No migrations were applied during this verification.

---

## 2026-12-14 — P0 security fixes and verification

- Commit `752053d`: Protected hidden tests from candidate-facing APIs, validated submission lifecycle (interview status, expiry, ownership) before execution, added concurrency guard via `@@unique([interviewQuestionId, idempotencyKey])` on `CodeSubmission` and `@unique` on `UserRatingHistory.interviewQuestionId`.
- Added 6 route-level integration tests in `backend/test/submission.routes.test.ts`:
  1. RUN rejected for expired interviews (HTTP 400)
  2. SUBMIT rejected for completed interviews (HTTP 400)
  3. Hidden test data never in candidate responses
  4. Provider failure changes RUNNING to FAILED (status code forwarded)
  5. Concurrent duplicate submissions prevented
  6. Execution provider disabled returns HTTP 503

## Verification

- Backend TypeScript typecheck (`npx tsc --noEmit`): **PASS**
- Backend tests (`npx vitest run`): **27 passed, 1 skipped** (schema.db.test requires TEST_DATABASE_URL — expected)
- Frontend TypeScript typecheck (`npx tsc --noEmit`): **PASS**
- Frontend tests (`npx vitest run`): **3 passed**
- Backend production build (`npm run build`): **PASS**
- Frontend production build (`npm run build`): **PASS** (381 modules, 283.81 kB JS → 89.25 kB gzipped)
- No migrations applied. No database modified. No secrets committed.


---

## 2026-12-14 — Phase 1 security and judging implementation (verification pending)

Work is isolated on branch `phase-1-secure-question-judging`. No database migration or database write was performed.

### Implemented in this branch
- Candidate question list/detail serialization now treats a test as visible only when `isHidden === false`; missing visibility metadata defaults to hidden. Expected outputs are not returned by the question API.
- Interview detail uses an explicit candidate question/submission projection. Reference solutions, interviewer notes/rubrics, and stored execution diagnostics are excluded.
- Submission list and create responses use allowlisted candidate fields.
- RUN evaluates visible sample tests only and does not increment official attempts, mark questions solved, or update ratings.
- SUBMIT evaluates visible and hidden cases, requires an idempotency key (body field or `Idempotency-Key` header), and only returns per-test diagnostics for visible cases. Hidden tests contribute only to aggregate counts/verdict.
- Submission persistence stores only visible stdout/stderr/compiler output.
- Function harness maps the actual question-bank contracts into Python and JavaScript calls. It supports both modern `signature.params` and the legacy linked-list `signature.parameters` format, including object-shaped linked-list test inputs.
- Expected values are serialized as canonical JSON, including sorted object keys.
- Empty, oversized, malformed and incomplete test suites cannot be reported as Accepted. Incomplete judging is not counted as an official attempt.
- Source-code byte limits use UTF-8 byte length.
- OnlineCompiler compiler IDs were checked against its official documentation: C `gcc-15`, C++ `g++-15-cpp20`, Java `openjdk-25`, Python `python-3.14`, JavaScript `nodejs-24`.
- The provider's Free plan documentation states up to 32 tests per run-tests request, 100,000 runs/month and no credit card. The backend caps a request at 32 tests to stay within that documented Free-plan request limit.

### Tests added or expanded
- Candidate question serialization tests.
- Interview detail serialization tests.
- Function wrapper and question-contract tests.
- RUN/ SUBMIT lifecycle, hidden-diagnostic and idempotency route regressions.
- OnlineCompiler request-contract, compiler-ID, empty-suite and incomplete-result tests.

### Not yet verified
- No tests, typechecks or builds have been executed against this branch in this task.
- Frontend must send an idempotency key for every SUBMIT and should offer only languages with a starter template (currently Python and JavaScript for the existing question bank).
- C, C++ and Java compiler IDs are documented, but function-based wrappers/starter templates for those languages are not implemented yet.
- Existing Neon migration state was not inspected or changed.
- GitHub Actions workflow file is included in the branch; CI execution has not yet been observed.

### Next verification
Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` from the branch. Fix any failures before merging. Do not apply migrations or deploy as part of this phase.


---

## 2026-12-14 — Phase 2 interview lifecycle implementation (verification pending)

Branch: `phase-2-interview-lifecycle`

- Corrected interview start/pause/resume/complete/abandon lifecycle transitions with ownership-scoped conditional updates.
- Timer starts when the interview starts, not when it is created.
- Pausing stores a timestamp in Interview.configuration, pauses the active question clock, and resume extends the deadline by the exact paused duration.
- Active question time is accumulated only while the interview is running, including across multiple pauses.
- Expired interviews are marked EXPIRED on interview detail reads or lifecycle transitions; pending questions are skipped and the active question is failed with time preserved.
- Starting an interview activates the first pending question. An accepted official submission marks it solved and activates the next pending question. Submissions are restricted to the active question.
- Completing an interview finalizes pending/active questions and upserts a versioned aggregate report in the same transaction.
- Added `GET /api/v1/interviews/:id/report`, ownership-scoped and available only after completion.
- Added pure report metrics for elapsed time, question outcomes, accuracy, attempts, topic breakdown and rating deltas, plus unit tests.
- No Prisma schema changes, migrations, database access, or deployments were performed.

### Verification pending
- The Phase 2 branch has not been run locally. Run `npm ci`, `npm run typecheck`, `npm test`, and `npm run build` in a clean worktree.
- Phase 1 verification is also still pending on the branch; do not merge until all checks pass.


## 2026-12-14 — Question Bank v1

- Audited the eight committed topic JSON files: 160 records total, 20 per file, eight test cases per record.
- Added a reusable Zod question-bank validator and deterministic topic namespacing for duplicate question/pattern slugs.
- Reworked import CLI to validate all source files before opening the database, run as dry-run by default, and require an explicit `--apply` flag for transactional writes.
- Corrected test-case visibility import: only explicit `isHidden: false` is public; expected values (including JSON null) are preserved.
- Replaced file-backed candidate question routes with PostgreSQL-backed list, detail, and taxonomy endpoints. Candidate DTOs only serialize explicitly visible tests and exclude expected outputs, reference solutions, and interviewer-only metadata.
- Added validator and database-route regression tests.
- Verification still required: clean install, Prisma typecheck, unit tests, build, and a real local database integration test using a disposable/dev database. No Neon migration or import was run.
