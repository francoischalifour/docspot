import type { AutocompleteSource } from '@algolia/autocomplete-core';

import type { DocspotConfig } from '@/core/context';
import { isExternalUrl, runSiteCode } from '@/core/platform';
import type { StoredConversation, StoredPage } from '@/core/storage';
import type { DocspotResult } from '@/types';
import { getSuggestions } from '@/ui/getSuggestions';
import { isResult, recentItems } from '@/search/items';
import {
  type ItemSection,
  type SearchOption,
  getOptionUrl,
  groupEntries,
  highlightTerms,
  matchItems,
  plain,
} from '@/search/model';

type Source = AutocompleteSource<SearchOption>;

type SourcesOptions = {
  /** Trimmed; empty before typing. */
  query: string;
  response: { results: DocspotResult[]; prioritizeChat: boolean };
  config: DocspotConfig;
  /** The open conversation, offered before typing. */
  conversation: StoredConversation | null;
  onSelect: (item: SearchOption) => void;
};

/**
 * What search lists, in order: matching items and results, then handoffs,
 * for a query; recent pages and the site's defaults before typing. Ask AI
 * leads for questions, an open conversation, and when nothing else here
 * matches; otherwise it comes last.
 */
export function createSources({
  query,
  response,
  config,
  conversation,
  onSelect,
}: SourcesOptions): Source[] {
  const createSource = (sourceId: string, items: SearchOption[]): Source => ({
    sourceId,
    getItems: () => items,
    getItemUrl: ({ item }) => getOptionUrl(item),
    onSelect: ({ item }) => onSelect(item),
  });

  // Older versions stored handoffs, which belong on other sites.
  const recentPages = query
    ? []
    : config.stores.recentPages.get().filter(page => !isExternalUrl(page.url));
  const { listed, handoffs } = query
    ? getQuerySections(query, response.results, config)
    : { listed: getDefaultSections(recentPages, config), handoffs: [] };
  const sources = [...listed, ...handoffs].flatMap((section, index) => {
    const items =
      section.kind === 'recent'
        ? getRecentOptions(recentPages, config)
        : getOptions(section, query, index >= listed.length);
    const id = section.kind === 'recent' ? 'recent' : `group-${index}`;
    return items.length ? [createSource(id, items)] : [];
  });
  if (!config.canChat) return sources;

  // With nothing else to list, the page's questions fill the list.
  const suggestions =
    query || conversation || sources.length
      ? []
      : getSuggestions(config.currentPage, config.suggestions);
  const askSource = createSource(
    'ask-ai',
    getAskOptions(query, conversation, suggestions, config)
  );
  // With nothing found here, asking these docs comes before asking elsewhere.
  const asksFirst =
    conversation !== null ||
    response.prioritizeChat ||
    (query !== '' && !listed.length);
  return asksFirst ? [askSource, ...sources] : [...sources, askSource];
}

function getQuerySections(
  query: string,
  results: DocspotResult[],
  config: DocspotConfig
) {
  const messages = config.messages.search;
  const seen = { urls: new Set<string>(), itemIds: new Set<string>() };
  const toLocalUrl = getToLocalUrl(config);
  // Items found by name come first: few, and named by what is typed.
  const listed = groupEntries(
    [...matchItems(config.items, query, config.language), ...results],
    { result: messages.documentation, item: messages.actions },
    seen,
    toLocalUrl
  );
  // Handoffs follow the results they can link to, which keep the provider's
  // URLs for elsewhere.
  const handoffs = groupEntries(
    config.handoffs.flatMap(
      handoff => runSiteCode(() => handoff({ query, results })) ?? []
    ),
    { result: messages.documentation, item: messages.handoffs },
    seen,
    toLocalUrl
  );
  return { listed, handoffs };
}

function getDefaultSections(recentPages: StoredPage[], config: DocspotConfig) {
  const messages = config.messages.search;
  const defaults = config.defaultItems;
  return groupEntries(
    defaults.includes(recentItems) ? defaults : [recentItems, ...defaults],
    { result: messages.suggested, item: messages.actions },
    { urls: new Set(recentPages.map(page => page.url)), itemIds: new Set() },
    getToLocalUrl(config)
  );
}

function getToLocalUrl(config: DocspotConfig) {
  return (url: string) => config.toInternalUrl(url) ?? url;
}

const WHITESPACE = /\s+/;

function getOptions(
  section: Extract<ItemSection, { kind: 'group' }>,
  query: string,
  isHandoff: boolean
) {
  const terms = query.split(WHITESPACE);
  return section.entries.map((entry): SearchOption =>
    isResult(entry)
      ? {
          id: `result:${entry.url}`,
          kind: 'result',
          result: entry,
          title: entry.highlights?.title ?? highlightTerms(entry.title, terms),
          recent: false,
          query,
          sourceLabel: section.label,
        }
      : {
          id: `item:${entry.id}`,
          kind: 'item',
          item: entry,
          isHandoff,
          title: highlightTerms(entry.title, terms),
          query,
          sourceLabel: section.label,
        }
  );
}

function getRecentOptions(pages: StoredPage[], config: DocspotConfig) {
  return pages.map((result): SearchOption => ({
    id: `recent:${result.url}`,
    kind: 'result',
    result,
    title: plain(result.title),
    recent: true,
    query: '',
    sourceLabel: config.messages.search.recent,
  }));
}

function getAskOptions(
  query: string,
  conversation: StoredConversation | null,
  suggestions: string[],
  config: DocspotConfig
): SearchOption[] {
  const messages = config.messages.search;
  if (suggestions.length)
    return suggestions.map(prompt => ({
      id: `ask-prompt:${prompt}`,
      kind: 'ask',
      title: prompt,
      prompt,
      query: '',
      sourceLabel: messages.askAi,
    }));
  return [
    {
      id: 'ask-ai',
      kind: 'ask',
      title: conversation ? conversation.title : messages.askAi,
      query,
      sourceLabel: getAskLabel(query, config),
      conversation: conversation ?? undefined,
    },
  ];
}

/** Without a preview to show the query, Ask AI's heading does. */
export function getAskLabel(query: string, config: DocspotConfig) {
  const messages = config.messages.search;
  return query && !config.slots.preview
    ? messages.askAbout(query)
    : messages.askQuestion;
}
