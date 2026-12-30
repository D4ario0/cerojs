import { check, asInvalidDrawing, type InvalidDrawing } from "../_internal/draw/common.ts";
import { attributes, image, rectangle, type SvgBase } from "../_internal/draw/svg.ts";
import { SCALE, layout, type Drawing, type Renderer } from "./drawing.ts";
import { Result } from "../result.ts";

/** The shape of a dot or a corner. */
export type Shape = "square" | "round";

/** The style of the three large corner squares. */
export interface CornerStyle {
  /** `"square"` by default. */
  readonly shape?: Shape;
  /** Any CSS color. By default, the `color` of the code. */
  readonly color?: string;
}

/** The options of `svg`. The default margin is 4 modules, and the default scale is 4 pixels per module. */
export interface SvgOptions extends SvgBase {
  /**
   * The shape of the modules outside the corner squares, `"square"` by default. Small round modules are harder to
   * scan, so encode with a `recovery` of `"Q"` or `"H"`.
   */
  readonly dots?: Shape;
  /** The style of all three corner squares. `topLeft`, `topRight` and `bottomLeft` override it for one square. */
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
  // Unstyled square corners stay in the module path, which makes shorter output.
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
    // A ring around a center. With `evenodd`, the area between the two is empty.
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
 * Draw an SVG image, as text. `svg` escapes your option values, so you can insert the output into a page as it is.
 *
 * Options that `svg` cannot draw give an `InvalidDrawing`.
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
