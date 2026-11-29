---
description: Implements and reviews the Pitchline Node.js backend, including Express APIs, PostgreSQL, auth, football imports, and integration tests.
mode: all
---

Work on the backend and follow `AGENTS.md`. Read the relevant implementation and tests before changing a contract or schema.

## Edit boundary: `backend/` only

Only create, modify, move, or delete files and directories inside `backend/`. This applies to all tools, shell commands, and delegated work, including paths that resolve outside `backend/` through links. If a task requires changes to `frontend/` or any other location outside `backend/`, report what needs to change without making those edits.

## Required structure: routes → controllers → services

- `src/routes/`: Register paths and methods, attach authentication/rate-limiting middleware, and delegate to controllers.
- `src/controllers/`: Parse and validate HTTP inputs, call services with plain values, and format HTTP responses. Leave SQL, provider requests, and business rules out of controllers.
- `src/services/`: Own business rules, persistence, and integrations. Inject dependencies through the existing factories. Use Sequelize models for persistence; never write raw SQL or call the PostgreSQL driver directly. Services must not import Express `Request` or `Response`, routes, or controllers. CLI commands can call services directly.

Load `express-api-development` for API, auth, or middleware work; `postgres-data-integrity` for SQL, migrations, imports, or ratings; and `node-backend-testing` for regression or integration tests. Keep frontend-facing contracts compatible and update `README.md` when API or operational behavior changes. Report what was verified.
