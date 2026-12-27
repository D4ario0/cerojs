import { createGetUrl } from "fumadocs-core/source";

export const appName = "Cero";
/** Everything is under it, without a slash at the end. */
export const base = import.meta.env.BASE_URL.replace(/\/$/, "");
export const docsRoute = `${base}/docs`;
export const docsImageRoute = `${base}/og/docs`;

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.webp"];

  return { segments, url: getImageUrl(segments, page.locale) };
}
