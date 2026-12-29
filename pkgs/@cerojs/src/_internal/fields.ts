export type Args<P> = keyof P extends never ? [] : {} extends P ? [props?: P] : [props: P];

export function defineFields(target: object, props?: object, nativeError = false) {
  if (!props) return;
  for (const key of Reflect.ownKeys(props)) {
    if (nativeError && (key === "message" || key === "cause")) continue;
    // Not `in target`: Bun and Safari put a `line` and more on each error, and Firefox a `fileName`.
    if (key in target.constructor.prototype || (nativeError && key === "stack"))
      throw new TypeError(`Reserved property: ${String(key)}`);
    // Configurable, so that a field in the body of the class can replace one that was stored with the data.
    Object.defineProperty(target, key, {
      value: Reflect.get(props, key),
      enumerable: true,
      configurable: true,
    });
  }
}

export function keys(value: object) {
  return Reflect.ownKeys(value).filter((key) =>
    Object.prototype.propertyIsEnumerable.call(value, key),
  );
}

export function structural(value: object) {
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype || Array.isArray(value);
}
