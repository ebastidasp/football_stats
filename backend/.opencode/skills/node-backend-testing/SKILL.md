---
name: node-backend-testing
description: Use when adding or debugging Node.js backend integration tests for routes, auth, PostgreSQL migrations, API-Football sync, or team Elo.
---

# Node.js backend testing

Follow `tests/backend.test.ts`: use `node:test`, `node:assert/strict`, PGlite for isolated PostgreSQL integration tests, and a fake `fetch` for API-Football. Start `createApp` on an ephemeral loopback port for HTTP tests and close the server and database in teardown. Set up only the fixtures the test needs.

- **HTTP and auth:** Assert public status codes and response payloads for both success and expected failures. Use the real router and middleware for contract checks.
- **Migrations:** Test both a fresh schema and an upgrade containing representative data when the change touches existing rows.
- **Imports and ratings:** Assert observable database state or API responses after a repeat import, score correction, provider error, or transaction rollback, as applicable. Use fixed match times and IDs for deterministic Elo fixtures.

Run `npm run typecheck` and `npm test` from `backend/`. Distinguish an embedded PostgreSQL test from a check against the deployed server or a live provider import.

References: [Node.js Best Practices: testing and quality](https://github.com/goldbergyoni/nodebestpractices#4-testing-and-overall-quality-practices), [Node.js test runner](https://nodejs.org/api/test.html).
