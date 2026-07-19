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

function stubGateway() {
  return { initiate: async () => {} };
}

async function creditBalance(userId, brand, earning) {
  const sale = await saleService.ingest({ userId, brand, earning });
  await reconciliationService.reconcile(sale.id, "approved");
}

test("a failed callback credits the debited amount back exactly once, even if delivered twice", async () => {
  const userId = `wh_test_failed_${runId}`;
  const brand = `wh_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const service = new WithdrawalService(stubGateway());
  const withdrawal = await service.requestWithdrawal(userId, 40);

  const user = await prisma.users.findUnique({ where: { name: userId } });
  assert.equal(Number(await ledgerService.getBalance(prisma, user.id)), 60, "debited at request time");

  await service.handleGatewayCallback(withdrawal.id, "failed");
  await service.handleGatewayCallback(withdrawal.id, "failed"); // simulated retry

  assert.equal(Number(await ledgerService.getBalance(prisma, user.id)), 100, "credited back exactly once");

  const updated = await prisma.withdrawals.findUnique({ where: { id: withdrawal.id } });
  assert.equal(updated.status, "failed");
});

test("a reversed withdrawal's balance is available once the 24h window has separately passed", async () => {
  const userId = `wh_test_retry_${runId}`;
  const brand = `wh_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const service = new WithdrawalService(stubGateway());
  const withdrawal = await service.requestWithdrawal(userId, 40);
  await service.handleGatewayCallback(withdrawal.id, "cancelled");

  const user = await prisma.users.findUnique({ where: { name: userId } });
  assert.equal(Number(await ledgerService.getBalance(prisma, user.id)), 100);

  // the 24h rule gates on the request timestamp, not on success — a
  // reversal doesn't reset it, so simulate the window having passed
  await prisma.wallets.update({
    where: { user_id: user.id },
    data: { last_withdrawal_requested_at: new Date(Date.now() - 25 * 60 * 60 * 1000) },
  });

  const second = await service.requestWithdrawal(userId, 40);
  assert.equal(second.status, "processing");
  assert.equal(Number(await ledgerService.getBalance(prisma, user.id)), 60);
});

test("a completed callback finalizes status without touching the balance", async () => {
  const userId = `wh_test_completed_${runId}`;
  const brand = `wh_test_brand_${runId}`;
  await creditBalance(userId, brand, 100);

  const service = new WithdrawalService(stubGateway());
  const withdrawal = await service.requestWithdrawal(userId, 40);
  await service.handleGatewayCallback(withdrawal.id, "completed");

  const user = await prisma.users.findUnique({ where: { name: userId } });
  assert.equal(Number(await ledgerService.getBalance(prisma, user.id)), 60, "debit stands, nothing reversed");

  const updated = await prisma.withdrawals.findUnique({ where: { id: withdrawal.id } });
  assert.equal(updated.status, "completed");
});

test("a callback for an unknown withdrawal is a no-op, not a throw", async () => {
  const service = new WithdrawalService(stubGateway());
  const result = await service.handleGatewayCallback("00000000-0000-0000-0000-000000000000", "failed");
  assert.equal(result, null);
});

test("an unrecognized outcome is a validation error", async () => {
  const service = new WithdrawalService(stubGateway());
  await assert.rejects(
    () => service.handleGatewayCallback("00000000-0000-0000-0000-000000000000", "bogus"),
    /outcome must be/,
  );
});
