import { Prisma } from "@prisma/client";

// ApprovedPayoutStrategy: the seller keeps the full earning, minus
// whatever advance they were already paid.
export class ApprovedPayoutStrategy {
  /** @type {import("./payoutCalculator.js").PayoutCalculator["calculate"]} */
  calculate(sale, advancePaid) {
    return new Prisma.Decimal(sale.earning).minus(advancePaid);
  }
}
