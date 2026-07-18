import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import "dotenv/config";

// This script uses the raw `pg` driver, not Prisma Client, deliberately:
// Prisma's raw-query methods aren't a good fit for running arbitrary
// multi-statement DDL files transactionally, which is all this script
// does. Prisma Client (src/db/prisma.js) is what every repository uses
// for actual application queries — this file is schema tooling, not part
// of that layer, so it stays on the driver that handles it best. A single
// Client (not a Pool) is enough since this is a one-shot script.
const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, "..", "..", "migrations");

// tracking table: records which migration filenames have already run, so
// re-running `npm run migrate` only applies new files
async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

// applies every migrations/*.sql file not yet recorded in schema_migrations,
// in filename order, each in its own transaction
async function run() {
  await client.connect();
  try {
    await ensureMigrationsTable(client);

    const { rows } = await client.query("SELECT filename FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.filename));

    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort();

    let appliedCount = 0;
    for (const file of files) {
      if (applied.has(file)) continue;

      const sql = readFileSync(path.join(migrationsDir, file), "utf8");
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
        console.log(`Applied ${file}`);
        appliedCount++;
      } catch (err) {
        // roll back just this file's partial changes; already-applied
        // files stay applied since each ran in its own transaction
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
    }

    console.log(appliedCount === 0 ? "Nothing to apply, already up to date." : `Applied ${appliedCount} migration(s).`);
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
