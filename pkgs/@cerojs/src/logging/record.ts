/** From the least to the most serious. */
export type Level = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

/**
 * What a sink receives: plain JSON data, already masked. Fields sit next to `timestamp`, `level`,
 * `category` and `message`. One with such a name becomes `fields.<name>`.
 */
export interface LogRecord {
  readonly timestamp: string;
  readonly level: Level;
  /** The names given to `child`, outermost first. */
  readonly category?: readonly string[];
  readonly message: string;
  readonly [field: string]: unknown;
}

/** An error once it is in a record. Its own fields, such as `_tag`, sit next to these. */
export interface PlainError {
  readonly name: string;
  readonly message: string;
  readonly stack: string;
  readonly cause?: unknown;
}

export const isPlainError = (value: unknown): value is PlainError =>
  typeof value === "object" &&
  value !== null &&
  ["name", "message", "stack"].every(
    (key) => typeof (value as Record<string, unknown>)[key] === "string",
  );

/**
 * The first error among the fields, for services that take it apart from the rest. In `rest` its field
 * keeps only what is its own, such as the payload of a tagged error.
 */
export function takeError(
  fields: Readonly<Record<string, unknown>>,
): { error: PlainError; rest: Record<string, unknown> } | undefined {
  const found = Object.entries(fields).find((field): field is [string, PlainError] =>
    isPlainError(field[1]),
  );
  if (!found) return undefined;
  const [key, error] = found;
  const { name, message, stack, cause, ...own } = error;
  const { [key]: _, ...rest } = fields;
  return { error, rest: Object.keys(own).length > 0 ? { ...rest, [key]: own } : rest };
}
