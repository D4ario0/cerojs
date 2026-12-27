import type { Range, Renderer, TextSpan } from "./drawing.ts";

export interface Encoded {
  /** Of the bars and the spaces between them, in modules. The first is a bar. */
  readonly widths: readonly number[];
  readonly text: string;
}

/** What every barcode made of bars shares. */
export abstract class Linear {
  /** What is printed under the bars. In EAN and UPC it includes the check digit. */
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

  /** Draw it, for example with `svg()`. It gives what the renderer gives. */
  render<Out>(renderer: Renderer<Out>): Out {
    return renderer.render({ modules: this.modules, guards: this.#guards, text: this.#spans });
  }
}
