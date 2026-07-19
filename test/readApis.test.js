import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { app } from "../src/app.js";
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { reconciliationService } from "../src/services/reconciliationService.js";

const runId = Date.now();
let server;
let baseUrl;

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request(
      `${baseUrl}${path}`,
      { method, headers: data ? { "Content-Type": "application/json" } : {} },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

test.before(async () => {
  server = http.createServer(app).listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://localhost:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

test("GET /sales/:id returns the sale, 404 for an unknown id", async () => {
  const sale = await saleService.ingest({ userId: `read_test_${runId}`, brand: `read_brand_${runId}`, earning: 40 });

  const found = await request("GET", `/sales/${sale.id}`);
  assert.equal(found.status, 200);
  assert.equal(found.body.id, sale.id);

  const missing = await request("GET", "/sales/00000000-0000-0000-0000-000000000000");
  assert.equal(missing.status, 404);
});

test("GET /users/:id/balance and /ledger reflect a reconciled sale, 404 for an unknown user", async () => {
  const userId = `read_test_bal_${runId}`;
  const brand = `read_brand_${runId}`;
  const sale = await saleService.ingest({ userId, brand, earning: 40 });
  await reconciliationService.reconcile(sale.id, "approved");

  const user = await prisma.users.findUnique({ where: { name: userId } });

  const balance = await request("GET", `/users/${user.id}/balance`);
  assert.equal(balance.status, 200);
  assert.equal(Number(balance.body.balance), 40);

  const ledger = await request("GET", `/users/${user.id}/ledger`);
  assert.equal(ledger.status, 200);
  assert.equal(ledger.body.length, 1);
  assert.equal(ledger.body[0].type, "FINAL_ADJUSTMENT");

  const paged = await request("GET", `/users/${user.id}/ledger?limit=1&offset=0`);
  assert.equal(paged.body.length, 1);

  const missing = await request("GET", "/users/00000000-0000-0000-0000-000000000000/balance");
  assert.equal(missing.status, 404);
});
