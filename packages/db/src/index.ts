export {
  type Database,
  DEFAULT_MIGRATIONS_FOLDER,
  type LocalDatabase,
  type LocalDatabaseOptions,
  openLocalDatabase,
} from "./client.ts";
export * as schema from "./schema.ts";
export { artifactSearchText, searchVector } from "./schema.ts";
