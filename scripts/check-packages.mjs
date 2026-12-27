// Checks each published package the way npm users get it: packs it (dist/ must be built), installs the
// tarballs in a project outside the workspace, imports every export under plain Node, and checks that
// types and the licenses of included third-party code are there.
// Usage: node scripts/check-packages.mjs pkgs/@cerojs ...
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const dirs = process.argv.slice(2).map((dir) => resolve(dir));
if (dirs.length === 0) throw new Error("usage: node scripts/check-packages.mjs <package dir>...");

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const scratch = mkdtempSync(join(tmpdir(), "check-packages-"));
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"] });
const problems = [];

try {
  const tarballs = dirs.map((dir) => {
    run("pnpm", ["pack", "--pack-destination", scratch], dir);
    const { name, version } = readJson(join(dir, "package.json"));
    return join(scratch, `${name.replace("@", "").replace("/", "-")}-${version}.tgz`);
  });
  writeFileSync(
    join(scratch, "package.json"),
    JSON.stringify({ name: "check-packages", private: true, type: "module" }),
  );
  // An entrypoint for a framework imports it, so optional peers are installed too.
  const peers = dirs.flatMap((dir) => {
    const { peerDependencies = {}, peerDependenciesMeta = {} } = readJson(
      join(dir, "package.json"),
    );
    return Object.keys(peerDependencies)
      .filter((name) => peerDependenciesMeta[name]?.optional)
      .map((name) => `${name}@${peerDependencies[name]}`);
  });
  run("pnpm", ["add", ...tarballs, ...new Set(peers)], scratch);

  for (const dir of dirs) {
    const { name } = readJson(join(dir, "package.json"));
    const root = join(scratch, "node_modules", name);
    const { exports } = readJson(join(root, "package.json"));

    // A folder of third-party code that is in dist/ needs its license there too.
    for (const base of [join(dir, "src/_internal"), resolve("pkgs/_internal")]) {
      if (!existsSync(base)) continue;
      for (const file of readdirSync(base, { recursive: true }).map(String)) {
        if (!/(^|\/)LICENSE[^/]*$/.test(file) || file.includes("node_modules")) continue;
        const target = join(root, "dist/_internal", file);
        if (existsSync(dirname(target)) && !existsSync(target)) {
          problems.push(
            `${name}: dist/_internal/${file} is missing; add it to pack.copy in vite.config.ts`,
          );
        }
      }
    }

    // Node only imports WebAssembly behind a flag, so those are compiled.
    const isWasm = (key) => key.endsWith(".wasm");
    for (const key of Object.keys(exports).filter(isWasm)) {
      const file = join(root, exports[key].default);
      if (!existsSync(file) || !WebAssembly.validate(readFileSync(file)))
        problems.push(`${name}: "${key}" is not WebAssembly`);
    }
    const specifiers = Object.keys(exports)
      .filter((key) => !isWasm(key))
      .map((key) => name + key.slice(1));
    for (const [key, target] of Object.entries(exports)) {
      if (!target.types || !existsSync(join(root, target.types)))
        problems.push(`${name}: no types for "${key}"`);
    }
    const probe = join(scratch, "probe.mjs");
    writeFileSync(
      probe,
      specifiers.map((specifier) => `await import(${JSON.stringify(specifier)});`).join("\n"),
    );
    try {
      run(process.execPath, [probe], scratch);
      console.log(`${name}: ${specifiers.length} exports import under Node ${process.version}`);
    } catch {
      problems.push(`${name}: an export failed to import (see above)`);
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exit(1);
