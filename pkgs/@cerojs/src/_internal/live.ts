import * as Ref from "../state/ref/index.ts";

/**
 * A `Ref` fed by something that runs only while someone listens. `start` gets the setter, and returns what
 * stops it. In between, `get` gives the last value.
 */
export function live<A>(
  initial: A,
  start: (set: (value: A) => void) => () => void,
): Ref.ReadonlyRef<A> {
  const ref = Ref.make(initial);
  const { get, set, subscribe } = ref;
  let listeners = 0;
  let stop = () => {};
  // Replaced in place, so that `map` listens through it too.
  ref.subscribe = (listener) => {
    if (listeners++ === 0) stop = start(set);
    const leave = subscribe(listener);
    let listening = true;
    return () => {
      if (!listening) return;
      listening = false;
      leave();
      if (--listeners === 0) stop();
    };
  };
  const { map } = ref;
  return { get, subscribe: ref.subscribe, map };
}
