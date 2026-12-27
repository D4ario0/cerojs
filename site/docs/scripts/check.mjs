/**
 * Fails if the docs and the code went apart: a block of the guide that is not in its tested file, a link to a page
 * that does not exist, an import without a row in the skill, or a skill that grew. Run it after `api.mjs`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { base } from '../base.mjs';

const site = resolve(import.meta.dirname, '..');
const repo = resolve(site, '../..');
const pkg = join(repo, 'pkgs/@cerojs');
const pages = join(site, 'content/docs');
const MAX_SKILL = 7_000;

const read = (path) => readFileSync(path, 'utf8');
const problems = [];
const isPage = (path) =>
  path === '' || existsSync(join(pages, `${path}.mdx`)) || existsSync(join(pages, path, 'index.mdx'));

for (const file of readdirSync(pages).filter((name) => name.endsWith('.mdx'))) {
  const text = read(join(pages, file));
  for (const [, title, code] of text.matchAll(/^```ts title="([^"]+)"\n([\s\S]*?)^```$/gm)) {
    // `cerojs/service.ts` is the source of the library, which the guide shows without its comments.
    const own = title.startsWith('cerojs/');
    const source = own ? join(pkg, 'src', title.slice('cerojs/'.length)) : join(pkg, 'test/guide', title);
    const text = existsSync(source) ? read(source) : '';
    if (!(own ? text.replace(/^ *\/\*\*[\s\S]*?\*\/\n/gm, '') : text).includes(code.trim()))
      problems.push(`${file}: the block of ${title} is not in ${source.slice(repo.length + 1)}`);
  }
  for (const [, path] of text.matchAll(new RegExp(`${base}/docs/?([\\w/-]*)`, 'g')))
    if (!isPage(path)) problems.push(`${file}: there is no page ${path}`);
}

const skill = read(join(repo, 'skills/cerojs/SKILL.md'));
if (skill.length > MAX_SKILL) problems.push(`The skill has ${skill.length} characters, and its limit is ${MAX_SKILL}`);
const rows = [...skill.matchAll(/^\|.*\| `(cerojs[^`]*)` \| `([^`]+)` \|$/gm)].map(([, from, page]) => ({ from, page }));
if (rows.length < 20) problems.push('The table of the skill has another shape than this script reads');

const imports = Object.keys(JSON.parse(read(join(pkg, 'package.json'))).exports)
  .filter((path) => !/\.(wasm|json)$|\/(react|vue)$/.test(path))
  .map((path) => `cerojs${path.slice(1)}`);
const covers = (from, name) =>
  from.endsWith('/*') ? name.startsWith(from.slice(0, -1)) : from === name;
for (const name of imports)
  if (!rows.some(({ from }) => covers(from, name))) problems.push(`The skill has no row for ${name}`);
for (const { from, page } of rows) {
  if (!imports.some((name) => covers(from, name))) problems.push(`The skill names ${from}, which does not exist`);
  const [parent, name] = page.split('/<name>');
  if (name === undefined ? !isPage(page) : !existsSync(join(pages, parent)))
    problems.push(`The skill links to ${page}, which does not exist`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`The guide, its links and the ${rows.length} rows of the skill are right`);
