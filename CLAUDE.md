# CLAUDE.md

Guidance for Claude Code working in this repository. Read [README.md](README.md) first for what the app does and why.

## Project in one paragraph

Self-hosted training planner for one to two users. Python FastAPI backend, PostgreSQL, a vanilla JavaScript frontend without a build step, an MCP server and a background worker, all in Docker Compose on a home NAS (OpenMediaVault, Intel N100, 16 GB RAM) reached over Tailscale. An AI (Claude or a self-hosted model, behind one provider interface) plans training through a fixed set of tools; the app stores data, computes metrics and validates everything the AI returns. A manual mode with no AI at all is planned for a later phase; keep the design ready for it.

## Status

- Design approved by the owner on 2026-12-12. `frontend/` is built from the approved prototype and talks to the real backend; there is no sample-data mode.
- Backend: settings, all tables, migrations, auth, health, Docker. All GET endpoints and all writes exist and the frontend uses them: session logging, gyms (add, remove, equipment), profile (`PUT /api/profile` goal text, availability: training days, each with an optional upper limit in minutes (0 = the coach picks the length, the default), `POST /api/profile/focus-notes`), own activities with confirm-first proposals, endurance and stretching done by hand (`POST/DELETE /api/workouts/{id}/done`), FIT upload (`POST /api/activities/upload`, raw body; `services/fit_upload.py`), changing a session before it starts (`PUT /api/sessions/{id}/plan` exercises, sets, reps, seconds, weights; `PUT /api/workouts/{id}/plan` steps; refused once sets are logged or it is done; the user's weights skip the AI safety cap; never sets `changed_at`), start over (`POST /api/auth/clear-data` with the password, `app.cli clear-data`).
- A new user starts empty; there is no demo data in the app. Tests fill a user with the realistic week in `backend/tests/fixtures/` (`training_week.py`, `pin_today` makes "today" its Saturday). `profile.setupDone` is true once there is a goal text and one training day; until then Today and Plan point to the Setup screen and say what is missing (`setupMissing`: `goal`, `days`). A plan can exist without setup (made in the coach chat): an empty week before it says when the plan starts (`planStarts`, the first planned day after that week) instead of asking for setup.
- AI features, all in `services/coach_ai.py` and `services/planning.py`: weekly planning (`POST /api/plan/generate` starts a background job, `GET /api/plan/job` reports it; the `propose_week_plan` tool is checked by `planning.check_plan` against the library, the gym's missing equipment, the user's days and any time limits, the weight caps and the training rules in `planning.week_rules` (at most 2 hard days a week counting hard own activities, never back to back; a session with zone 4-5 work at most 75 min with at most 30 min in zone 5; titles match the steps; at least half as many hamstring as quad sets; no day over 240 min) and the wishes the coach read from the user's words, sent as `limits` and checked in `planning.limit_problems` (dated `day_rules` nothing / stretch / easy, `rest_days_per_week`, `ramp_up`: at most one hard session and nothing over 90 min; weekly planning refuses a plan without `limits`), then saved; the goal text goes to the AI whole (up to 2000 characters) with `goal_written` (`profiles.statement_at`), so "today" or "the first week" in it can be dated; the exercise library goes to the model grouped by main muscle as ids only, to keep the request small; rejected plans go back to the model with every problem listed, nothing half-made is saved), check-ins on any session kind (`POST /api/checkins`, undo `DELETE /api/checkins/today`), coach chat (`POST /api/coach/messages`, history `GET /api/coach/messages`; profile, own-activity and plan changes are pending proposals the user applies with `POST /api/coach/proposal/confirm`), the connection test, `GET/PUT /api/ai/settings` (never a key; the per-user model wins over `AI_MODEL` on every path), Me › What the coach sees lists every call with the model that answered, tokens and a cost estimate (`services/ai_usage.py`, prices per model there) and, after a finished gym session, next weights plus the coach note (best effort, 25 s timeout; manual mode and AI errors never fail the finish). The worker also plans: `planning.auto_plan` for this week when it has no plan, for next week from Sunday 16:00, at most one try every 6 hours.
- A plan is "stale" when `profiles.changed_at` (set by `profile.touch` on every change of goal, days, notes, gyms or own activities) is newer than the week's plan. Saving a plan must not set `changed_at`.
- An exercise without logged sets is planned without a weight (`first: true`): the user finds it on the day and the log becomes the baseline. Safety cap on weights the AI sets, in `coach_ai.py`: a rise over 10 % is refused (up to 2.5 kg always passes, never more than 10 kg), a drop over 50 % is refused.
- Garmin import exists (official Personal API, read only): `integrations/garmin_api.py` (stdlib HTTP), `integrations/fit.py` (own FIT decoder, never decodes GPS), `integrations/workout_metrics.py` (summaries), `services/garmin_sync.py` (import; a recording marks the matching planned session done and replaces a by-hand entry), `jobs/worker.py` (the `worker` container, every `GARMIN_SYNC_MINUTES`); key via `PUT/DELETE /api/integrations/garmin`, `POST /api/integrations/garmin/sync`. Workout push to devices is postponed by the owner.
- Never tested against a live provider or live Garmin yet: tests use scripted fakes. Say so when asked whether it works.
- MCP server ("plan with me"): `mcp/server.py`, served by the api container at `/mcp` (Caddy proxies it; no extra container) on the official `mcp` SDK, stateless, JSON answers, POST only. It offers exactly the coach chat's tools through the same handlers (`coach_ai.chat_tools`), so a change is a pending proposal until the AI app calls again with `confirm=true` or the user taps Apply in the Coach screen. Access is a per-user key (`services/mcp_tokens.py`, `GET/POST/DELETE /api/mcp/keys`, Settings › Connections): shown once, stored as a hash, sent as `Authorization: Bearer`. Manual mode shares nothing. Every tool call is an `AiCall` row with provider `mcp`. A tool added to the coach chat must be added to `TOOL_NAMES` there (a test compares both).
- Body weight is optional (`services/body_weight.py`, `GET/POST /api/body-weight`, `PUT/DELETE /api/body-weight/{id}`): `metrics` rows with metric `body_weight`, one per day, `source` `manual` (an import such as Garmin can add its own source later; not built). Progress shows it (`js/components/body-weight.js`). On pull-ups, dips and push-ups (`BODYWEIGHT_SHARE`) the logged weight is what is added on top; volume and the estimated max count body weight × share + added, and only when a body weight exists (no e1rm for them without one). The AI context gets the latest weight only (`body_weight` in `ai/context.py`), never the history.
- Not started: weekly review, manual-mode plan builder, AI-written exercise texts and poses for exercises without a drawing. A new GET endpoint gets a response-shape file in `backend/tests/contract/`.
- `prototype/` is the git-ignored design prototype: never commit it. Design changes now go into `frontend/` directly.

## Folder map

- `frontend/` static files served by Caddy. `index.html` is the shell; screens are `pages/<name>.html` + `js/pages/<name>.js` + `css/pages/<name>.css`.
- `backend/app/` FastAPI app: `api/` routers, `services/` logic, `models/` tables, `schemas/` Pydantic, `ai/` provider-neutral planner, tools, prompts and `providers/` (Anthropic, OpenAI-compatible), `integrations/` Garmin, Withings, FIT, `mcp/` MCP server, `jobs/` worker.
- `docs/` architecture, planning rules, decision records.
- `data/seed/` `exercises.json` is the exercise library (443 exercises: Everkinetic with drawings, plus stretches and staples from free-exercise-db), built by `scripts/build_exercise_library.py` and loaded into the `exercises` table at every start (`services/library.py`, repeatable, keeps text written later).
- `scripts/` maintenance scripts run by hand (library build).

The full tree is in the README. Keep it accurate when you add or move folders.

## Frontend rules

- Plain JavaScript ES modules. No framework, bundler, TypeScript or npm runtime dependencies without asking first.
- Keep HTML, CSS and JS in separate files. No inline `<script>`, no `style=""`, no `onclick=""`. Bind events in the page module.
- `index.html` contains only the shell (header, navigation, `<main id="view">`). Never put a screen's markup in it.
- A new screen means three files with the same name: `pages/x.html`, `js/pages/x.js` (exports `init(root, params)`), `css/pages/x.css`, plus one route entry in `js/router.js`.
- Only `js/api.js` calls `fetch` against the backend.
- Design tokens live in `css/tokens.css` as custom properties. Use them; no hard-coded colours or spacing in page styles.
- Themes carry bird names in the UI (file key in parentheses): default Lilac-breasted roller (`iris`; `index.html` starts with `data-theme="iris"` so nothing flashes), Green woodpecker (`calm-green`, the base values in `tokens.css`), Kingfisher (`tide`), Flamingo (`peony`), Magpie (`mono`); the list is `THEMES` in `js/state.js`. Settings shows each theme as a small bird drawn in its palette (inline SVG, colours from the `--preview-*` tokens). Extra themes are `css/themes/<name>.css` files that only override tokens under `:root[data-theme="<name>"]`. A page must look right in every theme. Fonts are bundled in `assets/fonts/`; no font CDNs. A new theme or font file also goes into `SHELL` in `service-worker.js` (bump `CACHE`). Phone bars take the page background: `THEME_COLOUR` in `js/state.js` sets the meta theme-color and a `theme` cookie, and Caddy answers `/manifest.webmanifest` with `manifests/<theme>.webmanifest` (Android colours an installed app's navigation bar from the manifest only). A new theme needs its manifest file and its name in the Caddyfile pattern.
- Mobile first: the gym and check-in screens are used one-handed on a phone. Large tap targets, works on a 375 px wide screen. The phone layout is approved; the desktop layout gets its own pass later.
- A week item from `/plan/week` carries `detail` (`session`, `workout` or `done`) when it has a screen to open; the Plan links by that, never by a fixed list of ids. A finished gym session always opens its summary (`done`). A `session` item opens `#/preview/<id>` first (look and change, nothing starts); only its Start button opens `#/session/<id>`, and a started or finished session skips the preview. Never link Plan or Today straight to `#/session/`.
- A long AI job (weekly planning) runs in the background: start it with `components/plan-job.js` (`startPlan`), show that it runs, and poll with `waitForPlan`. Never keep a request open for it.
- The Coach screen keeps the focus in the message box when Send or a card button is tapped (`keepFocus`): the bar moves when the box loses focus, and the tap would miss.
- A button whose feature is not built says so in plain words ("… is not built yet") or hands a prepared message to the coach (`#/coach/ask/<text>`). Never a toast that pretends something happened.
- The router has one screen per route (no design variants). Screens hidden from the tab bar during a workout: `session`, `workout`, `done` (no tab highlighted).
- Approved screen decisions, keep them unless the owner changes them:
  - Today is one fixed phone screen without scrolling (the page itself never scrolls or bounces); when the session card is too full, `fitCard` in `js/pages/today.js` shortens its text step by step (`.fit-1` … `.fit-5`) so the button always stays whole. Check-in chips can be tapped again to undo.
  - Me is a short menu of sub-screens; the settings gear is at the top right of Me.
  - Gym session: header pinned at the top (back, name, Stop / time and sets / Finish strip with a thin progress line); exercises are collapsed cards with a small muscle map; an open card ends in two links, "How it's done" and "Swap exercise". There is no separate one-set-at-a-time screen.
  - Leaving a running session keeps it running: Resume strip above the tab bar on phones, a Resume pill in the Coach header (the strip would cover the message bubble). Stop discards it without recording.
  - Coach: one screen the height of what is visible (`--app-h` from `js/keyboard.js`): header at the top, only the conversation scrolls, the growing message box at the bottom (on the keyboard while typing). No chips or quick-action tiles above the conversation (the owner removed them on 2026-12-13). The tab bar hides only while the keyboard is really open (`html.keyboard-open`), never just because the box has the focus.
  - Progress: three small tiles (FTP, VO2max, strength score) without graphs; sets per muscle as bars with a minimum effective and maximum useful range, status colours `--range-under/good/over`; consistency calendar; past workouts.
  - Muscle maps use the soft blob template `assets/svg/muscle-map.svg` (the owner rejected an anatomical outline version). Session intensity uses the `--heat-1..4` tokens.

## Backend rules

- Python 3.13, FastAPI, SQLAlchemy 2 style (`Mapped[...]`), Pydantic v2, Alembic for every schema change.
- Routers stay thin; logic goes in `services/`.
- Every AI tool is defined once in `ai/tools.py` as plain JSON schema and used by both the in-app planner and the MCP server. Never give the MCP server a tool the planner lacks, or the other way round.
- AI output is validated against Pydantic schemas before it is saved. Reject and retry, never save unvalidated plans.
- Every AI call is recorded (provider, model, purpose, user, tokens, outcome) for cost tracking.

## AI rules

- Nothing outside `ai/` may import a provider SDK. The rest of the app calls `ai/planner.py`, which talks to `providers/base.py`.
- Providers: `anthropic.py` (Anthropic Python SDK, default model `claude-sonnet-5-5`, requests are streamed, adaptive thinking and effort only on the models that take them, server-side fallback only on the models in `FALLBACK_MODELS`) and `openai_compatible.py` (any self-hosted server with an OpenAI-compatible API). Check the current SDK docs before writing provider code; do not rely on memory.
- Prompt caching lives only in the Anthropic adapter: the planner passes a `SystemPrompt` (fixed instructions, then the user's JSON context); the adapter puts a cache breakpoint after each part and on the last turn. Keep the instructions and tool list byte-stable (no dates or times in prompt files; the date goes in the context). Other adapters see the joined string.
- Provider, model and base URL are per-user settings with defaults from `.env`. Keep prompts and tools provider-neutral; put provider quirks in the adapter.
- Self-hosted models are weaker at tool use: validate harder, keep tool schemas small, and fall back to a clear error instead of saving a half-made plan.
- Manual mode is a later phase, not MVP. It will mean no AI call of any kind and needs its own plan builder and editor. Build MVP features so it can be added without rework: plans, sessions and targets are plain data that AI writes but does not own; AI calls go only through `ai/planner.py` behind one mode check; frontend marks AI-only elements with `data-ai` (and manual-only ones with `data-manual`) so the shell can hide them by mode.
- Switching modes never deletes data.
- All data is per user. Every query filters by the current user; there is no shared data except the exercise library.

## Domain rules

- Gym logging records weight and reps per set. No reps in reserve or other effort score per set: the owner trains hard by default. Effort for the whole session is one "How hard did it feel?" answer on the summary.
- Progression is adaptive, not rule-based. With AI on, the AI decides next weights from logged sets, trends and active focus notes. The app only enforces safety caps on extreme jumps. Do not add a fixed progression formula. In manual mode the user sets weights; the app shows last time and the trend, nothing more.
- The profile (goal, priorities, availability, focus areas) can be set three ways: the profile form, the in-app coach chat, and MCP. The chat and MCP go through the same `update_profile` tool, which first returns what the AI understood and saves only after the user confirms. In manual mode only the form exists.
- The user's own activities (classes, team sports, hikes; once or weekly) are fixed points the AI plans around, never moves or deletes. They count toward weekly load and recovery: type, duration, intensity (easy, moderate, hard) and loaded areas. Changing them goes through the same confirm-first pattern as the profile. In manual mode they are shown in the plan and nothing is moved automatically.
- Focus notes and complaints ("focus on legs", "neck hurts on the bike") stay active until the user drops them and must reach every planning call.
- Exercise visuals are two black line drawings per exercise (start and end position) that crossfade, plus one SVG muscle map lit from the muscle list. Drawings come from Everkinetic (CC BY-SA 4.0, always show the credit) or, where Everkinetic has none, from the figure template (`js/components/line-figure.js`: a 3D body in a three-quarter front view, the same angle as Everkinetic) rendered as line art from two AI-written poses. No photos, videos, GIFs, image-model output or fully animated figures. AI-written poses are validated like any other AI output.
- Gyms start with full equipment. Equipment marked missing is per gym and permanent until re-added. A swapped exercise is logged as what was actually done, not as the planned exercise.
- The AI picks the gym split from available time. Assume no injuries unless entered as a constraint.
- The app gives training suggestions, not medical advice. Keep that wording in prompts and UI.

## Secrets and privacy

- Never commit secrets. Keys and passwords come from `.env` (git-ignored); `.env.example` lists every variable with a placeholder.
- Garmin tokens live in a Docker volume, never in the repo or the database in plain text. The personal API key is the file `garmin-data/<user id>/api-key` (mode 600); no endpoint ever returns it.
- Raw Garmin data (original recordings, JSON) stays in the `garmin-data` volume. The AI gets workout summaries and the VO2max trend only; sleep, HRV and resting heart rate are never sent unless the owner decides otherwise.
- Send the AI only the data a planning call needs, as summaries. Never send name, birthday, location, GPS tracks or second-by-second heart rate and power. The "What the coach sees" screen (Me) must show exactly what goes out. A self-hosted provider or manual mode keeps all data in the user's network.

## Commands

- Frontend against the backend, one origin, no Caddy: start PostgreSQL, `cd backend && DATABASE_URL=... .venv/bin/alembic upgrade head`, `python -m app.cli create-user <name> --name <Name> --password <pw>`, optionally fill it for screenshots with the test week (`.venv/bin/python -m tests.fixtures.training_week <name>`, test-only, never in the app), then `DATABASE_URL=... SERVE_FRONTEND_DIR=../frontend .venv/bin/uvicorn app.main:app --port 8000` and open http://localhost:8000 (`SERVE_FRONTEND_DIR` is dev only; Caddy serves the frontend in production).
- Backend tests: `cd backend && .venv/bin/pytest -q` (starts its own PostgreSQL 16).
- Backend setup: `cd backend && uv venv && uv pip install -e ".[dev]"`. Tests: `.venv/bin/pytest -q` (starts its own PostgreSQL 16 from `/usr/lib/postgresql/16/bin`, or uses `DATABASE_URL` if set).
- Migrations: `DATABASE_URL=... .venv/bin/alembic upgrade head`; new one: `alembic revision --autogenerate -m "..."`, then review it.
- Create a user: `.venv/bin/python -m app.cli create-user <name> --name "Alex"`. Stack: `cp .env.example .env && docker compose up -d --build` (the api migrates, then `app.cli bootstrap` creates `APP_USER` on first start, empty). Remove a user's training data: `python -m app.cli clear-data <name>`. Accounts: `app.cli list-users`, `app.cli delete-user <name>`.
- Accounts (`services/accounts.py`): login never creates an account. Sign-up (`POST /api/auth/signup`) is open only while the app has no account; `bootstrap` creates `APP_USER` only then too. Later accounts are added by a signed-in user (Me › Accounts, `GET/POST /api/accounts`, `POST /api/accounts/{id}/delete` with the own password; the own account is not deletable there). The own account is edited in Settings › Account (`PUT /api/accounts/me`, `POST /api/accounts/me/password`; a new password signs out every other login).
- Images: the build context is the repo root (`.dockerignore` lists what goes in). `backend/Dockerfile` (api and worker) bakes in `data/seed`; `frontend/Dockerfile` is Caddy with the `Caddyfile` and `frontend/`. A NAS can build both straight from `https://github.com/fabricefrei/sport-app.git#main` (README, Running it). A new file an image needs must be added to `.dockerignore`'s allow list.
- Database address: in Docker, compose sets `POSTGRES_HOST=db` and `config.Settings.db_url` builds the address from the `POSTGRES_*` values (password from `.env`); `DATABASE_URL` is only read outside Docker. The container starts with `python -m app.cli wait-db`, which waits for the database and prints what to check if it never answers.
- Garmin check (read only, saves nothing): `docker exec <worker container> python -m app.jobs.worker --check` prints what Garmin answers for the token exchange and every import call.
- Worker, one pass by hand: `docker compose exec worker python -m app.jobs.worker --once`.
- Not set up yet: frontend smoke tests (Playwright), lint (ruff, ESLint, Prettier). Document each here when it exists.

## Working style

- Small pull requests, one feature each, with a short test plan.
- Update README.md and this file when behaviour, structure or commands change.
- Ask before adding a new dependency, service or container.
