---
name: express-api-development
description: Use when adding or reviewing Express 5 routes, controllers, REST response contracts, JWT auth, or middleware in the backend.
---

# Express API development

1. Trace the request from `src/app.ts` to its router, controller, and service. Check which middleware runs before the handler and look at the existing frontend or API tests before changing response fields or status codes.
2. Keep routers declarative. Validate untrusted body, path, and query values with Zod before acting on them. Pass plain values to services; keep Express request and response objects at the HTTP boundary.
3. Await service calls in async handlers. Express 5 forwards rejected handler promises to the error middleware. Use the existing `HttpError` and centralized JSON error handling for expected failures; return generic responses for internal errors. Keep passwords, hashes, bearer tokens, connection strings, and provider keys out of logs and responses.
4. Keep protected routes behind `authenticate`. Enforce resource-level permission checks on the server when a resource belongs to a user. Preserve JWT signature and claim verification, salted password hashing, and the request/concurrency limits around auth.
5. Verify a successful request and the relevant failure cases: invalid input, missing auth, or denied access. Update the API documentation alongside contract changes.

References: [Express 5 error handling](https://expressjs.com/en/guide/error-handling.html), [Node.js Best Practices: layering and error handling](https://github.com/goldbergyoni/nodebestpractices#table-of-contents).
