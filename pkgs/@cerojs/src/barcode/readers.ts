import { base64 as code128 } from "../_internal/wasm/code128-reader/module.ts";
import { base64 as ean } from "../_internal/wasm/ean-reader/module.ts";
import { reader, wasm, type Exports } from "../_internal/reader/load.ts";

// Both give the length of the text, or 0. `digits` is 13, 12 or 8.
const loadEan = /* @__PURE__ */ wasm<Exports & { read(digits: number): number }>(ean);
const loadCode128 = /* @__PURE__ */ wasm<Exports & { read(): number }>(code128);

const ascii = (module: Exports, length: number) =>
  length > 0
    ? String.fromCharCode(...new Uint8Array(module.memory.buffer, module.output(), length))
    : undefined;

/** Reads the 13 digits of an EAN-13, with its check digit. A UPC-A is one that starts with 0, and is read as such. */
export const ean13Reader = /* @__PURE__ */ reader("ean13Reader", loadEan, (module) =>
  ascii(module, module.read(13)),
);

/** Reads the 8 digits of an EAN-8, with its check digit. */
export const ean8Reader = /* @__PURE__ */ reader("ean8Reader", loadEan, (module) =>
  ascii(module, module.read(8)),
);

/** Reads the 12 digits of a UPC-A, with its check digit. */
export const upcAReader = /* @__PURE__ */ reader("upcAReader", loadEan, (module) =>
  ascii(module, module.read(12)),
);

/** Reads a Code 128, of ASCII. In a GS1-128 the first FNC1 is left out, and the others are `"\x1d"`. */
export const code128Reader = /* @__PURE__ */ reader("code128Reader", loadCode128, (module) =>
  ascii(module, module.read()),
);
