import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { Provider, type ProviderProps } from '@/components/provider';
import { baseOptions } from '@/lib/layout.shared';
import { base } from '@/lib/shared';

/**
 * The React island of pages in the home layout, the content is passed as children.
 */
export function Home({ children, ...props }: ProviderProps) {
  return (
    <Provider {...props}>
      <HomeLayout {...baseOptions()}>{children}</HomeLayout>
    </Provider>
  );
}

export function NotFound(props: ProviderProps) {
  return (
    <Home {...props}>
      {/* That of Fumadocs goes back to `/`, which is not this site on GitHub Pages. */}
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <h1 className="text-5xl font-semibold">Page not found</h1>
        <p className="max-w-md text-fd-muted-foreground">
          It may have moved. Search for it, or start again from the home page.
        </p>
        <a
          className="mt-4 rounded-md bg-fd-primary px-4 py-2.5 text-sm font-medium text-fd-primary-foreground transition-colors hover:bg-fd-primary/80"
          href={`${base}/`}
        >
          Go to the home page
        </a>
      </div>
    </Home>
  );
}
