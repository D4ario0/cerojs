/**
 * Vibrate the device to confirm an event.
 *
 * Use it for tasks where the user does not watch the screen, such as scanning boxes. On a device that cannot
 * vibrate, `vibrate` does nothing, so you do not need a support check.
 * @module
 */

/** Times in milliseconds: on, off, on, and so on. */
const FEELINGS = {
  tap: [10],
  success: [20, 60, 40],
  warning: [40, 100, 40],
  error: [40, 40, 40, 40, 60],
} as const;

/** The names of the built-in patterns. */
export type Feeling = keyof typeof FEELINGS;

const isPattern = (value: unknown): value is readonly number[] =>
  Array.isArray(value) && value.every((ms) => Number.isFinite(ms) && ms >= 0);

let pending: ReturnType<typeof setTimeout>[] = [];

/**
 * Vibrate with a `Feeling` name, a time in milliseconds, or a pattern of alternating on and off times. A new call
 * replaces a running vibration, and `vibrate(0)` only stops it. Browsers require an earlier user interaction with
 * the page, so call `vibrate` from a click handler.
 *
 * Android plays the pattern unchanged. An iPhone has one kind of tap, and taps once at the start of each on time.
 * Other devices do nothing. An invalid pattern, such as one with a negative time, also does nothing. Do not use
 * vibration as the only signal.
 *
 * @example
 * ```ts
 * import { vibrate } from "cerojs/browser/vibration";
 *
 * vibrate("success"); // or "tap", "warning", "error"
 * vibrate(200);
 * vibrate([100, 50, 100]);
 * ```
 */
export function vibrate(what: Feeling | number | readonly number[]): void {
  const pattern: unknown =
    typeof what === "string"
      ? Object.hasOwn(FEELINGS, what) && FEELINGS[what]
      : typeof what === "number"
        ? [what]
        : what;
  if (!isPattern(pattern)) return;
  if (typeof document === "undefined") return; // a server
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate([...pattern]);
    return;
  }

  for (const timer of pending) clearTimeout(timer);
  pending = [];
  let at = 0;
  pattern.forEach((ms, i) => {
    if (i % 2 === 0 && ms > 0) {
      if (at === 0) tapOnIphone(); // now, while the browser still counts it as part of the click
      else pending.push(setTimeout(tapOnIphone, at));
    }
    at += ms;
  });
}

/** Safari cannot vibrate. From iOS 18, an iPhone taps when a switch changes, even a hidden switch. */
function tapOnIphone(): void {
  const input = document.createElement("input");
  if (!("switch" in input)) return; // only Safari has them
  input.type = "checkbox";
  input.setAttribute("switch", "");
  const label = document.createElement("label");
  label.ariaHidden = "true";
  label.style.display = "none";
  // Page listeners must not see a user click here, because such a click could close a menu.
  for (const type of ["click", "input", "change"])
    label.addEventListener(type, (event) => event.stopPropagation());
  label.append(input);
  document.head.append(label);
  label.click();
  label.remove();
}
