# CLAUDE.md

Guidance for Claude Code working in this repository. Read [README.md](README.md) first for what the app does and why.

## Project in one paragraph

Self-hosted training planner for one to two users. Python FastAPI backend, PostgreSQL, a vanilla JavaScript frontend without a build step, an MCP server and a background worker, all in Docker Compose on a home NAS (OpenMediaVault, Intel N100, 16 GB RAM) reached over Tailscale. Claude plans training through a fixed set of tools; the app stores data, computes metrics and validates everything Claude returns.

## Status

Planning stage. Only docs exist. `prototype/` holds a clickable design prototype and is git-ignored: never commit it or move it into `frontend/` without being asked.

## Folder map

- `frontend/` static files served by Caddy. `index.html` is the shell; screens are `pages/<name>.html` + `js/pages/<name>.js` + `css/pages/<name>.css`.
- `backend/app/` FastAPI app: `api/` routers, `services/` logic, `models/` tables, `schemas/` Pydantic, `ai/` Claude client, tools and prompts, `integrations/` Garmin, Withings, FIT, `mcp/` MCP server, `jobs/` worker.
- `docs/` architecture, planning rules, decision records.
- `data/seed/` exercise library seed.

The full tree is in the README. Keep it accurate when you add or move folders.

## Frontend rules

- Plain JavaScript ES modules. No framework, bundler, TypeScript or npm runtime dependencies without asking first.
- Keep HTML, CSS and JS in separate files. No inline `<script>`, no `style=""`, no `onclick=""`. Bind events in the page module.
- `index.html` contains only the shell (header, navigation, `<main id="view">`). Never put a screen's markup in it.
- A new screen means three files with the same name: `pages/x.html`, `js/pages/x.js` (exports `init(root, params)`), `css/pages/x.css`, plus one route entry in `js/router.js`.
- Only `js/api.js` calls `fetch` against the backend.
- Design tokens live in `css/tokens.css` as custom properties. Use them; no hard-coded colours or spacing in page styles.
- Mobile first: the gym and check-in screens are used one-handed on a phone. Large tap targets, works on a 375 px wide screen.

## Backend rules

- Python 3.13, FastAPI, SQLAlchemy 2 style (`Mapped[...]`), Pydantic v2, Alembic for every schema change.
- Routers stay thin; logic goes in `services/`.
- Every Claude tool is defined once in `ai/tools.py` and used by both the in-app planner and the MCP server. Never give the MCP server a tool the planner lacks, or the other way round.
- Claude output is validated against Pydantic schemas before it is saved. Reject and retry, never save unvalidated plans.
- Every Claude call is recorded (purpose, user, tokens, outcome) for cost tracking.
- Claude API: Anthropic Python SDK, model `claude-opus-5-5`, adaptive thinking. Check the current SDK docs before writing API code; do not rely on memory.
- All data is per user. Every query filters by the current user; there is no shared data except the exercise library.

## Domain rules

- Progression is adaptive, not rule-based. Claude decides next weights from logged sets, trends and active focus notes. The app only enforces safety caps on extreme jumps. Do not add a fixed progression formula.
- The profile (goal, priorities, availability, focus areas) can be set three ways: the profile form, the in-app coach chat, and MCP. All three go through the same `update_profile` tool, which first returns what Claude understood and saves only after the user confirms.
- Focus notes and complaints ("focus on legs", "neck hurts on the bike") stay active until the user drops them and must reach every planning call.
- Gyms start with full equipment. Equipment marked missing is per gym and permanent until re-added. A swapped exercise is logged as what was actually done, not as the planned exercise.
- Claude picks the gym split from available time. Assume no injuries unless entered as a constraint.
- The app gives training suggestions, not medical advice. Keep that wording in prompts and UI.

## Secrets and privacy

- Never commit secrets. Keys and passwords come from `.env` (git-ignored); `.env.example` lists every variable with a placeholder.
- Garmin tokens live in a Docker volume, never in the repo or the database in plain text.
- Send Claude only the data a planning call needs.

## Commands

Not set up yet. When the code exists, document here: start the stack, run backend tests (pytest), run frontend smoke tests (Playwright), lint (ruff, ESLint, Prettier), create a migration (Alembic).

## Working style

- Small pull requests, one feature each, with a short test plan.
- Update README.md and this file when behaviour, structure or commands change.
- Ask before adding a new dependency, service or container.
