// All persistence for the sales table — one row per commission-earning
// event and its pending/approved/rejected lifecycle.
export class SaleRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates a new sale, always starting in "pending" (the column default).
  async insert({ userId, brandId, earning }) {
    return this.db.sales.create({
      data: { user_id: userId, brand_id: brandId, earning },
    });
  }

  // Plain read by primary key.
  async findById(id) {
    return this.db.sales.findUnique({ where: { id } });
  }

  // Locks the row so a concurrent reconciliation can't race this one.
  // Prisma's model API has no SELECT ... FOR UPDATE, so this is the one
  // raw query in this repository — `this.db` is expected to be a
  // transaction client ($transaction callback arg) when this is called,
  // so the lock is held for the lifetime of that transaction.
  async findByIdForUpdate(id) {
    const rows = await this.db.$queryRaw`SELECT * FROM sales WHERE id = ${id}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  }

  // Pending sales with no ADVANCE ledger entry yet — what the advance job
  // sweeps. Prisma's `none` relation filter does the LEFT JOIN + IS NULL
  // anti-join pattern natively, no raw SQL needed.
  async findPendingWithoutAdvance() {
    return this.db.sales.findMany({
      where: {
        status: "pending",
        ledger_entries: { none: { type: "ADVANCE" } },
      },
    });
  }

  // Records how much advance was actually paid on this sale (denormalized
  // read shortcut; the ledger entry is still the source of truth).
  async updateAdvanceAmount(id, advanceAmount) {
    await this.db.sales.update({
      where: { id },
      data: { advance_amount: advanceAmount },
    });
  }

  // Transitions the sale to approved/rejected and stamps reconciled_at.
  async updateStatus(id, status) {
    return this.db.sales.update({
      where: { id },
      data: { status, reconciled_at: new Date() },
    });
  }
}
