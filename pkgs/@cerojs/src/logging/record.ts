/** Log levels, from the least to the most severe. */
export type Level = "trace" | "debug" | "info" | "warn" | "error" | "fatal";

/**
 * What a sink receives: plain JSON data, already masked. Your fields sit next to `timestamp`, `level`,
 * `category` and `message`. The logger renames a field with one of those four names to `fields.<name>`.
 */
export interface LogRecord {
  readonly timestamp: string;
  readonly level: Level;
  /** The names given to `child`, outermost first. */
  readonly category?: readonly string[];
  readonly message: string;
  readonly [field: string]: unknown;
}

/** An error after the logger converts it for a record. The fields of the error, such as `_tag`, sit next to these. */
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
 * The first error among the fields, for sinks that handle the error separately. In `rest`, the key of the error
 * keeps only the extra fields of the error, such as the payload of a tagged error.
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
