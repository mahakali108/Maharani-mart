# Environment variables (Neon + Supabase + Vercel)

Authoritative template: [`.env.local.example`](../../.env.local.example).

## Server-only (never `NEXT_PUBLIC_`)

| Variable | Required | Used by | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes (Neon runtime) | `lib/db/client.ts` | Neon **pooled** host. Must include `sslmode=require` (or stronger). |
| `DATABASE_URL_UNPOOLED` | Recommended | `scripts/neon/schema.mjs` | Neon **direct** host, used for DDL/migrations. |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes for admin/export paths | existing admin code, `scripts/neon/data.mjs` | Server-only. Never imported by `lib/db`. |
| `MAHA_DB_ENV` | Optional | logging / operator clarity | Declares which database this deployment points at. Grants nothing. |
| `NEON_QUERY_TIMEOUT_MS` | Optional | `lib/db/client.ts` | Default 8000, max 60000. |
| `NEON_TRANSACTION_TIMEOUT_MS` | Optional | `lib/db/client.ts` | Default 15000, max 120000. |
| `NEON_POOL_MAX` | Optional | `lib/db/client.ts` | Default 5, max 20 connections per instance. |
| `BUSINESS_DATA_BACKEND` | Optional | `lib/business/backend.ts` | `supabase` (default when unset) or `neon`. Chooses which store serves the paths that have a Neon implementation. Any other value throws — an unknown setting never picks a database silently. Server-only; there is no public equivalent. |

## Public (browser-visible, safe by definition)

| Variable | Required | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Public project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Public anon key; RLS/Supabase Auth enforce access. |
| `NEXT_PUBLIC_SITE_URL` | Yes | Auth email redirect base. |

## Hard rules (enforced, not just documented)

1. **No `NEXT_PUBLIC_*DATABASE*` / `*NEON*` / `*SECRET*` variable.**
   `readDatabaseConfig()` throws `DatabaseConfigurationError` naming the variable
   if one exists. `tests/neon-config.test.ts` proves it.
2. **No production values in `.env.local.example`.** It contains placeholders
   only; no connection string or key from any real project appears in this
   repository.
3. **`.env*` is gitignored.** Do not commit a filled environment file.
4. **Separate databases per environment.** A local run must never point at the
   production branch. The migration CLIs refuse a production-looking host unless
   `--allow-production` is passed explicitly.
5. **Never paste a secret into chat, an issue or a PR.** Configure Vercel →
   Project → Settings → Environment Variables yourself.

## Vercel configuration (owner action)

* Add the table above to *Production* and *Preview* with different values.
  Preview should point at a Neon development/staging branch.
* Keep `SUPABASE_SERVICE_ROLE_KEY` limited to the environments that need it.
* **This branch does not modify Vercel environment variables.** Doing so requires
  explicit authorization.

## Local verification without touching a real database

```bash
npm run typecheck
npx vitest run tests/neon-*        # real SQL on PGlite; no credentials needed
node scripts/neon/schema.mjs --status   # requires DATABASE_URL_UNPOOLED
```

The cutover switch defaults to `supabase`, so an environment without
`BUSINESS_DATA_BACKEND` behaves exactly as before. Setting it to `neon` moves only
the paths listed in `docs/neon/PORTED_PATHS.md`; everything else still reads Supabase,
and `docs/neon/REMAINING_SUPABASE_REFERENCES.md` keeps counting them.

If `DATABASE_URL` is unset, the application's database layer fails with a
`DatabaseConfigurationError` naming the variable — not a stack trace from inside
the driver, and never a value.
