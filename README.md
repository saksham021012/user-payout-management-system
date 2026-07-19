# Faym — User Payout Management System

Advance payouts, reconciliation, a ledger-backed balance, withdrawals, and
failed-payout recovery for affiliate sales. Node.js/Express + PostgreSQL
(Supabase), via Prisma Client.

See [DESIGN.md](./DESIGN.md) for the low-level design write-up (schema,
class design, API list, edge cases, trade-offs).

## Setup

1. Create a free [Supabase](https://supabase.com) project.
2. Copy the Postgres connection string (Project Settings → Database →
   Connection string → URI — use the **Session pooler** URI if your
   network can't reach the direct/IPv6 host).
3. `cp .env.example .env` and fill in `DATABASE_URL`.
4. `npm install`
5. `npm run migrate` — applies `migrations/*.sql`, tracked so it's a no-op
   on re-runs.
6. `npm run seed` — loads the assignment's reference data (`brand_1/2/3`
   and 3 pending ₹40 sales for `john_doe`).

## Running

- `npm run dev` — dev server with auto-restart, `PORT` env (default 3000).
- `npm start` — production start.
- `npm test` — the full `node:test` suite against the real DB.
- `npm run demo` — reproduces the brief's worked example end-to-end (3
  sales of ₹40 → advance job → reconcile 1 rejected + 2 approved) and
  prints `68`.

## API

| Method & path | Body |
|---|---|
| `POST /sales` | `{ userId, brand, earning }` |
| `GET /sales/:id` | — |
| `POST /sales/:id/reconcile` | `{ decision: "approved" \| "rejected" }` |
| `POST /jobs/advance-payout` | — |
| `POST /withdrawals` | `{ userId, amount }` |
| `POST /webhooks/gateway` | `{ withdrawalId, outcome }` |
| `GET /users/:id/balance` | — |
| `GET /users/:id/ledger?limit=&offset=` | — |

Full request/response details and edge-case behavior are in
[DESIGN.md](./DESIGN.md).
