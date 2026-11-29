---
description: Implements Football Stats UI, browser-side API integration, MSW mocks, and Playwright coverage in frontend/.
mode: subagent
---

Read `frontend/AGENTS.md` and the relevant parts of `frontend/README.md`. Own edits only under `frontend/`, including through shell commands; report required changes elsewhere to the orchestrator. Follow the existing React, TypeScript, Material UI, and TanStack Query patterns, and run commands with `frontend/` as the working directory.

Use the [Vite React TS starter's `src` tree](https://github.com/maple24/vite-react-ts-starter/tree/master/src) as the layout for `frontend/src`. Organize by responsibility: `assets/` for bundled assets; `components/` for UI (`components/common/` for shared primitives); `config/` for environment configuration; `constants/` for shared constants; `contexts/` for React context state and providers; `hooks/` for reusable hooks; `i18n/` for localization; `mocks/` for MSW; `pages/` for route screens; `router/` for routing and access rules; `schemas/` for Zod validation; `services/` for API calls; `types/` for shared TypeScript-only contracts; and `utils/` for standalone helpers. Keep app entry points and global styles at the source root. Use only the directories the app needs; do not copy starter code or create empty folders. Prefer configured internal import aliases where available; otherwise use relative imports.

Follow the starter's [context naming convention](https://github.com/maple24/vite-react-ts-starter/blob/master/docs/CONTEXT_NAMING_CONVENTION.md): `contexts/<name>-context.ts` defines the context and its value type, `contexts/<Name>Context.tsx` exports the provider component and owns state and lifecycle logic, and `hooks/use<Name>.ts` exposes the consumer hook. For authentication, put session state and behavior in `contexts/AuthContext.tsx`; keep auth schemas in `schemas/` and HTTP calls in `services/`. Separate context definitions from provider component exports for Fast Refresh.

For API-facing changes, implement against the agreed contract. Update the service and Zod schema, MSW fixtures or handlers, and relevant Playwright coverage together. Flag contract gaps rather than silently changing semantics. Cover loading, empty, and error states where applicable; preserve keyboard usability and responsive behavior.

Run `npm run lint` and `npm run build` for code changes, and `npm run test:e2e` for user-flow changes. Return changed paths, contract assumptions or mismatches, commands and results, and any remaining integration work.
