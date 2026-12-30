import { isPlainError, type LogRecord, type PlainError } from "../record.ts";

const COLORS: Record<LogRecord["level"], number> = {
  trace: 90,
  debug: 36,
  info: 32,
  warn: 33,
  error: 31,
  fatal: 35,
};

/** A readable line, followed by each error field, indented, in the style of a runtime stack trace. */
export function pretty({ timestamp, level, category, message, ...fields }: LogRecord): string {
  const errors: PlainError[] = [];
  const rest = Object.entries(fields).filter(
    ([, value]) => !(isPlainError(value) && errors.push(value)),
  );
  const line = [
    timestamp,
    isTerminal()
      ? `\x1b[${COLORS[level]}m[${level.toUpperCase()}]\x1b[0m`
      : `[${level.toUpperCase()}]`,
    category && `[${category.join(".")}]`,
    message,
    rest.length > 0 && JSON.stringify(Object.fromEntries(rest)),
  ]
    .filter(Boolean)
    .join(" ");
  return [line, ...errors.map((error) => describe(error).replace(/^/gm, "    "))].join("\n");
}

function describe({
  name,
  message,
  stack,
  cause,
  ...own
}: PlainError & { readonly _tag?: unknown }): string {
  const { _tag, ...payload } = own;
  if (_tag !== undefined && _tag !== name) Object.assign(payload, { _tag });
  const title = message ? `${name}: ${message}` : name;
  // V8 starts the stack with the title. Others have only the frames.
  const header = [title, `${name}: `, name].find((start) => stack.startsWith(start));
  const frames = header === undefined ? `\n${stack}` : stack.slice(header.length);
  const fields = Object.keys(payload).length > 0 ? ` ${JSON.stringify(payload)}` : "";
  const why =
    cause === undefined
      ? ""
      : `\nCaused by: ${isPlainError(cause) ? describe(cause) : JSON.stringify(cause)}`;
  return title + fields + frames + why;
}

function isTerminal(): boolean {
  const { process } = globalThis as {
    process?: { stdout?: { isTTY?: boolean }; env?: Record<string, string | undefined> };
  };
  return process?.stdout?.isTTY === true && !process.env?.NO_COLOR;
}
