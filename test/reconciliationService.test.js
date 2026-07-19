import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { advancePayoutJob } from "../src/jobs/advancePayoutJob.js";
import { reconciliationService } from "../src/services/reconciliationService.js";
import { ledgerService } from "../src/services/ledgerService.js";
import { SaleRepository } from "../src/repositories/saleRepository.js";

const runId = Date.now();

after(async () => {
  await prisma.$disconnect();
});

test("brief's worked example: 3 sales of 40, 1 rejected + 2 approved -> final adjustments sum to 68", async () => {
  const userId = `recon_test_user_${runId}`;
  const brand = `recon_test_brand_${runId}`;

  const s1 = await saleService.ingest({ userId, brand, earning: 40 });
  const s2 = await saleService.ingest({ userId, brand, earning: 40 });
  const s3 = await saleService.ingest({ userId, brand, earning: 40 });

  await advancePayoutJob.run(); // each sale gets a 4 advance -> balance 12 so far

  const r1 = await reconciliationService.reconcile(s1.id, "rejected"); // -4
  const r2 = await reconciliationService.reconcile(s2.id, "approved"); // +36
  const r3 = await reconciliationService.reconcile(s3.id, "approved"); // +36

  // this is the brief's own table: sum of the three FINAL_ADJUSTMENT rows,
  // not the user's total lifetime balance (which also includes the 12
  // already paid out as advances, so it's correctly 80 = 0 + 40 + 40).
  const adjustmentSum = Number(r1.adjustment) + Number(r2.adjustment) + Number(r3.adjustment);
  assert.equal(adjustmentSum, 68);

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 80, "total balance = 0 (rejected) + 40 + 40 (approved)");
});

test("reconcile is idempotent: reconciling an already-resolved sale is rejected", async () => {
  const userId = `recon_test_idem_${runId}`;
  const brand = `recon_test_brand_${runId}`;
  const sale = await saleService.ingest({ userId, brand, earning: 40 });

  await reconciliationService.reconcile(sale.id, "approved");
  await assert.rejects(
    () => reconciliationService.reconcile(sale.id, "approved"),
    /already approved/,
  );

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 40, "only one FINAL_ADJUSTMENT should have posted");
});

test("reconciling a sale with no advance job run defaults advancePaid to 0", async () => {
  const userId = `recon_test_noadvance_${runId}`;
  const brand = `recon_test_brand_${runId}`;
  const sale = await saleService.ingest({ userId, brand, earning: 40 });

  // no advancePayoutJob.run() here on purpose
  const result = await reconciliationService.reconcile(sale.id, "approved");
  assert.equal(Number(result.adjustment), 40);

  const updated = await new SaleRepository(prisma).findById(sale.id);
  assert.equal(updated.status, "approved");
});

test("rejecting an unknown decision string is a validation error", async () => {
  const userId = `recon_test_baddecision_${runId}`;
  const brand = `recon_test_brand_${runId}`;
  const sale = await saleService.ingest({ userId, brand, earning: 40 });

  await assert.rejects(
    () => reconciliationService.reconcile(sale.id, "maybe"),
    /decision must be/,
  );
});
