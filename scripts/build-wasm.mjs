// Builds the Rust crates in pkgs/_wasm and writes each module into pkgs/@cerojs/src/_internal/wasm/<name>:
//   module.ts    the module as Base64, which works everywhere that compiles WebAssembly at runtime
//   module.wasm  the module itself, for Cloudflare Workers, which only take it compiled
//   VERSION      hashes of the sources and the module, and the tools that built it
// Usage: pnpm wasm:build [--check]. With --check it writes nothing, and fails if the files are not those of
// the sources. It needs cargo, and wasm-opt from binaryen.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const checking = process.argv.includes("--check");
const root = resolve(import.meta.dirname, "..");
const crates = join(root, "pkgs/_wasm");
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// What rustc turns on for wasm32. Stripping removes the section that would tell wasm-opt.
const features = [
  "bulk-memory",
  "bulk-memory-opt",
  "sign-ext",
  "mutable-globals",
  "nontrapping-float-to-int",
  "multivalue",
  "reference-types",
].map((name) => `--enable-${name}`);

let stale = false;
for (const folder of readdirSync(crates).sort()) {
  const crate = join(crates, folder);
  if (!existsSync(join(crate, "Cargo.toml"))) continue;
  const run = (command, ...args) =>
    execFileSync(command, args, { cwd: crate, stdio: ["ignore", "pipe", "inherit"] })
      .toString()
      .trim();
  const name = /^name\s*=\s*"([^"]+)"/m.exec(readFileSync(join(crate, "Cargo.toml"), "utf8"))[1];

  run("cargo", "build", "--release", "--locked", "--target", "wasm32-unknown-unknown");
  const optimized = join(crate, "target", `${name}.wasm`);
  run(
    "wasm-opt",
    "-Oz",
    ...features,
    "-o",
    optimized,
    join(crate, "target/wasm32-unknown-unknown/release", `${name.replaceAll("-", "_")}.wasm`),
  );
  const wasm = readFileSync(optimized);

  // The shared files count for every crate, so a change there asks for a new build of all.
  const sources = [
    "Cargo.toml",
    "Cargo.lock",
    "src",
    "../shared",
    "../rust-toolchain.toml",
  ].flatMap((entry) => {
    const path = join(crate, entry);
    return /\.\w+$/.test(entry)
      ? [path]
      : readdirSync(path, { recursive: true })
          .map((file) => join(path, String(file)))
          .filter((file) => file.endsWith(".rs"))
          .sort();
  });
  const hash = sha256(
    sources
      .map(
        (path) => `${relative(crates, path).replaceAll("\\", "/")} ${sha256(readFileSync(path))}\n`,
      )
      .join(""),
  );

  const files = {
    "module.ts":
      `// Made by scripts/build-wasm.mjs from pkgs/_wasm/${folder}: change that, and run \`pnpm wasm:build\`.\n` +
      `/** ${wasm.length} bytes of WebAssembly, without imports. */\nexport const base64 = "${wasm.toString("base64")}";\n`,
    "module.wasm": wasm,
    VERSION: `sources sha256 ${hash}\nmodule sha256 ${sha256(wasm)}, ${wasm.length} bytes\n${run("rustc", "--version")}, ${run("wasm-opt", "--version")}\n`,
  };
  const out = join(root, "pkgs/@cerojs/src/_internal/wasm", name);
  if (checking) {
    const wrong = Object.entries(files).filter(
      ([file, data]) =>
        !existsSync(join(out, file)) || !readFileSync(join(out, file)).equals(Buffer.from(data)),
    );
    if (wrong.length > 0) stale = true;
    console.log(
      wrong.length > 0
        ? `${name}: ${wrong.map(([file]) => file).join(", ")} not up to date, run pnpm wasm:build`
        : `${name}: up to date`,
    );
  } else {
    mkdirSync(out, { recursive: true });
    for (const [file, data] of Object.entries(files)) writeFileSync(join(out, file), data);
    console.log(`${name}: ${wasm.length} bytes`);
  }
}
if (stale) process.exit(1);
