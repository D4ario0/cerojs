import type { APIRoute, GetStaticPaths, InferGetStaticPropsType } from 'astro';
import { base } from '@/lib/shared';
import { routes } from '@/lib/routes';
import { docsLlms } from '@/lib/source';

export const prerender = true;

/** `file` is the path with the base in it when it comes from a page, and Astro adds the base by itself. */
export const getStaticPaths = (async () => {
  const files = await docsLlms.files();
  return files.map((file) => ({
    params: { path: decodeURI(file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file.slice(1)) },
    props: { file },
  }));
}) satisfies GetStaticPaths;

/** `llms.txt` starts with what to read for each task: the list of pages only helps who knows the names. */
export const GET: APIRoute<InferGetStaticPropsType<typeof getStaticPaths>> = async ({ props }) => {
  const response = (await docsLlms.serve(props.file))!;
  if (!props.file.endsWith('/llms.txt')) return response;
  const text = `# cerojs\n\nFind your task, and read only that page.\n\n${routes}\n\n${await response.text()}`;
  return new Response(text, { headers: response.headers });
};
