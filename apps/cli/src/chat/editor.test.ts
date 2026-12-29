import { describe, expect, it } from "vitest";
import { clean } from "./clean.ts";
import { completing, draftOf, edit, insert, moveLine, replaceBefore } from "./editor.ts";

describe("editor", () => {
  it("inserts and deletes at the cursor, whole emoji at a time", () => {
    const draft = edit(draftOf("hey 👋"), "backspace");
    expect(draft).toEqual({ text: "hey ", cursor: 4 });
    expect(insert({ text: "ac", cursor: 1 }, "b")).toEqual({ text: "abc", cursor: 2 });
    expect(edit({ text: "a👋b", cursor: 1 }, "right").cursor).toBe(3);
    expect(edit(draftOf(""), "backspace")).toEqual({ text: "", cursor: 0 });
  });

  it("works on words and on the current line only", () => {
    const text = "one two\nthree four";
    expect(edit(draftOf(text), "deleteWord").text).toBe("one two\nthree ");
    expect(edit(draftOf(text), "deleteToStart").text).toBe("one two\n");
    expect(edit({ text, cursor: 3 }, "deleteToEnd").text).toBe("one\nthree four");
    expect(edit(draftOf(text), "home").cursor).toBe(8);
    expect(edit({ text, cursor: 0 }, "wordRight").cursor).toBe(3);
  });

  it("moves between lines, stopping at shorter ones and at the ends", () => {
    const text = "ab\nlonger\nc";
    expect(moveLine({ text, cursor: 8 }, -1)?.cursor).toBe(2);
    expect(moveLine({ text, cursor: 8 }, 1)?.cursor).toBe(11);
    expect(moveLine({ text, cursor: 1 }, -1)).toBeNull();
    expect(moveLine(draftOf(text), 1)).toBeNull();
  });

  it("completes commands only at the start and mentions anywhere, but not in addresses", () => {
    expect(completing(draftOf("/ta"))).toEqual({ kind: "command", from: 0, query: "ta" });
    expect(completing(draftOf("see /ta"))).toBeNull();
    const draft = draftOf("ask @cl");
    expect(completing(draft)).toEqual({ kind: "mention", from: 4, query: "cl" });
    expect(replaceBefore(draft, 4, "@claude ").text).toBe("ask @claude ");
    expect(completing(draftOf("me@cl"))).toBeNull();
  });
});

describe("clean", () => {
  it("takes away what could control the terminal, everywhere in a value", () => {
    const message = {
      body: "ok\u001b[2J\u001b]52;c;ZXZpbA==\u0007\r\nnext\tline\u009b1A",
      refs: ["a\u202eb"],
    };
    expect(clean(message)).toEqual({ body: "ok[2J]52;c;ZXZpbA==\nnext\tline1A", refs: ["ab"] });
    expect(clean([1, null, true])).toEqual([1, null, true]);
  });
});
