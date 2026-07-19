import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { advancePayoutJob } from "../src/jobs/advancePayoutJob.js";
import { reconciliationService } from "../src/services/reconciliationService.js";
import { SaleRepository } from "../src/repositories/saleRepository.js";
import { ledgerService } from "../src/services/ledgerService.js";

const runId = Date.now();

after(async () => {
  await prisma.$disconnect();
});

test("a 0-earning sale still gets an ADVANCE row of 0, not silently skipped", async () => {
  const userId = `edge_test_zero_${runId}`;
  const brand = `edge_test_brand_${runId}`;
  const sale = await saleService.ingest({ userId, brand, earning: 0 });

  await advancePayoutJob.run();

  const history = await ledgerService.getHistory(prisma, sale.user_id, { limit: 10 });
  const advanceEntry = history.find((e) => e.sale_id === sale.id && e.type === "ADVANCE");
  assert.ok(advanceEntry, "a 0-earning sale must still get an ADVANCE ledger row");
  assert.equal(Number(advanceEntry.amount), 0);

  const updated = await new SaleRepository(prisma).findById(sale.id);
  assert.equal(Number(updated.advance_amount), 0);
});

test("ingesting the same userId/brand/earning twice creates two distinct sales", async () => {
  const userId = `edge_test_dup_${runId}`;
  const brand = `edge_test_brand_${runId}`;

  const first = await saleService.ingest({ userId, brand, earning: 40 });
  const second = await saleService.ingest({ userId, brand, earning: 40 });

  // deliberate: the reference data has no external sale id to dedupe on,
  // so identical-looking sales are treated as two distinct commission
  // events, not a duplicate submission of the same one
  assert.notEqual(first.id, second.id);
  assert.equal(first.user_id, second.user_id);
});

test("reconciling a non-existent saleId 404s with no side effects", async () => {
  const missingId = "00000000-0000-0000-0000-000000000000";

  await assert.rejects(() => reconciliationService.reconcile(missingId, "approved"), /not found/);

  const entries = await prisma.ledger_entries.findMany({ where: { sale_id: missingId } });
  assert.equal(entries.length, 0, "no ledger row should exist for a sale that was never reconciled");
});
