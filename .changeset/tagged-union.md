---
"cerojs": minor
---

`TaggedEnum` makes the variants of a value from functions, without a class for each. `TaggedUnion` joins the classes of `TaggedClass`. Both have `from`, which makes a value again from stored data or fails with an `UnknownVariant`, `is`, and `variants` for `Fsm.define`. `TaggedUnion.Data` and `TaggedEnum.Data` are the types of the plain data, for the arguments of an RPC method.
