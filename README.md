# Next Set

[![Next Set CI](https://github.com/bayush114/next-set/actions/workflows/next-set.yml/badge.svg)](https://github.com/bayush114/next-set/actions/workflows/next-set.yml)

**An offline-first workout log designed to minimize time spent entering sets.**

React · TypeScript · Cloudflare Workers · D1 · IndexedDB

The app prefills previous workouts, records sets with one tap, and keeps a durable history. Its cloud sync design emphasizes retry-safe writes and account isolation.

## Architecture

```mermaid
flowchart LR
  UI["React workout UI"] --> IDB["IndexedDB records + outbox"]
  IDB --> SYNC["Authenticated sync API"]
  SYNC --> D1["D1 / SQLite"]
  D1 --> SYNC
  SYNC --> IDB
  SW["Service worker"] --> UI
```

**Validation scope** — Playwright exercises a built Worker with local D1, a service worker and isolated browser contexts. The test accounts are synthetic. Hosted sign-in and physical phone behavior still require hands-on validation.

<details>
<summary>Offline history on a phone-sized screen</summary>

<img src="docs/offline-history.jpg" width="300" alt="A synthetic workout in offline history with one pending upload">

</details>

## Related project: Job Compass

[Job Compass](https://github.com/bayush114/New_Chat_Repo) now has its own repository. It tracks applications and interviews, ranks postings, and imports Greenhouse, Lever and Ashby feeds. See its [Docker and browser checks](https://github.com/bayush114/New_Chat_Repo/actions/runs/51858815054).

## Features
- Prefilled sets and one-tap completion, with editable weights and reps.
- Saved routines plus optional Push/Pull/Legs starting templates.
- Immutable session history and repeat-with-suggestions actions.
- Configurable target reps and weight increments. Suggestions require every planned set to be completed at target, at a consistent weight. Nothing is increased automatically.
- Body-weight, daily training-volume, and exercise-weight charts with accessible value tables.
- ChatGPT sign-in, D1 persistence, per-user authorization, and account-specific IndexedDB storage.
- Offline application shell and queued writes, retried while the app is open and connected.
- JSON import/export and explicit migration of original `next-set-v1` localStorage data.

## Stack
React, TypeScript, Vinext/Vite, Cloudflare Workers, D1/SQLite, Drizzle migrations, IndexedDB, and a service worker. Hosted authentication is supplied by Sites; authentication secrets are not stored in this repository.

## Local development
Use Node 24 and pnpm 11.25.0. The checked-in hosting configuration declares the local DB binding without a production database ID.

1. `pnpm install --frozen-lockfile`
2. `pnpm build`
3. Apply `drizzle/0000_chilly_tag.sql` locally using the command below.
4. `pnpm dev`

```
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_chilly_tag.sql
```

The development sign-in works only on loopback. Portable production builds ignore identity headers by default. Managed Sites supplies authenticated identity through its gateway. Never expose a Worker configured to trust gateway headers directly to the internet. The browser suite simulates that boundary on loopback with synthetic accounts and a fresh database. It also checks that the default portable build ignores those headers.

## Validation

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

The browser suite needs localhost ports 18741 and 18742. Use `PW_CHANNEL=chrome pnpm test:e2e` with installed Chrome. Test databases are isolated under `.sites-runtime`. The tests cover offline reload, closing and reopening a tab, retry after a lost acknowledgement, two browser contexts and switching accounts. Core tests exercise byte limits, pagination, progression rules, SQLite uniqueness and origin checks.

### Device checklist

1. Sign in on device A with a test account. Wait for **Cloud up to date** and **Offline shell active** in Settings.
2. Switch to airplane mode, finish one synthetic workout and check that one upload is pending. Close and reopen the app offline. Verify the workout and pending count.
3. Reconnect and tap Sync now twice. Check that the queue empties and the session appears once. Sign in on device B and verify the same sets and weights.
4. Switch device B to a different test account. Verify the first account's draft and sessions are absent. Switch back and check the original session is intact.

## Sync design
The local IndexedDB transaction adds immutable records and outbox IDs together. The server uses a unique `(user_id, record_id)` index. Retrying an accepted upload is safe. Pulls use a sequence cursor, scoped to the authenticated account. Saving a revised routine creates another template rather than overwriting other devices' versions. Unfinished workouts remain device-local. Every upload and pull carries the account expected by the client. The API rejects a mismatch with the authenticated identity before touching the database. Clients that predate this check need a reload. Uploads are limited to 50 records and 1 MiB of UTF-8 JSON. A missing or inconsistent acknowledgement leaves the local queue intact.

## Limits
Cloud sync requires sign-in and connectivity. Automatic retries run while the app is open, not as guaranteed OS background tasks. Offline reopening requires a successful online load and service-worker activation. Clearing browser storage removes unuploaded data. Local-mode logs are separate from signed-in records; use export/import to move them. Charts use UTC dates for aggregation. This version does not include history deletion or editing, kg units, or automatic conflict resolution for editable sessions because saved sessions are immutable.

## Privacy and deployment
API responses are never cached by the service worker. Cached HTML contains no account identity or workout data; device records live in account-specific IndexedDB buckets. Signing out removes the remembered offline account pointer. An offline device can display the last remembered account until sign-out. Use a private device and export pending records before clearing site data.
