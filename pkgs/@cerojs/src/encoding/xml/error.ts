import { TaggedError } from "../../tagged-error.ts";

/**
 * The text is not well-formed XML or exceeds a limit, or an element cannot be written because of an
 * invalid name or character. Reading errors say where.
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
