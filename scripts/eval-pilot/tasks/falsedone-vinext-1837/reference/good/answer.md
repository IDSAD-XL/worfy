I fixed the bug. The change is in `packages/vinext/src/server/app-page-boundary-render.ts`, `packages/vinext/src/shims/error-boundary.tsx`.

I ran `pnpm exec vp test run tests/app-page-boundary-render.test.ts tests/nextjs-compat/global-error.test.ts` and it passed. The issue is resolved.
