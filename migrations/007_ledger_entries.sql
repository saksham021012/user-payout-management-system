-- append-only: the source of truth for every balance-affecting event.
-- amount is signed (positive = credit, negative = debit), so balance is
-- always just SUM(amount) — no branching by type.
CREATE TABLE ledger_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  sale_id uuid REFERENCES sales (id),
  withdrawal_id uuid REFERENCES withdrawals (id),
  type text NOT NULL
    CHECK (type IN ('ADVANCE', 'FINAL_ADJUSTMENT', 'WITHDRAWAL_DEBIT', 'WITHDRAWAL_REVERSAL')),
  amount numeric(12, 2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- makes the advance job and reconciliation idempotent at the DB level:
-- INSERT ... ON CONFLICT DO NOTHING on this index is what guarantees
-- "never pay a sale twice," independent of application logic
CREATE UNIQUE INDEX ledger_entries_sale_type_uniq
  ON ledger_entries (sale_id, type)
  WHERE type IN ('ADVANCE', 'FINAL_ADJUSTMENT');

-- same idea for withdrawal reversals: a retried gateway webhook can't
-- double-credit a user
CREATE UNIQUE INDEX ledger_entries_withdrawal_reversal_uniq
  ON ledger_entries (withdrawal_id, type)
  WHERE type = 'WITHDRAWAL_REVERSAL';

CREATE INDEX ledger_entries_user_id_idx ON ledger_entries (user_id);
