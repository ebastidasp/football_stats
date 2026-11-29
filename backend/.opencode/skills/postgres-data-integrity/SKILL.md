---
name: postgres-data-integrity
description: Use when changing PostgreSQL queries, numbered migrations, API-Football imports, or persisted team Elo ratings.
---

# PostgreSQL data integrity

1. Read `src/database.ts`, the definitions in `src/models/`, and the existing migrations. Use Sequelize QueryInterface for numbered forward migrations; preserve already-applied migration behavior. Test upgrades from the previous version when existing data needs a backfill.
2. Use Sequelize models, associations, and operators for database access. Do not use raw SQL, literals, or direct driver calls. Allowlist sortable fields and enforce uniqueness and referential integrity with database constraints.
3. Use `db.sequelize.transaction` and pass its `transaction` to every participating model or QueryInterface call. For football writes that affect derived ratings, preserve the shared row lock.
4. Keep provider requests outside database transactions, with a timeout and response validation. Upsert using stable provider IDs, and keep match updates and Elo rebuilding in the same transaction. Recalculate Elo in deterministic kickoff order so repeated imports, corrections, and older results are accounted for once.
5. Check rollback on failure, repeat imports, and how the migration handles existing data. Use an isolated database for verification.

References: [Sequelize querying](https://sequelize.org/docs/v6/core-concepts/model-querying-basics/), [Sequelize transactions](https://sequelize.org/docs/v6/other-topics/transactions/), [Sequelize Query Interface](https://sequelize.org/docs/v6/other-topics/query-interface/).
