import { artifactSearchText, type Database, schema, searchVector } from "@bullpenhq/db";
import {
  type SearchQuery,
  type SearchResults,
  searchTargets,
  toArtifactHit,
  toMessageHit,
  toTsQuery,
} from "@bullpenhq/protocol";
import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { toArtifact } from "./artifacts.ts";
import { toMessage } from "./messages.ts";

const { artifacts, messages } = schema;

/**
 * Full-text search over a room's messages and artifacts, newest first. Uses Postgres text search
 * with the `simple` configuration (no stemming, so code identifiers match as written) on the
 * expressions the GIN indexes are built on. Snippets are cut in TypeScript, the same way the
 * offline viewer cuts them.
 */
export class SearchStore {
  constructor(private readonly db: Database) {}

  async search(roomId: string, query: SearchQuery, limit: number): Promise<SearchResults> {
    const targets = searchTargets(query);
    const tsquery = toTsQuery(query.terms);
    const matches = (vector: SQL): SQL | undefined =>
      tsquery === null ? undefined : sql`${vector} @@ to_tsquery('simple', ${tsquery})`;

    const [messageRows, artifactRows] = await Promise.all([
      targets.messages
        ? this.db
            .select()
            .from(messages)
            .where(
              and(
                eq(messages.roomId, roomId),
                query.from === null ? undefined : eq(messages.author, query.from),
                query.kind === null ? undefined : eq(messages.kind, query.kind),
                matches(searchVector(messages.body)),
              ),
            )
            .orderBy(desc(messages.seq))
            .limit(limit + 1)
        : [],
      targets.artifacts
        ? this.db
            .select()
            .from(artifacts)
            .where(
              and(
                eq(artifacts.roomId, roomId),
                query.from === null ? undefined : eq(artifacts.author, query.from),
                matches(searchVector(artifactSearchText(artifacts))),
              ),
            )
            .orderBy(desc(artifacts.createdAt), desc(artifacts.id))
            .limit(limit + 1)
        : [],
    ]);

    return {
      messages: messageRows.slice(0, limit).map((row) => toMessageHit(toMessage(row), query.terms)),
      artifacts: artifactRows
        .slice(0, limit)
        .map((row) => toArtifactHit(toArtifact(row), query.terms)),
      more: { messages: messageRows.length > limit, artifacts: artifactRows.length > limit },
    };
  }
}
