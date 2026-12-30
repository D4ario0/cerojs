import type { Range, Renderer, TextSpan } from "./drawing.ts";

export interface Encoded {
  /** The widths of the bars and spaces in modules, alternating. The first width is a bar. */
  readonly widths: readonly number[];
  readonly text: string;
}

/** The base class of every one-dimensional barcode. */
export abstract class Linear {
  /** The text under the bars. For EAN and UPC, it includes the check digit. */
  readonly text: string;
  /** From left to right, without the margin: `true` is dark. */
  readonly modules: readonly boolean[];
  readonly #guards: readonly Range[];
  readonly #spans: readonly TextSpan[];

  protected constructor(
    { widths, text }: Encoded,
    guards: readonly Range[],
    spans: readonly TextSpan[],
  ) {
    this.text = text;
    this.modules = widths.flatMap((width, i) => new Array<boolean>(width).fill(i % 2 === 0));
    this.#guards = guards;
    this.#spans = spans;
  }

  /** Draw the barcode with a renderer, such as `svg()`. `render` returns the result of the renderer. */
  render<Out>(renderer: Renderer<Out>): Out {
    return renderer.render({ modules: this.modules, guards: this.#guards, text: this.#spans });
  }
}
