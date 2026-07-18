import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { ValidationError } from "../src/util/errors.js";

const runId = Date.now();
const userId = `sale_test_user_${runId}`;
const brand = `sale_test_brand_${runId}`;

after(async () => {
  await prisma.$disconnect();
});

test("ingest creates a pending sale, creating the user/brand on first use", async () => {
  const sale = await saleService.ingest({ userId, brand, earning: 40 });
  assert.equal(sale.status, "pending");
  assert.equal(Number(sale.earning), 40);
  assert.equal(Number(sale.advance_amount), 0);
});

test("ingest reuses the same user/brand row on a second sale", async () => {
  const first = await saleService.ingest({ userId, brand, earning: 10 });
  const second = await saleService.ingest({ userId, brand, earning: 20 });
  assert.equal(first.user_id, second.user_id);
  assert.equal(first.brand_id, second.brand_id);
});

test("ingest allows earning = 0 (still a valid sale, not skipped)", async () => {
  const sale = await saleService.ingest({ userId, brand, earning: 0 });
  assert.equal(Number(sale.earning), 0);
});

test("ingest rejects negative earning", async () => {
  await assert.rejects(() => saleService.ingest({ userId, brand, earning: -5 }), ValidationError);
});

test("ingest rejects a missing userId or brand", async () => {
  await assert.rejects(() => saleService.ingest({ brand, earning: 10 }), ValidationError);
  await assert.rejects(() => saleService.ingest({ userId, earning: 10 }), ValidationError);
});
