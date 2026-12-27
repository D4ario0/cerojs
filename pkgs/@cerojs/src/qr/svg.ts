import { check, asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { attributes, image, rectangle, type SvgBase } from "../_internal/draw/svg.ts";
import { SCALE, layout, type Drawing, type Renderer } from "./drawing.ts";
import { Result } from "../result.ts";

/** The shape of a dot or a corner. */
export type Shape = "square" | "round";

/** How to draw the three large squares. */
export interface CornerStyle {
  /** `"square"` by default. */
  readonly shape?: Shape;
  /** Any CSS color. That of the code by default. */
  readonly color?: string;
}

/** By default the margin is 4 modules and the scale 4 pixels. */
export interface SvgOptions extends SvgBase {
  /**
   * The modules outside the corners. `"square"` by default. Round ones are harder to scan when small, so give
   * the code a `recovery` of `"Q"` or `"H"`.
   */
  readonly dots?: Shape;
  /** The three large squares: all of them, and what is different in one. */
  readonly corners?: CornerStyle & {
    readonly topLeft?: CornerStyle;
    readonly topRight?: CornerStyle;
    readonly bottomLeft?: CornerStyle;
  };
}

const square = (x: number, y: number, side: number) => rectangle([x, y, side, side]);
function circle(x: number, y: number, side: number) {
  const r = side / 2;
  return `M${x} ${y + r}a${r} ${r} 0 1 0 ${side} 0a${r} ${r} 0 1 0 ${-side} 0z`;
}

function draw(drawing: Drawing, options: SvgOptions): string {
  const { corners, color = "#000", dots } = options;
  for (const shape of [
    dots,
    corners?.shape,
    corners?.topLeft?.shape,
    corners?.topRight?.shape,
    corners?.bottomLeft?.shape,
  ]) {
    check(
      shape === undefined || shape === "square" || shape === "round",
      `a shape of square or round, got ${shape}`,
    );
  }
  const round = dots === "round";
  // Corners without a style of their own stay with the other modules, which takes less text.
  const finders = corners || round ? drawing.finders : [];
  const { side, margin, rects } = layout(drawing, options.margin, (x, y) =>
    finders.some((f) => x >= f.x && x < f.x + 7 && y >= f.y && y < f.y + 7),
  );

  const modules = rects
    .map((rect) =>
      round
        ? Array.from({ length: rect[2] }, (_, i) => circle(rect[0] + i, rect[1], 1)).join("")
        : rectangle(rect),
    )
    .join("");
  let sharp = !round;
  const styled = finders.map(({ corner, x, y }) => {
    const style = { shape: "square", color, ...corners, ...corners?.[corner] };
    if (style.shape === "round") sharp = false;
    const part = style.shape === "round" ? circle : square;
    const [left, top] = [x + margin, y + margin];
    // A ring around a center. What is inside two of them is empty.
    const d = part(left, top, 7) + part(left + 1, top + 1, 5) + part(left + 2, top + 2, 3);
    return `<path${attributes({ d, fill: style.color, "fill-rule": "evenodd" })}/>`;
  });
  const scaled = options.size === undefined ? { scale: SCALE, ...options } : options;
  return image(
    side,
    side,
    scaled,
    sharp,
    `<path${attributes({ d: modules, fill: color })}/>${styled.join("")}`,
  );
}

/**
 * Draw an SVG image, as text. What you pass is escaped, so it can go into a page as it is.
 *
 * It gives an `InvalidDrawing` for options that it cannot draw.
 *
 * @example
 * ```ts
 * const brand = svg({ size: 200, dots: "round", corners: { shape: "round", color: "#c00" } });
 * Qr.encode("https://example.com", { recovery: "H" }).flatMap(qr => qr.render(brand));
 * ```
 */
export const svg = (options: SvgOptions = {}): Renderer<Result<string, InvalidDrawing>> => ({
  render: (drawing) => Result.try(() => draw(drawing, options), asInvalidDrawing),
});
