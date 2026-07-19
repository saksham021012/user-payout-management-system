// All persistence for the withdrawals table — one row per withdrawal
// request and its requested/processing/completed/failed/... lifecycle.
export class WithdrawalRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates a new withdrawal. Defaults to "requested" (the column default)
  // if no status is given, but callers that debit the ledger immediately
  // pass "processing" since the request is already in flight by then.
  async insert({ userId, amount, status }) {
    return this.db.withdrawals.create({
      data: { user_id: userId, amount, ...(status && { status }) },
    });
  }

  // Plain read by primary key.
  async findById(id) {
    return this.db.withdrawals.findUnique({ where: { id } });
  }

  // Transitions the withdrawal to a new status and stamps resolved_at.
  async updateStatus(id, status) {
    return this.db.withdrawals.update({
      where: { id },
      data: { status, resolved_at: new Date() },
    });
  }
}
