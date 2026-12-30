import * as Base64 from "../../encoding/base64.ts";
import { Result } from "../../result.ts";

/** One block: the DER, and the label of its `BEGIN` line. */
export interface Block<Label extends string = string> {
  readonly label: Label;
  readonly der: Uint8Array<ArrayBuffer>;
}

const BEGIN = "-----BEGIN ";
const DASHES = "-----";

/**
 * Read the only block with one of these labels. `decode` skips text and blocks with other labels, because a
 * file can hold a key and its certificate. The error is a message, which the caller wraps in its own error.
 */
export function decode<const Label extends string>(
  text: string,
  labels: readonly Label[],
): Result<Block<Label>, string> {
  const expected = `Expected PEM with one ${labels.join(" or ")}`;
  let found: { label: Label; body: string } | undefined;
  for (let at = text.indexOf(BEGIN); at !== -1; at = text.indexOf(BEGIN, at)) {
    const start = at + BEGIN.length;
    const label = text.slice(start, text.indexOf(DASHES, start));
    const end = `${DASHES}END ${label}${DASHES}`;
    const close = text.indexOf(end, start);
    if (close === -1) return Result.error("The PEM is cut off");
    if ((labels as readonly string[]).includes(label)) {
      if (found) return Result.error(`${expected}, found more`);
      found = {
        label: label as Label,
        body: text.slice(start + label.length + DASHES.length, close),
      };
    }
    at = close + end.length;
  }
  if (!found) return Result.error(`${expected}, found none`);
  const { label, body } = found;
  return Base64.decode(body)
    .map((der) => ({ label, der }))
    .mapError(() => `The ${label} is not valid Base64`);
}

/** Write a block, with lines of 64 characters and no line break at the end. */
export const encode = ({ label, der }: Block): string =>
  `${BEGIN}${label}${DASHES}\n${Base64.encode(der).replace(/.{64}(?=.)/g, "$&\n")}\n${DASHES}END ${label}${DASHES}`;
