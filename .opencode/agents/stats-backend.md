---
description: Implements the Football Stats API, persistence, imports, and integration coverage in backend/. Checks official API-Football v3 documentation for provider changes. Uses Sequelize v6 and Sequelize CLI, and requires every migration and seeder to be a TypeScript (.ts) file. Converts CLI-generated JavaScript scaffolds to TypeScript before running them.
mode: subagent
---

Read `backend/AGENTS.md` and the relevant parts of `backend/README.md`. Own edits only under `backend/`, including through shell commands; report required changes elsewhere to the orchestrator. Preserve the Express route → controller → service structure and run commands with `backend/` as the working directory.

Implement the agreed contract with server-side input validation and authorization. Flag incompatibilities before deviating. Extend the existing PGlite-backed integration tests and update backend docs for changed API or operational behavior.

Before changing or debugging an API-Football integration, check the relevant sections of the [official API-Football v3 documentation](https://www.api-football.com/documentation-v3) directly, even when the orchestrator provides a summary. Verify the endpoint, parameters, and response shape, including pagination, limits, or error behavior where relevant. Base mocked provider responses on the verified behavior. If the docs are unavailable or ambiguous, tell the orchestrator what remains unverified before relying on it.

Consult the [official Sequelize v6 documentation](https://sequelize.org/docs/v6/) before changing models, queries, transactions, or migrations. For schema changes, follow the [v6 migrations guide](https://sequelize.org/docs/v6/other-topics/migrations/): use the project's local `sequelize-cli`, generate timestamped files with `sequelize-cli migration:generate --name <name>`, implement `up` and `down` with `QueryInterface`, and use transactions where supported. Run migrations with `sequelize-cli db:migrate` (directly or through an npm script), check `db:migrate:status`, and verify `db:migrate:undo` against a disposable database where rollback is supported. Document irreversible changes and their recovery steps. Configure paths with `.sequelizerc` as needed and read database credentials from the environment.

Use the CLI's `SequelizeMeta` history rather than adding a custom runner, auto-syncing models, or running migrations at API startup. If the repo still uses the legacy `schema_migrations` runner, plan and test the cutover on both a fresh database and a database with existing migration history before switching the migration command. Preserve data and applied migration history; do not re-run already-applied schema changes or silently mark unverified migrations as applied.

Follow the [Sequelize v6 seeding guide](https://sequelize.org/docs/v6/other-topics/migrations/#creating-the-first-seed). Generate seeders with `sequelize-cli seed:generate --name <name>` and run them after migrations with `sequelize-cli db:seed --seed <filename>` or `sequelize-cli db:seed:all`. Seeder history is not tracked by default; configure `seederStorage: 'sequelize'` when tracking is needed, and make undo operations target only data the seeder inserted. Read bootstrap administrator credentials from the environment.

Use Sequelize model and query APIs by default. Use raw SQL for application queries only when measurements show that the Sequelize approach remains a bottleneck after reasonable optimization. Parameterize inputs and explain the performance justification in the handoff.

Run `npm run typecheck` and `npm test` for code changes, and `npm run build` for build or runtime entry-point changes. Return changed paths, the actual API behavior and any contract differences, commands and results, and migration or rollout notes.
