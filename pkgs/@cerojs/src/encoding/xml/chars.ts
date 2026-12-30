// Names and characters of XML 1.0 (Fifth Edition) and Namespaces in XML 1.0.

const NAME_START =
  "A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C-\\u200D" +
  "\\u2070-\\u218F\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD\\u{10000}-\\u{EFFFF}";
const NCNAME_SOURCE = /* @__PURE__ */ (() =>
  `[${NAME_START}][${NAME_START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F-\\u2040]*`)();

/** A name without a prefix. */
export const NCNAME = /* @__PURE__ */ (() => new RegExp(`^${NCNAME_SOURCE}$`, "u"))();
/** An element or attribute name, `local` or `prefix:local`. */
export const QNAME = /* @__PURE__ */ (() =>
  new RegExp(`^(?:${NCNAME_SOURCE}:)?${NCNAME_SOURCE}$`, "u"))();

// Everything but TAB, LF, CR, U+0020-U+D7FF, U+E000-U+FFFD and U+10000-U+10FFFF. Lone surrogates included.
const INVALID_CHAR =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
// Runs first because it is fast on valid text: the lookarounds above are not.
const INVALID_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;

/** The first character in `text` that XML forbids, with a message that names the character. */
export function findInvalid(text: string): { index: number; message: string } | undefined {
  if (!INVALID_CONTROL.test(text) && text.isWellFormed()) return undefined;
  const found = INVALID_CHAR.exec(text);
  if (!found) return undefined;
  const code = found[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
  return { index: found.index, message: `character U+${code} is not allowed in XML` };
}

export const isChar = (code: number): boolean =>
  code === 0x9 ||
  code === 0xa ||
  code === 0xd ||
  (code >= 0x20 && code <= 0xd7ff) ||
  (code >= 0xe000 && code <= 0xfffd) ||
  (code >= 0x10000 && code <= 0x10ffff);

export const XML_DECLARATION =
  /^<\?xml[ \n]+version[ \n]*=[ \n]*(?:"1\.[0-9]+"|'1\.[0-9]+')(?:[ \n]+encoding[ \n]*=[ \n]*(?:"[A-Za-z][A-Za-z0-9._-]*"|'[A-Za-z][A-Za-z0-9._-]*'))?(?:[ \n]+standalone[ \n]*=[ \n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \n]*\?>/;

/** A name or snippet for an error message, quoted and cut short. */
export const quote = (text: string): string =>
  JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text);
