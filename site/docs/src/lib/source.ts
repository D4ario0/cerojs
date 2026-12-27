import { getCollection } from 'astro:content';
import { llms, loader, type LoaderPlugin } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { toFumadocsSource } from '@fumadocs/astro/source';
import { docsRoute } from './shared';

/** `cerojs/logging/adapter/hono` is just `hono` in the sidebar, where its folders already say the rest. */
function shortNames(): LoaderPlugin {
  return {
    transformPageTree: {
      file(node) {
        const [root, ...rest] = typeof node.name === 'string' ? node.name.split('/') : [];
        return root === 'cerojs' && rest.length > 1 ? { ...node, name: rest.at(-1) } : node;
      },
    },
  };
}

export const source = loader(
  toFumadocsSource(await getCollection('docs'), await getCollection('meta')),
  {
    baseUrl: docsRoute,
    plugins: [lucideIconsPlugin(), shortNames()],
  },
);

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText('processed')}`,
});
