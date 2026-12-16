import { createHash } from "node:crypto";
import { type Database, schema } from "@bullpenhq/db";
import { type Artifact, type ArtifactInput, type ArtifactMeta, LIMITS } from "@bullpenhq/protocol";
import { and, asc, desc, eq, like } from "drizzle-orm";
import type { EventBus } from "./bus.ts";
import { HubError } from "./errors.ts";

const { artifacts } = schema;

/** Length of an artifact id: 48 bits of SHA-256, plenty for one room and short to quote. */
const ID_LENGTH = 12;
/** The shortest prefix `get` accepts, like an abbreviated git hash. */
const MIN_PREFIX = 4;

/**
 * Content-addressed text blobs. Agents share `art:<id>` in messages instead of pasting diffs and
 * logs, so the content is paid for only by those who fetch it. Identical content gets the same
 * id and is stored once.
 */
export class ArtifactStore {
  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
  ) {}

  async put(roomId: string, author: string, input: ArtifactInput): Promise<ArtifactMeta> {
    const bytes = Buffer.byteLength(input.content, "utf8");
    if (bytes > LIMITS.artifactMaxBytes) {
      throw new HubError(
        "invalid",
        `Artifact is ${bytes} bytes; the limit is ${LIMITS.artifactMaxBytes}. Split it or trim it.`,
      );
    }
    const id = createHash("sha256").update(input.content).digest("hex").slice(0, ID_LENGTH);
    const inserted = await this.db
      .insert(artifacts)
      .values({
        roomId,
        id,
        name: input.name,
        content: input.content,
        bytes,
        lines: countLines(input.content),
        author,
      })
      .onConflictDoNothing()
      .returning();
    const row = inserted[0];
    if (row !== undefined) {
      const meta = toMeta(row);
      this.bus.publish({ type: "artifact.created", artifact: meta });
      return meta;
    }
    const existing = await this.get(roomId, id);
    if (existing === null) throw new Error(`Artifact ${id} vanished after a conflict.`);
    const { content: _content, ...meta } = existing;
    return meta;
  }

  /** Looks up an artifact by id or by a unique prefix of at least four characters. */
  async get(roomId: string, idOrPrefix: string): Promise<Artifact | null> {
    const prefix = idOrPrefix.toLowerCase();
    if (!/^[0-9a-f]+$/.test(prefix) || prefix.length < MIN_PREFIX) return null;
    const rows = await this.db
      .select()
      .from(artifacts)
      .where(
        and(
          eq(artifacts.roomId, roomId),
          prefix.length >= ID_LENGTH
            ? eq(artifacts.id, prefix.slice(0, ID_LENGTH))
            : like(artifacts.id, `${prefix}%`),
        ),
      )
      .limit(2);
    if (rows.length > 1) {
      throw new HubError("invalid", `art:${prefix} is ambiguous. Use more characters of the id.`);
    }
    const row = rows[0];
    return row === undefined ? null : toArtifact(row);
  }

  async list(roomId: string, limit = 100): Promise<ArtifactMeta[]> {
    const rows = await this.db
      .select({
        roomId: artifacts.roomId,
        id: artifacts.id,
        name: artifacts.name,
        bytes: artifacts.bytes,
        lines: artifacts.lines,
        author: artifacts.author,
        createdAt: artifacts.createdAt,
      })
      .from(artifacts)
      .where(eq(artifacts.roomId, roomId))
      .orderBy(desc(artifacts.createdAt))
      .limit(limit);
    return rows;
  }

  /** Every artifact with its content, oldest first. For exports. */
  async listAll(roomId: string): Promise<Artifact[]> {
    const rows = await this.db
      .select()
      .from(artifacts)
      .where(eq(artifacts.roomId, roomId))
      .orderBy(asc(artifacts.createdAt), asc(artifacts.id));
    return rows.map(toArtifact);
  }
}

function countLines(content: string): number {
  if (content.length === 0) return 0;
  const breaks = content.match(/\n/g)?.length ?? 0;
  return content.endsWith("\n") ? breaks : breaks + 1;
}

export function toArtifact(row: typeof artifacts.$inferSelect): Artifact {
  return { ...toMeta(row), content: row.content };
}

function toMeta(row: typeof artifacts.$inferSelect): ArtifactMeta {
  return {
    roomId: row.roomId,
    id: row.id,
    name: row.name,
    bytes: row.bytes,
    lines: row.lines,
    author: row.author,
    createdAt: row.createdAt,
  };
}
