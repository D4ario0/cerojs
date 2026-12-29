/**
 * Writes the API reference, `content/docs/api`, from the TSDoc of `cerojs`. One page for each import, and
 * one for each module inside it. The signatures are the declarations TypeScript emits from the source.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { base as siteBase } from '../base.mjs';
import { ICONS } from '../icons.mjs';
import { SyntaxKind } from 'typescript/ast';
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget, SymbolFlags } from 'typescript/sync';

const site = resolve(import.meta.dirname, '..');
const pkg = resolve(site, '../../pkgs/@cerojs');
const declarations = join(site, 'node_modules/.cache/api');
const out = join(site, 'content/docs/api');

/** The pages of `cerojs` itself, which has no modules to split it by. */
const ROOT_PAGES = {
  Result: ['Result'],
  AsyncResult: ['AsyncResult'],
  TaggedError: [
    'TaggedError',
    'Unknown',
    'DeserializeError',
    'isTaggedError',
    'matchError',
    'AnyTaggedError',
    'TaggedErrorClass',
    'TaggedErrorInstance',
  ],
  TaggedClass: ['TaggedClass', 'TaggedClassConstructor'],
  TaggedEnum: ['TaggedEnum', 'TaggedEnumOf'],
  TaggedUnion: ['TaggedUnion', 'TaggedUnionOf', 'UnknownVariant'],
  Service: ['Service'],
  Panic: ['Panic', 'isPanic'],
};

const ORDER = Object.keys(ICONS);

// -- declarations -------------------------------------------------------------------------------------

rmSync(declarations, { recursive: true, force: true });
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc');
execFileSync(
  process.execPath,
  [
    tsc, '-p', pkg, '--noEmit', 'false', '--declaration', '--emitDeclarationOnly',
    '--rootDir', dirname(pkg), '--outDir', declarations,
  ],
  { stdio: 'inherit' },
);

const { exports } = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
const entries = Object.entries(exports)
  .map(([path, target]) => ({
    path: path.slice(2),
    source: join(pkg, typeof target === 'string' ? target : target.default),
  }))
  .filter(({ source }) => source.endsWith('.ts'));
const emitted = (source) =>
  source.replace(dirname(pkg), declarations).replace(/\.ts$/, '.d.ts');
const sourceOf = (file) => file.replace(declarations, dirname(pkg)).replace(/\.d\.ts$/, '.ts');

const api = new API();
const program = api.createProgram(
  entries.map(({ source }) => emitted(source)),
  {
    allowImportingTsExtensions: true,
    noEmit: true,
    skipLibCheck: true,
    module: ModuleKind.NodeNext,
    moduleResolution: ModuleResolutionKind.NodeNext,
    target: ScriptTarget.ESNext,
    types: [],
  },
);
const project = program.getProject();
const { checker } = project;

const follow = (symbol) =>
  symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
const nodesOf = (symbol) => (symbol.declarations ?? []).map((handle) => handle.resolve(project));

function exportsOf(file) {
  const module = checker.getSymbolOfSourceFile(file);
  if (!module) throw new Error(`${file} is not a module`);
  return checker.getExportsOfModule(module).map((symbol) => {
    const nodes = nodesOf(follow(symbol)).filter(Boolean);
    return { name: symbol.name, nodes };
  });
}

// -- TSDoc --------------------------------------------------------------------------------------------

/** The text inside a `/** *\/` comment, split into its description and tags. */
function parseDoc(comment) {
  const lines = comment
    .replace(/^\/\*\*[ \t]?/, '')
    .replace(/\s*\*\/$/, '')
    .split('\n')
    .map((line, i) => (i === 0 ? line : line.replace(/^\s*\* ?/, '')));
  const doc = { text: '', tags: [] };
  let fenced = false;
  let current;
  const add = (line) => {
    if (current) current.text += `\n${line}`;
    else doc.text += `${line}\n`;
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const tag = !fenced && /^@(\w+)\s?(.*)$/.exec(line);
    if (tag) doc.tags.push((current = { name: tag[1], text: tag[2] }));
    else if (!fenced && !current && line.endsWith(' @module')) {
      add(line.slice(0, -' @module'.length));
      doc.tags.push((current = { name: 'module', text: '' }));
    } else add(line);
  }
  doc.text = doc.text.trim();
  return doc;
}

const COMMENTS = /\/\*\*(?!\/)[\s\S]*?\*\//g;

function docOf(node) {
  if (node.kind === SyntaxKind.VariableDeclaration) node = node.parent.parent;
  const file = node.getSourceFile();
  const before = file.text.slice(node.pos, node.getStart(file));
  const comment = before.match(COMMENTS)?.at(-1);
  return comment ? parseDoc(comment) : { text: '', tags: [] };
}

function moduleDoc(source) {
  const text = readFileSync(source, 'utf8');
  const comment = text.match(COMMENTS)?.find((text) => text.includes('@module'));
  if (comment && !text.slice(text.indexOf(comment) + comment.length).startsWith('\n\n'))
    throw new Error(`${source}: leave a blank line after the @module comment, or the build drops it from the types`);
  return comment ? parseDoc(comment) : { text: '', tags: [] };
}

const isInternal = (node) => docOf(node).tags.some(({ name }) => name === 'internal');

// -- signatures ---------------------------------------------------------------------------------------

const clean = (text) =>
  text
    .replace(/import\("[^"]*"\)\./g, '')
    .replace(/\/\* @__PURE__ \*\/ /g, '')
    .replace(/^export /, '')
    .replace(/^declare /, '')
    .replace(/\bOuterResult\b/g, 'Result')
    .replace(/Uint8Array<ArrayBufferLike>/g, 'Uint8Array')
    .replace(/^( {4})+/gm, (indent) => ' '.repeat(indent.length / 2));

function textOf(node) {
  const file = node.getSourceFile();
  const start = node.getStart(file);
  const line = file.text.slice(file.text.lastIndexOf('\n', start - 1) + 1);
  const indent = /^ */.exec(line)[0];
  return clean(node.getText(file).replaceAll(`\n${indent}`, '\n'));
}

/** `name(a: A, b: B): C`, with a line for each parameter when it is long. */
function signature(name, node) {
  const list = (nodes, open, close) => {
    // A destructured parameter loses its name when TypeScript emits it.
    let texts = nodes.map(textOf).map((text) => text.replace(/^(\w+\?: .*) \| undefined$/s, '$1'));
    if (texts.filter((text) => /^args_\d+\b/.test(text)).length === 1) {
      texts = texts.map((text) => text.replace(/^args_\d+/, 'options'));
    }
    const lines = texts.map(
      (text) => `  ${text.replaceAll('\n', '\n  ')}${text.startsWith('...') ? '' : ','}\n`,
    );
    return { short: open + texts.join(', ') + close, long: `${open}\n${lines.join('')}${close}` };
  };
  const types = node.typeParameters?.length ? list([...node.typeParameters], '<', '>') : { short: '', long: '' };
  const params = list([...node.parameters], '(', ')');
  const result = node.type ? `: ${textOf(node.type)}` : '';
  const short = `${name}${types.short}${params.short}${result}`;
  if (short.split('\n')[0].length <= 88 || node.parameters.length === 0) return short;
  const head = `${name}${types.short}`;
  return `${head.length <= 88 ? head : `${name}${types.long}`}${params.long}${result}`;
}

/** What `typeof name` stands for. */
function queried(type) {
  if (type?.kind === SyntaxKind.IntersectionType) return queried(type.types[0]);
  if (type?.kind !== SyntaxKind.TypeQuery) return undefined;
  const symbol = checker.getSymbolAtLocation(type.exprName);
  return symbol && nodesOf(follow(symbol))[0];
}

const CALLABLE = new Set([
  SyntaxKind.FunctionType,
  SyntaxKind.FunctionDeclaration,
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
]);

/** The function a declaration is, or holds. */
function callable(node) {
  if (CALLABLE.has(node.kind)) return node;
  if (node.type && CALLABLE.has(node.type.kind)) return node.type;
  const target = queried(node.type);
  if (!target || target === node) return undefined;
  return callable(target);
}

function code(name, node) {
  const fn = callable(node);
  if (fn) return signature(name, fn);
  if (node.kind === SyntaxKind.VariableDeclaration) return `const ${textOf(node)}`;
  if (node.kind === SyntaxKind.ClassDeclaration) {
    const text = textOf(node);
    const file = node.getSourceFile().text;
    // `extends Name_base<...>`, where Name_base is the class that TaggedError("Name") made.
    const tagged = /extends (\w+_base)\b/.exec(text);
    if (tagged) {
      const made = new RegExp(`const ${tagged[1]}: .*?(Tagged\\w+?)(?:Class|Constructor)<("[^"]+")`).exec(file);
      if (made) {
        const factory = made[1] === 'TaggedError' ? 'TaggedError' : 'TaggedClass';
        return text.replace(tagged[1], `${factory}(${made[2]})`).replace(/\{\s*\}$/, '{}');
      }
    }
    return text.slice(0, text.indexOf('{')).trim();
  }
  return textOf(node);
}

// -- items --------------------------------------------------------------------------------------------

const VISIBLE = new Set([
  SyntaxKind.MethodDeclaration,
  SyntaxKind.MethodSignature,
  SyntaxKind.PropertyDeclaration,
  SyntaxKind.PropertySignature,
  SyntaxKind.GetAccessor,
]);
const has = (node, kind) => (node.modifiers ?? []).some((modifier) => modifier.kind === kind);

function members(nodes, owner, instance) {
  const byName = new Map();
  for (const node of nodes) {
    if (!VISIBLE.has(node.kind) || node.name.kind !== SyntaxKind.Identifier) continue;
    if (has(node, SyntaxKind.PrivateKeyword) || isInternal(node)) continue;
    if (node.name.text.startsWith('$')) continue; // Only there for types to read.
    const of = !instance || has(node, SyntaxKind.StaticKeyword) ? owner : instance;
    const name = `${of}.${node.name.text}`;
    byName.set(name, [...(byName.get(name) ?? []), node]);
  }
  return [...byName].map(([name, nodes]) => ({ name, nodes }));
}

const lowerFirst = (text) => text[0].toLowerCase() + text.slice(1);

/** The parts of an item that get a heading of their own. */
const partsOf = (name, nodes) => [
  ...valuePartsOf(name, nodes),
  ...nodes
    .filter((node) => node.kind === SyntaxKind.ModuleDeclaration)
    .flatMap((node) => [...node.body.statements])
    .filter((node) => node.name)
    .map((node) => ({ name: `${name}.${node.name.text}`, nodes: [node] })),
];

function valuePartsOf(name, nodes) {
  for (const node of nodes) {
    if (node.kind === SyntaxKind.ClassDeclaration && !/extends [^{]*_base\b/.test(textOf(node))) {
      return members(node.members, name, lowerFirst(name));
    }
    if (node.kind !== SyntaxKind.VariableDeclaration) continue;
    const target = queried(node.type);
    if (target?.kind === SyntaxKind.ClassDeclaration) {
      // `Result` is a factory, and the class of its instances is next to it.
      const instance = target
        .getSourceFile()
        .statements.find((other) => other.kind === SyntaxKind.ClassDeclaration && other.name.text === name);
      return [
        ...members(target.members, name),
        ...(instance ? members(instance.members, name, lowerFirst(name)) : []),
      ];
    }
    if (node.type?.kind === SyntaxKind.TypeLiteral) {
      const all = members(node.type.members, name);
      if (all.some(({ nodes: [first] }) => docOf(first).text || callable(first))) return all;
    }
  }
  return [];
}

const TYPES = new Set([
  SyntaxKind.InterfaceDeclaration,
  SyntaxKind.TypeAliasDeclaration,
  SyntaxKind.ModuleDeclaration,
]);

function groupOf({ nodes }) {
  if (nodes.every((node) => TYPES.has(node.kind))) return 'Types';
  const isError = nodes.some(
    (node) => node.kind === SyntaxKind.ClassDeclaration && code('', node).includes('TaggedError('),
  );
  return isError ? 'Errors' : 'API';
}

// -- pages --------------------------------------------------------------------------------------------

/** `crypto/chacha20.ts` is `chacha20`, and `net/dns/index.ts` is `dns`. */
const fileName = (source) => /([^/]+)(?:\/index)?\.ts$/.exec(source)[1];
const kebab = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const slug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');

const pages = [];
for (const { path, source } of entries) {
  const from = path ? `cerojs/${path}` : 'cerojs';
  const base = path || 'cerojs';
  if (path === 'time') {
    // `Temporal` is the standard one, documented by MDN.
    pages.push({ path: base, title: from, from, doc: moduleDoc(source), items: [], modules: [] });
    continue;
  }
  let items = [];
  const modules = [];
  for (const item of exportsOf(emitted(source))) {
    if (item.nodes.length === 0) throw new Error(`${from} exports ${item.name}, which has no declaration`);
    const [node] = item.nodes;
    if (node.kind !== SyntaxKind.SourceFile) {
      items.push(item);
      continue;
    }
    modules.push({
      path: `${base}/${fileName(sourceOf(node.fileName))}`,
      title: item.name,
      from,
      name: item.name,
      doc: moduleDoc(sourceOf(node.fileName)),
      items: exportsOf(node.fileName),
      modules: [],
    });
  }
  let doc = moduleDoc(source);
  if (!path) {
    const listed = Object.values(ROOT_PAGES).flat();
    const missing = items.filter(({ name }) => !listed.includes(name));
    if (missing.length) throw new Error(`Add to ROOT_PAGES: ${missing.map(({ name }) => name).join(', ')}`);
    for (const [title, names] of Object.entries(ROOT_PAGES).reverse()) {
      const own = names.map((name) => items.find((item) => item.name === name));
      if (own.includes(undefined)) throw new Error(`cerojs no longer exports all of ${names.join(', ')}`);
      const { text } = own[0].nodes.map(docOf).findLast(({ text }) => text) ?? { text: '' };
      // A `@module` comment with headings is a guide, and goes before the reference.
      const comment = `\n${moduleDoc(sourceOf(own[0].nodes[0].getSourceFile().fileName)).text}`;
      const guide = /\n## /.test(comment) ? comment.slice(introduction({ text: comment }).first.length) : '';
      modules.unshift({
        path: `${base}/${kebab(title)}`, title, from, name: title, items: own, modules: [], root: true,
        // The rest is under the heading of the item.
        doc: { text: `${introduction({ text }).first}\n\n${guide}`.trim(), tags: [] },
      });
    }
    items = [];
    doc = { text: 'Results, tagged errors and classes, services, panics and schemas. Every other import builds on these.', tags: [] };
  }
  pages.push({ path: base, title: from, from, doc, items, modules }, ...modules);
}

/** The hooks of a module are tabs in its page, next to how it is used without a framework. */
const FRAMEWORKS = { react: 'React', vue: 'Vue' };
for (const page of [...pages]) {
  const cut = page.path.lastIndexOf('/');
  const label = FRAMEWORKS[page.path.slice(cut + 1)];
  if (!label) continue;
  const parent = pages.find(({ path }) => path === page.path.slice(0, cut));
  if (!parent) throw new Error(`${page.from} has hooks, but there is no page for what they use`);
  (parent.hooks ??= []).push({ label, page });
  pages.splice(pages.indexOf(page), 1);
}

for (const page of pages) {
  page.url = `${siteBase}/docs/api/${page.path}`;
  page.groups = ['API', 'Errors', 'Types']
    .map((title) => ({ title, items: page.items.filter((item) => groupOf(item) === title) }))
    .filter(({ items }) => items.length);
  for (const item of page.items) item.parts = partsOf(item.name, item.nodes);
}

// -- links --------------------------------------------------------------------------------------------

/** Every documented name, for `{@link}`. The names of a module are also known as `Module.name`. */
const targets = new Map();
for (const page of pages) {
  page.local = new Map();
  const used = new Map();
  const claim = (heading) => {
    const id = slug(heading);
    const times = used.get(id) ?? 0;
    used.set(id, times + 1);
    return times ? `${id}-${times}` : id;
  };
  if (page.name && !page.root) targets.set(page.name, page.url);
  if (page.hooks) {
    const url = `${page.url}#${claim('Usage')}`;
    for (const hook of page.hooks) for (const { name } of hook.page.items) targets.set(name, url);
  }
  for (const [, heading] of page.doc.text.replace(/^```[\s\S]*?^```/gm, '').matchAll(/^## (.+)$/gm)) claim(heading);
  if (page.modules.length) claim('Modules');
  for (const { title, items } of page.groups) {
    claim(title);
    for (const item of items) {
      for (const { name } of [item, ...item.parts]) {
        const id = claim(name);
        if (!page.local.has(name)) page.local.set(name, `#${id}`);
        const global = page.name && !page.root ? `${page.name}.${name}` : name;
        if (!targets.has(global)) targets.set(global, `${page.url}#${id}`);
      }
    }
  }
}

const unresolved = new Set();
function link(page, owner, name, label) {
  name = name.replace(/^ResultFactory\b/, 'Result'); // Its name inside the package.
  // `Result.map` is documented as `result.map`, since it is a method of the instances.
  const names = owner ? [name, `${owner}.${name}`, `${lowerFirst(owner)}.${name}`, lowerFirst(name)] : [name];
  const url =
    names.map((one) => page.local.get(one)).find(Boolean) ??
    names.map((one) => targets.get(one)).find(Boolean);
  const text = label?.trim() || `\`${name}\``;
  if (!url) unresolved.add(`${page.path}: ${name}`);
  return url ? `[${text}](${url})` : text;
}

/** TSDoc to MDX: links resolved, and the characters that MDX reads as code escaped. */
function mdx(page, owner, text) {
  return text
    .split(/(^[ \t]*```[\s\S]*?^[ \t]*```[ \t]*$)/m)
    .map((block, i) =>
      i % 2
        ? block
        : block
            .replace(/\{@link(?:code|plain)?\s+([^\s}|]+)(?:\s*\|)?\s*([^}]*)\}/g, (_, name, label) =>
              link(page, owner, name, label),
            )
            .split(/(`+[^`]+`+)/)
            .map((part, j) => (j % 2 ? part : part.replace(/[{}<]/g, '\\$&')))
            .join(''),
    )
    .join('');
}

// -- output -------------------------------------------------------------------------------------------

const fence = (text) => `\`\`\`ts\n${text}\n\`\`\``;

function tags(page, owner, doc) {
  const of = (...names) => doc.tags.filter(({ name }) => names.includes(name));
  const render = (text) => mdx(page, owner, text.trim());
  const params = of('param', 'typeParam').map(({ text }) => {
    const [, name, rest] = /^(\S+)\s+(?:-\s+)?([\s\S]*)$/.exec(text) ?? [, text, ''];
    return `- \`${name}\`: ${render(rest).replace(/\s+/g, ' ')}`;
  });
  return [
    ...of('remarks').map(({ text }) => render(text)),
    params.join('\n'),
    ...of('returns').map(({ text }) => `**Returns** ${render(text)}`),
    ...of('throws').map(({ text }) => `**Throws** ${render(text)}`),
    ...of('example').filter(({ text }) => !page.used?.includes(text)).map(({ text }) => render(text.replace(/^([^\n`]+)\n/, '$1:\n\n'))),
  ].filter(Boolean);
}

/** More overloads than this are folded: they say how the types are inferred, not how to call it. */
const MAX_OVERLOADS = 3;

/** Overloads share a heading. Those with the same comment, or without one, share a block of code too. */
function declarationsOf(page, owner, name, all) {
  const nodes = all.filter((node) => !isInternal(node));
  const blocks = [];
  for (const node of nodes) {
    let doc = docOf(node);
    if (!doc.text && !doc.tags.length) {
      const target = queried(node.type);
      if (target && callable(target)) doc = docOf(target);
    }
    const text = code(name.split('.').at(-1), node);
    const same = JSON.stringify(doc) === JSON.stringify(blocks.at(-1)?.doc);
    if (blocks.length && (same || (!doc.text && !doc.tags.length))) blocks.at(-1).code.push(text);
    else blocks.push({ doc, code: [text] });
  }
  return blocks.flatMap(({ doc, code }) => [
    mdx(page, owner, doc.text),
    ...(code.length > MAX_OVERLOADS
      ? [
          ...tags(page, owner, doc),
          `<details>\n<summary>The ${code.length} overloads</summary>\n\n${fence(code.join('\n'))}\n\n</details>`,
        ]
      : [fence(code.join('\n')), ...tags(page, owner, doc)]),
  ]);
}

function itemOf(page, item) {
  const { name, parts } = item;
  // The type of the same name comes after the value, and a factory has nothing to show but its parts.
  const nodes = item.nodes
    .filter((node) => node.kind !== SyntaxKind.ModuleDeclaration)
    .filter((node) => !(parts.length && node.kind === SyntaxKind.VariableDeclaration))
    .sort((a, b) => TYPES.has(a.kind) - TYPES.has(b.kind));
  const factory = item.nodes
    .filter((node) => node.kind === SyntaxKind.VariableDeclaration && !nodes.includes(node))
    .map(docOf);
  return [
    `### ${name}`,
    ...factory.flatMap((doc) => [mdx(page, name, doc.text), ...tags(page, name, doc)]),
    ...declarationsOf(page, name, name, nodes),
    ...parts.flatMap((part) => [
      `#### ${part.name}`,
      ...declarationsOf(page, name, part.name, part.nodes),
    ]),
  ];
}

/** A section with a tab for each way to use a module. The tab that a reader picks stays picked in every page. */
function usage(page) {
  // The first example there is, which leaves its own place.
  const examples = [page.doc, ...page.items.flatMap(({ nodes }) => nodes.map(docOf))]
    .flatMap(({ tags }) => tags)
    .filter(({ name }) => name === 'example')
    .map(({ text }) => text);
  // Svelte has no hooks, since a `Ref` is a store: its example is with those of the module itself.
  const svelte = examples.find((text) => text.includes('```svelte'));
  const example = examples.find((text) => text !== svelte);
  if (!example || !svelte)
    throw new Error(`${page.from} has hooks, and needs an @example without them and one for Svelte`);
  page.used = [example, svelte];
  const tabs = [
    { label: 'JavaScript', body: [mdx(page, undefined, example.trim())] },
    ...page.hooks.map(({ label, page: hook }) => ({
      label,
      body: hook.items.flatMap(({ name, nodes }) => {
        if (!nodes.some((node) => docOf(node).tags.some(({ name }) => name === 'example')))
          throw new Error(`${name} of ${hook.from} needs an @example for its tab`);
        const [text, signature, ...rest] = declarationsOf(page, name, name, nodes).filter(Boolean);
        return [text, ...rest, signature];
      }),
    })),
    { label: 'Svelte', body: [mdx(page, undefined, svelte.trim().replace('\n', '.\n\n'))] },
  ];
  return [
    '## Usage',
    `<Tabs groupId="framework" persist items={${JSON.stringify(tabs.map(({ label }) => label))}}>`,
    ...tabs.flatMap(({ label, body }) => [`<Tab value="${label}">`, ...body, '</Tab>']),
    '</Tabs>',
  ];
}

function plain(text) {
  return text
    .replace(/\{@link(?:code)?\s+([^}]+)\}/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replaceAll('`', '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first sentence is the description of the page, and the rest its text. */
function introduction({ text }) {
  const end = /\.(?=\s+[A-Z`{]|\s*$)/.exec(text);
  const first = end ? text.slice(0, end.index + 1) : text;
  // One that runs into a table, a list or code stays in the text.
  if (!end || /\n\s*(?:\n|[-|])/.test(first)) return { first: '', description: undefined, rest: text };
  return { first, description: plain(first), rest: text.slice(first.length).trim() };
}

rmSync(out, { recursive: true, force: true });
const write = (path, text) => {
  mkdirSync(dirname(join(out, path)), { recursive: true });
  writeFileSync(join(out, path), text);
};

const folders = new Set(pages.flatMap(({ path }) => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))));

const undescribed = [];
for (const page of pages) {
  const { rest, ...intro } = introduction(page.doc);
  // A module without a comment, with one function: its first sentence says what the page is for.
  const only = page.items.filter((item) => groupOf(item) === 'API');
  const description =
    intro.description ?? (only.length === 1 ? introduction(docOf(only[0].nodes[0])).description : undefined);
  if (!description) undescribed.push(page.from + (page.name ? ` (${page.name})` : ''));
  const names = page.name
    ? [page.name]
    : page.items.filter((item) => groupOf(item) === 'API').map(({ name }) => name);
  if (page.path === 'time') names.push('Temporal');
  const statement =
    names.length === 0
      ? ''
      : names.length <= 4
        ? `import { ${names.join(', ')} } from "${page.from}";`
        : `import {\n${names.map((name) => `  ${name},\n`).join('')}} from "${page.from}";`;
  const how = page.hooks ? usage(page) : [];
  const body = [
    ['---', `title: ${JSON.stringify(page.title)}`, description && `description: ${JSON.stringify(description)}`, !folders.has(page.path) && ICONS[page.path] && `icon: ${ICONS[page.path]}`, '---']
      .filter(Boolean)
      .join('\n'),
    statement &&
      !page.modules.length &&
      !page.hooks &&
      !page.doc.tags.some(({ name, text }) => name === 'example' && text.includes(`from "${page.from}"`)) &&
      fence(statement),
    mdx(page, undefined, rest),
    ...how,
    ...tags(page, undefined, page.doc),
    page.modules.length &&
      [
        '## Modules',
        '',
        '| Module | For |',
        '| --- | --- |',
        ...page.modules.map(
          (module) =>
            `| [\`${module.name}\`](${module.url}) | ${mdx(page, undefined, introduction(module.doc).first).replace(/\s+/g, ' ').replaceAll('|', '\\|')} |`,
        ),
      ].join('\n'),
    ...page.groups.flatMap(({ title, items }) => [
      `## ${title}`,
      ...items.flatMap((item) => itemOf(page, item)),
    ]),
  ].filter(Boolean);
  write(folders.has(page.path) ? `${page.path}/index.mdx` : `${page.path}.mdx`, `${body.join('\n\n')}\n`);
}

const order = (name) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
const top = [...new Set(pages.map(({ path }) => path.split('/')[0]))].sort((a, b) => order(a) - order(b));
write('meta.json', JSON.stringify({ title: 'API reference', pages: top }, null, 2));
for (const folder of folders) {
  const own = pages
    .filter(({ path }) => path.startsWith(`${folder}/`))
    .map(({ path }) => path.slice(folder.length + 1).split('/')[0]);
  const module = pages.find(({ path, name }) => name && path === folder);
  const title = module?.name ?? (folder === 'cerojs' ? folder : folder.includes('/') ? folder.split('/').at(-1) : `cerojs/${folder}`);
  write(`${folder}/meta.json`, JSON.stringify({ title, icon: ICONS[folder], pages: [...new Set(own)] }, null, 2));
}

api.close();
if (undescribed.length) console.warn(`Without a description, add a @module comment:\n  ${undescribed.join('\n  ')}`);
if (unresolved.size) console.warn(`Links to names without a page:\n  ${[...unresolved].join('\n  ')}`);
console.log(`${pages.length} pages in content/docs/api`);
