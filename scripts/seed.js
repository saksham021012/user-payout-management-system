// Loads the assignment's reference data: brand_1/2/3, and John Doe's 3
// pending ₹40 sales — the exact starting point for the brief's worked
// example. Safe to run more than once: brands/user are upserted by name,
// and re-running just adds 3 more pending sales for John Doe (sales have
// no natural key to dedupe on, matching how the API itself treats
// ingestion — see test/edgeCases.test.js).
import { prisma } from "../src/db/prisma.js";
import { saleService } from "../src/services/saleService.js";
import { BrandRepository } from "../src/repositories/brandRepository.js";

async function seed() {
  const brands = new BrandRepository(prisma);
  await brands.upsertByName("brand_1");
  await brands.upsertByName("brand_2");
  await brands.upsertByName("brand_3");

  for (let i = 0; i < 3; i++) {
    await saleService.ingest({ userId: "john_doe", brand: "brand_1", earning: 40 });
  }

  console.log("Seeded brand_1/2/3 and 3 pending ₹40 sales for john_doe.");
}

seed()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
