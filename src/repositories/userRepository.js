// All persistence for the users table. `name` doubles as the natural/
// external key from the reference data (e.g. "john_doe").
export class UserRepository {
  constructor(db) {
    this.db = db;
  }

  // Creates the user if the name is new, otherwise returns the existing row.
  async upsertByName(name) {
    return this.db.users.upsert({
      where: { name },
      update: {},
      create: { name },
      select: { id: true, name: true, email: true },
    });
  }

  // Looks up a user by primary key.
  async findById(id) {
    return this.db.users.findUnique({
      where: { id },
      select: { id: true, name: true, email: true },
    });
  }

  // Looks up a user by their natural key.
  async findByName(name) {
    return this.db.users.findUnique({
      where: { name },
      select: { id: true, name: true, email: true },
    });
  }
}
