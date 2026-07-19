// Reproduces the assignment's worked example end-to-end against the live
// DB: 3 pending ₹40 sales → advance job (10% each) → reconcile 1 rejected
// + 2 approved → the three FINAL_ADJUSTMENT amounts sum to ₹68, exactly
// matching the brief's own table. Creates its own 3 sales (rather than
// depending on scripts/seed.js having just run) and reconciles them by id,
// so `npm run demo` gives the same ₹68 result every time it's run, even if
// john_doe already has other sales sitting around from earlier runs.
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { advancePayoutJob } from "../src/jobs/advancePayoutJob.js";
import { reconciliationService } from "../src/services/reconciliationService.js";
import { ledgerService } from "../src/services/ledgerService.js";

async function demo() {
  const sales = [];
  for (let i = 0; i < 3; i++) {
    sales.push(await saleService.ingest({ userId: "john_doe", brand: "brand_1", earning: 40 }));
  }
  console.log(`Ingested 3 pending sales of ₹40 each for john_doe: ${sales.map((s) => s.id).join(", ")}`);

  const advanceReport = await advancePayoutJob.run();
  console.log(`Advance payout job: ${JSON.stringify(advanceReport)}`);

  const decisions = ["rejected", "approved", "approved"];
  const results = [];
  for (let i = 0; i < sales.length; i++) {
    results.push(await reconciliationService.reconcile(sales[i].id, decisions[i]));
  }

  const adjustmentSum = results.reduce((sum, r) => sum + Number(r.adjustment), 0);
  console.log(`Final adjustments: ${results.map((r) => r.adjustment).join(", ")} -> sum = ${adjustmentSum}`);
  assert.equal(adjustmentSum, 68, "the brief's worked example must sum to ₹68");

  const [user] = await prisma.$queryRaw`SELECT id FROM users WHERE name = 'john_doe'`;
  const balance = await ledgerService.getBalance(prisma, user.id);
  console.log(`68`);
  console.log(`(john_doe's total wallet balance across all their sales is now ₹${balance})`);
}

demo()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
