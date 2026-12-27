import { drizzle } from "drizzle-orm/d1";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

/** An empty D1 database, in memory. */
export async function testDb() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {}",
      compatibilityDate: "2026-12-01",
      d1Databases: ["DB"],
    }),
  );
  const d1 = await mf.getD1Database("DB");
  await d1.exec(
    "CREATE TABLE orders (id TEXT PRIMARY KEY, email TEXT NOT NULL, cents INTEGER NOT NULL)",
  );
  return { d1, db: drizzle(d1), close: () => mf.dispose() };
}
