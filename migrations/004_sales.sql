CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  brand_id uuid NOT NULL REFERENCES brands (id),
  earning numeric(12, 2) NOT NULL CHECK (earning >= 0),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  -- denormalized copy of the ADVANCE ledger entry for this sale (0 if none
  -- yet); the ledger is still the source of truth, this is a read shortcut
  advance_amount numeric(12, 2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  reconciled_at timestamptz
);

-- keeps the advance-payout sweep's "find pending sales" scan cheap as the
-- table grows
CREATE INDEX sales_pending_idx ON sales (status) WHERE status = 'pending';
CREATE INDEX sales_user_id_idx ON sales (user_id);
