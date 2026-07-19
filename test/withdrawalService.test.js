import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { reconciliationService } from "../src/services/reconciliationService.js";
import { WithdrawalService } from "../src/services/withdrawalService.js";
import { ledgerService } from "../src/services/ledgerService.js";

const runId = Date.now();

after(async () => {
  await prisma.$disconnect();
});

// A no-op stub gateway so these tests don't depend on FakeGatewayClient's
// console.log side effect, and can assert it was actually called.
function stubGateway() {
  const calls = [];
  return { initiate: async (w) => calls.push(w), calls };
}

async function creditBalance(userId, brand, earning) {
  const sale = await saleService.ingest({ userId, brand, earning });
  await reconciliationService.reconcile(sale.id, "approved");
}

test("requestWithdrawal debits the balance and calls the gateway", async () => {
  const userId = `wd_test_happy_${runId}`;
  const brand = `wd_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const gateway = stubGateway();
  const service = new WithdrawalService(gateway);
  const withdrawal = await service.requestWithdrawal(userId, 40);

  assert.equal(withdrawal.status, "processing");
  assert.equal(gateway.calls.length, 1);

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 60);
});

test("requesting more than the balance is rejected without writing a ledger row", async () => {
  const userId = `wd_test_toolarge_${runId}`;
  const brand = `wd_test_brand_${runId}`;
  await creditBalance(userId, brand, 20);

  const service = new WithdrawalService(stubGateway());
  await assert.rejects(() => service.requestWithdrawal(userId, 50), /insufficient balance/);

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 20, "balance must be untouched by the rejected request");
});

test("a second withdrawal within 24h is rejected with a retryAfter", async () => {
  const userId = `wd_test_toosoon_${runId}`;
  const brand = `wd_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const service = new WithdrawalService(stubGateway());
  await service.requestWithdrawal(userId, 10);

  await assert.rejects(
    () => service.requestWithdrawal(userId, 10),
    (err) => err.message.includes("24 hours") && err.retryAfter instanceof Date,
  );
});

test("two concurrent requests for the same user: exactly one succeeds", async () => {
  const userId = `wd_test_race_${runId}`;
  const brand = `wd_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const service = new WithdrawalService(stubGateway());
  const results = await Promise.allSettled([
    service.requestWithdrawal(userId, 10),
    service.requestWithdrawal(userId, 10),
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1, "exactly one concurrent request should succeed");
  assert.equal(rejected.length, 1);

  const user = await prisma.users.findUnique({ where: { name: userId } });
  const balance = await ledgerService.getBalance(prisma, user.id);
  assert.equal(Number(balance), 90, "only one 10 debit should have gone through");
});
