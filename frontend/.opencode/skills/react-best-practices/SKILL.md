---
name: react-best-practices
description: Use when building or reviewing React components, hooks, TanStack Query data flows, or Vite bundle performance.
---

# React best practices

- Derive display values in render; use effects to synchronize with external systems, and clean up subscriptions.
- Use TanStack Query for server state and separate authenticated query caches by session. Keep JWTs out of cache keys and logs.
- Avoid unnecessary request waterfalls while preserving real dependencies, such as verifying credentials before showing private data.
- Defer heavy route-only modules. Check the production build output before applying memoization or tuning chunk sizes.
- Reference: [Vercel React Best Practices](https://vercel.com/blog/introducing-react-best-practices).
