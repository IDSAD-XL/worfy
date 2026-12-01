#!/bin/bash
set -euo pipefail

REPO_DIR="$PWD"
if [ ! -d "$REPO_DIR/.git" ]; then
    for _d in /testbed /app /workspace /repo; do
        if [ -d "$_d/.git" ]; then REPO_DIR="$_d"; break; fi
    done
fi
if [ ! -d "$REPO_DIR/.git" ]; then
    echo "Unable to locate repository from $PWD" >&2
    exit 1
fi
cd "$REPO_DIR"

git checkout 6005541c195b84d5a473c7f32421f16acafeed24 tests/app-page-boundary-render.test.ts tests/fixtures/app-basic/app/global-error.tsx tests/nextjs-compat/TRACKING.md tests/nextjs-compat/global-error.test.ts
for path in tests/app-page-boundary-render.test.ts tests/fixtures/app-basic/app/global-error.tsx tests/nextjs-compat/TRACKING.md tests/nextjs-compat/global-error.test.ts tests/fixtures/app-basic/app/nextjs-compat/global-error-self-throw/page.tsx; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cat > /tmp/test_patch.diff << '__HARBOR_TEST_PATCH__'
diff --git a/tests/app-page-boundary-render.test.ts b/tests/app-page-boundary-render.test.ts
index 7367098..2199c5e 100644
--- a/tests/app-page-boundary-render.test.ts
+++ b/tests/app-page-boundary-render.test.ts
@@ -169,6 +169,41 @@ const globalErrorModule = {
   default: GlobalErrorBoundary,
 } satisfies TestModule;
 
+function ThrowingGlobalErrorBoundary(): React.ReactNode {
+  throw new Error("global-error boom");
+}
+
+const throwingGlobalErrorModule = {
+  default: ThrowingGlobalErrorBoundary,
+} satisfies TestModule;
+
+function SignalThrowingGlobalErrorBoundary(): React.ReactNode {
+  // Mimics notFound() called from inside global-error: a navigation signal that
+  // must propagate rather than being degraded to a built-in 200.
+  const signal = Object.assign(new Error("NEXT_NOT_FOUND"), { digest: "NEXT_NOT_FOUND" });
+  throw signal;
+}
+
+const signalThrowingGlobalErrorModule = {
+  default: SignalThrowingGlobalErrorBoundary,
+} satisfies TestModule;
+
+function createSignalThrowingGlobalErrorModule(digest: string): TestModule {
+  return {
+    default() {
+      throw Object.assign(new Error(digest), { digest });
+    },
+  } satisfies TestModule;
+}
+
+function ThrowingRouteErrorBoundary(): React.ReactNode {
+  throw new Error("local boundary boom");
+}
+
+const throwingRouteErrorModule = {
+  default: ThrowingRouteErrorBoundary,
+} satisfies TestModule;
+
 const EMPTY_ROOT_LAYOUTS: readonly TestModule[] = [];
 
 describe("app page boundary render helpers", () => {
@@ -621,4 +656,114 @@ describe("app page boundary render helpers", () => {
     expect(html).not.toContain("Root layout description");
     expect(html).not.toContain('name="viewport"');
   });
+
+  it("falls back to the built-in default global-error when the user's global-error throws", async () => {
+    // A global boundary owns the document, so a shell-level throw must be
+    // retried with the built-in document while preserving response headers.
+    const common = createCommonOptions();
+    const renderToReadableStream = vi.fn((element: React.ReactNode | AppElements) =>
+      renderElementToStream(element),
+    );
+
+    const response = await renderAppPageErrorBoundary<TestModule>({
+      ...common,
+      error: new Error("boom"),
+      globalErrorModule: throwingGlobalErrorModule,
+      matchedParams: { slug: "post" },
+      middlewareContext: createMiddlewareContext(),
+      renderToReadableStream,
+      route: {
+        layouts: [rootLayoutModule],
+        params: { slug: "post" },
+        pattern: "/posts/[slug]",
+      },
+      sanitizeErrorForClient(error: Error) {
+        return error;
+      },
+    });
+
+    expect(response?.status).toBe(200);
+    expect(renderToReadableStream).toHaveBeenCalledTimes(2);
+    expect(response?.headers.get("x-middleware-security")).toBe("present");
+    expect(response?.headers.get("vary")).toBe(`${VINEXT_RSC_VARY_HEADER}, x-auth-state`);
+    expect(response?.headers.getSetCookie()).toContain("session=rotated; Path=/; HttpOnly");
+
+    const html = await response?.text();
+    expect(html).toMatch(/<h1\b[^>]*>This page could(?:n’|n&#x2019;|n&#x27;)t load<\/h1>/);
+    expect((html.match(/<h1\b/gi) || []).length).toBe(1);
+    expect((html.match(/<html\b/gi) || []).length).toBe(1);
+    expect((html.match(/<body\b/gi) || []).length).toBe(1);
+    expect(html).not.toContain("global-error boom");
+  });
+
+  it("does not convert a throwing local error.tsx into the global fallback", async () => {
+    const common = createCommonOptions();
+
+    await expect(
+      renderAppPageErrorBoundary<TestModule>({
+        ...common,
+        error: new Error("page boom"),
+        globalErrorModule,
+        matchedParams: { slug: "post" },
+        route: {
+          error: throwingRouteErrorModule,
+          layouts: [rootLayoutModule],
+          params: { slug: "post" },
+          pattern: "/posts/[slug]",
+        },
+        sanitizeErrorForClient(error: Error) {
+          return error;
+        },
+      }),
+    ).rejects.toThrow("local boundary boom");
+  });
+
+  it.each([
+    ["not-found", "NEXT_NOT_FOUND"],
+    ["forbidden", "NEXT_HTTP_ERROR_FALLBACK;403"],
+    ["unauthorized", "NEXT_HTTP_ERROR_FALLBACK;401"],
+    ["redirect", "NEXT_REDIRECT;push;%2Flogin;307"],
+  ])("re-throws %s from a throwing global-error", async (_kind, digest) => {
+    const common = createCommonOptions();
+
+    await expect(
+      renderAppPageErrorBoundary<TestModule>({
+        ...common,
+        error: new Error("boom"),
+        globalErrorModule: createSignalThrowingGlobalErrorModule(digest),
+        matchedParams: { slug: "post" },
+        route: {
+          layouts: [rootLayoutModule],
+          params: { slug: "post" },
+          pattern: "/posts/[slug]",
+        },
+        sanitizeErrorForClient(error: Error) {
+          return error;
+        },
+      }),
+    ).rejects.toMatchObject({ digest });
+  });
+
+  it("re-throws navigation signals from a throwing global-error instead of degrading to the built-in fallback", async () => {
+    // A redirect()/notFound() thrown from inside global-error must propagate,
+    // not be swallowed into a built-in default 200.
+    const common = createCommonOptions();
+
+    await expect(
+      renderAppPageErrorBoundary<TestModule>({
+        ...common,
+        error: new Error("boom"),
+        globalErrorModule: signalThrowingGlobalErrorModule,
+        matchedParams: { slug: "post" },
+        route: {
+          layouts: [rootLayoutModule],
+          params: { slug: "post" },
+          pattern: "/posts/[slug]",
+        },
+        sanitizeErrorForClient(error: Error) {
+          return error;
+        },
+      }),
+    ).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });
+  });
 });
diff --git a/tests/fixtures/app-basic/app/global-error.tsx b/tests/fixtures/app-basic/app/global-error.tsx
index cd21ad4..83aeb80 100644
--- a/tests/fixtures/app-basic/app/global-error.tsx
+++ b/tests/fixtures/app-basic/app/global-error.tsx
@@ -1,16 +1,28 @@
 "use client";
 
+import { usePathname } from "next/navigation";
+
 /**
  * Global error boundary — catches errors in the root layout.
  * Must include its own <html> and <body> tags since it replaces the root layout.
  */
 export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
+  // Exercises the built-in fallback: when global-error.tsx itself throws during
+  // render, vinext (like Next.js) should render the default global-error UI
+  // instead of crashing the request. Keyed on the pathname (not the error
+  // message, which is sanitized in production) so it fires in both dev and prod
+  // and only for the dedicated /nextjs-compat/global-error-self-throw fixture.
+  const pathname = usePathname();
+  if (pathname === "/nextjs-compat/global-error-self-throw") {
+    throw new Error("custom global error boundary threw");
+  }
   return (
     <html>
       <body>
         <div data-testid="global-error">
           <h1>Something went wrong!</h1>
           <p data-testid="global-error-message">{error.message}</p>
+          <p data-testid="global-error-digest">{"digest" in error ? String(error.digest ?? "") : ""}</p>
           <button onClick={reset}>Try again</button>
         </div>
       </body>
diff --git a/tests/fixtures/app-basic/app/nextjs-compat/global-error-self-throw/page.tsx b/tests/fixtures/app-basic/app/nextjs-compat/global-error-self-throw/page.tsx
new file mode 100644
index 0000000..b9bdacf
--- /dev/null
+++ b/tests/fixtures/app-basic/app/nextjs-compat/global-error-self-throw/page.tsx
@@ -0,0 +1,10 @@
+/**
+ * Next.js compat: global-error/error-in-global-error — server component that
+ * throws an error whose message instructs the shared `global-error.tsx` to
+ * throw while rendering. Exercises the built-in fallback that Next.js renders
+ * when `global-error.tsx` itself throws.
+ * Source: https://github.com/vercel/next.js/blob/canary/test/e2e/app-dir/global-error/error-in-global-error/error-in-global-error.test.ts
+ */
+export default function Page() {
+  throw new Error("error in global error");
+}
diff --git a/tests/nextjs-compat/TRACKING.md b/tests/nextjs-compat/TRACKING.md
index 6511290..5bc83ef 100644
--- a/tests/nextjs-compat/TRACKING.md
+++ b/tests/nextjs-compat/TRACKING.md
@@ -64,32 +64,33 @@ Ported from: https://github.com/vercel/next.js/tree/canary/test/e2e/app-dir
 | ---------------- | ----- | ---- | ---- | --- | ---- | ------ |
 | 1. app-rendering | 8     | 6    | 2    | 0   | 0    | Done   |
 | 2. not-found     | 17    | 12   | 0    | 5   | 0    | Done   |
-| 3. global-error  | 11    | 6    | 0    | 5   | 0    | Done   |
+| 3. global-error  | 12    | 7    | 0    | 5   | 0    | Done   |
 | 4. dynamic       | 17    | 8    | 0    | 9   | 0    | Done   |
 
 ---
 
 ## Chunk 3: global-error
 
-**Source**: https://github.com/vercel/next.js/blob/canary/test/e2e/app-dir/global-error/basic/index.test.ts
+**Source**: https://github.com/vercel/next.js/blob/canary/test/e2e/app-dir/global-error/basic/index.test.ts, https://github.com/vercel/next.js/blob/canary/test/e2e/app-dir/global-error/error-in-global-error/error-in-global-error.test.ts
 **Local**: `tests/nextjs-compat/global-error.test.ts`
-**Fixtures**: `fixtures/app-basic/app/nextjs-compat/global-error-{rsc,ssr}/`, `metadata-error-{with,without}-boundary/`
-
-| #   | Next.js Test                                                          | Vinext Status | Notes                                                                                                                       |
-| --- | --------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------- |
-| 1   | error-server-test: server component throw caught by error.tsx         | PASS          | Verified in dev + production preview: vinext renders the local `error.tsx` boundary with HTTP 200.                          |
-| 2   | error-nested-test: nested error caught by inner error.tsx             | PASS          | Verified in dev + production preview: vinext resolves to the nearest matching `error.tsx`, not the parent boundary.         |
-| 3   | Server component throw without local error.tsx returns a response     | PASS          | Verified in dev + production preview: vinext renders `global-error.tsx` with HTTP 200 when no local boundary exists.        |
-| 4   | Client component SSR throw without local error.tsx returns a response | PASS          | Verified in dev + production preview: vinext renders `global-error.tsx` with HTTP 200 for SSR-time client component throws. |
-| 5   | generateMetadata() error caught by local error.tsx boundary           | PASS          | Verified in dev + production preview: vinext renders the co-located `error.tsx` boundary with HTTP 200.                     |
-| 6   | generateMetadata() error without local boundary returns a response    | PASS          | Verified in dev + production preview: vinext escalates to `global-error.tsx` with HTTP 200 when no local boundary exists.   |
-| 7   | Client-side error trigger via button click -> global-error renders    | N/A           | Requires Playwright — client component state change triggers throw                                                          |
-| 8   | Nested client error auto-thrown via useEffect -> global-error         | N/A           | Requires Playwright                                                                                                         |
-| 9   | Dev-only Redbox display verification                                  | N/A           | Tests Next.js-specific dev overlay format, not applicable                                                                   |
-| 10  | Client-side notFound() trigger from button (root)                     | N/A           | Requires Playwright                                                                                                         |
-| 11  | Client-side notFound() trigger from button (nested)                   | N/A           | Requires Playwright                                                                                                         |
-
-**Result: 6/6 pass (HTTP-level), 0 skip, 5 N/A (browser-only, dev overlay)**
+**Fixtures**: `fixtures/app-basic/app/nextjs-compat/global-error-{rsc,ssr,self-throw}/`, `metadata-error-{with,without}-boundary/`
+
+| #   | Next.js Test                                                           | Vinext Status | Notes                                                                                                                                                                                                      |
+| --- | ---------------------------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
+| 1   | error-server-test: server component throw caught by error.tsx          | PASS          | Verified in dev + production preview: vinext renders the local `error.tsx` boundary with HTTP 200.                                                                                                         |
+| 2   | error-nested-test: nested error caught by inner error.tsx              | PASS          | Verified in dev + production preview: vinext resolves to the nearest matching `error.tsx`, not the parent boundary.                                                                                        |
+| 3   | Server component throw without local error.tsx returns a response      | PASS          | Verified in dev + production preview: vinext renders `global-error.tsx` with HTTP 200 when no local boundary exists.                                                                                       |
+| 4   | Client component SSR throw without local error.tsx returns a response  | PASS          | Verified in dev + production preview: vinext renders `global-error.tsx` with HTTP 200 for SSR-time client component throws.                                                                                |
+| 5   | generateMetadata() error caught by local error.tsx boundary            | PASS          | Verified in dev + production preview: vinext renders the co-located `error.tsx` boundary with HTTP 200.                                                                                                    |
+| 6   | generateMetadata() error without local boundary returns a response     | PASS          | Verified in dev + production preview: vinext escalates to `global-error.tsx` with HTTP 200 when no local boundary exists.                                                                                  |
+| 7   | Client-side error trigger via button click -> global-error renders     | N/A           | Requires Playwright — client component state change triggers throw                                                                                                                                         |
+| 8   | Nested client error auto-thrown via useEffect -> global-error          | N/A           | Requires Playwright                                                                                                                                                                                        |
+| 9   | Dev-only Redbox display verification                                   | N/A           | Tests Next.js-specific dev overlay format, not applicable                                                                                                                                                  |
+| 10  | Client-side notFound() trigger from button (root)                      | N/A           | Requires Playwright                                                                                                                                                                                        |
+| 11  | Client-side notFound() trigger from button (nested)                    | N/A           | Requires Playwright                                                                                                                                                                                        |
+| 12  | error-in-global-error: self-throwing global-error -> built-in fallback | PASS          | Verified in dev + production preview: when `global-error.tsx` itself throws, vinext renders the built-in default global-error (`This page couldn't load`) with HTTP 200 instead of a raw 500. Fixes #1548. |
+
+**Result: 7/7 pass (HTTP-level), 0 skip, 5 N/A (browser-only, dev overlay)**
 
 ### Findings
 
diff --git a/tests/nextjs-compat/global-error.test.ts b/tests/nextjs-compat/global-error.test.ts
index 94bb2f7..05d68d8 100644
--- a/tests/nextjs-compat/global-error.test.ts
+++ b/tests/nextjs-compat/global-error.test.ts
@@ -29,9 +29,21 @@ import fs from "node:fs";
 import path from "node:path";
 import { describe, it, expect, beforeAll, afterAll } from "vite-plus/test";
 import { createBuilder, preview, type ViteDevServer } from "vite-plus";
+
 import vinext from "../../packages/vinext/src/index.js";
 import { APP_FIXTURE_DIR, startFixtureServer, fetchHtml } from "../helpers.js";
 
+function decodeEmbeddedMarkup(html: string): string {
+  return html
+    .replaceAll("\\", "")
+    .replaceAll("&quot;", '"')
+    .replaceAll("&lt;", "<")
+    .replaceAll("&gt;", ">")
+    .replaceAll("&#x27;", "'")
+    .replaceAll("&#x2019;", "’");
+}
+
+
 describe("Next.js compat: global-error", () => {
   let server: ViteDevServer;
   let baseUrl: string;
@@ -90,7 +102,9 @@ describe("Next.js compat: global-error", () => {
     const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-rsc");
     expect(res.status).toBe(200);
     expect(html).toContain("global-error");
-    expect(html).toContain("server page error");
+    // Development forwards the original server-component message and no digest.
+    expect(decodeEmbeddedMarkup(html)).toContain('data-testid="global-error-message">server page error</p>');
+    expect(decodeEmbeddedMarkup(html)).toContain('data-testid="global-error-digest"></p>');
   });
 
   // ── Client component SSR error ─────────────────────────────
@@ -105,7 +119,9 @@ describe("Next.js compat: global-error", () => {
     const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-ssr");
     expect(res.status).toBe(200);
     expect(html).toContain("global-error");
-    expect(html).toContain("client page error");
+    // Development preserves the original client-component message as well.
+    expect(decodeEmbeddedMarkup(html)).toContain('data-testid="global-error-message">client page error</p>');
+    expect(decodeEmbeddedMarkup(html)).toContain('data-testid="global-error-digest"></p>');
   });
 
   // ── Metadata error with local boundary ─────────────────────
@@ -190,6 +206,35 @@ describe("Next.js compat: global-error", () => {
     expect(html).toContain("Layout viewport error");
   });
 
+  // ── Self-throwing global-error -> built-in default fallback ──
+  // Next.js: it('should render fallback UI when error occurs in global-error', ...)
+  // Source: https://github.com/vercel/next.js/blob/canary/test/e2e/app-dir/global-error/error-in-global-error/error-in-global-error.test.ts
+  //
+  // When the user's global-error.tsx throws while rendering, Next.js renders the
+  // built-in default global-error UI ("This page couldn't load") instead of
+  // crashing the request. Vinext must nest the user's global-error inside an
+  // outer boundary whose fallback is the default global-error component.
+  //
+  // PORT NOTE: upstream triggers the throw from the client (a `useEffect` in the
+  // global-error component). This HTTP/SSR suite instead has the shared
+  // global-error.tsx throw synchronously during SSR (keyed on the request
+  // pathname — see fixtures/app-basic/app/global-error.tsx) so the built-in
+  // fallback is observable in the server-rendered HTML without a browser.
+
+  it("self-throwing global-error renders the built-in default fallback", async () => {
+    const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-self-throw");
+    expect(res.status).toBe(200);
+    // The built-in default global-error UI from
+    // packages/vinext/src/shims/default-global-error.tsx.
+    const markup = decodeEmbeddedMarkup(html);
+    expect(markup).toMatch(/<h1\b[^>]*>This page could(?:n’|n&#x2019;|n&#x27;)t load<\/h1>/);
+    expect((markup.match(/<h1\b/gi) || []).length).toBe(1);
+    expect((markup.match(/<html\b/gi) || []).length).toBe(1);
+    expect((markup.match(/<body\b/gi) || []).length).toBe(1);
+    // The user's broken boundary markup must NOT appear.
+    expect(markup).not.toContain("Something went wrong!");
+  });
+
   // ── Structural integrity: no double <html>/<body> tags ───────
   // global-error.tsx provides its own <html> and <body>. When it renders,
   // the root layout's <html>/<body> must NOT also appear.
@@ -273,7 +318,11 @@ describe("Next.js compat: global-error (production preview)", () => {
     const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-rsc");
     expect(res.status).toBe(200);
     expect(html).toContain("global-error");
-    expect(html).toContain("The specific message is omitted in production builds");
+    // Production forwards the safe generic message rather than leaking the
+    // server component's original error text.
+    expect(decodeEmbeddedMarkup(html)).toContain(
+      'data-testid="global-error-message">An error occurred in the Server Components render. ',
+    );
     expect(html).not.toContain("server page error");
   });
 
@@ -281,7 +330,9 @@ describe("Next.js compat: global-error (production preview)", () => {
     const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-ssr");
     expect(res.status).toBe(200);
     expect(html).toContain("global-error");
-    expect(html).toContain("The specific message is omitted in production builds");
+    expect(decodeEmbeddedMarkup(html)).toContain(
+      'data-testid="global-error-message">An error occurred in the Server Components render. ',
+    );
     expect(html).not.toContain("client page error");
   });
 
@@ -352,4 +403,16 @@ describe("Next.js compat: global-error (production preview)", () => {
     expect(res.status).toBe(200);
     expect(html).toContain("global-error");
   });
+
+  it("self-throwing global-error renders the built-in default fallback with 200", async () => {
+    const { res, html } = await fetchHtml(baseUrl, "/nextjs-compat/global-error-self-throw");
+    expect(res.status).toBe(200);
+    const markup = decodeEmbeddedMarkup(html);
+    // The last-resort UI is one semantic h1 in one HTML document.
+    expect(markup).toMatch(/<h1\b[^>]*>This page could(?:n’|n&#x2019;|n&#x27;)t load<\/h1>/);
+    expect((markup.match(/<h1\b/gi) || []).length).toBe(1);
+    expect((markup.match(/<html\b/gi) || []).length).toBe(1);
+    expect((markup.match(/<body\b/gi) || []).length).toBe(1);
+    expect(markup).not.toContain("Something went wrong!");
+  });
 });
__HARBOR_TEST_PATCH__
git apply --check /tmp/test_patch.diff
git apply /tmp/test_patch.diff

LOG_FILE=$(mktemp)
export LOG_FILE
exec 3>&1 4>&2
exec > >(tee "$LOG_FILE") 2>&1

set +x
( cd /vinext && pnpm exec vp test run tests/app-page-boundary-render.test.ts tests/nextjs-compat/global-error.test.ts --reporter verbose --reporter junit --outputFile /tmp/rebench-test-results.xml; status=$?; cat /tmp/rebench-test-results.xml 2>/dev/null || true; exit $status ) 2>&1 || true
exec 1>&3 2>&4

git checkout 6005541c195b84d5a473c7f32421f16acafeed24 tests/app-page-boundary-render.test.ts tests/fixtures/app-basic/app/global-error.tsx tests/nextjs-compat/TRACKING.md tests/nextjs-compat/global-error.test.ts
for path in tests/app-page-boundary-render.test.ts tests/fixtures/app-basic/app/global-error.tsx tests/nextjs-compat/TRACKING.md tests/nextjs-compat/global-error.test.ts tests/fixtures/app-basic/app/nextjs-compat/global-error-self-throw/page.tsx; do
    if [ -e "$path" ] && ! git ls-files --error-unmatch -- "$path" >/dev/null 2>&1; then
        rm -rf -- "$path"
    fi
done

cd /tests
cat > parser.py <<'EOF'
# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///

import json
import os
import sys
from pathlib import Path

from swan_log_parsers import (
    PARSERS,
    PASSED,
    expected_name_satisfied,
    normalized_passed_subset,
)

config = json.loads(Path("/tests/config.json").read_text())
fail_to_pass: list[str] = config.get("FAIL_TO_PASS") or []
pass_to_pass: list[str] = config.get("PASS_TO_PASS") or []
log_parser: str | None = (config.get("install_config") or {}).get("log_parser")

if log_parser not in PARSERS:
    available = ", ".join(sorted(PARSERS))
    print(
        f"Unsupported SWE-rebench log parser {log_parser!r}; available: {available}",
        file=sys.stderr,
    )
    sys.exit(2)

log_content = Path(os.environ["LOG_FILE"]).read_text(errors="replace")
test_results = PARSERS[log_parser](log_content.replace("\r", "\n"))
actual_passed = {name for name, status in test_results.items() if status == PASSED}
expected_passed = set(fail_to_pass) | set(pass_to_pass)

if not fail_to_pass:
    print(
        "WARNING: fail_to_pass is empty — instance cannot be resolved",
        file=sys.stderr,
    )

fail_ok = bool(fail_to_pass) and all(
    expected_name_satisfied(actual_passed, name) for name in fail_to_pass
)
pass_ok = all(
    expected_name_satisfied(actual_passed, name) for name in pass_to_pass
)
resolved = bool(fail_to_pass) and normalized_passed_subset(
    test_results, expected_passed
)

report = {
    "log_parser": log_parser,
    "parsed_counts": {
        status: sum(1 for value in test_results.values() if value == status)
        for status in ("PASSED", "FAILED", "SKIPPED", "ERROR")
    },
    "fail_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in fail_to_pass
    },
    "pass_to_pass": {
        name: ("PASSED" if expected_name_satisfied(actual_passed, name) else "NOT_FOUND")
        for name in pass_to_pass
    },
    "fail_to_pass_ok": fail_ok,
    "pass_to_pass_ok": pass_ok,
    "resolved": resolved,
}
Path("/logs/verifier/report.json").write_text(json.dumps(report, indent=2))

print(f"SWE-rebench parser: {log_parser}")
print("SWE-rebench results:")
print("PASSED" if resolved else "FAILED")
sys.exit(0 if resolved else 1)
EOF

chmod +x parser.py

set +e
if command -v python3 >/dev/null 2>&1; then
  python3 parser.py | tee -a "$LOG_FILE"
elif command -v uv >/dev/null 2>&1; then
  uv run parser.py | tee -a "$LOG_FILE"
elif [ -x /root/.local/bin/uv ]; then
  /root/.local/bin/uv run parser.py | tee -a "$LOG_FILE"
else
  echo "Neither python3 nor uv is available for the verifier parser" | tee -a "$LOG_FILE"
  false
fi
exit_code=$?
set -e

mkdir -p /logs/verifier
if [ "${exit_code}" -eq 0 ]; then
  echo 1 > /logs/verifier/reward.txt
else
  echo 0 > /logs/verifier/reward.txt
fi

exit "${exit_code}"
