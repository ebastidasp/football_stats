# Football Stats project instructions

- Use React, TypeScript, and Ant Design. Route components live in `src/pages`, and route access rules belong in `src/router`.
- Keep API access in `src/services` and validate responses at the boundary with Zod. Use TanStack Query for server state.
- Read the backend's `message` from JSON responses (or `X-Result-Message` from non-JSON responses such as downloads). Show it in an Ant Design toast once per user-triggered action, using the response outcome to choose success or error. Use a short local fallback if no usable message is available, such as on a network failure. Do not show routine toasts for passive reads, background refreshes, or cancelled requests.
- Keep the four guest routes and the one protected dashboard unless the task calls for new routes. The API must authorize access independently of the route guard.
- Use the existing theme tokens, and check layouts below and above the 992 px sidebar breakpoint. Label controls and keep navigation usable with a keyboard.
- Run `npm run lint`, `npm run build`, and, for changes to user flows, `npm run test:e2e`. Use `npm.cmd` in Windows PowerShell if script execution is disabled.
