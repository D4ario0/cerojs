/**
 * Let the user feel that something happened.
 *
 * For what they do without looking, such as scanning one box after another. It does nothing where there is
 * nothing to vibrate, so there is no need to ask first.
 * @module
 */

/** In milliseconds: on, off, on... */
const FEELINGS = {
  tap: [10],
  success: [20, 60, 40],
  warning: [40, 100, 40],
  error: [40, 40, 40, 40, 60],
} as const;

/** The feelings with a name. */
export type Feeling = keyof typeof FEELINGS;

const isPattern = (value: unknown): value is readonly number[] =>
  Array.isArray(value) && value.every((ms) => Number.isFinite(ms) && ms >= 0);

let pending: ReturnType<typeof setTimeout>[] = [];

/**
 * Vibrate: a feeling by its name, a time in milliseconds, or a pattern of times on and off. It takes the
 * place of one that is still going, and `vibrate(0)` only stops it. Browsers want the user to have touched
 * the page before, so call it from a click.
 *
 * Android does the pattern as it is. iPhones have one kind of tap, and give one for each time on. Other
 * devices do nothing, and neither does a pattern that is not one, such as a negative time. Never let it be the only sign of something.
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

/** Safari cannot vibrate, but from iOS 18 an iPhone gives a tap when a switch changes, even a hidden one. */
function tapOnIphone(): void {
  const input = document.createElement("input");
  if (!("switch" in input)) return; // only Safari has them
  input.type = "checkbox";
  input.setAttribute("switch", "");
  const label = document.createElement("label");
  label.ariaHidden = "true";
  label.style.display = "none";
  // The page must not take it for a click of the user, which could close a menu.
  for (const type of ["click", "input", "change"])
    label.addEventListener(type, (event) => event.stopPropagation());
  label.append(input);
  document.head.append(label);
  label.click();
  label.remove();
}
