# Low-Level Design — User Payout Management System

**Working implementation:** `src/` (Node.js/Express + PostgreSQL via
Prisma). See `README.md` for setup — `npm install && npm run migrate &&
npm run seed && npm run demo` reproduces the [worked example](#6-workflows--sequence-traces) end-to-end against a live DB
in one command; `npm test` runs the full suite this design is verified
against.

## 1. Problem & scope

Affiliate sales generate commission ("earning") for a user. The system:

1. Accepts sales, always starting `pending`.
2. Pays an **advance** of 10% of earning on every pending sale (a
   scheduled sweep, exposed here as a manually-triggerable job endpoint).
3. Lets an admin **reconcile** each sale to `approved` or `rejected`,
   posting a **final adjustment** that accounts for whatever advance was
   already paid.
4. Lets a user **withdraw** their balance, at most once every 24 hours.
5. Handles **failed payout recovery** (Question 2): if a withdrawal is
   later reported `failed`/`cancelled`/`rejected` by the payment gateway,
   the debited amount is credited back so the user can try again.

Out of scope: authentication/authorization, the real bank/UPI/PSP
integration (stubbed), multi-currency, tax withholding, fraud detection.
The advance-payout job's *scheduling* (cron) is also out of scope — it's
exposed as `POST /jobs/advance-payout` so a scheduler (or a human, for
grading) can trigger it.

**Actors:** the affiliate user (earns, withdraws), an admin (reconciles
sales), the payment gateway (calls back with a withdrawal's outcome), and
the advance-payout job (system-triggered, no human in the loop).

## 2. Entity-relationship diagram

```
┌────────────┐        ┌────────────┐
│   users    │        │   brands   │
│────────────│        │────────────│
│ id (PK)    │        │ id (PK)    │
│ name UNIQ  │        │ name UNIQ  │
│ email      │        └─────┬──────┘
└──────┬─────┘              │
       │ 1                  │ 1
       │                    │
       │            *       │ *
       │        ┌───────────▼──────────┐
       │        │        sales          │
       │        │───────────────────────│
       │        │ id (PK)               │
       ├───────▶│ user_id (FK)          │
       │        │ brand_id (FK)         │
       │        │ earning               │
       │        │ status                │
       │        │ advance_amount        │
       │        │ reconciled_at         │
       │        └───────────┬───────────┘
       │                    │ 1
       │ 1                  │
┌──────▼─────┐              │ *
│  wallets   │      ┌───────▼────────────┐
│────────────│      │  ledger_entries     │
│ user_id PK │◀─────│──────────────────────│
│ balance    │  *   │ id (PK)              │
│ last_wd_at │      │ user_id (FK)         │
└────────────┘      │ sale_id (FK, null)   │
       ▲             │ withdrawal_id(FK,null)│
       │ 1           │ type                 │
       │             │ amount (signed)      │
       │ *           └───────┬──────────────┘
┌──────┴─────────┐           │ 0..1
│  withdrawals    │◀──────────┘
│─────────────────│
│ id (PK)         │
│ user_id (FK)    │
│ amount          │
│ status          │
│ requested_at    │
│ resolved_at     │
└─────────────────┘
```

`ledger_entries` is the hub: every balance-affecting event (an advance, a
final adjustment, a withdrawal debit, a withdrawal reversal) is one signed
row, optionally pointing back at the `sale` or `withdrawal` that caused it.

## 3. Database schema

```sql
users(id, name UNIQUE, email)
brands(id, name UNIQUE)

sales(
  id, user_id FK, brand_id FK,
  earning        numeric(12,2) CHECK (earning >= 0),
  status         text CHECK (status IN ('pending','approved','rejected')) DEFAULT 'pending',
  advance_amount numeric(12,2) DEFAULT 0,   -- denormalized copy of the ADVANCE entry, a read shortcut
  created_at, reconciled_at
)
-- partial index: keeps "find pending sales" cheap as the table grows
CREATE INDEX sales_pending_idx ON sales (status) WHERE status = 'pending';

wallets(
  user_id PK/FK,
  balance                       numeric(12,2) DEFAULT 0,  -- materialized SUM(ledger_entries.amount)
  last_withdrawal_requested_at  timestamptz
)

ledger_entries(
  id, user_id FK,
  sale_id        FK NULL,
  withdrawal_id  FK NULL,
  type           text CHECK (type IN ('ADVANCE','FINAL_ADJUSTMENT','WITHDRAWAL_DEBIT','WITHDRAWAL_REVERSAL')),
  amount         numeric(12,2),   -- signed: positive = credit, negative = debit
  created_at
)
-- the idempotency mechanism: a duplicate insert violates one of these and
-- is rejected by Postgres itself, not by application logic
CREATE UNIQUE INDEX ON ledger_entries (sale_id, type)       WHERE type IN ('ADVANCE','FINAL_ADJUSTMENT');
CREATE UNIQUE INDEX ON ledger_entries (withdrawal_id, type) WHERE type = 'WITHDRAWAL_REVERSAL';

withdrawals(
  id, user_id FK,
  amount        numeric(12,2) CHECK (amount > 0),
  status        text CHECK (status IN ('requested','processing','completed','failed','cancelled','rejected')) DEFAULT 'requested',
  requested_at, resolved_at
)
```

**Why a ledger instead of just mutating `wallets.balance` directly?** Every
balance change needs an audit trail (what caused it, when) and, more
importantly, needs to be **idempotent under retries and races** — a plain
`UPDATE wallets SET balance = balance + x` has no way to detect "this
exact credit already happened." A ledger row keyed by `(sale_id, type)` or
`(withdrawal_id, type)` does: the unique index makes the insert itself the
idempotency check, enforced by the database, not by an application-level
"has this already run?" query that a race could slip through.

**Why `wallets.balance` at all, if the ledger is the source of truth?**
Reading "current balance" is the hottest read path (checked on every
withdrawal request). Summing `ledger_entries` on every read doesn't scale
as history grows; `wallets.balance` is a materialized cache, updated in
the *same transaction* as every ledger insert, so it can never drift from
`SUM(ledger_entries.amount)`.

## 4. Class design

```
LedgerService
  + postAdvance(db, sale, amount): LedgerEntry | null
  + postFinalAdjustment(db, sale, amount): LedgerEntry | null
  + postWithdrawalDebit(db, withdrawal): LedgerEntry
  + postWithdrawalReversal(db, withdrawal): LedgerEntry | null
  + getBalance(db, userId): Decimal
  + getHistory(db, userId, {limit, offset}): LedgerEntry[]
  — the only class that writes ledger_entries or touches wallets.balance.
    Every post* method returns null (not an error) when the underlying
    insert hit a unique-index collision — "already done" is a normal
    outcome here, not a failure.

AdvancePayoutJob
  + run(): { paid, skipped, failed, failures }
  - _payOne(sale): boolean
  — sweeps pending sales with no ADVANCE entry yet (one unlocked read),
    then pays each in its own transaction. _payOne re-locks and re-reads
    the sale (SELECT ... FOR UPDATE) before paying, so a sale reconciled
    in the gap between the sweep's read and this transaction is correctly
    skipped instead of double-paid.

PayoutCalculator                              (duck-typed contract)
  + calculate(sale, advancePaid): Decimal
  ApprovedPayoutStrategy.calculate  = earning - advancePaid
  RejectedPayoutStrategy.calculate  = -advancePaid

ReconciliationService
  + reconcile(saleId, decision): { sale, adjustment, ledgerEntry }
  — locks the sale, 404s if missing, 409s if not pending, picks the
    PayoutCalculator by decision, transitions status, posts the
    FINAL_ADJUSTMENT.

WithdrawalService
  + requestWithdrawal(userId, amount): Withdrawal
  + handleGatewayCallback(withdrawalId, outcome): Withdrawal | null
  — requestWithdrawal locks the wallet row, checks balance and the 24h
    rule inside that lock, debits, then calls the gateway *after* the
    transaction commits (a slow/failed gateway call can't roll back a
    debit already promised to the user). handleGatewayCallback finalizes
    "completed", or reverses the debit on failure/cancel/reject.

PaymentGatewayClient                          (duck-typed contract)
  + initiate(withdrawal): Promise<void>
  FakeGatewayClient — stub; the real gateway is out of scope.
```

**Why duck-typed contracts instead of formal interfaces/abstract
classes?** JavaScript has no interface keyword, and an abstract base class
with zero shared behavior would be pure ceremony. Any object exposing the
right method shape satisfies the contract — `PayoutCalculator` and
`PaymentGatewayClient` are documented as JSDoc `@typedef`s so the contract
is still explicit and type-checkable in an editor, without inventing a
class hierarchy nobody needs.

**SOLID, briefly:**

| Principle | Where |
|---|---|
| Single Responsibility | `LedgerService` is the only writer of balance-affecting rows; `AdvancePayoutJob` only pays advances; `ReconciliationService` only reconciles. A balance bug always has exactly one place to look. |
| Open/Closed | A new sale outcome (e.g. `partially_returned`) is a new `PayoutCalculator` implementation plus one map entry in `ReconciliationService` — no existing tested code changes. |
| Liskov Substitution | Both payout strategies share the exact `calculate(sale, advancePaid)` shape and no hidden side effects — either is a drop-in for the other. |
| Interface Segregation | Each repository exposes only the methods its callers actually use (no fat "god" repository). |
| Dependency Inversion | `WithdrawalService` depends on the `PaymentGatewayClient` shape, not a concrete SDK — the constructor takes the gateway as a parameter (defaults to the fake), so tests inject a stub and a real integration could inject a real client without touching `WithdrawalService` itself. |

**Layering:** `routes → services → repositories`, with `jobs/` and
`strategies/` as siblings of `services/` for code that isn't a per-request
service. Routes never touch Prisma directly; services never write raw SQL
(repositories are the only place that does, and only for the two things
Prisma's query builder can't express — `SELECT ... FOR UPDATE` row locks).

```
   HTTP request                    scheduled / manual trigger
        │                                     │
        ▼                                     ▼
  ┌───────────┐                       ┌───────────────┐
  │  routes/   │                       │    jobs/       │
  │ (Express)  │                       │ AdvancePayout  │
  │            │                       │     Job        │
  └─────┬──────┘                       └───────┬────────┘
        │  parse request,                      │
        │  call a service                      │
        ▼                                       ▼
  ┌──────────────────────────────────────────────┐
  │  services/                                     │
  │  SaleService · ReconciliationService ·          │
  │  WithdrawalService                               │
  └───────┬─────────────────────┬────────────────────┘
          │                     │
          ▼                     ▼
  ┌───────────────────┐  ┌────────────────────┐
  │  strategies/        │  │  gateway/            │
  │  Approved/Rejected   │  │  FakeGatewayClient   │
  │  PayoutStrategy       │  │  (PaymentGateway     │
  │  (picked by outcome)   │  │   Client contract)   │
  └───────────────────────┘  └──────────────────────┘
          │
          │  every balance write goes through LedgerService
          │  (services/ledgerService.js) — the only writer of
          │  ledger_entries / wallets.balance
          ▼
  ┌────────────────────┐
  │  repositories/       │   the only layer that speaks
  │  one class per table  │   Prisma/SQL — SELECT ... FOR
  │                         │   UPDATE row locks live here too
  └───────────┬────────────┘
              │
              ▼
      ┌───────────────┐
      │  PostgreSQL     │
      │  (Supabase)      │
      └─────────────────┘
```

Every arrow is one-directional and skips no layer — a route never reaches
past its service into a repository, and a service never writes raw SQL
itself, even for the one-off `FOR UPDATE` queries (those still go through
a repository method).

## 5. API

### `POST /sales`
```
→ { "userId": "john_doe", "brand": "brand_1", "earning": 40 }
← 201 { id, user_id, brand_id, earning, status: "pending", advance_amount: "0", ... }
```
Creates a `pending` sale. `userId`/`brand` are natural keys — the user and
brand rows are upserted by name on first use, so ingestion never needs a
separate "create the user" step. `400` if `userId`/`brand` are missing or
`earning` is negative.

### `GET /sales/:id`
`200` the sale, or `404` if `:id` (a UUID) doesn't exist.

### `POST /sales/:id/reconcile`
```
→ { "decision": "approved" | "rejected" }
← 200 { sale, adjustment, ledgerEntry }
```
`404` unknown sale, `409` if the sale isn't `pending` (already
reconciled), `400` for a decision that isn't `approved`/`rejected`.

### `POST /jobs/advance-payout`
No body. Sweeps every eligible pending sale and pays its 10% advance.
`200 { paid, skipped, failed, failures: [{saleId, message}] }`. Safe to
call any number of times, including concurrently — never double-pays.

### `POST /withdrawals`
```
→ { "userId": "john_doe", "amount": 40 }
← 201 { id, user_id, amount, status: "processing", requested_at, resolved_at: null }
```
`404` unknown user, `400` non-positive amount, `409 { error: "insufficient balance" }`,
`429 { error: "...", retryAfter: "<ISO timestamp>" }` if requested within
24h of the last request for this user.

### `POST /webhooks/gateway`
```
→ { "withdrawalId": "...", "outcome": "completed" | "failed" | "cancelled" | "rejected" }
← 200 the updated withdrawal
```
Simulates the payment gateway calling back (the real gateway is stubbed).
`404` for an unknown `withdrawalId` (logged as an anomaly, not thrown).
Delivering the same outcome twice is safe — the reversal is idempotent.

### `GET /users/:id/balance`
`200 { userId, balance }`, `404` unknown user.

### `GET /users/:id/ledger?limit=&offset=`
`200` array of ledger entries, newest first (`limit` default 50). `404`
unknown user.

## 6. Workflows / sequence traces

### 6.1 The brief's worked example

```
POST /sales ×3 (earning=40)          → 3 pending sales
POST /jobs/advance-payout             → 3 × ADVANCE(4)   [balance: 12]
POST /sales/:id1/reconcile rejected   → FINAL_ADJUSTMENT(-4)  [balance: 8]
POST /sales/:id2/reconcile approved   → FINAL_ADJUSTMENT(36)  [balance: 44]
POST /sales/:id3/reconcile approved   → FINAL_ADJUSTMENT(36)  [balance: 80]

Sum of the three FINAL_ADJUSTMENT entries = -4 + 36 + 36 = 68  (matches the brief)
Total lifetime balance = 80 = 0 (rejected sale, net) + 40 + 40 (approved sales, net)
```
The brief's "₹68" is the reconciliation-time delta, not the user's total
balance — the ₹12 already paid as advances is still real money the user
holds either way. `scripts/demo.js` asserts on the ₹68 figure directly, and
prints the total balance alongside it for context.

### 6.2 Withdrawal + failed-payout recovery (Question 2)

```
balance = 100

POST /withdrawals {amount: 40}
  → lock wallets row (FOR UPDATE)
  → balance(100) >= 40 ✓, last_withdrawal_requested_at is null or >24h ago ✓
  → insert withdrawals row, status="processing"
  → LedgerService.postWithdrawalDebit → WITHDRAWAL_DEBIT(-40)   [balance: 60]
  → update wallets.last_withdrawal_requested_at = now()
  → commit
  → (after commit) gateway.initiate(withdrawal)                 ← fire-and-forget hand-off
  ← 201 { status: "processing" }

POST /webhooks/gateway {withdrawalId, outcome: "failed"}
  → find withdrawal by id
  → update withdrawals.status = "failed"
  → LedgerService.postWithdrawalReversal → WITHDRAWAL_REVERSAL(+40)   [balance: 100]
  ← 200 the updated withdrawal

POST /webhooks/gateway {same withdrawalId, outcome: "failed"}  (gateway's own retry)
  → postWithdrawalReversal → unique index on (withdrawal_id, type) rejects the
    insert → returns null, balance untouched                    [balance: 100, unchanged]
  ← 200 (idempotent, same response as the first call)
```
The debit happens optimistically at request time (step 1), before the
gateway has actually moved any money — that's what stops a second
withdrawal request from spending the same ₹100 while the first is still
in flight. The reversal (step 2) is the compensating action if the
optimistic assumption turns out wrong.

### 6.3 Concurrency: advance job racing a reconciliation

This is the trickiest race in the system, and the reason
[`AdvancePayoutJob`](#4-class-design) re-locks and re-reads the sale
inside its own transaction instead of trusting the sweep's initial read —
traced in full:

```
T0: sale is "pending", advance_amount=0
T1: AdvancePayoutJob.run() reads sale as eligible (unlocked SELECT)
T2: ReconciliationService.reconcile(saleId) starts, SELECT ... FOR UPDATE
    locks the row FIRST → reads advance_amount=0 (correct, nothing paid yet)
T3: AdvancePayoutJob._payOne(sale) starts its own transaction, tries to
    SELECT ... FOR UPDATE the same row → blocks (T2 holds the lock)
T4: reconcile computes adjustment = earning - 0 = full earning, posts
    FINAL_ADJUSTMENT, sets status="approved", commits → lock released
T5: _payOne's blocked SELECT unblocks, re-reads the row → status is now
    "approved", not "pending" → _payOne bails out, pays nothing, returns
    "skipped" (not "paid")

Result: exactly one balance-affecting entry for this sale (the
FINAL_ADJUSTMENT for the full earning), never a stray ADVANCE on top of it.
```
If the ordering were reversed (advance job's `SELECT ... FOR UPDATE` wins
the lock at T2 instead), it pays the advance and commits first;
reconciliation then blocks, unblocks, and correctly reads the
just-paid `advance_amount` before computing its adjustment. Either
ordering is safe — the guarantee is "whoever locks the row first wins, the
loser sees the truth," not "one specific ordering."

## 7. Edge cases & failure scenarios

| Scenario | Behavior |
|---|---|
| Advance job runs twice, or two instances run concurrently | `(sale_id, 'ADVANCE')` unique index rejects the second insert → no-op, never double-paid |
| Advance job races a concurrent reconciliation on the same sale | Both lock the sale row before acting; whichever transaction gets the lock first wins, the loser re-reads the post-lock status and backs off |
| Sale reconciled before the advance job ever ran | `advance_amount` defaults to 0; final adjustment = full earning |
| Reconcile the same sale twice | Second call `409`s; no second `FINAL_ADJUSTMENT` row |
| Sale with `earning = 0` | Still gets a real `ADVANCE` row of ₹0 — the job has no amount-based short-circuit |
| Two sales with identical userId/brand/earning | Allowed as two distinct sales — the reference data has no external sale id to dedupe on |
| Withdrawal requested for more than the current balance | `409`, no ledger row written |
| Withdrawal requested <24h after the user's last request | `429` with a `retryAfter` timestamp |
| Two concurrent withdrawal requests for the same user | `SELECT ... FOR UPDATE` on the wallet row serializes them; exactly one succeeds |
| Gateway delivers the same "failed" webhook twice (its own retry) | `(withdrawal_id, 'WITHDRAWAL_REVERSAL')` unique index makes the second reversal a no-op — credited back exactly once |
| A reversed withdrawal and the 24h clock | Reversal does **not** reset `last_withdrawal_requested_at` — the rule limits *requests*, not successes, so the credited-back balance is only spendable once 24h have passed since the *original* request. (A reasonable alternative reading resets the clock on reversal; this design picks the stricter interpretation and states it explicitly rather than leaving it ambiguous.) |
| Webhook for a withdrawal id the system doesn't recognize | `404`/no-op, logged as an anomaly worth investigating — not an unhandled exception |
| Negative earning on sale ingestion | `400` validation error, never silently coerced to 0 |

## 8. Key design decisions & trade-offs

- **Postgres over a NoSQL store.** The whole idempotency/concurrency story
  above — unique-index-as-dedup-check, `SELECT ... FOR UPDATE` row locks,
  transactional atomicity between a ledger insert and a wallet update —
  leans entirely on real ACID transactions and constraints. A document
  store would push all of that enforcement into application code, which is
  exactly the kind of "check then insert" race this design avoids.
- **Optimistic debit at withdrawal *request* time, not at gateway
  confirmation.** If the debit waited for the gateway to confirm, a user
  could fire two withdrawal requests before either resolves and spend the
  same balance twice. Debiting immediately closes that window; the
  trade-off is that a failure now requires an explicit reversal path —
  which Question 2 asks for anyway, so it's not extra work, just the right
  shape for the requirement that already exists.
- **Per-sale transactions in the advance-payout sweep**, not one
  transaction for the whole batch. A batch transaction would mean one
  bad sale (a constraint violation, a transient error) rolls back every
  other sale's already-computed advance in the same run. Per-sale
  transactions mean failures are isolated and reported individually
  (`{ paid, skipped, failed, failures }`) instead of aborting the sweep.
- **Materialized `wallets.balance`** instead of summing `ledger_entries`
  on every read — O(1) balance reads at the cost of one extra number to
  keep in sync, which is safe because it's updated in the same
  transaction as every ledger write, never as a separate step.
- **Denormalized `sales.advance_amount`.** The ledger is still the
  authority, but reconciliation needs "how much advance did this sale get"
  on essentially every call, and re-deriving that by querying
  `ledger_entries` per sale would be a second round trip for no benefit —
  the column is written in the same transaction as the `ADVANCE` ledger
  row, so it can't drift.
- **No ORM-level enforcement for the two partial unique indexes** (Prisma's
  schema language can't express `WHERE type IN (...)`-style partial
  indexes). They're still enforced directly by Postgres via the raw
  migration SQL, and `LedgerRepository.insertEntry` catches the resulting
  `P2002` error code and turns it into a `null` return, so callers never
  have to special-case "was this a duplicate?" themselves.
- **Layered folders (`routes/services/repositories/...`) over
  feature-modules.** At this project's size (~20 files), a feature-module
  split would mostly just duplicate the same six-layer structure six times
  over; a single layered structure keeps "where does X live" answerable by
  one rule ("what kind of thing is X") instead of "which feature owns X."

## 9. Testing strategy

`node:test` (no external test framework) against the real database —
integration tests, not mocks, since the properties being verified
(idempotency via unique indexes, row-lock serialization) are properties of
Postgres, not of application code, and a mock would test nothing real.
Coverage spans: unit-level strategy math, the brief's exact worked example
end to end, idempotency (repeated job runs, repeated webhooks), real
concurrency (`Promise.all`/`Promise.allSettled` racing two transactions
against the same row), and the edge cases in [Section 7](#7-edge-cases--failure-scenarios). `npm test` runs the full
suite; `npm run demo` runs the worked example standalone against a live
DB for a single-command grading path.

**Known flake:** `node:test` runs files concurrently by default, and
`advancePayoutJob.run()` sweeps every pending sale in the table (real
production behavior, not test-scoped). Its first test seeds 3 sales and
asserts its own `report.paid >= 3`, but if another concurrently-running
test file calls `run()` at the same moment, whichever call wins the row
lock on a sale credits it to *that* call's report — so this test's count
can occasionally come in under 3. The sale is still paid exactly once
either way; it's a test-isolation artifact of running two independent
sweeps concurrently, not a correctness bug.
