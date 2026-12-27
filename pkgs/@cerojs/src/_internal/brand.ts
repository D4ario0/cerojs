type Brand = "Result" | "AsyncResult" | "TaggedError" | "Panic";

/**
 * Two copies of cerojs can end up in one bundle, where `instanceof` fails across copies, so guards
 * check the `~cerojs` getter instead. It is a string key because bundlers keep a class whose
 * computed key calls `Symbol.for`, even when nothing uses the class.
 */
export function hasBrand(value: unknown, brand: Brand): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { "~cerojs"?: unknown })["~cerojs"] === brand
  );
}
