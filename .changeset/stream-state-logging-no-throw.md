---
"cerojs": minor
---

`Stream` ends with an `InvalidCount` for a count that makes no sense, instead of throwing. `Logger.make` uses the default for an unknown level and says so on the console. What a listener of a `Ref` throws comes out of `set` as it is, and everything that the `run` of an `Fsm` throws is a `RunFailed`. A `ReadableStream` that breaks while it is read, such as a body whose connection is lost, is a `ReadError`, and a `ZipError` inside `Zip.write`.
