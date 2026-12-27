import type { SortedResult } from 'fumadocs-core/search';
import { base } from '@/lib/shared';

/** What we use of https://pagefind.app/docs/api/ */
interface Pagefind {
  options(options: { baseUrl: string }): Promise<void>;
  search(query: string): Promise<{ results: { data(): Promise<Page> }[] }>;
}
interface Match {
  title: string;
  url: string;
  /** With HTML entities already encoded. */
  plain_excerpt: string;
}
interface Page extends Match {
  meta: { title: string };
  sub_results: Match[];
}

/** `/docs/errors/#state` is `/docs/errors#state` in the links of the site. */
const withoutSlash = (url: string) => url.replace(/\/(?=#|$)/, '');

/** Pagefind reads the title of a heading with the button in it, whatever its settings exclude. */
const withoutButton = (title: string) => title.replace(/Copy Anchor Link$/, '');

const PAGES = 8;
const MATCHES_PER_PAGE = 4;

let loading: Promise<Pagefind> | undefined;

function load(): Promise<Pagefind> {
  // Written after the build, so the bundler cannot know it.
  const path = `${base}/pagefind/pagefind.js`;
  loading ??= import(/* @vite-ignore */ path).then(
    async (pagefind: Pagefind) => {
      await pagefind.options({ baseUrl: `${base}/` });
      return pagefind;
    },
    (cause) => {
      loading = undefined;
      throw new Error('There is no search index. Run `pnpm build` once to make it.', { cause });
    },
  );
  return loading;
}

/** The dialog reads content as Markdown. */
const escapeMarkdown = (text: string) =>
  text.replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, (character) => `&#${character.charCodeAt(0)};`);
const escapeText = (text: string) => escapeMarkdown(text.replaceAll('&', '&amp;'));

export async function searchPages(query: string): Promise<SortedResult[]> {
  const { results } = await (await load()).search(query);
  const pages = await Promise.all(results.slice(0, PAGES).map((result) => result.data()));
  return pages.flatMap((page): SortedResult[] => [
    {
      id: page.url,
      url: withoutSlash(page.url),
      type: 'page',
      content: escapeText(page.meta.title),
    },
    ...page.sub_results.slice(0, MATCHES_PER_PAGE).flatMap((match): SortedResult[] => {
      const url = withoutSlash(match.url);
      const text: SortedResult = {
        id: `${match.url}:text`,
        url,
        type: 'text',
        content: escapeMarkdown(match.plain_excerpt),
      };
      // The text before the first heading has the title of the page.
      if (!match.url.includes('#')) return [text];
      return [
        { id: match.url, url, type: 'heading', content: escapeText(withoutButton(match.title)) },
        text,
      ];
    }),
  ]);
}
