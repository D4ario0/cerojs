import type { Temporal as Standard } from "./index.ts";

/** What `cerojs/time` is without the polyfill, by the `workerd` and `temporal` conditions in `package.json`. */
export const Temporal: typeof Standard = /* @__PURE__ */ native();

function native(): typeof Standard {
  const { Temporal } = globalThis as { Temporal?: typeof Standard };
  if (Temporal) return Temporal;
  // The import fails, since there is nothing to give. On Workers that stops the deploy, before any request.
  throw new TypeError(
    'This runtime has no Temporal. Workers need a compatibility date of 2026-12-01 or later, or the "temporal" flag. Elsewhere, remove the "temporal" condition from your bundler to get the polyfill',
  );
}
