// All persistence for the wallets table — the per-user materialized
// balance cache plus the 24h-withdrawal-gate timestamp.
export class WalletRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates a zero-balance wallet for the user if one doesn't exist yet.
  async ensureExists(userId) {
    await this.db.wallets.upsert({
      where: { user_id: userId },
      update: {},
      create: { user_id: userId },
    });
  }

  // Locks the row so two concurrent withdrawal requests can't both pass
  // the balance/24h checks at once. Prisma's model API has no SELECT ...
  // FOR UPDATE, so this is raw SQL — `this.db` is expected to be a
  // transaction client when this is called.
  async getForUpdate(userId) {
    const rows = await this.db.$queryRaw`SELECT * FROM wallets WHERE user_id = ${userId}::uuid FOR UPDATE`;
    return rows[0] ?? null;
  }

  // Plain, unlocked read — for balance display, not for gating a write.
  async get(userId) {
    return this.db.wallets.findUnique({ where: { user_id: userId } });
  }

  // Adjusts the cached balance by a signed amount (positive or negative),
  // using Prisma's atomic `increment` so this composes safely without a
  // separate fetch-then-add-then-write round trip.
  async incrementBalance(userId, amount) {
    await this.db.wallets.update({
      where: { user_id: userId },
      data: { balance: { increment: amount } },
    });
  }

  // Stamps the 24h-withdrawal-gate timestamp after a withdrawal request.
  async updateLastWithdrawalRequestedAt(userId, timestamp) {
    await this.db.wallets.update({
      where: { user_id: userId },
      data: { last_withdrawal_requested_at: timestamp },
    });
  }
}
