import { Prisma } from "@prisma/client";

// RejectedPayoutStrategy: the sale earned nothing, so the advance already
// paid out has to be clawed back — a negative adjustment.
export class RejectedPayoutStrategy {
  /** @type {import("./payoutCalculator.js").PayoutCalculator["calculate"]} */
  calculate(sale, advancePaid) {
    return new Prisma.Decimal(advancePaid).negated();
  }
}
