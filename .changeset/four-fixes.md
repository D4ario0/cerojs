---
'cerojs': patch
---

Fix four bugs: compression and ZIP writing no longer hang when a source throws, `timeoutMs` and `signal` end a call that waits for an auth token, `Obj.equals` tells apart objects such as two `URL`s, and the type of `getOrElse` no longer promises a `Promise` that a success does not give.
