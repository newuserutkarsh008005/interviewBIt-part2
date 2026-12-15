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
