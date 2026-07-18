import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { ledgerService } from "../src/services/ledgerService.js";
import { UserRepository } from "../src/repositories/userRepository.js";
import { BrandRepository } from "../src/repositories/brandRepository.js";
import { SaleRepository } from "../src/repositories/saleRepository.js";
import { WithdrawalRepository } from "../src/repositories/withdrawalRepository.js";
import { WalletRepository } from "../src/repositories/walletRepository.js";

const runId = Date.now();
const userName = `ledger_test_user_${runId}`;
const brandName = `ledger_test_brand_${runId}`;

let userId;
let brandId;

after(async () => {
  await prisma.$disconnect();
});

test("setup: create a user and brand for this test file", async () => {
  const user = await new UserRepository(prisma).upsertByName(userName);
  const brand = await new BrandRepository(prisma).upsertByName(brandName);
  userId = user.id;
  brandId = brand.id;
});

test("postAdvance inserts a ledger entry and credits the wallet", async () => {
  const sale = await new SaleRepository(prisma).insert({ userId, brandId, earning: "40.00" });

  const entry = await ledgerService.postAdvance(prisma, sale, "4.00");
  assert.ok(entry, "should insert a new ADVANCE entry");
  assert.equal(entry.type, "ADVANCE");

  const balance = await ledgerService.getBalance(prisma, userId);
  assert.equal(Number(balance), 4);
});

test("postAdvance is idempotent: calling it twice for the same sale only credits once", async () => {
  const sale = await new SaleRepository(prisma).insert({ userId, brandId, earning: "40.00" });
  const balanceBefore = Number(await ledgerService.getBalance(prisma, userId));

  // two separate calls, as if the advance job ran twice — not two calls
  // inside one transaction, since the real job re-queries "pending
  // without advance" each run and just happens to find nothing the
  // second time in practice; this test forces the race directly instead
  const first = await ledgerService.postAdvance(prisma, sale, "4.00");
  const second = await ledgerService.postAdvance(prisma, sale, "4.00");

  assert.ok(first, "first call should insert");
  assert.equal(second, null, "second call should be a no-op");

  const balanceAfter = Number(await ledgerService.getBalance(prisma, userId));
  assert.equal(balanceAfter - balanceBefore, 4, "balance should reflect exactly one credit, not two");
});

test("postFinalAdjustment credits (approved) or debits (rejected) the wallet", async () => {
  const sales = new SaleRepository(prisma);

  const approvedSale = await sales.insert({ userId, brandId, earning: "40.00" });
  await ledgerService.postAdvance(prisma, approvedSale, "4.00");
  const balanceBeforeApproval = Number(await ledgerService.getBalance(prisma, userId));
  // earning 40, advance 4 already paid -> approved final adjustment = 36
  await ledgerService.postFinalAdjustment(prisma, approvedSale, "36.00");
  const balanceAfterApproval = Number(await ledgerService.getBalance(prisma, userId));
  assert.equal(balanceAfterApproval - balanceBeforeApproval, 36);

  const rejectedSale = await sales.insert({ userId, brandId, earning: "50.00" });
  await ledgerService.postAdvance(prisma, rejectedSale, "5.00");
  const balanceBeforeRejection = Number(await ledgerService.getBalance(prisma, userId));
  // advance 5 already paid, sale rejected -> adjustment = -5 (clawback)
  await ledgerService.postFinalAdjustment(prisma, rejectedSale, "-5.00");
  const balanceAfterRejection = Number(await ledgerService.getBalance(prisma, userId));
  assert.equal(balanceAfterRejection - balanceBeforeRejection, -5);
});

test("postWithdrawalDebit reduces balance by the withdrawal amount", async () => {
  const withdrawal = await new WithdrawalRepository(prisma).insert({ userId, amount: "10.00" });
  const balanceBefore = Number(await ledgerService.getBalance(prisma, userId));

  await ledgerService.postWithdrawalDebit(prisma, withdrawal);

  const balanceAfter = Number(await ledgerService.getBalance(prisma, userId));
  assert.equal(balanceBefore - balanceAfter, 10);
});

test("postWithdrawalReversal credits the amount back exactly once even if called twice", async () => {
  const withdrawal = await new WithdrawalRepository(prisma).insert({ userId, amount: "7.00" });
  await ledgerService.postWithdrawalDebit(prisma, withdrawal);
  const balanceAfterDebit = Number(await ledgerService.getBalance(prisma, userId));

  // simulates the payment gateway sending the same "failed" webhook twice
  const first = await ledgerService.postWithdrawalReversal(prisma, withdrawal);
  const second = await ledgerService.postWithdrawalReversal(prisma, withdrawal);

  assert.ok(first, "first reversal should insert");
  assert.equal(second, null, "duplicate reversal should be a no-op");

  const balanceAfterReversal = Number(await ledgerService.getBalance(prisma, userId));
  assert.equal(balanceAfterReversal - balanceAfterDebit, 7, "balance should be credited back exactly once");
});

test("getHistory returns this user's entries newest first", async () => {
  const history = await ledgerService.getHistory(prisma, userId, { limit: 100 });
  assert.ok(history.length > 0);
  for (let i = 1; i < history.length; i++) {
    assert.ok(new Date(history[i - 1].created_at) >= new Date(history[i].created_at));
  }
});

test("getBalance returns 0 for a user with no wallet yet", async () => {
  const freshUser = await new UserRepository(prisma).upsertByName(`ledger_test_nowallet_${runId}`);
  const balance = await ledgerService.getBalance(prisma, freshUser.id);
  assert.equal(Number(balance), 0);
});
