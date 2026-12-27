import { checkSides } from "./common.ts";

export interface TerminalBase {
  /** Empty space around the code, in modules. Scanners need it. */
  readonly margin?: number;
  /** For a terminal with dark text on a light background. */
  readonly invert?: boolean;
}

/** Block characters. Each one is twice as tall as wide, so it holds two modules. */
export function image(
  width: number,
  height: number,
  invert = false,
  isDark: (x: number, y: number) => boolean,
): string {
  checkSides(width, height);
  // The text is light, so what is drawn is the light modules.
  const drawn = (x: number, y: number) => y < height && isDark(x, y) === invert;
  const lines: string[] = [];
  for (let y = 0; y < height; y += 2) {
    lines.push(
      Array.from({ length: width }, (_, x) =>
        drawn(x, y) ? (drawn(x, y + 1) ? "█" : "▀") : drawn(x, y + 1) ? "▄" : " ",
      ).join(""),
    );
  }
  return lines.join("\n");
}
