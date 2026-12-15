import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.ts";

/**
 * Driver-agnostic database handle. The hub only depends on this type, so the same code runs
 * on embedded PGlite (free, local) and on a Postgres server (cloud).
 */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface LocalDatabase {
  db: Database;
  close: () => Promise<void>;
}

export interface LocalDatabaseOptions {
  /** Directory for the database files. Omit for an in-memory database (tests). */
  dataDir?: string;
  /** Where the SQL migrations live. Defaults to this package's `drizzle` folder. */
  migrationsFolder?: string;
}

export const DEFAULT_MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

/** Opens (or creates) an embedded Postgres database and brings its schema up to date. */
export async function openLocalDatabase(
  options: LocalDatabaseOptions = {},
): Promise<LocalDatabase> {
  const client = options.dataDir === undefined ? new PGlite() : new PGlite(options.dataDir);
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: options.migrationsFolder ?? DEFAULT_MIGRATIONS_FOLDER });
  return { db, close: () => client.close() };
}
