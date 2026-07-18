// All persistence for the brands table (reference data: brand_1, brand_2, ...).
export class BrandRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates the brand if the name is new, otherwise returns the existing row.
  async upsertByName(name) {
    return this.db.brands.upsert({
      where: { name },
      update: {},
      create: { name },
      select: { id: true, name: true },
    });
  }

  // Looks up a brand by primary key.
  async findById(id) {
    return this.db.brands.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
  }
}
