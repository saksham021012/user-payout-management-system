import { Prisma } from "@prisma/client";

// All persistence for the ledger_entries table — the append-only source
// of truth for every balance-affecting event.
export class LedgerRepository {
  constructor(db) {
    this.db = db;
  }

  // Inserts one signed money event. The two partial unique indexes on
  // (sale_id, type) and (withdrawal_id, type) live directly in Postgres
  // (added by migrations/007, not representable in schema.prisma — see
  // that file's header comment) and are enforced regardless: if this
  // insert violates one, Postgres raises a unique-violation and Prisma
  // surfaces it as a PrismaClientKnownRequestError with code "P2002",
  // which we catch and turn into a `null` return. Callers treat null as
  // "already done," not an error — this single method is what makes
  // advances, final adjustments, and reversals all idempotent, with no
  // "check then insert" race in application code.
  async insertEntry({ userId, saleId = null, withdrawalId = null, type, amount }) {
    try {
      return await this.db.ledger_entries.create({
        data: {
          user_id: userId,
          sale_id: saleId,
          withdrawal_id: withdrawalId,
          type,
          amount,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return null;
      }
      throw err;
    }
  }

  // Reads a user's ledger history, newest first, paginated.
  async findByUser(userId, { limit = 50, offset = 0 } = {}) {
    return this.db.ledger_entries.findMany({
      where: { user_id: userId },
      orderBy: { created_at: "desc" },
      take: limit,
      skip: offset,
    });
  }
}
