import { build } from "esbuild";
import { fileURLToPath } from "node:url";

/** Bundle a module that imports cerojs the way an app would. */
export async function bundle(
  contents: string,
  minify = false,
  conditions: string[] = [],
): Promise<Uint8Array> {
  const result = await build({
    stdin: { contents, loader: "ts", resolveDir: fileURLToPath(new URL("..", import.meta.url)) },
    bundle: true,
    format: "esm",
    external: ["cloudflare:*", "*.wasm", "node:async_hooks", "react", "vue"],
    platform: "neutral",
    target: "es2024",
    minify,
    conditions,
    write: false,
    logLevel: "error",
  });
  return result.outputFiles[0]!.contents;
}
