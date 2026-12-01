# Football Stats backend

Express + TypeScript API for the frontend in `../frontend`. Requests flow through `src/routes` → `src/controllers` → `src/services` → Sequelize → PostgreSQL. A separate import command pulls football data from API-Football v3 into the same database.

## Run locally

From `backend/`, with Node.js 22+ and either Docker Compose or an existing PostgreSQL database:

1. Run `npm ci` and copy `.env.example` to `.env`.
2. Set `JWT_SECRET` to a strong, randomly generated secret. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
3. Start the local database with `docker compose up -d --wait`, or set the PostgreSQL variables below to connect to your own database. The Compose credentials are for local development only.
4. Run `npm run db:migrate`, then `npm run dev`. The API defaults to `http://localhost:3000`. For a compiled run, use `npm run build` and `npm start`.
5. In `frontend/.env.local`, set the following and restart Vite. Set `FRONTEND_ORIGIN` in `backend/.env` to match the actual browser origin if it differs from `http://localhost:5173`.

   ```env
   VITE_USE_MOCK_API=false
   VITE_API_BASE_URL=http://localhost:3000/api/v1
   ```

Create a real account through the signup page. Passwords are stored as salted scrypt hashes. Signup and login issue signed JWTs that expire 60 minutes (3,600 seconds) after issuance (`exp = iat + 3600`). Already-issued tokens keep their original expiration. The API returns the token in JSON; browser storage is handled separately by the frontend. Protected routes accept `Authorization: Bearer <token>`. Use HTTPS for deployed clients.

### PostgreSQL connection settings

The API, migration, seed, import, and Elo rebuild commands all use `POSTGRES_HOST`, `POSTGRES_PORT` (defaults to `5432`), `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD`. Set `POSTGRES_SSL=true` to require TLS with certificate verification for a hosted database; the default is `false` for local development.

If upgrading from `DATABASE_URL`, copy each component into its corresponding variable and remove the old variable. Use the literal username and password, not their URL-encoded forms. If you already have a Compose database volume, keep the database name, user, and password that were used to initialize it; changing the environment variables does not change the existing database or credentials. Compose uses `POSTGRES_PORT` as the published host port.

### Migrations and seeders

Run database commands from `backend/` after `npm ci` (the CLI and its TypeScript loader are development dependencies). `npm run db:migrate` runs Sequelize CLI, which tracks applied filenames in `SequelizeMeta`. Use `npx sequelize-cli db:migrate:status` to check the target database. Use the project CLI configuration and `POSTGRES_*` variables, not `--url` or a replacement config. The API does not run migrations at startup.

For an existing installation, back up the database, stop the API and import jobs, then run `npm run db:migrate` and verify all required `.ts` migrations are `up` with `npx sequelize-cli db:migrate:status`. Run `npm run football:rebuild-elo` before restarting to populate or refresh saved ratings and pre-match snapshots. The snapshot migration initializes the two snapshot columns to `NULL`; the league-tier schema migration creates `league_tiers`, and its companion migration inserts missing [bundled division tiers](#bundled-division-tiers). None of these migrations replays fixtures or changes saved ratings. Run database migration commands from one process at a time.

- **Previous Sequelize CLI release:** Before discovering migrations, the project config transactionally renames the three known `.cjs` entries in `SequelizeMeta` to `.ts`. It collapses duplicate old/new entries, leaves unrelated entries alone, and runs only pending migrations. The normalization also runs on direct `db:migrate:status` and `db:migrate:undo` commands, so even `status` may write metadata during the cutover. Do not run the old `.cjs` CLI against a database whose history has been upgraded.
- **Legacy `schema_migrations` runner:** The migrations still check the recorded legacy versions and corresponding schema before adopting them. Keep the legacy table and its rows: version 1 is also the football write lock.
- **Saved match statistics:** `20261130000152-relational-match-statistics.ts` converts both legacy JSONB columns to typed rows before dropping them. It reads saved fixtures in batches under the football write lock, in one transaction, without changing counts or contacting API-Football. Stop the API and import jobs for the migration as above; allow time for the backfill and schema locks. Unexpected legacy batch shapes abort the migration without dropping the original columns. No re-download is required to keep existing statistics.
- If the CLI reports a gap in applied history or a legacy schema mismatch, verify the target database and investigate or restore from a verified backup. Do not insert or remove history records to bypass the check.

Generate new files with `npx sequelize-cli migration:generate --name <name>` and `npx sequelize-cli seed:generate --name <name>`. Rename the generated `.js` to `.ts` **before applying it**, and replace `module.exports` with named `export async function up(query: QueryInterface)` and `down(query: QueryInterface)` exports (`import type { QueryInterface } from 'sequelize'`). Use transactions for multi-step schema changes. Use `.js` extensions in relative TypeScript imports so they resolve in Node ESM builds; the existing `tsx` CLI hook resolves them to source when running the CLI. Keep runtime definitions in `src/models/`, and update the readiness filename in `src/database.ts` for a new required migration. Do not rename migrations after applying them.

Verify `npx sequelize-cli db:migrate:undo` on disposable databases only. The app migrations refuse to undo unless `DISPOSABLE_DB_UNDO` is set to the exact target database name. Set it only for the disposable target and unset it afterward. Undoing the tier backfill only removes its migration history entry: it cannot safely identify which tiers to delete, and reapplying it preserves all existing rows. Undoing the preceding schema migration drops `league_tiers` and all its rows but leaves leagues, fixtures, and ratings intact. Reapplying both migrations restores the **bundled defaults only**, not the previous operator tiers. Undoing the snapshot migration drops the pre-match values but retains fixtures, stats, and current team ratings. Reapply the migrations and run `npm run football:rebuild-elo` to regenerate snapshots from the remaining saved inputs. Rolling back the initial migration drops app tables; rolling back team Elo, account access, or match stats discards the values in those columns. Reapplying those migrations replays the historical flat-seed team Elo backfill, restores default account access (not prior grants or roles), and recreates the match-stat columns with unknown (`NULL`) values, respectively. For exact data or permission recovery, restore a verified backup rather than running `undo` against a live database.

Undoing **only** `relational-match-statistics` restores JSONB batches from the current rows in one transaction, including statistics saved since the upgrade. Array order, repeated labels, explicit null values, and the four counts are retained. A side with no rows becomes SQL `NULL`; previously empty arrays and missing batches are equivalent in the API and are not distinguished on disk. Undoing the earlier `add-match-team-statistics` migration as well **discards the restored batches**. Use a verified backup for exact recovery or a live rollback.

### Seed league metadata and optionally bootstrap an administrator

After `npm run db:migrate`, optionally run `npm run db:seed` from `backend/`. This runs `sequelize-cli db:seed:all` directly. It does not run migrations and never runs on API startup. It seeds the `leagues` table from the checked-in `seeders/football-league-catalog.json` without contacting API-Football, fetching logos, or importing seasons, teams, or fixtures. It does not require a provider key or JWT secret and does not change the API's import options.

Leave `ADMIN_EMAIL` and `ADMIN_PASSWORD` unset for a catalog-only run (two empty placeholders from an older `.env` also work). To bootstrap an administrator, supply both securely in the command environment. The password must be 8–256 characters; `ADMIN_NAME` is optional and defaults to `Administrator`. Supplying only one required variable or invalid credentials fails before the catalog seeder runs. An existing administrator is left unchanged; an email belonging to a regular account is rejected, not promoted. Remove seed credentials from the environment after use.

The catalog inserts missing league IDs and never updates or deletes existing rows, including rows written by live imports. Rerunning is safe; it is not a metadata refresh. Neither seeder writes league tiers. Seed history is intentionally not tracked so the same command can rerun the catalog and bootstrap an administrator later, or bootstrap a different address. The seeders are not one transaction: if the catalog fails after administrator creation, the new account remains. Both seeders refuse automatic undo because neither can safely distinguish newly inserted data from existing data. If you need an exact rollback, take a verified backup before seeding and restore it rather than deleting rows by catalog ID. For an administrator created in error, have a database operator verify the exact account before removing it.

## Import football data

Set `API_FOOTBALL_KEY` in the **backend environment only** to a direct API-Sports key from [API-Football](https://www.api-football.com/). Never put it in a `VITE_*` variable or share it with users.

### Bootstrap and delegate web import access

Run `npm run db:migrate` before starting the updated API. Existing accounts and new signups are regular users with no live import access by default. All signed-in accounts can download saved CSV, even without a provider key.

1. To create an administrator, follow the [seeding instructions above](#seed-league-metadata-and-optionally-bootstrap-an-administrator) with an unused email. The seed command is not a promotion or password reset.
2. An administrator can use `GET /api/v1/admin/users` to find the UUID of a trusted operator, then `POST /api/v1/admin/users/:id/import-access` with `{ "enabled": true }` or `{ "enabled": false }`. Grant access only to accounts you trust; signup does not verify email ownership. Changes take effect on the next request, including requests with an already-issued token. Administrators have implicit import access; no HTTP endpoint changes roles.

Web import options list every season start year from the current UTC year down to 2019, inclusive. The range updates automatically at UTC New Year without a restart. `FOOTBALL_IMPORT_SEASONS` is ignored and can be removed. Invalid key syntax fails API startup without printing the key. Changing the key requires an API restart; changing account permissions does not.

A provider CSV download refreshes data, then attempts to capture missing team statistics before returning the CSV. The legacy import operation at `/api/v1/football/import` still imports only missing pairs, including seasons with no fixtures, and does not fetch match statistics.

The quota guard permits one active web import or provider refresh **per API process**. Concurrent requests for the same league, season, and operation share the sync result; `matches` and `teams` provider downloads for the same pair share both base sync and statistics enrichment. Different pairs or operations return `503` until that work finishes. Saved downloads bypass the guard. Only enable web imports on a single API process unless you add a shared quota guard. Do not overlap web imports with CLI/scheduled imports (or run overlapping CLI jobs); the database write lock does not coordinate provider calls. If you need scheduled refreshes, schedule them for a window when web imports are disabled.

### Web competition catalog and updates

The web API uses the checked-in `seeders/football-league-catalog.json` for both import options and allowed competition IDs for provider downloads and legacy web imports. It lists the entire snapshot, including cups and international competitions, in ascending numeric ID order. Listing options does not contact API-Football or require a provider key, import permission, or seeded league rows. A catalog entry does not guarantee live availability for a particular competition, season, or subscription. Saved downloads are not restricted to the catalog.

Ship `seeders/football-league-catalog.json` alongside `dist/` (as sibling paths under the backend directory); `npm run build` does not copy it. The API reads and validates the file once at startup and will not listen if it is missing, unreadable, or invalid. To update it, run `npm run football:discover-leagues` from a development checkout with a valid `API_FOOTBALL_KEY`, review and check in the regenerated JSON, then deploy it and restart the API processes. Updating the snapshot does not modify the database, and running optional `npm run db:seed` is not required to apply a catalog update to the web API.

### CLI import and refresh

After migrating, run:

```sh
npm run football:sync -- 2023 39
```

The first argument is the season start year; the remaining arguments are API-Football league IDs. Use a season included in your subscription. The example imports the 2023/24 Premier League. Omit the league IDs to import the Premier League (`39`), La Liga (`140`), Bundesliga (`78`), Serie A (`135`), and Ligue 1 (`61`).

Each league/season normally costs three requests (`/leagues`, `/teams`, `/fixtures`) and is written in one transaction. Re-run the command to refresh schedules and scores: provider IDs are upserted, and previously imported rows are retained if a later response omits them. A failed league stops the command with a nonzero exit status; earlier successful leagues stay committed. Run the command from a scheduler to keep data current, with a frequency that fits your quota. Serving the API does not require the provider key.

The Sequelize migrations create `users`, `leagues`, `league_seasons`, `venues`, `teams`, `league_teams`, and `matches`. Matches include kickoff time, competition round, status, home and away teams, and nullable goal counts. Match details expose four saved counts: `home_shots`, `away_shots` (total shot attempts, not shots on target), `home_corners`, and `away_corners` in the DB. Each accepts a nonnegative integer, including `0` for a known zero; `NULL` means unknown. The CLI and legacy web import neither fetch nor overwrite these counts. Provider CSV downloads and the on-demand [match statistics endpoint](#match-statistics) can fill them and store the provider's other team statistics internally. CSV columns are unchanged.

The backend treats a numeric `venue.id` of `0` from API-Football as unknown in fixtures and team rosters. Affected fixtures are kept with no venue association: the CSV venue cell is empty, and live team history returns `venueId: null`. Other invalid venue IDs are still rejected.

### Rebuild team Elo and pre-match snapshots from saved data

After running `npm run db:migrate`, run `npm run football:rebuild-elo` from `backend/` to update current team ratings and pre-match snapshots without importing anything. The command needs PostgreSQL settings only, not `API_FOOTBALL_KEY` or `JWT_SECRET`. It takes the same database write lock as sync and updates team ratings and fixture snapshots in one transaction. Ordinary sync runs the same replay. Rerunning with unchanged data leaves ratings and snapshots unchanged.

A team's starting Elo uses its earliest imported season with a known domestic division tier. If more than one tiered division appears in that year, the best (lowest-numbered) tier wins. Tier 1 starts at 1500, tier 2 at 1350, tier 3 at 1200, and each deeper tier starts another 150 lower. Only memberships with a non-null tier in `league_tiers` can establish a starting tier. Teams with no such membership start at 1500, and teams without scored results still get their seed. Promotion or relegation does not reset a rating, but importing an earlier tiered membership can change the starting seed on the next replay.

Sync uses API-Football v3 `/leagues` for league identity and metadata, not division level. The provider-hosted [.NET SDK's v3 league response](https://github.com/api-sports/api-sports/blob/55887ecf0d5b2a494162561ead5a244dd7f64f56/src/API-Football.SDK/Models/ApiLeagueResponse.cs) and its league and season models show no pyramid tier. `league.type` is the competition category (such as `League` or `Cup`), not its level. Sync does not infer a tier from category, name, or country, and does not overwrite database tiers.

To add or correct a tier, have a database operator verify the provider ID and domestic division level, then manage the `league_tiers` row by `league_id`. Rows can be added before league metadata or seasons are imported. `tier` is a positive integer or `NULL`; a missing row also means unknown. Use explicit `NULL` to tell future insert-only backfills to leave that ID unclassified. Run `npm run football:rebuild-elo` after changes to refresh saved ratings and snapshots without contacting the provider, or let the next sync replay them. No catalog seed or re-import is required, and there is no tier-management HTTP endpoint.

Sync and the rebuild command replay all saved scored `FT`, `AET`, and `PEN` results in kickoff order, then fixture ID order, with K = 32. Penalty shootouts are treated as draws. Cups and other unmapped competitions still count as results under those same rules. Before each eligible result is applied, the replay saves both unrounded ratings in `matches.home_elo` and `matches.away_elo` (`DOUBLE PRECISION`). Fixtures without both scores or a supported finished status have no snapshot; replay clears any stale values on those fixtures. Corrections to earlier results or starting tiers can change later snapshots. The teams endpoint returns current Elo rounded to a whole number, even when filtered to a past season.

### Bundled division tiers

The [v1 mapping](src/data/api-football-league-tiers-v1.ts) is the explicit coverage list by API-Football country/territory label, pyramid, and absolute level. It classifies **614 catalog IDs**: **576 men's** and **38 women's** IDs, with women's divisions classified separately in **32** federations. It covers **168 of the 170** country/territory labels in the snapshot. Liechtenstein has only its cup (`761`); Crimea has only a regional league (`870`) without an established rank in a covered pyramid. `World` is not a country and all **181** of its entries are excluded. In total **640 of 1,254** catalog IDs have no bundled tier, including **459** under country/territory labels. Countries and divisions without catalog fixture IDs are outside the scope.

The ranks refer to the senior domestic pyramid or a federation-sanctioned professional division, not a league's name, the relative order of catalog entries, or the standard of play across countries. Regional groups at an established rank and identifiable same-tier stages may share a tier; for example, England's National League North and South are both tier 6, Uruguay's Clausura is tier 1, and New Zealand's regional phases and championship are stages of the same top tier. Youth/reserve-only leagues, cups, super cups, friendlies, internationals, and mixed- or unknown-tier playoffs have no default. An open senior division is not excluded just because some clubs field reserve teams in it.

Cross-checks used the [RSSSF country-by-country results archive](https://www.rsssf.org/country.html) and league-system references, including [Argentina's parallel promotion paths](https://www.rsssf.org/tablesa/arg2024.html), [Bhutan's Super League](https://www.rsssf.org/tablesb/bhutan2019.html#bpsl), [Bolivia's second-level Nacional B](https://www.rsssf.org/tablesb/bolcuphist.html#nacb), [NZ Football's National League structure](https://www.nzfootball.co.nz/COMPETITIONS/Football/dettol-national-league---regional-phase), and [Football Australia's national second tier](https://australianchampionship.com.au/faqs). The catalog supplies the IDs, not the ranks. In particular:

| Catalog labels | What is left unclassified and why |
| --- | --- |
| Australia, Brazil, India | Australia's NPL, state and territory leagues have no single stable absolute rank alongside the new Australian Championship (`1202`). Brazil's state divisions (e.g. Paulista, Carioca and Gaúcho) run in parallel with the national league system, not as successive national divisions below Série D. India's Calcutta Premier Division (`1020`) is a state league, not the national top flight or a fixed national tier. |
| Canada, USA | The historical Canadian Soccer League (`258`) and Pacific Coast Soccer League (`260`) have no stable current domestic ranking; the sanctioned [League1 Ontario](https://oplsoccer.ca/about/) senior division is included. U.S. Soccer professional divisions are included, but USL League Two (`256`), NPSL (`1118`), WPSL (`1116`) and USL W League (`1117`) have no assigned national professional division rank. |
| Austria, Egypt, Greece, Spain, Mexico | The Austrian Regionalliga North/South labels (`1238`, `1239`) and Mexico's Primera Premier (`1242`) lack a verified ID-to-level match. The Egypt group B/C labels (`888`, `889`) don't establish their rank across the [Second Division restructure](https://www.rsssf.org/tablese/egy2024.html#2l). Greece's historic Football League (`198`) occupied both the second and third levels. Spain's Primera RFEF only has two groups; entries labeled groups 3–5 (`437`, `438`, `692`) are not assigned based on the label alone. |
| Japan, Peru, Scotland, Singapore | The J2/J3 calendar transition competition (`1235`) combines two divisions. Copa Perú (`503`) is a cup with a promotion path that has changed, not a single stable division. Scotland's standalone Football League Championship (`992`) is not treated as a league division. Singapore Premier League 2 (`1254`) is a reserve/development competition, not division two of the senior pyramid. |

Only one rank can be assigned to a provider ID, across **all** its saved seasons. The mapping uses the latest identified league structure for ongoing divisions that changed rank (e.g. [Finland's 2024 reorganization](https://www.rsssf.org/tablesf/fin2024.html), Portugal's creation of Liga 3, and Russia's Second League split), and the documented rank for identifiable historical divisions. It is not season-by-season history; Elo can therefore differ from a historically exact replay.

The [companion migration](migrations/20261129135919-backfill-league-tiers.ts) inserts defaults once, by provider ID, without reading the mutable catalog or calling the provider. Databases that already applied the [schema migration](migrations/20261129134539-add-league-tiers.ts) still run the companion migration; existing values, including explicit `NULL` and any rows from an earlier draft, win on conflict. Review draft values before replaying. The CLI uses the checked-in TypeScript and its versioned data module; keep those sources with the CLI deployment. The build also emits `dist/data/api-football-league-tiers-v1.js`; neither API startup, sync, nor offline Elo replay loads it. Use a new data version and migration for future additions; refreshing the provider catalog alone never changes tiers.

## API

The auth, admin, and football routes are all mounted under `/api/v1`. Update client base URLs from `/api` to `/api/v1` when deploying this change. Unversioned URLs return `404`; there are no aliases or redirects. Methods, request parameters, authentication, and response formats are unchanged.

Every JSON response includes a nonblank, user-facing top-level `message`. Success messages are added alongside the existing fields (for example, login returns `{ "token": "<JWT>", "message": "Signed in successfully." }`); nested records are unchanged. The table below describes the data fields. Errors keep their existing HTTP status and `{ "message": "..." }` shape, and unexpected server failures return `500 { "message": "Internal server error." }` without internal details. Successful CSV responses use `X-Result-Message` instead.

Under `/api/v1`, CORS `OPTIONS` still returns an empty `204` before routing or authentication, with an `X-Result-Message` confirming only that preflight completed. `HEAD` and conditional `GET` also include that header with the public result message. `HEAD` and `304 Not Modified` remain bodyless, and authentication, cache validation, and allowed CORS methods are unchanged. The header is CORS-exposed on responses the browser makes available to application code. HTTP errors generated before a request reaches Express are outside this API contract.

| Method | Path | Details |
| --- | --- | --- |
| POST | `/api/v1/auth/signup` | No bearer token required. `{ name, email, password, confirmPassword }` → `201 { token, message }` |
| POST | `/api/v1/auth/login` | No bearer token required. `{ email, password }` → `200 { token, message }` |
| GET | `/api/v1/auth/me` | Bearer token required. `200 { id, name, email, role, canImportFootball, message }`. `role` is `admin` or `user`; `canImportFootball` is the effective account grant, always `true` for admins even if the provider key is absent. Invalid or expired tokens return `401 { "message": "Your session is no longer valid." }`. |
| GET | `/api/v1/admin/users` | Admin only. Returns `{ rows, limit, offset, total }` using the same profile shape as `/api/v1/auth/me`, sorted by email then ID. |
| POST | `/api/v1/admin/users/:id/import-access` | Admin only. Accepts exactly `{ "enabled": true }` or `{ "enabled": false }` and returns the updated regular user's profile. |
| GET | `/api/v1/football/overview` | Dashboard totals for the latest imported season, or `?season=2023`. Rows include the existing slug `id` plus numeric `leagueId` and `season`. Only finished fixtures (`FT`, `AET`, `PEN`) count toward match and goal totals. No import yields an empty overview. |
| GET | `/api/v1/football/leagues` | Imported leagues and seasons |
| GET | `/api/v1/football/teams` | Imported clubs, including their current `elo` |
| GET | `/api/v1/football/teams/:teamId/profile` | Saved team and summary, plus up to 50 recent completed fixtures from API-Football or saved history. No query parameters or pagination. |
| GET | `/api/v1/football/matches` | Imported fixtures and results |
| GET | `/api/v1/football/matches/:matchId` | One saved fixture, with league country, venue city, nullable shots and corners, and saved home/away statistics. No query parameters. |
| POST | `/api/v1/football/matches/:matchId/statistics` | Import access required. Saves team statistics and fills missing shots and corners for one saved completed fixture. No body or query parameters. Returns `{ match, outcome, message }`. |
| GET | `/api/v1/football/predictions` | Import access required. Pass `teamA` and `teamB` to find the next shared fixture and its API-Football prediction, if available. |
| GET | `/api/v1/football/import-options` | No parameters or pagination. Returns `{ canImport, leagues: [{ id, name, country }], seasons }`. `leagues` contains every catalog competition by ascending ID, without logos. `seasons` contains all integer years from the current UTC year down to 2019. `canImport` requires both an effective account grant and a configured provider key. Options are returned either way. |
| POST | `/api/v1/football/import` | Requires exactly `{ "leagueId": 39, "season": 2023 }` as JSON with integer values from `/api/v1/football/import-options`. Returns `200 { "leagueId": 39, "season": 2023, "imported": true }` after commit, or `imported: false` if the season already exists. |
| POST | `/api/v1/football/download` | Requires exactly `{ "leagueId": 39, "season": 2023, "dataset": "matches", "source": "provider" }` as JSON. Returns a CSV attachment, not JSON, on success. |

Signup requires all four fields as JSON strings. `confirmPassword` must exactly match `password`, including case and whitespace. It is used only for validation and is never stored or returned. Invalid signup details (including a missing or mismatched confirmation) return `400 { "message": "Check your account details." }`. An existing email returns `409 { "message": "An account with that email already exists." }` for an otherwise valid request. Login does not require confirmation.

All routes except signup and login require a bearer token. The leagues, teams, and matches lists accept `leagueId` and `season`. These three lists and the admin user list use `limit` (1–100, default 25) and `offset` (0–100,000, default 0), and return `{ rows, limit, offset, total }`. `total` is the exact number of rows matching the filters before pagination, as a nonnegative safe integer. Leagues count one row per saved league and season, teams count each matching club once across memberships, and the admin list counts all accounts. A filter with no matches returns `rows: []` and `total: 0`; an offset at or beyond the end returns `rows: []` without changing `total`. Invalid values for supported list parameters return `400`, missing or invalid sessions return `401`, and admin routes return `403` for non-admins. Changing import access returns `404` for an unknown user ID and `409` for an admin target.

For league-season navigation, page through `/api/v1/football/leagues` for saved season metadata and request `/api/v1/football/overview?season=2026` for that season's overview. For example, if there are 74 scored, completed Bundesliga fixtures in the 2026 season, `/api/v1/football/matches?leagueId=78&season=2026&playedOnly=true&limit=25&offset=50` returns 24 rows with `limit: 25`, `offset: 50`, and `total: 74`. Omitting `season` from the overview still selects the latest imported season.

The matches endpoint also accepts ISO 8601 kickoff bounds: `from` is inclusive, and `to` is exclusive. Supply a timezone offset or `Z` on each timestamp. `playedOnly=true` selects only `FT`, `AET`, or `PEN` fixtures with both scores present; `playedOnly=false` or omission leaves statuses unfiltered. For head-to-head matches, pass both `teamA` and `teamB` as distinct positive integer IDs. Either home/away orientation can match, and the pair filter combines with all other filters. Valid filters with no results return `200` with `rows: []`; invalid filters return `400`.

Sort the filtered matches before pagination with `sort=kickoffAt|homeTeam|awayTeam|venueName|homeElo|awayElo` and `order=asc|desc`. These parameters default independently to `kickoffAt` and `desc`; invalid or repeated values return `400`. Kickoff is chronological by UTC instant, names are compared case-insensitively, and unknown or blank venues and missing or ineligible Elo sort last in either direction. Elo is sorted numerically using the unrounded saved pre-match ratings. Ties use kickoff descending and then match ID descending (just match ID descending when sorting by kickoff). For example, `/api/v1/football/matches?leagueId=366&season=2026&playedOnly=true&sort=homeElo&order=asc&limit=25&offset=0` returns up to 25 rows and the full filtered `total`. Sorting does not change CSV or team history ordering.

Match rows include a UTC ISO `kickoffAt`, nullable team logos and scores, and `venueName` from the fixture's saved venue (not the home team's venue), or `null` if there is no venue or name. `homeElo` and `awayElo` return the fixture's saved **pre-match** Elo ratings rounded to whole numbers, or `null` if not calculated or ineligible. The list returns `{ rows, limit, offset, total }` regardless of sort order. CSV columns are unchanged.

Match details return the same fields as a match list row, plus `leagueCountry` (string), `venueCity` (string or `null`, from the fixture's venue), `homeShots`, `awayShots`, `homeCorners`, `awayCorners` (each a number or `null`), and `homeStatistics` and `awayStatistics` (see below). A known zero is `0`, not `null`. The response is a direct JSON object, not a page or wrapper. Both match GET endpoints read only saved data and never call API-Football. For details, an invalid match ID (outside `1`–`2,147,483,647` or not an integer) or any query parameter returns `400`, a missing or invalid session returns `401`, and an unknown fixture returns `404`.

The team profile returns `{ team, played, avgGoalsFor, avgGoalsAgainst, recent, home, away, historySource }`. `team` uses the same row shape as the team list. Totals and averages always cover all **saved** scored, completed fixtures for that team, across all competitions and seasons, with null averages if none exist. `recent` contains up to 50 scored, completed fixtures (`FT`, `AET`, `PEN`), ordered by kickoff descending and then match ID descending. `home` and `away` are partitions of that same list by the designated team IDs, preserving its order; either can be empty. History rows include logos and UTC ISO kickoffs; `leagueName` may be absent from live rows. `venueName`, `homeElo`, and `awayElo` are on the match list and detail endpoints, not on team profile history rows. Invalid team IDs or query parameters return `400`; unknown teams return `404`.

For admins and delegated import accounts, the API checks the current grant on every request and uses the backend provider key, if configured, to request `/fixtures?team=<id>&last=50&status=FT-AET-PEN` once per uncached fetch. Valid results, including an empty batch, have `historySource: 'provider'` and are not written to the database. An unavailable or busy provider path (including no grant or key, timeout, or invalid response) returns the last 50 saved results with `historySource: 'saved'`. There are no retries, additional pages, or league/season lookups. Successful live batches are cached for 60 seconds for up to 128 teams per API process; simultaneous requests for the same team share one fetch. At most one new profile fetch can be in flight at a time; it has a five-second timeout. Uncached profiles skip new provider calls while a web import or refresh is active, and they never take the Downloads import slot or hold a database transaction open during the provider request.

Import errors return `{ message }`: `400` for invalid input or an unsupported pair, `401` for missing or invalid authentication, `403` for a caller without import access, `503` for an unconfigured provider or another pair being imported, and `502` for provider/import failures. Unexpected database errors return a generic `500`.

### Match statistics

Read `GET /api/v1/football/matches/:matchId` for saved counts and statistics. `homeStatistics` and `awayStatistics` are arrays of `{ type, value }` entries. A side without a saved batch returns `[]`, never `null`. Labels and JSON values are preserved, so `0`, `"56%"`, and `null` remain distinct values. No import grant is needed for GET.

The database stores one `match_statistics` row per label occurrence, keyed by fixture, side, and zero-based position, so repeated labels do not collide. Scalar values use typed columns; only arrays and objects with members use `match_statistic_value_nodes` for their nested values. Cascading foreign keys remove both levels when a fixture is deleted, and the keys index lookup by fixture and side. Details read the fixture, counts, and statistics from one snapshot. Updating the counts, replacing a side's statistics, or clearing both sides on an identity correction commits with the corresponding fixture write.

An administrator or a signed-in account with the current `canImportFootball` grant can call `POST /api/v1/football/matches/:matchId/statistics` for a saved `FT`, `AET`, or `PEN` fixture. Send only the positive provider fixture ID in the path, with no body or query parameters. With a provider configured, the POST can fetch if any of the four counts are unknown **or** either team lacks a nonempty saved metrics batch. When neither gap exists, the POST returns saved data without calling the provider. Without a configured provider, a fixture with all four counts saved still returns its saved result.

A `200` response is `{ match, outcome, message }`. `match` contains the same match data fields as GET, including both saved statistics arrays, without the top-level `message`. `outcome` is `complete` when all four counts are non-null (including known zero) or `unavailable` when any count remains unknown. A valid empty response, partial coverage, or the no-coverage cooldown can all produce `unavailable`. For example, `match` may contain `homeShots: 10`, `awayShots: null`, `homeCorners: 0`, and `awayCorners: 4`. An `outcome` of `complete` can coexist with missing team batches; the `message` reflects missing batches without changing the legacy count outcome.

The server requests only API-Football `GET /fixtures/statistics?fixture=<id>` with a five-second timeout and no retries. It matches teams by ID, keeps every valid `{ type, value }` entry with its exact label and JSON value, and uses `Total Shots` and `Corner Kicks` to fill only still-null legacy counts. Malformed entries (including a missing `value`), wrong or duplicate teams, and invalid or duplicate projected counts reject the entire response. For other labels, repeated entries are matched by occurrence within the same team. A new non-null value replaces that occurrence; a later null, omitted label/occurrence, or absent/empty team batch does not erase saved values. A first-seen explicit null is retained. No direct-free-kick value is guaranteed or inferred, and there are no player, event, or lineup requests.

Provider I/O runs outside the transaction; writes take the existing football write lock and recheck fixture identity and status. Base sync preserves batches for unchanged fixtures but clears both if it changes the league, season, or home/away team IDs, including a side swap. The legacy counts retain their existing fill-only behavior even on a fixture correction. Concurrent on-demand requests for the same fixture share one fetch. At most one on-demand fetch is active per app instance, and no new on-demand fetches start while a web import or provider refresh is active. A provider refresh waits for any active on-demand work before base sync. The per-app cooldown holds up to 128 fixture IDs: five minutes after a valid response and one minute after provider failure (including responses from that app's season pass).

Errors use `{ message }`: `400` invalid ID, body, or query; `401` missing or invalid authentication; `403` no current grant; `404` no saved fixture; `409` ineligible status or changed fixture identity; `502` provider request failure or malformed response; `503` missing provider key with unknown legacy counts, busy provider slot, or recent provider failure cooldown. If the POST fails, the client can keep displaying the data from its initial GET.

### Predictions

`GET /api/v1/football/predictions?teamA=45&teamB=40` requires a bearer token for an administrator or an account with the current live import grant. Both query parameters are required and must be distinct positive provider team IDs (up to `2,147,483,647`) saved in the database. Pair order does not matter. No body, extra query parameters, defaults, or pagination are supported.

The API makes one API-Football `GET /fixtures/headtohead?h2h=40-45&next=10` call on a cache miss. It selects the earliest shared fixture with status `NS` or `TBD` and a valid future kickoff, breaking ties by lower fixture ID. If it finds a fixture, it makes one `GET /predictions?fixture=<id>` call. It checks the home/away team IDs and that any winner belongs to the fixture. Each provider request has a five-second timeout; there are no retries, additional pages, or local estimates.

Example `200` response:

```json
{
  "fixture": {
    "id": 1557480,
    "leagueId": 39,
    "leagueName": "Premier League",
    "season": 2026,
    "kickoffAt": "2026-12-01T20:00:00.000Z",
    "homeTeam": { "id": 45, "name": "Everton", "logoUrl": null },
    "awayTeam": { "id": 40, "name": "Liverpool", "logoUrl": null }
  },
  "prediction": {
    "homePercent": 10,
    "drawPercent": 45,
    "awayPercent": 45,
    "winner": { "id": 40, "name": "Liverpool", "comment": "Win or draw" },
    "advice": "Double chance : draw or Liverpool"
  },
  "message": "Football prediction loaded."
}
```

`kickoffAt` is UTC ISO 8601, and home/away follows the actual fixture, not query order. Each percentage is a number from 0 to 100 or `null`; the API does not normalize them or require a sum of 100. `winner` can be `null`, and `winner.comment` and `advice` can be `null`. No eligible fixture returns `{ "fixture": null, "prediction": null }`; a fixture with no provider prediction returns the fixture and `"prediction": null`.

Successful results, including both no-data outcomes, are cached in memory for up to 60 seconds (never past a returned fixture's kickoff), for at most 128 unordered pairs per app instance. Authorization and saved team checks still run on cache hits. Concurrent requests for the same pair share one lookup. There is one prediction lookup slot per app instance, and no new prediction provider call starts during an active web import or refresh. Failures are not cached. Nothing is written to the database, and no migration is required.

Errors use `{ message }`: `400` invalid input, `401` missing or invalid authentication, `403` no current grant, `404` one or both teams are not saved, `503` missing backend `API_FOOTBALL_KEY` or busy provider, and `502` provider failure or malformed response. Provider error details and credentials are not returned.

### CSV downloads

All four fields are required; extra fields are rejected. `leagueId` must be a positive PostgreSQL integer (up to 2,147,483,647), `season` an integer from 1900 to 9999, and `dataset` either `matches` or `teams`. Choose one source:

- `provider`: requires an administrator or a delegated account, a configured server key, and a pair from `/api/v1/football/import-options`. Refreshes even when the pair is already saved. The base sync upserts rows and rebuilds Elo in one transaction, retaining rows omitted by the provider as the CLI does. A failed base sync returns a JSON error, never a stale CSV. After commit, both datasets run the same best-effort statistics pass before returning the CSV.
- `saved`: works for any authenticated account and any committed pair within the input bounds, including leagues and seasons outside the provider options. It never calls API-Football. A missing pair returns `404 { "message": "No saved football data for this league and season." }`.

Both sources return `200`, `Content-Type: text/csv; charset=utf-8`, `Cache-Control: no-store`, `X-Result-Message: CSV download is ready.`, and `Content-Disposition: attachment; filename="premier-league-2023-matches.csv"` (for this example). CORS exposes `Content-Disposition` and `X-Result-Message` to the configured frontend origin. The filename uses an ASCII slug of the stored league name or `league-<id>` if no slug can be derived. The file includes all selected rows without pagination, or just the header for an empty dataset. CSV uses a UTF-8 BOM, CRLF line endings, UTC ISO timestamps, and empty cells for null values. Text resembling a spreadsheet formula is escaped.

**Filling gaps in saved statistics:** The [migration](#migrations-and-seeders) preserves existing batches but cannot fill missing provider data. To try to fill gaps, an authorized operator with a configured provider key can re-download either dataset with `source: "provider"` for a saved league/season available in the import options and on their plan. Saved CSV and ordinary sync do not fetch statistics.

Each pass scans saved `FT`, `AET`, and `PEN` fixtures in that pair (including retained fixtures omitted by base sync) in ascending fixture ID. A candidate has an unknown count or lacks a nonempty batch for either team, even if all four counts are known. Writes commit fixture by fixture. A second refresh skips fixtures with both batches and all four counts; neither missing arbitrary labels nor nulls inside an otherwise nonempty batch are evidence that more provider data exists. Empty/partial results do not stop the pass but fixtures with a remaining gap can be tried again, including repeatedly uncovered fixtures. Season passes do not use the on-demand cooldown or a persistent cursor. Budget three base-sync calls plus up to one `/fixtures/statistics` request per candidate on each reimport; avoid overlapping this with scheduled imports or jobs using the same key.

The pass is sequential, with at least 250 ms between request starts and no retries. It stops on the first provider failure (including rate limits, nonempty error envelopes on HTTP 200, timeouts, and malformed responses) or unexpected storage error; fixtures deleted or corrected during the pass are skipped. The pass stops starting requests after a 120-second budget, measured from the start of enrichment; each call is limited to five seconds or the remaining budget, whichever is less. This budget excludes base sync and CSV generation and does not cancel database work already underway. A full season can exceed the time or provider quota available for one download. Partial writes survive early termination, and statistics failures do not change the successful CSV response. The server logs one summary with pair, candidate and outcome counts, and stop reason, without logging provider payloads or credentials.

Download errors use the same JSON format and statuses as imports, with `404` for a missing saved pair and `503` also when a different sync operation is active. Run `npm test` to verify auth, migrations, seed safety, delegation, imports, downloads, match filters, match statistics, predictions, and team profiles through real Express requests with Sequelize, embedded PostgreSQL (PGlite), and mocked API-Football responses. No external database or provider key is needed.
