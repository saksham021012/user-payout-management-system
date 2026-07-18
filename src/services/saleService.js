import { prisma } from "../db/prisma.js";
import { UserRepository } from "../repositories/userRepository.js";
import { BrandRepository } from "../repositories/brandRepository.js";
import { SaleRepository } from "../repositories/saleRepository.js";
import { ValidationError } from "../util/errors.js";

// Ingests sales (F-1). The only entry point that creates a sale — always
// starts it in "pending," per DESIGN.md's state machine.
export class SaleService {
  // Creates a sale from the reference-data shape { userId, brand, earning }.
  // userId/brand are natural-key strings ("john_doe", "brand_1"); the
  // matching user/brand rows are created on first use if they don't
  // already exist, so ingestion never has to be preceded by a separate
  // "create the user" step.
  async ingest({ userId, brand, earning }) {
    if (!userId || typeof userId !== "string") {
      throw new ValidationError("userId is required");
    }
    if (!brand || typeof brand !== "string") {
      throw new ValidationError("brand is required");
    }
    const earningNumber = Number(earning);
    if (!Number.isFinite(earningNumber) || earningNumber < 0) {
      throw new ValidationError("earning must be a non-negative number");
    }

    const user = await new UserRepository(prisma).upsertByName(userId);
    const brandRow = await new BrandRepository(prisma).upsertByName(brand);

    return new SaleRepository(prisma).insert({
      userId: user.id,
      brandId: brandRow.id,
      earning: earningNumber,
    });
  }
}

export const saleService = new SaleService();
