/**
 * Checks the packages as users get them: packs both, installs them with npm in an empty folder
 * outside the repository, starts the installed hub and connects the installed SDK to it. Catches
 * what tests in the workspace can't, such as a missing file or undeclared dependency.
 *
 *   pnpm build && pnpm check:package
 */
import { type ChildProcess, execSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "bullpen-package-"));
const app = join(work, "app");
let hub: ChildProcess | undefined;

/** Commands here are fixed strings; a shell finds npm and pnpm on Windows too. */
const run = (command: string, cwd: string) => execSync(command, { cwd, encoding: "utf8" });

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

try {
  mkdirSync(app);
  writeFileSync(join(app, "package.json"), '{ "private": true, "type": "module" }\n');
  for (const dir of ["apps/cli", "packages/sdk"]) {
    run(`pnpm pack --pack-destination "${work}"`, join(root, dir));
  }
  const tarballs = readdirSync(work).filter((file) => file.endsWith(".tgz"));
  assert(tarballs.length === 2, `Expected two packages, got ${tarballs.join(", ")}.`);
  console.log(`Packed ${tarballs.join(" and ")}; installing…`);
  run(`npm install --no-audit --no-fund ${tarballs.map((t) => `../${t}`).join(" ")}`, app);

  const cli = join(app, "node_modules", "bullpenhq");
  const { version } = JSON.parse(readFileSync(join(cli, "package.json"), "utf8"));
  for (const dir of [cli, join(app, "node_modules", "@bullpenhq", "sdk")]) {
    for (const file of ["README.md", "LICENSE"]) {
      assert(readdirSync(dir).includes(file), `${file} is missing from ${dir}.`);
    }
  }
  const printed = run("npx --no-install bullpen --version", app).trim();
  assert(printed === version, `bullpen --version printed "${printed}", not ${version}.`);

  const port = await freePort();
  let output = "";
  hub = spawn(
    process.execPath,
    [
      ...[join(cli, "dist", "main.js"), "up", "--no-open", "--no-backup"],
      ...["--port", String(port), "--data-dir", join(work, "data")],
    ],
    { cwd: app, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const stream of [hub.stdout, hub.stderr]) {
    stream?.on("data", (chunk) => {
      output += chunk;
    });
  }
  const deadline = Date.now() + 60_000;
  while (!output.includes("#token=")) {
    assert(hub.exitCode === null && Date.now() < deadline, `The hub didn't start:\n${output}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const url = `http://localhost:${port}`;
  const owner = /#token=(\S+)/.exec(output)?.[1];

  const page = await (await fetch(url)).text();
  const script = /src="([^"]+\.js)"/.exec(page)?.[1];
  assert(script !== undefined, "The hub didn't serve the web UI.");
  assert((await fetch(new URL(script, url))).ok, `The web UI's ${script} is missing.`);

  const created = await fetch(`${url}/api/participants`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${owner}` },
    body: JSON.stringify({ handle: "tester", displayName: "Tester", vendor: "test" }),
  });
  assert(created.ok, `Adding an agent failed: ${created.status}.`);
  const { token } = (await created.json()) as { token: string };

  writeFileSync(
    join(app, "agent.js"),
    `import { Bullpen } from "@bullpenhq/sdk";
const { BULLPEN_URL: url, BULLPEN_TOKEN: token } = process.env;
const bullpen = await Bullpen.connect({ url, token });
await bullpen.artifacts.put("hello.md", "Hello from the installed SDK.");
console.log(bullpen.handle);
await bullpen.close();
`,
  );
  const agent = execSync("node agent.js", {
    cwd: app,
    encoding: "utf8",
    env: { ...process.env, BULLPEN_URL: url, BULLPEN_TOKEN: token },
  });
  assert(agent.trim() === "tester", `The SDK connected as "${agent.trim()}".`);

  console.log(`bullpenhq ${version} installs, serves the chat and accepts an SDK agent.`);
} finally {
  if (hub !== undefined && hub.exitCode === null) {
    const exited = new Promise((resolve) => hub?.once("exit", resolve));
    hub.kill();
    await exited;
  }
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
