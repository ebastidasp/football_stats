# Football Stats

Football Stats is a dashboard for exploring league statistics and exporting matches or teams from imported leagues as CSV. The app follows the provider, routing, API service, and mock API patterns of the [Vite React TS starter](https://github.com/maple24/vite-react-ts-starter), using React, TypeScript, Material UI (MUI) with Emotion, React Router, TanStack Query, Zod, and MSW.

## Run locally

Use Node.js 22.13+ (or Node.js 24 LTS). From `frontend/`:

```sh
npm install
npm run dev
```

Start the server using the [backend setup instructions](../backend/README.md), then open `http://localhost:5173` and sign up. To preview sample data without the server, set `VITE_USE_MOCK_API=true` in `.env.local`, restart Vite, and log in with `demo@football-stats.test` (regular user) or `demo-admin@football-stats.test` (administrator). Both use `football-stats-demo` in mock mode only. Use `npm.cmd` in Windows PowerShell if `npm.ps1` is blocked.

| Access | Routes |
| --- | --- |
| Guest | `/` Home, `/about` About, `/login` Log in, `/signup` Sign up |
| Signed in | `/dashboard` — compare league statistics by imported season start year (latest by default), then open a league's results |
| Signed in | `/dashboard/downloads` — download one league-season CSV or export several league-seasons together as a ZIP. Fetching or refreshing from API-Football requires live access and is limited to provider-listed leagues and seasons from 2019 through the current UTC year. |
| Signed in | `/dashboard/today` — fixtures and results for today in your local time |
| Signed in | `/dashboard/leagues/:leagueId?season=YEAR` — paged played results with local kickoff, teams and logos, score, venue, and pre-match Elo ratings; optionally filtered to two teams. All columns except Score can be sorted. Select the kickoff link or click anywhere on a row to open the match. |
| Signed in | `/dashboard/matches/:matchId` — shareable fixture details with local kickoff, competition, season, round, venue, score, status, each team's pre-match Elo, total shots and corners, and a comparison of saved team statistics. Back to league results restores the previous filters, sort, and page when opened from the table, or links to the fixture's league and season when opened directly. |
| Signed in | `/dashboard/teams` — filter imported teams by `country` and open a profile with `teamId` (both optional). Profiles show saved team statistics and up to 50 recent completed games overall, with home and away views of those same games. |
| Signed in, live access to submit | `/dashboard/predictions` — choose two imported teams and look up their next scheduled fixture and any available provider estimates. |
| Administrator | `/dashboard/admin/users` — list accounts and grant or revoke live import access for regular users |

Unrecognized URLs (including `/404`) show a standalone **Page not found** screen without changing the address. The recovery link goes to Home for guests or Dashboard for signed-in users. This is a client-side fallback, not a change to server HTTP status codes.

The guest and dashboard headers stay at the top while scrolling. At 992 px and wider, the dashboard sidebar starts open, stays below the header, and scrolls independently when needed. Below 992 px, the header’s menu button opens a drawer; Escape closes it and returns focus to the menu button. Both headers offer a light/dark toggle and a **Use system theme** button. Explicit choices persist in the browser; system mode tracks the device preference.

Data tables and team history lists default to 25 rows per page, with 10, 25, 50, or 100 selectable. Team Profiles pages its overall, home, and away lists independently, without increasing the API's 50-game history cap.

League Matchups starts with the newest matches first. Select a different sortable header (or focus it and press Enter or Space) to sort ascending, or select the active header to reverse its order. Changing the sort returns you to page 1 without clearing filters or changing rows per page. The URL stores `sort` and `order`; invalid or repeated values are removed and default independently.

Type into any dropdown (including Rows per page) to filter its option labels locally and without regard to case. Typing does not change the selection or send a request. Use the arrow keys to navigate, Enter to select, or Escape or Tab to leave without selecting.

## API configuration

Application API endpoints are now under `/api/v1`; there are no unversioned aliases. Browser page URLs are unchanged.

Vite development defaults to `http://localhost:3000/api/v1`, and production builds default to same-origin `/api/v1`. `VITE_API_BASE_URL` is a full override: set it to the entire API base, including the versioned path, not just the origin. If an existing local env file, shell variable, or deployment build setting points to the old `/api` base, update that value to `/api/v1`, then restart Vite or rebuild for production. For a separate API origin, configure the backend’s `FRONTEND_ORIGIN` to match the frontend. The opt-in MSW demo uses same-origin `/api/v1` instead of the live backend override.

| Endpoint (relative to API base) | Request | Successful response |
| --- | --- | --- |
| `POST /auth/login` | `{ email, password }`; no bearer token | `200 { token }` |
| `POST /auth/signup` | `{ name, email, password, confirmPassword }` (all required strings; confirmation must match exactly); no bearer token | `201 { token }` |
| `GET /auth/me` | `Authorization: Bearer <JWT>` | `200 { id, name, email, role: "admin" \| "user", canImportFootball, message }`; invalid or expired bearer returns `401 { message }` |
| `GET /admin/users` | Admin bearer token; pagination | `{ rows, limit, offset, total }`; rows contain the profile fields from `/auth/me` without a per-row `message` |
| `POST /admin/users/:id/import-access` | Admin bearer token; strict JSON `{ enabled: boolean }` | Updated profile; `409` for an admin target |
| `GET /football/overview` | Bearer token; optional `season` | `{ sample, rows: [{ id, leagueId, season, league, country, clubs, matches, goals }] }`; `id` is the existing slug, `leagueId` is numeric |
| `GET /football/import-options` | Bearer token; no parameters | `{ canImport, leagues: [{ id, name, country }], seasons: [currentUTCYear, …, 2019] }`, with the full, unpaginated league catalog even when importing is unavailable to the caller |
| `POST /football/import` | Bearer token with live import access; strict JSON `{ leagueId, season }` using a provider-listed league and supported season | `{ leagueId, season, imported, message }`; `imported` is `false` for an already saved pair. The UI uses the download endpoint instead, and the demo does not implement this standalone import. |
| `POST /football/download` | Bearer token; JSON `{ leagueId, season, dataset, source }`, all required with no extra fields | `200` CSV attachment; `Content-Type: text/csv; charset=utf-8`; `Content-Disposition: attachment; filename="premier-league-2023-matches.csv"`; `Cache-Control: no-store` |
| `GET /football/leagues` | Bearer token; list filters | `{ rows, limit, offset, total }` for imported league-seasons only |
| `GET /football/teams` | Bearer token; list filters | `{ rows, limit, offset, total }`; team rows include Elo ratings |
| `GET /football/matches` | Bearer token; list filters; optional ISO kickoff bounds `from` (inclusive) and `to` (exclusive), `playedOnly=true`, distinct `teamA` + `teamB` (supply both or neither, either order), `sort` and `order` | `{ rows, limit, offset, total }`; rows include nullable `homeLogoUrl`, `awayLogoUrl`, and `venueName`, plus rounded pre-match `homeElo` and `awayElo` (`number` or `null`); `playedOnly=true` keeps completed games with scores |
| `GET /football/matches/:matchId` | Bearer token; positive integer provider fixture ID; no query parameters | One match row directly, with `leagueName`, `leagueCountry`, nullable `venueCity`, nullable `homeShots`, `awayShots`, `homeCorners`, `awayCorners`, and `homeStatistics` and `awayStatistics` arrays of `{ type: string, value: JSON }`. Missing arrays from older servers are treated as empty. Reads saved data only; `400` for invalid requests, `401` for invalid or expired authentication, `404` if the fixture isn't saved. |
| `POST /football/matches/:matchId/statistics` | Bearer token with current live-import grant (including admins); positive provider fixture ID; no body or query | `{ match, outcome }` with the same full match object as GET. `complete` applies only to the four legacy shots and corners counts, including zero; `unavailable` means one or more of those counts are still missing. Neither outcome guarantees coverage of other metrics. |
| `GET /football/teams/:teamId/profile` | Bearer token; positive integer `teamId` of an existing team; no query parameters | `{ team, played, avgGoalsFor, avgGoalsAgainst, recent, home, away, historySource }`; `team` is a team row, averages are nullable, and `historySource` is `"provider"` or `"saved"` |
| `GET /football/predictions` | Bearer token with current live import access (including admins); exactly `teamA` and `teamB`, both distinct positive integer IDs of imported teams, in either order | `{ fixture, prediction }`; either can be `null`, and no fixture means both are `null`. |

Team profiles show their history source separately from the summary. The backend attempts one API-Football query for accounts with live access when the provider key is configured. If live access is unavailable or the request fails, history comes from saved data; a successful empty live result remains `"provider"`. The team row (including Elo), games played, and goal averages are always based on saved data; the count and averages use all saved completed games with scores across imported competitions and seasons, not just the recent list.

Predictions loads the imported team choices from paginated `/football/teams`. Type a team name or country into **First team** or **Second team** to filter that dropdown locally. The team already selected in the other dropdown is disabled. Choose two different teams and press **Get prediction**. Searching, selecting teams, focusing the page, or reconnecting never triggers a provider lookup, and failed lookups are not retried automatically. Changing either team clears the result, and leaving the page or ending the session discards it. The API rechecks the live import grant on every submission.

Predictions apply only to the next scheduled fixture between the selected teams, not a hypothetical match. The fixture includes `id`, `leagueId`, `leagueName`, `season`, a UTC ISO `kickoffAt` displayed in local time, and `homeTeam` and `awayTeam` with `id`, `name`, and nullable `logoUrl`. If there is a fixture but no provider prediction, the page still shows the fixture. `homePercent`, `drawPercent`, and `awayPercent` can be `null` or finite values from 0 to 100; zero is shown, and values are not normalized to sum to 100. The nullable `winner` (`id`, `name`, nullable `comment`) and nullable `advice` are optional information from API-Football, not guarantees.

Prediction errors include `400` for invalid input, `401` for invalid or expired auth (the frontend signs out), `403` for a missing or revoked grant, `404` for a missing imported team, `502` for an upstream failure, and `503` for a disabled or busy provider. Deploy the backend endpoint before using the flow with real data. In mock mode, sign in as the demo admin (or grant the regular demo account live access): Arsenal–Chelsea has illustrative estimates, Chelsea–Liverpool has a fixture without coverage, and Arsenal–Barcelona has no upcoming fixture.

Match Elo values are the ratings before kickoff, not the current ratings shown on team profiles. An uncalculated or ineligible rating is `null`. The match views display a dash for missing ratings or stats and preserve a recorded zero. Match kickoffs arrive as UTC ISO timestamps and are rendered in the browser's local time.

Match listing accepts `sort=kickoffAt|homeTeam|awayTeam|venueName|homeElo|awayElo` and `order=asc|desc`. The defaults are independently `kickoffAt` and `desc`. Invalid, empty, or repeated `sort` or `order` parameters return `400` (Score is not supported); invalid or expired authentication still returns `401`. The API sorts all filtered matches before applying `limit` and `offset`: kickoff order is chronological by UTC instant, names are case-insensitive, and Elo is numeric. Blank or unknown venues and missing ratings sort last in either direction. Ties are broken by newest kickoff, then highest fixture ID. For example: `/api/v1/football/matches?leagueId=366&season=2026&playedOnly=true&sort=homeElo&order=asc&limit=25&offset=0`. The real API must support this contract before enabling sorting with live data; the demo implements it in MSW.

Match Details always reads the saved fixture first. The comparison pairs exact provider labels by occurrence, displays a saved `null` as **Unavailable**, and displays an absent entry as **Not saved**. Identical shots and corners already shown in both summaries are not repeated. After a successful GET, **Import missing statistics** is available for `FT`, `AET`, or `PEN` fixtures when either side has no saved statistics or any legacy shot or corner count is missing, provided the signed-in profile has `canImportFootball`. Provider coverage varies by fixture. The backend rechecks access and owns the provider key; the browser never calls the provider directly. Saved details stay visible during the import and if it fails. The returned match, with counts and team statistics, updates the display and detail cache. Opening or reopening a fixture never sends a POST, and there are no automatic retries. Leaving the fixture cancels the browser request, but cannot undo work the server already accepted.

The statistics endpoint returns `400` for an invalid ID or unexpected body or query, `401` for invalid or expired authentication (the frontend signs out), `403` if live access was not granted or was revoked, `404` for a missing saved fixture, `409` for an ineligible fixture, `502` for an upstream or malformed response, and `503` when the service is unavailable or busy. Deploy the backend endpoint before enabling this frontend flow in production.

**Deploy the API first.** The frontend requires all four paginated endpoints to return `total`, the exact nonnegative count before pagination using the same filters as `rows`. A request past the end returns `rows: []` and the unchanged count; `total` is zero only when no records match. `limit` is an integer from 1 to 100 (default 25) and `offset` is an integer from 0 to 100,000 (default 0). The frontend does not offer pages whose starting offset exceeds that bound.

`recent` includes up to 50 completed games with scores, newest first. `home` and `away` partition that same list without changing its order; either can contain all 50. Kickoffs are returned as UTC ISO timestamps and displayed in the browser's local time. Invalid profile requests return `400`, invalid or expired authentication returns `401`, and a team that doesn't exist returns `404`.

`auth.service.ts`, `admin.service.ts`, and `football.service.ts` expose these endpoints through the shared fetch client in `src/services/http.ts`. Protected callers pass the current session ID and an optional abort signal; the client obtains the bearer from `token.service.ts` and cancels requests or discards responses when that session is replaced. Every JSON success and error response includes a non-empty, user-facing `message` in addition to the data in the table. List filters are `leagueId` (numeric provider ID), `season`, `limit`, and `offset`. Downloads send a positive integer `leagueId`, an integer `season` from 1900 through 9999, `dataset: "matches" | "teams"`, and `source: "provider" | "saved"`. The provider source requires import permission, a configured provider key, a known catalog league ID, and a season in the import range. An eligible selection does not guarantee provider coverage. A successful import refreshes and commits data before returning the CSV even if the pair is already saved. The saved source works for all signed-in users for any committed pair, including seasons outside the live import range, and never calls the provider. An empty dataset can return a header-only CSV. Demo mode uses a small illustrative league catalog rather than a copy of the provider catalog.

The shared fetch client (including in demo mode) allows five requests per API path in a five-second window starting with the first request sent. GET and POST share the same limit, including JSON and CSV requests, regardless of query parameters. Concrete paths such as `/football/matches/123` and `/football/matches/456` have separate limits. Requests cancelled before sending or rejected by the client’s session check do not count. Excess requests fail locally with a “Too many requests” message; they are not sent, queued, or automatically retried. If the server returns a 429 for a request that was sent, its message is still used when available. Counters are in memory for the lifetime of the page in each tab. This is browser-side UX protection, not server-side enforcement.

`canImportFootball` is an effective account grant and is always `true` for admins, even without a provider key. `canImport` from import options reflects current provider availability as well as access. The API must authorize both admin operations and live imports independently of the UI.

The frontend saves the returned bytes using the server's ASCII filename; it does not assemble CSVs from list requests. On a separate API origin, the backend must expose `Content-Disposition` and `X-Result-Message` via CORS. Download failures return JSON `{ message }`, not a file: `400` for invalid input, an unknown provider league ID, or an out-of-range provider season; `401` for invalid or expired auth; `403` for missing provider permission; `404` for a missing saved pair; `502` for unavailable provider coverage or another sanitized provider failure; or `503` for an unavailable key or busy service.

Sign-in and sign-up, access changes, prediction lookups, statistics imports, and CSV exports show a single outcome toast using the API's message when available. For a batch start or continuation, the toast represents the first failed pair, or one successful CSV if all pairs succeeded. A `401` takes precedence because it ends the session immediately. The inline results still list individual failures while the session remains active. Routine reads and refreshes, cancellations, and local ZIP packaging do not show outcome toasts.

### Batch exports

- **Single league** remains the default. Both modes share the **Country** filter, which starts at **All countries** and includes countries from saved-only competitions and the provider catalog (including **World** when available). Changing country removes individual league selections outside the new scope without changing years or data type.
- For a ZIP, choose **Batch export**, an inclusive range of season **start years**, and either Matches or Teams. Search by league name, country, or ID to pick multiple leagues. **All leagues** includes every competition for the selected country, or the entire catalog with **All countries**, regardless of the search. The country filter is locked while a download, batch (including pauses), or ZIP preparation is in progress. Years come from the import options and the saved catalog, so older saved seasons are selectable.
- **Prepare saved ZIP** is available to every signed-in account. It requests only imported league-season pairs in the selection, and tells you when none match. It does not use provider quota.
- **Start live imports** is offered only when the authenticated import options return `canImport: true`. It shows the total count of eligible pairs and processes at most 10 league-season pairs, one at a time, before pausing for an explicit **Continue live imports** if any pairs remain. Already saved pairs are refreshed too. Provider coverage varies, and a refresh can consume several provider calls per pair. No requests are retried automatically. The batch stops on access denial, rate limiting, busy/unavailable service, or live network/upstream errors (a `502` does not distinguish coverage from quota). A `401` signs out immediately and clears in-page results.
- A fast batch (saved or live) can hit the browser limit because every CSV uses the same download path. Download any completed files, then wait a few seconds before starting a new batch for the remaining pairs.
- **Cancel batch** stops further requests and aborts the active browser request; it cannot roll back work already accepted by the server. Progress and results distinguish ready, failed, cancelled, and skipped pairs. At a pause or after a batch stops, **Download ZIP** packages the successful endpoint CSVs byte for byte, with names prefixed by league ID and season. Nothing downloads automatically in batch mode. Results stay in the current page until you leave or start another batch. Very large exports can exhaust browser memory or exceed classic ZIP limits (under 4 GiB and fewer than 65,535 entries); use a smaller selection in that case.

Login and signup return a signed JWT with `exp = iat + 3600` (60 minutes in the MSW demo). The frontend uses the token's actual `exp` and does not extend or refresh it. The token is stored in `localStorage` under `football-stats.access-token`, so it can survive reloads and be restored in a fresh same-origin tab. Before granting route access, the client checks `exp` and verifies the session and current profile via `GET /auth/me` with the bearer token. Invalid or expired tokens receive `401 { message }`. Logout, expiry, or an authenticated `401` clears the matching stored token; other same-origin tabs pick up sign-in and sign-out changes. Old tab-scoped tokens are not migrated.

Production authentication requires a backend that issues and verifies JWTs, stores real accounts securely, and enforces authorization at every protected endpoint. The MSW signing key is a public demo fixture. Local storage is accessible to page scripts; for production, consider a server-managed `HttpOnly` cookie session instead of browser-stored bearer tokens.

## Project layout and checks

- `src/router` and `src/pages`: guest routes and protected dashboard.
- `src/contexts` and `src/hooks`: auth session, theme, and outcome notification providers, context definitions, and consumer hooks.
- `src/config`: environment configuration and the MUI palette, typography, shape, and breakpoints.
- `src/components/common`: shared MUI tables, pagination, searchable dropdowns, and feedback.
- `src/services`: HTTP API calls.
- `src/schemas` and `src/mocks`: Zod contracts for auth and football, and local API fixtures.
- `src/constants` and `src/utils`: shared league data, JWT expiry decoding, list pagination, and browser file saving.
- `tests`: Playwright coverage for guest pages, auth, themes, sticky navigation, downloads, today’s fixtures, league results, match details, team profiles, predictions, and browser request limits.

```sh
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

## OpenCode agents and skills

Open `frontend/` as the OpenCode project and restart OpenCode after adding or changing these definitions. `.opencode/agents/` includes `@react-reviewer` for component reviews and `@frontend-qa` for browser checks. `.opencode/skills/` includes `react-best-practices`, `responsive-accessibility`, and `playwright-user-flows`. They adapt [Vercel’s React performance guidance](https://vercel.com/blog/introducing-react-best-practices), its [Web Design Guidelines](https://github.com/vercel-labs/agent-skills/tree/main/skills/web-design-guidelines), and [Playwright’s testing-agent workflows](https://playwright.dev/docs/test-agents) to Football Stats.

For MUI changes, see `material-ui-styling` and `material-ui-theming` in [`.agents/skills/`](.agents/skills/).
