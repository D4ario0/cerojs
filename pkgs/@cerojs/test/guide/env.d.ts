/** In an app, `wrangler types` writes it. */
type D1Database = Awaited<ReturnType<import("miniflare").Miniflare["getD1Database"]>>;
