import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { SaleRepository } from "../repositories/saleRepository.js";
import { ledgerService } from "../services/ledgerService.js";

const ADVANCE_RATE = "0.10";

// F-2: the idempotent advance-payout sweep. Meant to run on a schedule
// (a cron entry point, simulated here by a manually-triggerable route),
// but safe to run any number of times, however often it's triggered.
export class AdvancePayoutJob {
  // Finds every pending sale with no ADVANCE entry yet and pays each one
  // 10% of its earning. One sale's failure doesn't stop the rest of the
  // sweep, and a sale another concurrent run already advanced is simply
  // skipped — no duplicate payment, no thrown error.
  async run() {
    const sales = new SaleRepository(prisma);
    const eligible = await sales.findPendingWithoutAdvance();

    let paid = 0;
    let skipped = 0;
    const failures = [];

    for (const sale of eligible) {
      try {
        const wasPaid = await this._payOne(sale);
        if (wasPaid) {
          paid++;
        } else {
          skipped++;
        }
      } catch (err) {
        failures.push({ saleId: sale.id, message: err.message });
      }
    }

    return { paid, skipped, failed: failures.length, failures };
  }

  // Pays the advance for a single sale inside its own transaction, so one
  // sale's failure can't roll back another sale's already-committed
  // advance, and two concurrent sweeps can't both credit the same sale —
  // the second transaction's postAdvance call finds the ledger entry
  // already inserted and returns null.
  //
  // Also guards against racing a concurrent reconciliation: `sale` here
  // was read outside any lock (by run()'s initial query), so by the time
  // this transaction runs, the sale may already have been reconciled —
  // re-locks and re-checks status before paying, so whichever transaction
  // (this one or ReconciliationService's) gets the row lock first decides
  // the outcome, and the loser sees the up-to-date status and backs off.
  async _payOne(sale) {
    return prisma.$transaction(async (tx) => {
      const sales = new SaleRepository(tx);
      const current = await sales.findByIdForUpdate(sale.id);
      if (!current || current.status !== "pending") {
        return false;
      }

      const advance = new Prisma.Decimal(current.earning).times(ADVANCE_RATE).toDecimalPlaces(2);
      const entry = await ledgerService.postAdvance(tx, current, advance);
      if (!entry) {
        return false;
      }
      await sales.updateAdvanceAmount(current.id, advance);
      return true;
    });
  }
}

// stateless — safe to share one instance
export const advancePayoutJob = new AdvancePayoutJob();
