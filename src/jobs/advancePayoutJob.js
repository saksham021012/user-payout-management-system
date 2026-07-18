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
  async _payOne(sale) {
    const advance = new Prisma.Decimal(sale.earning).times(ADVANCE_RATE).toDecimalPlaces(2);

    return prisma.$transaction(async (tx) => {
      const entry = await ledgerService.postAdvance(tx, sale, advance);
      if (!entry) {
        return false;
      }
      await new SaleRepository(tx).updateAdvanceAmount(sale.id, advance);
      return true;
    });
  }
}

// stateless — safe to share one instance
export const advancePayoutJob = new AdvancePayoutJob();
