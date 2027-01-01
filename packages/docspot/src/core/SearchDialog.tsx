import { type ComponentProps, Suspense } from 'react';

import {
  type SearchController,
  searchDialogFrameLoader,
  useDocspotInternal,
} from '@/core/context';
import { useModule, useTypedText } from '@/core/platform';

/**
 * `<dialog>` props, including `ref`, except its content and `open`, which
 * Docspot owns. Handlers run before Docspot's; calling `preventDefault`
 * skips Docspot's.
 */
export type SearchDialogProps = Omit<
  ComponentProps<'dialog'>,
  'open' | 'children'
>;

/** The search dialog, rendered while search is open. */
export function SearchDialog(props: SearchDialogProps) {
  const { config, search } = useDocspotInternal('Docspot.SearchDialog');
  if (!config.canSearch || !search.isOpen) return null;
  return <OpenSearchDialog {...props} search={search} />;
}

function OpenSearchDialog({
  search,
  ...props
}: SearchDialogProps & { search: SearchController }) {
  const loaded = useModule(searchDialogFrameLoader, search.isOpen, error => {
    // Opening search again loads it again.
    reportError(error);
    search.close();
  });
  const typedQuery = <TypedQuery search={search} />;
  if (!loaded) return typedQuery;
  return (
    <Suspense fallback={typedQuery}>
      <loaded.SearchDialogFrame {...props} />
    </Suspense>
  );
}

/** Keeps what is typed while the dialog loads, for the query it opens with. */
function TypedQuery({ search }: { search: SearchController }) {
  useTypedText(search.query, search.setQuery, search.close);
  return null;
}
