import type { ComponentProps } from 'react';
import Markdown, { type Components } from 'react-markdown';

import { slugify } from './pages';

type PageMarkdownProps = {
  children: string;
  preview?: boolean;
};

export function PageMarkdown({ children, preview = false }: PageMarkdownProps) {
  return (
    <Markdown components={preview ? previewComponents : pageComponents}>
      {children}
    </Markdown>
  );
}

const pageComponents: Components = {
  h2: ({ children }: ComponentProps<'h2'>) => (
    <h2 id={getAnchor(children)}>{children}</h2>
  ),
};

// The page behind the preview may hold the same ids.
const previewComponents: Components = {
  h2: ({ children }: ComponentProps<'h2'>) => (
    <h2 data-docspot-anchor={getAnchor(children)}>{children}</h2>
  ),
};

function getAnchor(heading: ComponentProps<'h2'>['children']) {
  return typeof heading === 'string' ? slugify(heading) : undefined;
}
