---
name: playwright-user-flows
description: Use when planning, writing, or debugging Playwright tests for routes, login, sign-up, expiry, theme, or sidebar behavior.
---

# Playwright user flows

- Use `npm run test:e2e` from `frontend`; Playwright starts Vite with MSW enabled.
- Assert visible outcomes with role and label locators. Use Playwright’s clock for expiry instead of real-time sleeps.
- Isolate browsers between tests. Use demo accounts only and do not log access tokens.
- When a test fails, inspect the retained trace and determine whether the application or the test is wrong before proposing a fix.
- Reference: [Playwright Test Agents](https://playwright.dev/docs/test-agents).
