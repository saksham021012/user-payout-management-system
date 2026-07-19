// PayoutCalculator: the contract every final-payout strategy implements.
// JS has no formal interfaces, so this is duck-typed — any object with a
// `calculate(sale, advancePaid)` method satisfies it.
// Documented here as a JSDoc typedef rather than an abstract class, since a
// base class with no shared behavior would just be ceremony.

/**
 * @typedef {Object} PayoutCalculator
 * @property {(sale: object, advancePaid: import("@prisma/client").Prisma.Decimal) => import("@prisma/client").Prisma.Decimal} calculate
 *   Given a reconciled sale and the advance already paid on it, returns the
 *   FINAL_ADJUSTMENT amount to post to the ledger.
 */
