import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { UserRepository } from "../src/repositories/userRepository.js";
import { BrandRepository } from "../src/repositories/brandRepository.js";
import { SaleRepository } from "../src/repositories/saleRepository.js";
import { WalletRepository } from "../src/repositories/walletRepository.js";
import { WithdrawalRepository } from "../src/repositories/withdrawalRepository.js";
import { LedgerRepository } from "../src/repositories/ledgerRepository.js";

// each test run works under a unique user/brand name so repeated runs
// never collide with leftover data from a previous run
const runId = Date.now();
const userName = `test_user_${runId}`;
const brandName = `test_brand_${runId}`;

let userId;
let brandId;

after(async () => {
  await prisma.$disconnect();
});

test("UserRepository.upsertByName creates then returns the same row", async () => {
  const users = new UserRepository(prisma);
  const first = await users.upsertByName(userName);
  const second = await users.upsertByName(userName);
  assert.equal(first.id, second.id);
  userId = first.id;
});

test("UserRepository.findById / findByName read back the same user", async () => {
  const users = new UserRepository(prisma);
  const byId = await users.findById(userId);
  const byName = await users.findByName(userName);
  assert.equal(byId.name, userName);
  assert.equal(byName.id, userId);
});

test("BrandRepository.upsertByName is idempotent", async () => {
  const brands = new BrandRepository(prisma);
  const first = await brands.upsertByName(brandName);
  const second = await brands.upsertByName(brandName);
  assert.equal(first.id, second.id);
  brandId = first.id;
});

test("SaleRepository insert / read / status transition", async () => {
  const sales = new SaleRepository(prisma);
  const sale = await sales.insert({ userId, brandId, earning: "40.00" });
  assert.equal(sale.status, "pending");
  // Decimal fields come back as Prisma.Decimal objects, not plain
  // strings — compare numerically rather than assuming exact formatting.
  assert.equal(Number(sale.advance_amount), 0);

  const found = await sales.findById(sale.id);
  assert.equal(found.id, sale.id);

  await sales.updateAdvanceAmount(sale.id, "4.00");
  const afterAdvance = await sales.findById(sale.id);
  assert.equal(Number(afterAdvance.advance_amount), 4);

  const reconciled = await sales.updateStatus(sale.id, "approved");
  assert.equal(reconciled.status, "approved");
  assert.ok(reconciled.reconciled_at);
});

test("SaleRepository.findByIdForUpdate locks and returns the row", async () => {
  const sales = new SaleRepository(prisma);
  const sale = await sales.insert({ userId, brandId, earning: "15.00" });

  await prisma.$transaction(async (tx) => {
    const locked = await new SaleRepository(tx).findByIdForUpdate(sale.id);
    assert.equal(locked.id, sale.id);
  });
});

test("SaleRepository.findPendingWithoutAdvance excludes advanced/non-pending sales", async () => {
  const sales = new SaleRepository(prisma);
  const ledger = new LedgerRepository(prisma);

  const pendingNoAdvance = await sales.insert({ userId, brandId, earning: "10.00" });
  const pendingWithAdvance = await sales.insert({ userId, brandId, earning: "20.00" });
  await ledger.insertEntry({ userId, saleId: pendingWithAdvance.id, type: "ADVANCE", amount: "2.00" });

  const eligible = await sales.findPendingWithoutAdvance();
  const eligibleIds = eligible.map((s) => s.id);
  assert.ok(eligibleIds.includes(pendingNoAdvance.id));
  assert.ok(!eligibleIds.includes(pendingWithAdvance.id));
});

test("WalletRepository ensureExists / incrementBalance / get", async () => {
  const wallets = new WalletRepository(prisma);
  await wallets.ensureExists(userId);
  await wallets.ensureExists(userId); // idempotent, no error on second call

  await wallets.incrementBalance(userId, "5.00");
  await wallets.incrementBalance(userId, "-2.00");
  const wallet = await wallets.get(userId);
  assert.equal(Number(wallet.balance), 3);
});

test("WalletRepository.getForUpdate locks and returns the row", async () => {
  const wallets = new WalletRepository(prisma);
  await prisma.$transaction(async (tx) => {
    const locked = await new WalletRepository(tx).getForUpdate(userId);
    assert.equal(locked.user_id, userId);
  });
  void wallets; // constructed above just to mirror the other repositories' pattern
});

test("WalletRepository.updateLastWithdrawalRequestedAt persists", async () => {
  const wallets = new WalletRepository(prisma);
  const now = new Date();
  await wallets.updateLastWithdrawalRequestedAt(userId, now);
  const wallet = await wallets.get(userId);
  assert.equal(new Date(wallet.last_withdrawal_requested_at).getTime(), now.getTime());
});

test("WithdrawalRepository insert / read / status transition", async () => {
  const withdrawals = new WithdrawalRepository(prisma);
  const withdrawal = await withdrawals.insert({ userId, amount: "3.00" });
  assert.equal(withdrawal.status, "requested");

  const found = await withdrawals.findById(withdrawal.id);
  assert.equal(found.id, withdrawal.id);

  const updated = await withdrawals.updateStatus(withdrawal.id, "failed");
  assert.equal(updated.status, "failed");
  assert.ok(updated.resolved_at);
});

test("LedgerRepository.insertEntry is idempotent on (sale_id, type) for ADVANCE", async () => {
  const sales = new SaleRepository(prisma);
  const ledger = new LedgerRepository(prisma);
  const sale = await sales.insert({ userId, brandId, earning: "40.00" });

  const first = await ledger.insertEntry({ userId, saleId: sale.id, type: "ADVANCE", amount: "4.00" });
  const second = await ledger.insertEntry({ userId, saleId: sale.id, type: "ADVANCE", amount: "4.00" });

  assert.ok(first, "first insert should succeed");
  assert.equal(second, null, "second insert should be a no-op, not a duplicate row");
});

test("LedgerRepository.findByUser returns entries newest first", async () => {
  const ledger = new LedgerRepository(prisma);
  const entries = await ledger.findByUser(userId, { limit: 100 });
  assert.ok(entries.length > 0);
  for (let i = 1; i < entries.length; i++) {
    assert.ok(new Date(entries[i - 1].created_at) >= new Date(entries[i].created_at));
  }
});
