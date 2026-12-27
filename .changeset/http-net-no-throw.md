---
"cerojs": minor
---

`cerojs/http` and `cerojs/net` no longer throw. An option that makes no sense is a `FetchError` and nothing is sent. `Ip.network`, `IpInterface.make`, `IpInterface.network` and `Host.withPort` return a `Result`.
