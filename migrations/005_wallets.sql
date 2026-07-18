-- one row per user; materialized cache of SUM(ledger_entries.amount),
-- updated in the same transaction as every ledger insert
CREATE TABLE wallets (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  balance numeric(12, 2) NOT NULL DEFAULT 0,
  last_withdrawal_requested_at timestamptz
);
