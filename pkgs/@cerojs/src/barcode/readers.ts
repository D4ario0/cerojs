import { base64 as code128 } from "../_internal/wasm/code128-reader/module.ts";
import { base64 as ean } from "../_internal/wasm/ean-reader/module.ts";
import { reader, wasm, type Exports } from "../_internal/reader/load.ts";

// Both `read` functions return the length of the text, or 0. `digits` is 13, 12 or 8.
const loadEan = /* @__PURE__ */ wasm<Exports & { read(digits: number): number }>(ean);
const loadCode128 = /* @__PURE__ */ wasm<Exports & { read(): number }>(code128);

const ascii = (module: Exports, length: number) =>
  length > 0
    ? String.fromCharCode(...new Uint8Array(module.memory.buffer, module.output(), length))
    : undefined;

/**
 * Make a reader for EAN-13. `read` returns 13 digits, including the check digit. A UPC-A code is an EAN-13 with a
 * leading 0, so this reader returns 13 digits for it.
 */
export const ean13Reader = /* @__PURE__ */ reader("ean13Reader", loadEan, (module) =>
  ascii(module, module.read(13)),
);

/** Make a reader for EAN-8. `read` returns 8 digits, including the check digit. */
export const ean8Reader = /* @__PURE__ */ reader("ean8Reader", loadEan, (module) =>
  ascii(module, module.read(8)),
);

/** Make a reader for UPC-A. `read` returns 12 digits, including the check digit. */
export const upcAReader = /* @__PURE__ */ reader("upcAReader", loadEan, (module) =>
  ascii(module, module.read(12)),
);

/**
 * Make a reader for Code 128 with ASCII text. For GS1-128, `read` omits the leading FNC1 and returns each later FNC1
 * as `"\x1d"`. It does not read symbols with FNC2, FNC3 or FNC4.
 */
export const code128Reader = /* @__PURE__ */ reader("code128Reader", loadCode128, (module) =>
  ascii(module, module.read()),
);
