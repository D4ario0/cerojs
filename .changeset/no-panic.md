---
"cerojs": minor
---

cerojs never creates a `Panic` any more. `Result.deserialize` can fail with a `DeserializeError`, `download` with a `DownloadUnavailable`, and the readers of codes with an `InvalidImage`. `frames` gives a `Result` for each picture, with a `FramesError` as the last one. `vibrate` does nothing for a pattern that is not one. A `match` without a case throws a `TypeError`, in code without types.
