---
"cerojs": minor
---

`cerojs/crypto`, `cerojs/crypto/*` and `cerojs/webhook` no longer throw. What can fail returns a `Result`, with a `CryptoError` for an argument that makes no sense or a platform without Web Crypto. `verify` of `Mac` and `Signature` stays a boolean, and is `false` for those.
