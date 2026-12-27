// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import fumadocs from '@fumadocs/astro';
import { base } from './base.mjs';
import pagefind from './pagefind.mjs';

// Set in GitHub Actions. Social images need a full URL.
const owner = process.env.GITHUB_REPOSITORY_OWNER;

export default defineConfig({
  site: owner && `https://${owner.toLowerCase()}.github.io`,
  base,
  integrations: [
    fumadocs({
      components: './src/components/mdx.tsx',
    }),
    pagefind(),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
