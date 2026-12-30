import type { Temporal as Standard } from "./index.ts";

/** The `cerojs/time` export without the polyfill, for the `workerd` and `temporal` conditions in `package.json`. */
export const Temporal: typeof Standard = /* @__PURE__ */ native();

function native(): typeof Standard {
  const { Temporal } = globalThis as { Temporal?: typeof Standard };
  if (Temporal) return Temporal;
  // There is no `Temporal` to export, so the import throws. On Workers, the deploy then fails before any request.
  throw new TypeError(
    'This runtime has no Temporal. Workers need a compatibility date of 2026-12-01 or later, or the "temporal" flag. Elsewhere, remove the "temporal" condition from your bundler to get the polyfill',
  );
}
