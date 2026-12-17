// tsc keeps `./x.ts` in emitted declarations; published types must point at `./x.js`.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../dist/", import.meta.url);
for (const name of readdirSync(dir).filter((file) => file.endsWith(".d.ts"))) {
  const file = new URL(name, dir);
  const source = readFileSync(file, "utf8");
  writeFileSync(file, source.replaceAll(/(from\s+["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2"));
}
