---
"cerojs": patch
---

`Result.serialize` of a value of a `TaggedClass` no longer compiles in `Result.deserialize`, since RPC refuses it. Send its data with `result.map(value => ({ ...value }))`.
