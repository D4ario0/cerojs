"use client";
/** Copying in React 18 or later. @module */

import { useState } from "react";
import { useValue } from "../../state/ref/react.ts";
import type { AsyncResult } from "../../result.ts";
import { copier, type ClipboardError } from "./index.ts";

/**
 * The state and action of a copy button. After a successful copy, `copied` is `true` for `ms` milliseconds, 2000 by
 * default.
 *
 * @example
 * ```tsx
 * import { useCopy } from "cerojs/browser/clipboard/react";
 *
 * function CopyButton({ link }: { link: string }) {
 *   const { copied, copy } = useCopy();
 *   return <button onClick={() => copy(link)}>{copied ? "Copied" : "Copy"}</button>;
 * }
 * ```
 */
export function useCopy(ms?: number): {
  copied: boolean;
  copy: (text: string) => AsyncResult<void, ClipboardError>;
} {
  const [state] = useState(() => copier(ms));
  return { copied: useValue(state.copied), copy: state.copy };
}
