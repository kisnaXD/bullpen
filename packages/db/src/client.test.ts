import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { type LocalDatabase, openLocalDatabase } from "./client.ts";
import { rooms } from "./schema.ts";

describe("openLocalDatabase", () => {
  let handle: LocalDatabase | undefined;

  afterEach(async () => {
    await handle?.close();
    handle = undefined;
  });

  it("applies migrations to a fresh in-memory database", async () => {
    handle = await openLocalDatabase();
    await handle.db.insert(rooms).values({ id: "main", name: "Main" });
    const [room] = await handle.db.select().from(rooms).where(eq(rooms.id, "main"));
    expect(room?.lastSeq).toBe(0);
    expect(room?.charter).toBe("");
  });

  it("allocates sequence numbers atomically", async () => {
    handle = await openLocalDatabase();
    const { db } = handle;
    await db.insert(rooms).values({ id: "main", name: "Main" });
    const next = () =>
      db
        .update(rooms)
        .set({ lastSeq: sql`${rooms.lastSeq} + 1` })
        .where(eq(rooms.id, "main"))
        .returning({ seq: rooms.lastSeq });
    const results = await Promise.all([next(), next(), next()]);
    expect(results.map(([row]) => row?.seq).sort()).toEqual([1, 2, 3]);
  });
});
