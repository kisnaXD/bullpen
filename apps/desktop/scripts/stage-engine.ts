import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "cross-spawn";

/**
 * Installs the packed command-line Bullpen into `engine/`, the way npm gives it to anyone: a
 * plain folder of real files, which is what the installer needs.
 */
const here = dirname(fileURLToPath(import.meta.url));
const engine = join(here, "..", "engine");
const cli = join(here, "..", "..", "cli");

function run(command: string, args: string[], cwd: string): void {
  const { status, error } = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (error !== undefined) throw error;
  if (status !== 0) throw new Error(`${command} ${args.join(" ")} failed.`);
}

rmSync(engine, { recursive: true, force: true });
mkdirSync(engine, { recursive: true });
run("pnpm", ["pack", "--pack-destination", engine], cli);
const { version } = JSON.parse(readFileSync(join(cli, "package.json"), "utf8")) as {
  version: string;
};
const tarball = `bullpenhq-${version}.tgz`;
writeFileSync(
  join(engine, "package.json"),
  JSON.stringify({ private: true, dependencies: { bullpenhq: `file:${tarball}` } }),
);
run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--ignore-scripts"], engine);

rmSync(join(engine, tarball));
for (const file of readdirSync(engine, { recursive: true, encoding: "utf8" })) {
  if (file.endsWith(".map")) rmSync(join(engine, file));
}
