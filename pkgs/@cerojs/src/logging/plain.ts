import { hasBrand } from "../_internal/brand.ts";
import { isError } from "../_internal/errors.ts";
import { REDACTED, toLog } from "./to-log.ts";

const MAX_DEPTH = 32;
/** Per field, so a large one does not push out the others. Workers Logs keeps 256 KB of a log. */
const MAX_VALUES = 1000;
const NATIVE = new Set(["name", "message", "stack", "cause", "errors"]);

interface Walk {
  readonly isSecret: (key: string) => boolean;
  /** The objects around the current value, to find cycles. */
  readonly path: Set<object>;
  /** How many more values may be written. */
  left: number;
}

/**
 * Copy fields into plain JSON data, masking what sits under a secret key on the way. One walk does
 * both, so it writes nothing that it did not check. Getters and `toJSON` are not run.
 */
export function toPlainFields(
  fields: Readonly<Record<string, unknown>>,
  isSecret: (key: string) => boolean,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [
        key,
        isSecret(key) ? REDACTED : toPlain(value, { isSecret, path: new Set(), left: MAX_VALUES }),
      ]),
  );
}

function toPlain(value: unknown, walk: Walk): unknown {
  walk.left--;
  switch (typeof value) {
    case "bigint":
    case "symbol":
      return String(value);
    case "function":
      return `[Function ${value.name || "anonymous"}]`;
    case "number":
      return Number.isFinite(value) ? value : String(value);
    case "object":
      break;
    default:
      return value;
  }
  if (value === null) return null;
  if (walk.path.has(value)) return "[Circular]";
  if (walk.path.size >= MAX_DEPTH) return "[MaxDepth]";

  const visit = (item: unknown): unknown => toPlain(item, walk);
  const under = (key: unknown, item: unknown): unknown =>
    typeof key === "string" && walk.isSecret(key) ? REDACTED : visit(item);
  /** Convert items until the limit, then say how many are missing. */
  function list<T>(items: readonly T[], convert: (item: T) => unknown): unknown[] {
    const out: unknown[] = [];
    for (const item of items) {
      if (walk.left <= 0) return [...out, `[${items.length - out.length} more]`];
      out.push(convert(item) ?? null);
    }
    return out;
  }
  function object(entries: readonly (readonly [string, unknown])[]): Record<string, unknown> {
    const present = entries.filter(([, item]) => item !== undefined); // as JSON does
    const out: [string, unknown][] = [];
    for (const [key, item] of present) {
      if (walk.left <= 0) {
        out.push(["[Truncated]", `${present.length - out.length} more`]);
        break;
      }
      out.push([key, under(key, item)]);
    }
    return Object.fromEntries(out);
  }

  walk.path.add(value);
  try {
    const custom = (value as { [toLog]?: unknown })[toLog];
    if (typeof custom === "function") return visit(callToLog(custom, value));
    if (isError(value)) {
      const { name, message, stack, cause } = value;
      const own = ownData(value).filter(([key]) => !NATIVE.has(key));
      const { errors } = value as { errors?: unknown }; // not enumerable on an AggregateError
      return object([
        ["name", name],
        ["message", message],
        ["stack", stack],
        ...own,
        ["errors", errors],
        ["cause", cause],
      ]);
    }
    if (hasBrand(value, "Result")) {
      const result = value as { ok: boolean; value?: unknown; error?: unknown };
      return object(
        result.ok
          ? [
              ["ok", true],
              ["value", result.value],
            ]
          : [
              ["ok", false],
              ["error", result.error],
            ],
      );
    }
    if (value instanceof Date)
      return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
    if (value instanceof URL || isTemporal(value)) return String(value);
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
      return `[${value.constructor.name}: ${value.byteLength} bytes]`;
    if (value instanceof Map) {
      const entries = [...value];
      if (entries.every((pair): pair is [string, unknown] => typeof pair[0] === "string"))
        return object(entries);
      return list(entries, ([key, item]) => [visit(key), under(key, item) ?? null]);
    }
    if (Array.isArray(value) || value instanceof Set) return list(Array.from(value), visit);
    return object(ownData(value));
  } finally {
    walk.path.delete(value);
  }
}

/** By its tag, since it can be the native one or a polyfill. */
const isTemporal = (value: object): boolean =>
  Object.prototype.toString.call(value).startsWith("[object Temporal.");

function callToLog(method: Function, value: object): unknown {
  try {
    return method.call(value);
  } catch {
    return REDACTED; // never fall back to the object it was meant to hide
  }
}

const ownData = (value: object): [string, unknown][] =>
  Object.keys(value).map((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return [key, descriptor && "value" in descriptor ? descriptor.value : "[Getter]"];
  });
