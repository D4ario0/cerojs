import { TaggedError } from "../../tagged-error.ts";

/**
 * Reading failed because the text is not well-formed XML or exceeds a limit. Or writing an element failed
 * because of an invalid name or character, or an unsupported attribute. Most reading errors have `line` and
 * `column`.
 */
export class XmlError
  extends /* @__PURE__ */ TaggedError("XmlError")<{
    message: string;
    /** Line of the problem, from 1. */
    line?: number;
    /** Column of the problem, from 1. */
    column?: number;
    cause?: unknown;
  }> {}
