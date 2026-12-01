# Football Stats

Football Stats is a web app for exploring imported football data. Sign in to see league-season totals, head-to-head results, and team profiles with Elo, goal averages, and recent results. You can also check today's fixtures in your local time and export teams and matches as CSV.

| Part | What it does |
| --- | --- |
| [`frontend/`](frontend/README.md) | React, TypeScript, Material UI, and Vite dashboard. It calls the API and offers an MSW demo mode with sample data. |
| [`backend/`](backend/README.md) | Express and TypeScript API backed by Sequelize and PostgreSQL. It handles accounts and imports leagues, teams, and fixtures from API-Football v3 through Downloads or the CLI. Imports recalculate Elo ratings. |

## Run locally

Use Node.js 22.13+ or 24 LTS. For a real-data setup, use Docker Compose or an existing PostgreSQL database:

1. In `backend/`, run `npm ci`, copy `.env.example` to `.env`, and set a strong `JWT_SECRET`. Start PostgreSQL with `docker compose up -d --wait`, or configure your own connection. Run `npm run db:migrate`, then `npm run dev` to start the API at `http://localhost:3000`.
2. In `frontend/`, copy `.env.example` to `.env.local`, run `npm ci` and `npm run dev`, then open `http://localhost:5173` and sign up. The example uses `http://localhost:3000/api/v1`. Update any existing `VITE_API_BASE_URL` override to include `/api/v1`.
3. After migrating, run `npm run db:seed` in `backend/` to populate the optional league catalog. To also bootstrap an administrator, provide `ADMIN_EMAIL` and `ADMIN_PASSWORD` securely for that run. To enable live downloads, set `API_FOOTBALL_KEY` in the backend environment and restart the API. The administrator can grant or revoke live API-Football access under **Dashboard → Manage Users**. See the [backend setup](backend/README.md) for details and supported seasons.
4. In **Dashboard → Downloads**, select a season start year, league, and data type. Every signed-in user can download saved data. Administrators and users with live access can also fetch from API-Football; the backend saves the data to PostgreSQL before returning the CSV.

When upgrading an existing installation, run `npm run db:migrate` before starting the new API. The environment-based import allowlist is no longer used; existing accounts start as regular users without live import access.

For CLI imports or scheduled refreshes, use `npm run football:sync -- 2023 39` from `backend/` (2023/24 Premier League). Season numbers are start years: a match played in spring 2026 in a 2025/26 competition belongs to season `2025`. Dashboard statistics use saved data. Team Profiles can also fetch up to 50 recent completed games for accounts with live access, falling back to saved results when live data is unavailable.

For a frontend-only preview, set `VITE_USE_MOCK_API=true` in `frontend/.env.local`, start or restart Vite, and sign in with `demo@football-stats.test` / `football-stats-demo`. This uses sample data and needs no API, PostgreSQL, or provider key. On Windows PowerShell, use `npm.cmd` if `npm.ps1` is blocked.

## Development checks

| Run from | Commands |
| --- | --- |
| `frontend/` | `npm run lint`, `npm run build`, and `npm run test:e2e` for user-flow changes (first run: `npx playwright install chromium`). Playwright uses the mock API. |
| `backend/` | `npm run typecheck`, `npm test`, and `npm run build` for build or runtime entry-point changes. Backend tests use embedded PostgreSQL and mocked provider responses. |

## Coordinate features with OpenCode

Quit and restart OpenCode from this directory. `orchestrator` is the default for new root sessions; use `opencode agent list` to see it and both specialists. Give the orchestrator a feature request, for example: “Add a team-name filter to the Teams data view. Keep pagination and cover empty results.”

The [orchestrator](.opencode/agents/orchestrator.md) defines a shared API contract and sends implementation to [`stats-frontend`](.opencode/agents/stats-frontend.md) and [`stats-backend`](.opencode/agents/stats-backend.md) in parallel when their tasks are independent. Frontend development can proceed against MSW while the backend builds the real endpoint. The orchestrator then checks that the implementations match and reports what passed, what is blocked, and what needs to happen before release. For one-sided changes it uses only the relevant specialist.

### Public orchestration examples

| Repository | Pattern worth borrowing |
| --- | --- |
| [wshobson/agents — full-stack feature workflow](https://github.com/wshobson/agents/blob/main/plugins/full-stack-orchestration/commands/full-stack-feature.md) | A central command hands requirements and architecture to backend and frontend specialists and converges on validation. This is the closest match; here we use a shorter contract handoff and parallelize implementation when possible. |
| [VoltAgent/awesome-claude-code-subagents — multi-agent coordinator](https://github.com/VoltAgent/awesome-claude-code-subagents/blob/main/categories/09-meta-orchestration/multi-agent-coordinator.md) | Its coordination guide pairs with separate frontend and backend roles. It documents when to run tasks in parallel, when to sequence them, and how to keep one writer per file. |
