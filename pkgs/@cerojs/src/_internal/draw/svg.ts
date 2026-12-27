import { check, printable, type Rect } from "./common.ts";

export interface SvgBase {
  /** Empty space around the code, in modules. Scanners need it. */
  readonly margin?: number;
  /** Width of the whole image in pixels, margin included. Use this or `scale`. */
  readonly size?: number;
  /** Pixels for each module. */
  readonly scale?: number;
  /** Any CSS color, also `currentColor`. Black by default. */
  readonly color?: string;
  /** Any CSS color, or `transparent`. White by default: scanners need the contrast. */
  readonly background?: string;
  /** What screen readers say, and browsers show on hover. */
  readonly title?: string;
}

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
export const escape = (text: string) =>
  printable(text).replace(/[&<>"]/g, (char) => ENTITIES[char]!);

export const attributes = (values: Record<string, string | number | undefined>) =>
  Object.entries(values)
    .map(([name, value]) => (value === undefined ? "" : ` ${name}="${escape(String(value))}"`))
    .join("");

export const decimals = (value: number) => Math.round(value * 1000) / 1000;

export const rectangle = ([x, y, width, height]: Rect) =>
  `M${x} ${y}h${width}v${height}h${-width}z`;

/** The image around `content`. `sharp` is right for squares, and makes circles look jagged. */
export function image(
  width: number,
  height: number,
  { size, scale, background = "#fff", title }: SvgBase,
  sharp: boolean,
  content: string,
): string {
  check(size === undefined || scale === undefined, "a size or a scale, not both");
  const pixels = size ?? scale!;
  check(pixels > 0 && pixels < Infinity, `a positive size or scale, got ${pixels}`);
  const factor = size === undefined ? pixels : size / width;
  const svg = attributes({
    xmlns: "http://www.w3.org/2000/svg",
    viewBox: `0 0 ${width} ${height}`,
    width: decimals(width * factor),
    height: decimals(height * factor),
    "shape-rendering": sharp ? "crispEdges" : undefined,
    role: title === undefined ? undefined : "img",
    "aria-label": title,
  });
  return `<svg${svg}>${title === undefined ? "" : `<title>${escape(title)}</title>`}${
    background === "transparent" ? "" : `<rect${attributes({ width, height, fill: background })}/>`
  }${content}</svg>`;
}
