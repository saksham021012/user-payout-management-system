// All persistence for the withdrawals table — one row per withdrawal
// request and its requested/processing/completed/failed/... lifecycle.
export class WithdrawalRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates a new withdrawal, starting in "requested" (the column default).
  async insert({ userId, amount }) {
    return this.db.withdrawals.create({
      data: { user_id: userId, amount },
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
