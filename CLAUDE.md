# CLAUDE.md

Guidance for Claude Code working in this repository. Read [README.md](README.md) first for what the app does and why.

## Project in one paragraph

Self-hosted training planner for one to two users. Python FastAPI backend, PostgreSQL, a vanilla JavaScript frontend without a build step, an MCP server and a background worker, all in Docker Compose on a home NAS (OpenMediaVault, Intel N100, 16 GB RAM) reached over Tailscale. An AI (Claude or a self-hosted model, behind one provider interface) plans training through a fixed set of tools; the app stores data, computes metrics and validates everything the AI returns. A manual mode with no AI at all is planned for a later phase; keep the design ready for it.

## Status

Planning stage. Only docs exist. `prototype/` holds a clickable design prototype and is git-ignored: never commit it or move it into `frontend/` without being asked.

## Folder map

- `frontend/` static files served by Caddy. `index.html` is the shell; screens are `pages/<name>.html` + `js/pages/<name>.js` + `css/pages/<name>.css`.
- `backend/app/` FastAPI app: `api/` routers, `services/` logic, `models/` tables, `schemas/` Pydantic, `ai/` provider-neutral planner, tools, prompts and `providers/` (Anthropic, OpenAI-compatible), `integrations/` Garmin, Withings, FIT, `mcp/` MCP server, `jobs/` worker.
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
- Themes (default Calm green, plus Warm paper) are `css/themes/<name>.css` files that only override tokens under `:root[data-theme="<name>"]`. A page must look right in every theme. Fonts are bundled in `assets/fonts/`; no font CDNs.
- Mobile first: the gym and check-in screens are used one-handed on a phone. Large tap targets, works on a 375 px wide screen.

## Backend rules

- Python 3.13, FastAPI, SQLAlchemy 2 style (`Mapped[...]`), Pydantic v2, Alembic for every schema change.
- Routers stay thin; logic goes in `services/`.
- Every AI tool is defined once in `ai/tools.py` as plain JSON schema and used by both the in-app planner and the MCP server. Never give the MCP server a tool the planner lacks, or the other way round.
- AI output is validated against Pydantic schemas before it is saved. Reject and retry, never save unvalidated plans.
- Every AI call is recorded (provider, model, purpose, user, tokens, outcome) for cost tracking.

## AI rules

- Nothing outside `ai/` may import a provider SDK. The rest of the app calls `ai/planner.py`, which talks to `providers/base.py`.
- Providers: `anthropic.py` (Anthropic Python SDK, default model `claude-opus-5-5`, adaptive thinking) and `openai_compatible.py` (any self-hosted server with an OpenAI-compatible API). Check the current SDK docs before writing provider code; do not rely on memory.
- Provider, model and base URL are per-user settings with defaults from `.env`. Keep prompts and tools provider-neutral; put provider quirks in the adapter.
- Self-hosted models are weaker at tool use: validate harder, keep tool schemas small, and fall back to a clear error instead of saving a half-made plan.
- Manual mode is a later phase, not MVP. It will mean no AI call of any kind and needs its own plan builder and editor. Build MVP features so it can be added without rework: plans, sessions and targets are plain data that AI writes but does not own; AI calls go only through `ai/planner.py` behind one mode check; frontend marks AI-only elements with `data-ai` (and manual-only ones with `data-manual`) so the shell can hide them by mode.
- Switching modes never deletes data.
- All data is per user. Every query filters by the current user; there is no shared data except the exercise library.

## Domain rules

- Progression is adaptive, not rule-based. With AI on, the AI decides next weights from logged sets, trends and active focus notes. The app only enforces safety caps on extreme jumps. Do not add a fixed progression formula. In manual mode the user sets weights; the app shows last time and the trend, nothing more.
- The profile (goal, priorities, availability, focus areas) can be set three ways: the profile form, the in-app coach chat, and MCP. The chat and MCP go through the same `update_profile` tool, which first returns what the AI understood and saves only after the user confirms. In manual mode only the form exists.
- The user's own activities (classes, team sports, hikes; once or weekly) are fixed points the AI plans around, never moves or deletes. They count toward weekly load and recovery: type, duration, intensity (easy, moderate, hard) and loaded areas. Changing them goes through the same confirm-first pattern as the profile. In manual mode they are shown in the plan and nothing is moved automatically.
- Focus notes and complaints ("focus on legs", "neck hurts on the bike") stay active until the user drops them and must reach every planning call.
- Exercise visuals are two black line drawings per exercise (start and end position) that crossfade, plus one SVG muscle map lit from the muscle list. Drawings come from Everkinetic (CC BY-SA 4.0, always show the credit) or, where Everkinetic has none, from the figure template rendered as line art from two AI-written poses. No photos, videos, GIFs, image-model output or fully animated figures. AI-written poses are validated like any other AI output.
- Gyms start with full equipment. Equipment marked missing is per gym and permanent until re-added. A swapped exercise is logged as what was actually done, not as the planned exercise.
- The AI picks the gym split from available time. Assume no injuries unless entered as a constraint.
- The app gives training suggestions, not medical advice. Keep that wording in prompts and UI.

## Secrets and privacy

- Never commit secrets. Keys and passwords come from `.env` (git-ignored); `.env.example` lists every variable with a placeholder.
- Garmin tokens live in a Docker volume, never in the repo or the database in plain text.
- Send the AI only the data a planning call needs. A self-hosted provider or manual mode keeps all data in the user's network.

## Commands

Not set up yet. When the code exists, document here: start the stack, run backend tests (pytest), run frontend smoke tests (Playwright), lint (ruff, ESLint, Prettier), create a migration (Alembic).

## Working style

- Small pull requests, one feature each, with a short test plan.
- Update README.md and this file when behaviour, structure or commands change.
- Ask before adding a new dependency, service or container.
