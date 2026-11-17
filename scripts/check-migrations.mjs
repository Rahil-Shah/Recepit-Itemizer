// Fails when prisma/schema.prisma and prisma/migrations disagree: a schema
// change with no migration, or a migration the schema does not describe.
//
// Applies every migration to an in-process Postgres (PGlite, as the tests
// do), then asks Prisma what it would still take to reach the schema. The
// answer should be nothing.
//
//   npm run check:migrations
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const run = promisify(execFile);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "prisma", "migrations");
const PORT = 54329;

const db = await PGlite.create();
await db.exec(`CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY)`);
const migrations = fs
  .readdirSync(migrationsDir)
  .filter((name) => fs.statSync(path.join(migrationsDir, name)).isDirectory())
  .sort();
for (const name of migrations) {
  await db.exec(fs.readFileSync(path.join(migrationsDir, name, "migration.sql"), "utf8"));
}

const server = new PGLiteSocketServer({ db, port: PORT, host: "127.0.0.1" });
await server.start();
let script = "";
let failure = null;
try {
  // Async on purpose: the database answers from this process's event loop.
  const { stdout } = await run(
    "npx",
    ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--script"],
    {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres?sslmode=disable`,
        DIRECT_DATABASE_URL: "",
        DATABASE_URL_UNPOOLED: "",
        POSTGRES_URL_NON_POOLING: ""
      }
    }
  );
  script = stdout;
} catch (error) {
  failure = error;
} finally {
  await server.stop();
  await db.close();
}

if (failure) {
  console.error("Could not compare the schema with the migrations:\n", failure.stderr || failure.message);
  process.exit(1);
}
const statements = script
  .split("\n")
  .filter((line) => line.trim() && !line.trim().startsWith("--"));
if (statements.length > 0) {
  console.error("prisma/schema.prisma and prisma/migrations have drifted. Missing from the migrations:\n");
  console.error(script);
  process.exit(1);
}
console.log(`Schema and ${migrations.length} migrations agree.`);
