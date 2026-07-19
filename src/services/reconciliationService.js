import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { SaleRepository } from "../repositories/saleRepository.js";
import { ledgerService } from "../services/ledgerService.js";
import { ApprovedPayoutStrategy } from "../strategies/approvedPayoutStrategy.js";
import { RejectedPayoutStrategy } from "../strategies/rejectedPayoutStrategy.js";
import { ValidationError, NotFoundError, ConflictError } from "../util/errors.js";

// Maps a reconciliation decision to the PayoutCalculator that computes its
// FINAL_ADJUSTMENT — a new outcome means adding an entry here, not editing
// reconcile().
const CALCULATORS = {
  approved: new ApprovedPayoutStrategy(),
  rejected: new RejectedPayoutStrategy(),
};

// F-3: resolves a pending sale to approved/rejected and posts the final
// balance adjustment against whatever advance was already paid.
export class ReconciliationService {
  async reconcile(saleId, decision) {
    const calculator = CALCULATORS[decision];
    if (!calculator) {
      throw new ValidationError('decision must be "approved" or "rejected"');
    }

    return prisma.$transaction(async (tx) => {
      const sales = new SaleRepository(tx);

      // Locks the row so a concurrent advance-payout sweep or a second
      // reconcile call can't act on it mid-transaction.
      const sale = await sales.findByIdForUpdate(saleId);
      if (!sale) {
        throw new NotFoundError(`sale ${saleId} not found`);
      }
      if (sale.status !== "pending") {
        // already reconciled — refuse rather than silently posting a
        // second FINAL_ADJUSTMENT
        throw new ConflictError(`sale ${saleId} is already ${sale.status}`);
      }

      // advance_amount defaults to 0 if the advance job never ran for
      // this sale — reconciliation still works
      const advancePaid = new Prisma.Decimal(sale.advance_amount ?? 0);
      const adjustment = calculator.calculate(sale, advancePaid);

      await sales.updateStatus(saleId, decision);
      const entry = await ledgerService.postFinalAdjustment(tx, sale, adjustment);

      return { sale: { ...sale, status: decision }, adjustment, ledgerEntry: entry };
    });
  }
}

// stateless — safe to share one instance
export const reconciliationService = new ReconciliationService();
