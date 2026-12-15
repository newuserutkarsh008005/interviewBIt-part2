# InterviewBit API catalog

Base URL `/api/v1`. The machine-readable contract is [openapi.yaml](openapi.yaml), also served at `/api/v1/openapi.json`,
`/api/v1/openapi.yaml` and, as a readable page, `/api/v1/docs`. Edit `src/modules/system/openapi.ts` (the endpoint
tables) or `API_CATALOG.preamble.md` (this text), then run `npm run docs -w backend`.

## Conventions

- Success: `{"data": ...}`. Errors: `{"error": {"code", "message", "details?"}}` with the matching HTTP status.
- Paged lists take `page` and `limit` (max 100) and return `data: {items, page, limit, total}`.
  `GET /questions` keeps its original shape: `data: [...]` with a sibling `pagination`.
- Signed-in requests use the `access_token` cookie or `Authorization: Bearer`. Every POST, PATCH and DELETE
  needs `x-csrf-token` matching the `csrf_token` cookie from `GET /auth/csrf`, including AI routes.
- A record that belongs to someone else answers 404, the same as one that does not exist.
- The older `GET /health` (outside `/api/v1`) still works.

## Using the API without a frontend

```bash
curl http://localhost:4000/api/v1/questions?limit=2
curl http://localhost:4000/api/v1/config
# Signed-in calls need a session: sign in at /api/v1/auth/google in a browser, then reuse the cookies.
curl -c jar -b jar http://localhost:4000/api/v1/auth/csrf
curl -b jar -c jar -H "x-csrf-token: $TOKEN" -H "content-type: application/json" \
  -d '{"mode":"ADAPTIVE"}' http://localhost:4000/api/v1/interviews
```

## Status by domain

| Domain | Status | Notes |
|---|---|---|
| Authentication and users | Implemented | Google only; no password authentication. |
| Question bank | Implemented | 20 questions are active (all linked list); 140 drafts stay unpublished. |
| Practice | Implemented; migration required | Apply `20261216000000_add_practice_and_preferences` before using sessions, submissions or preferences. Missing tables answer 503 `FEATURE_UNAVAILABLE`; history-based figures fall back to interview data. |
| Interviews | Implemented | |
| Adaptive | Implemented | Deterministic `selection-v2` and `rating-v1.0`. No trained model. |
| Company preparation | **Partial: no data** | Built from a `companies` array on question records. No question has one, so lists are empty and company pages answer 404. COMPANY interviews require `companySlug`; with no matching tags they answer 422. |
| Stress | Implemented | `stress-v1.0`, timing counts only. Pauses made before this version are not recorded, so their time counts as used. |
| Rating and mastery | Implemented | |
| Analytics and reports | Implemented | Computed on request from stored rows. |
| AI assistance | Implemented; not live-verified | Gemini is the only implemented provider. Missing credentials or unsupported provider selections answer 503. |

## Not available

- Password accounts, admin question management, company frequency data, leaderboards, notifications.
- Judging in C, C++ and Java (raw runs only).
- Swagger UI (not added, to avoid a dependency); use `/api/v1/docs` or load the YAML into any OpenAPI viewer.

## Policies

- **Rating:** the first graded SUBMIT of each interview question sets its rating change; later submissions do not.
  Practice is unrated. Mastery tables update at the same moment as rating.
- **Practice and interview results** both count towards solved, accuracy, streak and weak areas. Because practice is
  unrated and repeatable, a question can be practised before it appears in an interview.
- **Selection (`selection-v2`):** unseen questions first, then weak topics and patterns (solved below 60%), then
  closest rating, then slug. STRESS aims at the lowest rating instead.
- **Rate limits** per client IP per window (default 15 minutes): 600 requests overall; 100 for sign-in, refresh and logout;
  100 for AI; 20 shared by everything that runs code (interview, practice and ad-hoc runs).
- **Reverse proxies:** set `TRUST_PROXY_HOPS` to the exact number of trusted proxy hops (commonly `1` behind one platform load balancer); leave it at `0` for direct/local traffic. Do not set Express trust proxy to `true`.
- **Streaks and daily progress** use UTC days.
- The limits above use an in-memory store: they reset on restart and are not shared between server instances. Multi-instance deployments need a shared rate-limit store.

## Endpoint inventory (79)

### System

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/health` | no | no | none | 200: API and database health | 429 503 |
| GET | `/health/database` | no | no | none | 200: Database health | 429 503 |
| GET | `/health/execution` | no | no | none | 200: Execution provider health | 429 503 |
| GET | `/languages` | no | no | none | 200: Supported languages | 429 |
| GET | `/config` | no | no | none | 200: Public platform configuration | 429 |
| GET | `/version` | no | no | none | 200: API version | 429 |
| GET | `/openapi.json` | no | no | none | 200: This specification as JSON | none |
| GET | `/openapi.yaml` | no | no | none | 200: This specification as YAML | none |
| GET | `/docs` | no | no | none | 200: Readable endpoint list | none |

### Authentication

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/auth/csrf` | no | no | none | 200: Issue a CSRF token | 429 |
| GET | `/auth/google` | no | no | none | 302: Start Google sign-in | 503 |
| GET | `/auth/google/callback` | no | no | ?state, ?code | 302: Google sign-in callback | 400 401 |
| POST | `/auth/refresh` | no | yes | none | 200: Rotate the refresh token | 401 403 429 503 |
| POST | `/auth/logout` | no | yes | none | 200: Sign out and revoke tokens | 403 429 |
| GET | `/auth/me` | yes | no | none | 200: Current user | 401 429 |
| GET | `/auth/users/me` | yes | no | none | 200: Current user (same as /auth/me) | 401 429 |
| GET | `/auth/sessions` | yes | no | none | 200: Active sign-in sessions | 401 429 |
| DELETE | `/auth/sessions/{sessionId}` | yes | yes | none | 200: Revoke one session | 401 403 404 429 |
| POST | `/auth/sessions/revoke-all` | yes | yes | none | 200: Revoke every session | 401 403 429 |
| PATCH | `/auth/users/{id}/role` | yes | yes | role | 200: Change a user's role (ADMIN) | 400 401 403 404 429 |
| GET | `/auth/users/{id}` | yes | no | none | 200: A user's profile (own, or any for ADMIN) | 401 403 404 429 |

### Users

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/users/me` | yes | no | none | 200: Profile | 401 429 |
| PATCH | `/users/me` | yes | yes | name?, avatarUrl? | 200: Update profile | 400 401 403 429 |
| GET | `/users/me/preferences` | yes | no | none | 200: Preferences | 401 429 503 |
| PATCH | `/users/me/preferences` | yes | yes | language?, theme?, editorFontSize?, defaultDurationSec?, weeklyGoal? | 200: Update preferences | 400 401 403 429 503 |
| GET | `/users/me/statistics` | yes | no | none | 200: Account statistics | 401 429 |

### Question bank

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/questions` | no | no | ?topic, ?subtopic, ?pattern, ?company, ?difficulty, ?search, ?sort, ?order, ?page, ?limit | 200: List, search, filter and sort questions | 400 429 |
| GET | `/questions/topics` | no | no | none | 200: Topic hierarchy | 429 |
| GET | `/questions/subtopics` | no | no | ?topic | 200: Subtopics | 429 |
| GET | `/questions/patterns` | no | no | ?topic | 200: Patterns | 429 |
| GET | `/questions/metadata` | no | no | none | 200: Counts and filter values | 429 |
| GET | `/questions/{slug}` | no | no | none | 200: Question details | 404 429 |
| GET | `/questions/{slug}/statistics` | yes | no | none | 200: Submission counts for a question | 401 404 429 |
| GET | `/questions/{slug}/attempts` | yes | no | ?page, ?limit | 200: Your submissions for a question | 401 429 |

### Execution

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/execution/run` | yes | yes | language, sourceCode, stdin?, questionSlug? | 200: Run code without recording it | 400 401 403 404 422 429 502 503 |
| GET | `/execution/languages` | yes | no | none | 200: Languages the provider offers | 401 429 502 503 |

### Practice

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/practice/next` | yes | no | ?topic, ?subtopic, ?pattern, ?company, ?difficulty, ?limit | 200: Recommended next question | 401 429 |
| POST | `/practice/sessions` | yes | yes | topic?, subtopic?, pattern?, company?, difficulty? | 201: Start a practice session | 400 401 403 429 503 |
| GET | `/practice/sessions` | yes | no | ?page, ?limit | 200: Practice history | 401 429 503 |
| GET | `/practice/sessions/{id}` | yes | no | none | 200: A practice session with its submissions | 401 404 429 503 |
| POST | `/practice/sessions/{id}/end` | yes | yes | none | 200: End a practice session | 401 403 404 429 503 |
| POST | `/practice/submissions` | yes | yes | questionSlug, kind, language, sourceCode, sessionId?, idempotencyKey? | 200: RUN or SUBMIT in practice | 400 401 403 404 409 422 429 502 503 |
| GET | `/practice/submissions` | yes | no | ?page, ?limit, ?questionSlug, ?sessionId, ?kind | 200: Practice submissions | 401 429 503 |
| GET | `/practice/submissions/{id}` | yes | no | none | 200: Practice submission status and details | 401 404 429 503 |
| GET | `/practice/statistics` | yes | no | none | 200: Practice statistics | 401 429 |

### Interviews

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/interviews` | yes | yes | mode, durationSec?, companySlug? | 201: Create an interview | 400 401 403 409 422 429 |
| GET | `/interviews` | yes | no | ?page, ?limit, ?mode, ?status | 200: Interview history | 400 401 429 |
| GET | `/interviews/{id}` | yes | no | none | 200: Interview details | 401 404 429 |
| GET | `/interviews/{id}/active-question` | yes | no | none | 200: The question being worked on | 401 404 429 |
| POST | `/interviews/{id}/start` | yes | yes | none | 200: Start interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/pause` | yes | yes | none | 200: Pause interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/resume` | yes | yes | none | 200: Resume interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/next` | yes | yes | none | 200: Next question | 401 403 404 409 429 |
| POST | `/interviews/{id}/complete` | yes | yes | none | 200: Complete interview | 401 403 404 409 429 |
| POST | `/interviews/{id}/abandon` | yes | yes | none | 200: Abandon interview | 401 403 404 409 429 |
| GET | `/interviews/{id}/summary` | yes | no | none | 200: Adaptive session summary | 401 404 429 |

### Reports

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/interviews/{id}/report` | yes | no | none | 200: Report of a finished interview | 401 404 409 429 |
| GET | `/interviews/{id}/stress` | yes | no | none | 200: Stress and time measures of a finished interview | 401 404 409 429 |
| GET | `/reports` | yes | no | ?page, ?limit | 200: Finished interviews and their reports | 401 429 |
| GET | `/reports/{interviewId}` | yes | no | none | 200: Report detail | 401 404 409 429 |

### Submissions

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/submissions` | yes | yes | interviewQuestionId, kind, language, sourceCode, idempotencyKey? | 200: RUN or SUBMIT in an interview | 400 401 403 404 409 422 429 502 503 |
| GET | `/submissions` | yes | no | ?page, ?limit, ?interviewId, ?interviewQuestionId, ?kind | 200: Your interview submissions | 400 401 429 |
| GET | `/submissions/{id}` | yes | no | none | 200: Submission status and details | 401 404 429 |

### Rating and mastery

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/ratings/current` | yes | no | none | 200: Current rating | 401 429 |
| GET | `/ratings/history` | yes | no | ?page, ?limit | 200: Rating changes, newest first | 401 429 |
| GET | `/mastery` | yes | no | ?level | 200: Mastery by topic, subtopic or pattern | 401 429 |
| GET | `/mastery/insights` | yes | no | none | 200: Strengths, weaknesses and revision areas | 401 429 |

### Analytics

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/analytics/dashboard` | yes | no | none | 200: Dashboard summary | 401 429 |
| GET | `/analytics/topics` | yes | no | none | 200: Performance by topic, subtopic and pattern | 401 429 |
| GET | `/analytics/difficulty` | yes | no | none | 200: Difficulty distribution | 401 429 |
| GET | `/analytics/progress` | yes | no | ?days | 200: Activity and rating by day | 401 429 |

### Adaptive

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/recommendations` | yes | no | none | 200: Recommended questions and focus areas | 401 429 |

### Company preparation

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| GET | `/companies` | no | no | none | 200: Companies with stored questions | 429 |
| GET | `/companies/{slug}` | no | no | none | 200: Company details and topic distribution | 404 429 |
| GET | `/companies/{slug}/questions` | no | no | ?page, ?limit | 200: Company question collection | 404 429 |
| GET | `/companies/{slug}/readiness` | yes | no | none | 200: Readiness, overall and by topic | 401 404 429 |
| GET | `/companies/{slug}/history` | yes | no | none | 200: Past company interviews | 401 429 |

### AI assistance

| Method | Path (under `/api/v1`) | Sign-in | CSRF | Input | Success | Errors |
|---|---|---|---|---|---|---|
| POST | `/ai/explain` | yes | yes | kind, context?, question? | 200: Explain an error or concept | 400 401 403 429 502 503 |
| POST | `/ai/review` | yes | yes | language, sourceCode, statement? | 200: Review code | 400 401 403 429 502 503 |
