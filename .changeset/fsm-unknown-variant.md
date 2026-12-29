---
"cerojs": minor
---

An `Fsm` fails with the `UnknownVariant` of `TaggedUnion` for saved data that is not one of its states. `Fsm.UnknownState` is gone: rename the `UnknownState` case of a `match` to `UnknownVariant`. Its `revive` is now called `from`, as in `TaggedUnion`. A state whose class has a constructor that does not take its data no longer compiles, since its saved data came back wrong, and a state with fields in the body of its class can now be read back.
