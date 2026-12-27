import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { close, createIndex } from 'pagefind';

const TYPES = { '.js': 'text/javascript', '.json': 'application/json' };

/**
 * Index the built pages with Pagefind, into `/pagefind`. There is nothing to index in development, so the
 * dev server has the index of the last build.
 *
 * @returns {import('astro').AstroIntegration}
 */
export default function pagefind() {
  let outDir = '';
  return {
    name: 'pagefind',
    hooks: {
      'astro:config:done': ({ config }) => {
        outDir = fileURLToPath(config.outDir);
      },
      'astro:server:setup': ({ server }) => {
        server.middlewares.use('/pagefind', async (request, response, next) => {
          const { pathname } = new URL(request.url ?? '/', 'http://localhost');
          try {
            const file = await readFile(join(outDir, 'pagefind', pathname));
            response.setHeader('content-type', TYPES[extname(pathname)] ?? 'application/octet-stream');
            response.end(file);
          } catch {
            next();
          }
        });
      },
      'astro:build:done': async ({ dir, logger }) => {
        const site = fileURLToPath(dir);
        try {
          const { index, errors } = await createIndex({
            excludeSelectors: ['button'], // Headings have one to copy their link.
          });
          if (!index) throw new Error(errors.join('\n'));
          const added = await index.addDirectory({ path: site });
          const written = await index.writeFiles({ outputPath: join(site, 'pagefind') });
          const failed = [...added.errors, ...written.errors];
          if (failed.length) throw new Error(failed.join('\n'));
          logger.info(`${added.page_count} pages read`);
        } finally {
          await close();
        }
      },
    },
  };
}
