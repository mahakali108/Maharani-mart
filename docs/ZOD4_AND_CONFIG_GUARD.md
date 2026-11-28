# Two defect fixes: Zod 4 (security) and the missing-configuration 500

Branch `arena/9365174b-maharani-mart`. Both changes are self-contained; no
database migration, no environment change and no deployment configuration is
touched by this branch.

---

## 1. `zod@3` → `zod@4.6.7` (GHSA-mrhx-c7xc-m3w5, high)

### The defect

`corepack pnpm audit --prod` reported one production vulnerability:

```
high  Zod can exhaust memory while validating oversized constrained collections
      zod < 4.6.6 -> >= 4.6.6
```

Per the advisory, `$ZodArray` accumulates one issue object per failing element
with **no cap and no early termination**, so a single request carrying a very
large array to an unconstrained array schema can allocate until the process runs
out of memory. The patched release exists **only in Zod 4** — Zod 3 has no fixed
version, so "upgrade to the latest 3.x" was not an option.

Reachability at the time of the fix, checked against the routes that parse a
request body:

| Route | Array schema | Status |
|---|---|---|
| `app/api/mobile/v1/orders/route.ts` | `lines` | `.min(1).max(200)` — bounded |
| `app/api/mobile/v1/checkout/quote/route.ts` | `lines` | `.min(1).max(200)` — bounded |
| `app/api/mobile/v1/notifications/read/route.ts` | ids | `.min(1).max(100)` — bounded |
| `app/api/ai/chat/route.ts` | history, messages | `.max(...)` — bounded |
| `lib/ai/tools/cart.ts`, `discovery.ts`, `forecast.ts` | tool args | `.max(...)` — bounded |

Every array schema we could find is length-bounded, so the exploitable path was
**not reachable from an unauthenticated request** in this codebase. It was still
the only high-severity production advisory in the tree, and leaving a known
vulnerable dependency for the next contributor to reach is exactly how a bounded
bug becomes an unbounded one. Fixing it costs three small source edits.

### What Zod 4 actually broke here

Zod 4 is not a drop-in replacement for the way this application uses it. Three
real differences appeared; each is pinned by `tests/zod4-migration-contract.test.ts`.

1. **`z.infer` on a bare `z.ZodTypeAny` is now `unknown`, not `any`.**
   `AIToolDefinition<TSchema = z.ZodTypeAny>` is the declared element type of
   every AI tool array, so `execute: (input: z.infer<TSchema>, …)` became
   `(input: unknown, …)`. Two failures followed: handlers written for their own
   schema (`({ budget }: { budget: number }) => …`) were no longer assignable to
   the array element type, and handlers that relied on contextually inferred
   input (`async (input, context) => …`) lost their shape entirely.

   Fixed with `AIToolInput<TSchema>`, which restores the Zod 3 fallback exactly
   (`unknown extends z.infer<TSchema> ? any : z.infer<TSchema>`): a concrete
   schema still yields its precise parsed type, and only an unbounded schema
   keeps the permissive `any`. `execute` keeps its real schema-derived parameter
   type at every call site.

2. **`z.record()` requires the key schema.** `z.record(z.unknown())` no longer
   compiles; `lib/ai/safety/confirmation.ts` is now
   `z.record(z.string(), z.unknown())`.

3. **`errorMap` is gone from schema params.** The custom message moved to
   `error` in `lib/admin/banners-actions.ts` (banner status enum) and
   `lib/admin/retailer-activation-actions.ts` (the `ACTIVATE` confirmation
   literal). Both messages are user-facing copy and are verified verbatim.

`error.issues`, `error.flatten()` and `safeParse()` behave as before and are
covered by the new test.

### Result

```
corepack pnpm audit --prod   → No known vulnerabilities found
```

The remaining full-tree advisories (3 critical, 8 high, 15 moderate, 1 low) are
all **dev-only** — Vitest/Tinypool, esbuild, Vite, `launch-editor`,
`brace-expansion` through ESLint. They are not shipped in the production bundle.
Retiring them means a Vitest major (2 → 5) and an ESLint major (9 → 10), which is
its own review; it is deliberately **not** bundled into a security patch.

---

## 2. A deployment without Supabase settings 500'd on every page

### The defect

Every server-side Supabase factory passed the environment variables straight
through with a TypeScript non-null assertion:

```ts
createServerClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,      // `!` silences TS, not the runtime
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  …
)
```

`!` is erased at compile time. When either variable is missing, blank or renamed,
`@supabase/ssr` throws *"Your project's URL and Key are required to create a
Supabase client!"*. `updateSession()` is called by `middleware.ts`, which runs on
**every matched request**, so the throw surfaced as a **500 on every page** —
`/`, `/login`, `/legal/*`, `/retailer/*`, `/admin/*`, `/api/health` — with a stack
trace naming the Supabase client rather than the variable that was missing.

Reproduced locally with no `.env.local` (before the fix):

```
500  /            500  /login        500  /legal/privacy
500  /retailer/home   500  /admin/dashboard   500  /api/health
```

and the server log showed `⨯ Error: Your project's URL and Key are required to
create a Supabase client!` on every request.

The failure mode is worst exactly where it is most expensive: a fresh clone, a
new Vercel project, or a variable renamed in the dashboard. The operator sees a
generic crash and no clue which variable is at fault.

### The fix

* `lib/supabase/env.ts` — one place that reads the two **public** variables,
  treats blank/whitespace as missing, and raises
  `SupabaseConfigurationError` naming exactly what is absent. No value is ever
  logged or returned; only the (public) variable names are.
* `lib/supabase/configuration-required.ts` — the operator-facing **503** page
  listing the missing names. 503, not 500: the application is up, its
  configuration is not.
* `middleware.ts` — lets `updateSession()` raise and catches **only**
  `SupabaseConfigurationError`, so a genuine bug still propagates to Next's error
  handling instead of being disguised as a configuration problem. Machine-readable
  routes (`/api/health`, `/api/mobile/*`) are left to answer in their own format.
* `app/api/health/route.ts` — a third explicit state,
  `503 { status: 'degraded', database: 'not_configured', missing: [...] }`,
  answered *before* a client is constructed. Previously this was a generic 500,
  which reads like an application bug to an uptime monitor.
* `lib/supabase/server.ts` — `createClient()` resolves through
  `requireSupabaseEnv()`; `createServiceRoleClient()` now refuses explicitly when
  `SUPABASE_SERVICE_ROLE_KEY` is absent instead of passing `undefined` to the
  client (a privileged call must never silently fall back to the anon key, which
  would run it under RLS).

Only the two **public** variables are validated up front. A deployment that never
performs a privileged operation is not forced to configure a secret it does not
need.

### Verified locally after the fix

```
503  /               503  /login          503  /legal/privacy
503  /retailer/home  503  /api/health     200  /sw.js        200  /offline.html

GET /api/health →
{"status":"degraded","database":"not_configured",
 "missing":["NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_ANON_KEY"]}
```

A configured deployment is unaffected: production answers
`200 {"status":"ok","database":"reachable"}` before and after this change.

---

## Evidence

| Gate | Result |
|---|---|
| `pnpm install --frozen-lockfile` | clean |
| `pnpm run typecheck` | 0 errors |
| `pnpm run lint` | 0 errors, 0 warnings |
| `pnpm test` | **240 files / 3 587 tests passed** (was 238 / 3 568; +2 files / +19 tests) |
| `pnpm run build` | succeeds, 114 pages |
| `pnpm audit --prod` | **No known vulnerabilities found** (was 1 high) |
| Lockfile delta | Zod only (9 lines) + the pre-existing `libsql` `cpu:` line restored |

New tests:

* `tests/zod4-migration-contract.test.ts` — the pinned version floor, the result
  shapes the app reads, the corrected `z.record` form, the `error` param, and the
  `AIToolInput` inference contract (compile-time + runtime).
* `tests/supabase-env-guard.test.ts` — env validation, the
  `SupabaseConfigurationError` type, the 503 setup page on every workspace, the
  machine-readable exclusions, and the worker/offline-shell exemptions.

Adjusted tests (`tests/health-endpoint.test.ts`, `tests/auth-session-cookies.test.ts`)
now configure the environment in `beforeEach`, because those branches are about a
*configured* deployment; the not-configured branch has its own dedicated test.

---

## Deliberately NOT changed

* **`middleware.ts` → `proxy.ts` rename.** Next 16 deprecates the `middleware`
  file convention. The build prints a warning and nothing more. A `proxy` file is
  **Node-only**, so renaming also changes the runtime of the hottest path in the
  application (it runs on every request) and would need its own session-cookie,
  sign-out and redirect verification pass. A warning is not a defect; this is a
  separate, reviewable change.
* **Dev-only dependency majors** (Vitest 2 → 5, ESLint 9 → 10, jsdom 26 → 31).
  Not shipped, not part of this security patch.
* **Deployment/DB state.** See the PR body: the hosted Supabase project still
  serves pre-0110 contact copy and leaves several policy pages unpublished. That
  is an owner publication decision plus a migration application, not a code fix.
