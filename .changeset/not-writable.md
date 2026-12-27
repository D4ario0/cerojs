---
"cerojs": minor
---

`cerojs/encoding` and `Schema` no longer throw. `stringify` and `encode` return a `Result` with a `NotWritable`, `Png` has a `PngError`, `Compression.compress` a `CompressionError`, and a schema that throws or is asynchronous where it cannot be is a `SchemaError`.
