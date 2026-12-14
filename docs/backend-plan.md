# Backend plan

How the backend is built, in the order it is built. Read with [CLAUDE.md](../CLAUDE.md) (rules) and the README (what the app does).

## The contract

The frontend already exists. **Its calls are the API contract**:

- Function list and paths: `frontend/js/api.js` (all under `/api`).
- Response shapes: `backend/tests/contract/*.json`, one file per call, first generated from the prototype's data (`index.json` maps `"GET /api/profile"` to its file). A backend response must have the same keys, nesting and value types. Text and numbers may differ.
- `backend/tests/fixtures/training_week.json` is a realistic week as one file; tests fill a user with it (`tests/fixtures/training_week.py`). There is no demo data in the app.

Display strings in the contract (`"when": "Yesterday"`, `"detail": "8.9 km · 47:12"`) are built by the backend from stored values, in `services/`, not stored as text, wherever the stored value exists. Where the value is AI-written prose (a reason, a coach note), it is stored as text.

## Stack

Python 3.13, FastAPI, SQLAlchemy 2 (`Mapped[...]`, sync engine), psycopg 3, Alembic, Pydantic v2 and pydantic-settings, uvicorn. Tests: pytest with FastAPI's TestClient against a real PostgreSQL 16 (started by a pytest fixture from the local binaries, or `DATABASE_URL` from the environment in CI). No SQLite: JSONB and dates must behave as in production.

Passwords: `hashlib.scrypt` from the standard library. Sessions: a random token in an HttpOnly, SameSite=Lax cookie (`Secure` from settings), stored hashed in `auth_sessions`. No extra auth dependency.

## Data model (first version)

Per-user tables carry `user_id` and every query filters by it. Only `exercises` is shared.

| Table | Holds |
| --- | --- |
| `users` | username, display name, password hash |
| `auth_sessions` | token hash, user, expiry |
| `user_settings` | ai_mode (`ai`/`manual`), ai_provider (`anthropic`/`openai_compatible`), ai_model, ai_base_url |
| `profiles` | statement (goal in own words), parsed items, constraints, availability (7 days: on, slot) |
| `focus_notes` | kind (focus/complaint), text, since, effect, active |
| `own_activities` | title, schedule, minutes, intensity, loads |
| `gyms`, `gym_missing_equipment` | per-user gyms, active gym, missing items |
| `exercises` | library: slug, name, muscles, primary/secondary, what, how, mistakes, easier, harder, instructions, everkinetic id, rig (AI pose data, JSONB) |
| `plan_weeks` | week start, label, split, split reason |
| `programs` | the program for several weeks: status, name, start Monday, weeks, the coach's program (goals, why, split, workouts), next target weights, review time |
| `planned_sessions` | slug, date, kind (`strength`, `mobility`, `endurance`, `other`), sport, title, minutes, gym, summary, status (`planned`, `done`, `skipped`, `moved`), content JSONB (exercise targets with reason, or workout steps), moved_from |
| `set_logs` | session, planned exercise, exercise actually done, set number, weight, reps, done_at |
| `session_results` | session, started/finished, duration, volume, feel, highlights, coach note |
| `activities` | recorded activities (Garmin, FIT, manual): kind, title, start, minutes, distance, metrics JSONB, source, matched session |
| `checkins` | date, option, result |
| `coach_messages` | role, text, payload JSONB (proposal, plan change) |
| `metrics` | metric (`ftp`, `vo2max`, `strength_score`, `e1rm:<exercise>`), value, measured_on, source |
| `integrations` | kind (garmin, withings, ai), status, detail |
| `ai_calls` | provider, model, purpose, tokens in/out (in counts cached tokens too), prompt-cache read/write tokens, outcome, error, summary of what was sent |

## Order of work (one PR each)

1. **Foundation**: package layout, settings, database, all tables above with the first Alembic migration, auth (login, logout, me), CLI to create a user, `/api/health`, Dockerfile, `docker-compose.yml` (db, api, caddy), `Caddyfile`, `.env.example`, tests.
2. **AI layer** (in parallel with 1, only `app/ai/`): provider interface, Anthropic and OpenAI-compatible adapters, tool definitions, planner loop with call recording, tests with a fake provider.
3. **Read endpoints**: every GET in the contract from the database; contract tests.
4. **Writes**: session logging (sets, swap, finish, stop, feel), gyms equipment, profile and own activities with confirm-first proposals; frontend wired to them.
5. **AI features**: check-ins, coach chat, next weights, weekly planning through the planner.
6. **MCP server** on the same tools.
7. **Worker and Garmin**: Garmin import through the Personal API is done (worker container, activities with summaries, daily VO2max, sleep, HRV, resting HR). Open: manual FIT upload, weekly jobs. Workout push postponed.
