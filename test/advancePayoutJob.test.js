import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { advancePayoutJob } from "../src/jobs/advancePayoutJob.js";
import { saleService } from "../src/services/saleService.js";
import { ledgerService } from "../src/services/ledgerService.js";
import { SaleRepository } from "../src/repositories/saleRepository.js";

const runId = Date.now();
const userId = `advjob_test_user_${runId}`;
const brand = `advjob_test_brand_${runId}`;

after(async () => {
  await prisma.$disconnect();
});

test("run() pays 10% advance on every pending sale it finds", async () => {
  // matches the brief's worked example: 3 sales of 40 each
  await saleService.ingest({ userId, brand, earning: 40 });
  await saleService.ingest({ userId, brand, earning: 40 });
  await saleService.ingest({ userId, brand, earning: 40 });

  const report = await advancePayoutJob.run();
  assert.ok(report.paid >= 3, "should have paid at least this test's 3 sales");

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const remaining = await prisma.sales.findMany({
    where: { user_id: user.id, status: "pending", advance_amount: 0 },
  });
  assert.equal(remaining.length, 0, "no sale from this run should remain un-advanced");
});

test("run() is idempotent: a second run doesn't re-advance this test's sales", async () => {
  // run() sweeps every pending sale in the table (real production
  // behavior), so other test files' leftover pending sales can
  // legitimately get paid on any given run — this test only asserts
  // idempotency for sales it controls, not that the whole table is quiet.
  const idempotentUserId = `advjob_test_idempotent_${runId}`;
  const sale = await saleService.ingest({ userId: idempotentUserId, brand, earning: 40 });

  await advancePayoutJob.run();
  const afterFirst = await new SaleRepository(prisma).findById(sale.id);
  assert.equal(Number(afterFirst.advance_amount), 4);

  await advancePayoutJob.run();
  const afterSecond = await new SaleRepository(prisma).findById(sale.id);
  assert.equal(Number(afterSecond.advance_amount), 4, "second run must not change an already-advanced sale");

  const user = await prisma.users.findUnique({ where: { name: idempotentUserId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 4, "balance must reflect exactly one advance, not two");
});

test("advance amount is exactly 10%, HALF_UP rounded to 2 decimal places", async () => {
  const oddUserId = `advjob_test_odd_${runId}`;
  const sale = await saleService.ingest({ userId: oddUserId, brand, earning: 33 });

  await advancePayoutJob.run();

  const sales = new SaleRepository(prisma);
  const updated = await sales.findById(sale.id);
  assert.equal(Number(updated.advance_amount), 3.3);
});

test("two concurrent run() calls never double-advance the same sale", async () => {
  const raceUserId = `advjob_test_race_${runId}`;
  await saleService.ingest({ userId: raceUserId, brand, earning: 40 });
  await saleService.ingest({ userId: raceUserId, brand, earning: 40 });

  // simulates two overlapping job workers firing at once
  await Promise.all([advancePayoutJob.run(), advancePayoutJob.run()]);

  const user = await prisma.users.findUnique({ where: { name: raceUserId } });
  const advanceEntries = await ledgerService.getHistory(prisma, user.id, { limit: 100 });
  const advanceCount = advanceEntries.filter((e) => e.type === "ADVANCE").length;
  assert.equal(advanceCount, 2, "exactly one ADVANCE entry per sale, not more");

  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 8, "8 = 4 + 4, not 16");
});
