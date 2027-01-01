import {
  type AutocompleteSource,
  type AutocompleteState,
  createAutocomplete,
} from '@algolia/autocomplete-core';
import {
  type ComponentProps,
  type SyntheticEvent,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useCallback,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';

import { type ChatRequest, useDocspotInternal } from '@/core/context';
import {
  focusAtEnd,
  hasModifierKey,
  isCommandKey,
  isExternalUrl,
} from '@/core/platform';
import { isCommandShortcut, matchesAny } from '@/core/shortcuts';
import { addRecentPage } from '@/core/storage';
import { useScrollEdges } from '@/ui/useScrollEdges';
import type { DocspotResult } from '@/types';
import {
  type SearchOption,
  getOptionUrl,
  normalizeResponse,
  toStoredPage,
  type SelectOptions,
  keepsOpen,
} from '@/search/model';
import { createSources, getAskLabel } from '@/search/sources';

/** A group of options as listed, with what its header needs. */
export type SearchGroupModel = {
  id: string;
  label: string;
  /** Results for an earlier query, shown until the current ones arrive. */
  isStale: boolean;
  /** The reader's recent pages, which can be cleared. */
  isRecent: boolean;
  source: AutocompleteState<SearchOption>['collections'][number]['source'];
  options: SearchOption[];
};

/**
 * Search's state and behavior, without its markup: the options for the
 * query, the active one, and prop getters for the parts that render them.
 */
export function useSearch() {
  const { config, search, chat } = useDocspotInternal('Docspot.SearchDialog');
  const { messages: allMessages, canChat, stores } = config;
  const messages = allMessages.search;
  const id = useId();
  const [inputElement, setInputElement] = useState<HTMLInputElement | null>(
    null
  );
  const formRef = useRef<HTMLFormElement>(null);
  // The text a composition just ended with, until the next change.
  const composedRef = useRef<string | null>(null);
  const {
    ref: listRef,
    bind: bindList,
    canScrollDown,
  } = useScrollEdges<HTMLDivElement>();
  const [errorQuery, setErrorQuery] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const statusTimeout = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [state, setState] = useState<AutocompleteState<SearchOption>>({
    activeItemId: 0,
    query: search.query,
    completion: null,
    collections: [],
    context: {},
    isOpen: true,
    status: 'idle',
  });
  // Autocomplete keeps its options for its lifetime; these read the latest.
  const latest = useRef({ selectItem, chat, config, search });
  useLayoutEffect(() => {
    latest.current = { selectItem, chat, config, search };
  });
  // Stable, so result rows skip rendering when only the selection moves.
  const selectOption = useCallback(
    (item: SearchOption, options?: SelectOptions) =>
      latest.current.selectItem(item, options),
    []
  );
  const openOptionLink = useCallback(
    (url: string, event: MouseEvent<HTMLAnchorElement>) => {
      if (
        event.button !== 0 ||
        hasModifierKey(event) ||
        event.currentTarget.target === '_blank'
      )
        return;
      event.preventDefault();
      latest.current.search.leave(url, { event });
    },
    []
  );
  const abortRef = useRef<AbortController | null>(null);
  const latestSources = useRef<Promise<AutocompleteSource<SearchOption>[]>>(
    Promise.resolve([])
  );

  const [autocomplete] = useState(() =>
    createAutocomplete<SearchOption, SyntheticEvent, MouseEvent, KeyboardEvent>(
      {
        id,
        initialState: { query: search.query, isOpen: true },
        defaultActiveItemId: 0,
        openOnFocus: true,
        ignoreCompositionEvents: true,
        shouldPanelOpen: () => true,
        onStateChange: ({ state: next }) => setState(next),
        getSources({ query }) {
          abortRef.current?.abort();
          const controller = new AbortController();
          abortRef.current = controller;
          const sources = loadSources(query, controller);
          latestSources.current = sources;
          return sources;
        },
      }
    )
  );

  /**
   * A request a newer query aborted resolves with the newer sources, so
   * autocomplete stays loading and keeps the previous results meanwhile.
   */
  function supersede(controller: AbortController) {
    // Closing search aborts the last request too; nothing reads it then.
    return abortRef.current === controller ? [] : latestSources.current;
  }

  async function loadSources(
    query: string,
    controller: AbortController
  ): Promise<AutocompleteSource<SearchOption>[]> {
    const { config, chat, search } = latest.current;
    const trimmed = query.trim();
    let response = normalizeResponse([]);
    if (trimmed) {
      const { signal } = controller;
      try {
        response = normalizeResponse(
          await (search.takeEarlySearch(trimmed, signal) ??
            config.search!({
              query: trimmed,
              signal,
              locale: config.searchLocale,
            }))
        );
        // A search that ignores the signal may still resolve.
        if (signal.aborted) return await supersede(controller);
        setErrorQuery(current => (current === trimmed ? null : current));
        config.emit({
          type: 'search.results',
          query: trimmed,
          count: response.results.length,
        });
      } catch (error) {
        if (signal.aborted) return supersede(controller);
        setErrorQuery(trimmed);
        config.emit({ type: 'search.error', query: trimmed, error });
      }
    }
    return createSources({
      query: trimmed,
      response,
      config,
      conversation: trimmed ? null : chat.getActiveConversation(),
      onSelect: item => latest.current.selectItem(item),
    });
  }

  const query = state.query.trim();
  // Results arrive after typing; Ask AI always offers what is typed now.
  function withLiveQuery(item: SearchOption): SearchOption {
    if (item.kind !== 'ask' || !query || item.query === query) return item;
    return {
      ...item,
      title: messages.askAi,
      query,
      sourceLabel: getAskLabel(query, config),
      conversation: undefined,
      prompt: undefined,
    };
  }
  const items = state.collections.flatMap(collection =>
    collection.items.map(withLiveQuery)
  );
  const activeItem =
    state.activeItemId === null ? undefined : items[state.activeItemId];
  const currentItems = items.filter(item => item.query === query);
  // Asking here or elsewhere is offered for any query, found or not.
  const isListed = (item: SearchOption) =>
    item.kind === 'result' || (item.kind === 'item' && !item.isHandoff);
  const pageItems = currentItems.filter(isListed);
  const isLoading = state.status === 'loading' || state.status === 'stalled';
  // While loading, the previous results stay until the new ones arrive.
  const hasError = errorQuery === query;
  // A failed search says so, even beside the site's own matching items.
  const hasVisiblePages = isLoading
    ? items.some(isListed)
    : !hasError && pageItems.length > 0;
  const canNavigate = activeItem?.query === query;
  const inputProps = autocomplete.getInputProps({ inputElement });
  // Safari puts the caret before a query search opens with, such as one
  // typed while the dialog loaded.
  useEffect(() => {
    if (inputElement) focusAtEnd(inputElement);
  }, [inputElement]);

  // Enter pressed before the query's results arrive chooses once they do,
  // unless the query changes first.
  const pendingEnterRef = useRef<string | null>(null);
  useEffect(() => {
    const pending = pendingEnterRef.current;
    if (pending === null) return;
    if (pending !== query) pendingEnterRef.current = null;
    else if (canNavigate) {
      pendingEnterRef.current = null;
      chooseActive();
    }
  });

  /** What Enter does: opens the active option. */
  function chooseActive(options?: SelectOptions) {
    if (!activeItem) return;
    selectItem(activeItem, options);
    const url = getOptionUrl(activeItem);
    if (url) navigateItem(activeItem, url);
  }

  useEffect(() => {
    void autocomplete.refresh();
    return () => {
      abortRef.current?.abort();
      autocomplete.setIsOpen(false);
      clearTimeout(statusTimeout.current);
    };
  }, [autocomplete]);

  // Recent pages only appear before typing. Saving a result must not
  // repeat the query that found it.
  const showsRecent = !query;
  useEffect(() => {
    if (showsRecent)
      return stores.recentPages.subscribe(() => void autocomplete.refresh());
  }, [autocomplete, stores, showsRecent]);

  const syncQuery = useEffectEvent(() => {
    if (state.query !== search.query) {
      autocomplete.setQuery(search.query);
      void autocomplete.refresh();
    }
  });
  // Only queries taken from the URL replace the input; typing owns it.
  useEffect(() => {
    syncQuery();
  }, [search.queryVersion]);

  const scrollActiveIntoView = useEffectEvent(() => {
    listRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' });
  });
  useEffect(() => {
    scrollActiveIntoView();
  }, [state.activeItemId, state.collections]);

  function close() {
    search.close();
  }

  function navigateItem(item: SearchOption, url: string) {
    if (item.kind === 'ask') return;
    if (isExternalUrl(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    search.leave(url, {});
  }

  function selectItem(
    selected: SearchOption,
    { keepOpen = false }: SelectOptions = {}
  ) {
    const item = withLiveQuery(selected);
    const position = items.findIndex(entry => entry.id === selected.id);
    if (item.kind === 'result') {
      const { result, query } = item;
      config.emit({ type: 'search.select', query, result, position });
      // Recent pages are this site's pages, not links elsewhere.
      if (!isExternalUrl(result.url))
        stores.recentPages.set(pages =>
          addRecentPage(pages, toStoredPage(result))
        );
    } else if (item.kind === 'item') {
      const { item: chosen, query } = item;
      config.emit({ type: 'search.select', query, item: chosen, position });
      if (typeof chosen.action === 'string') return;
      if (keepOpen) {
        chosen.action({ query });
        inputElement?.focus();
        return;
      }
      // Off the page first, so the action can focus the page or open a dialog.
      flushSync(close);
      chosen.action({ query });
    } else if (item.conversation)
      openChat({ action: 'resume', conversation: item.conversation });
    else if (item.prompt)
      openChat({ action: 'submit', text: item.prompt, source: 'suggestion' });
    else
      openChat(
        item.query
          ? { action: 'submit', text: item.query, source: 'search' }
          : undefined
      );
  }

  function openChat(request?: ChatRequest) {
    // Questions from search use the page being read.
    search.openChat(
      request?.action === 'submit' || request?.action === 'draft'
        ? { ...request, page: request.page ?? config.currentPage ?? null }
        : request
    );
  }

  function askCurrentQuery() {
    if (!canChat) return;
    openChat(
      query ? { action: 'submit', text: query, source: 'search' } : undefined
    );
  }

  function reset() {
    search.setQuery('');
    autocomplete.setQuery('');
    void autocomplete.refresh();
    inputElement?.focus();
  }

  function goBack() {
    if (state.query) reset();
    else close();
  }

  function announce(text: string) {
    setStatus(text);
    clearTimeout(statusTimeout.current);
    statusTimeout.current = setTimeout(() => setStatus(null), 2000);
  }

  async function copyLink(result: DocspotResult) {
    try {
      await navigator.clipboard.writeText(config.toSiteUrl(result.url));
      announce(messages.linkCopied(result.title));
    } catch {
      // Clipboard access can be denied; the shortcut then does nothing.
    }
  }

  function onDialogKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      goBack();
      return;
    }
    // Search is for typing, so only shortcuts with ⌘ or Ctrl apply in it.
    const { shortcuts } = config;
    if (matchesAny(event, shortcuts.search.filter(isCommandShortcut))) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) close();
      return;
    }
    if (
      canChat &&
      matchesAny(event, shortcuts.chat.filter(isCommandShortcut))
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) askCurrentQuery();
      return;
    }
    const link =
      canNavigate && activeItem.kind === 'result'
        ? activeItem.result
        : undefined;
    if (!isCommandKey(event, 'c') || event.repeat || !link) return;
    const target = event.target;
    if (
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    )
      return;
    // Copying selected text keeps working.
    if (
      target instanceof HTMLInputElement &&
      (target !== inputElement || target.selectionStart !== target.selectionEnd)
    )
      return;
    if (window.getSelection()?.toString()) return;
    event.preventDefault();
    event.stopPropagation();
    void copyLink(link);
  }

  const emptyHint = isLoading
    ? messages.loadingHint
    : hasError
      ? messages.errorHint
      : query
        ? canChat
          ? messages.noResultsHintWithAsk
          : messages.noResultsHint
        : undefined;
  const hasPreview = Boolean(config.slots.preview);

  /** The groups to list: current results, or the previous ones while loading. */
  const groups: SearchGroupModel[] = state.collections.flatMap(collection => {
    const firstItem = collection.items[0] && withLiveQuery(collection.items[0]);
    if (!firstItem || (!isLoading && firstItem.query !== query)) return [];
    // Suggested questions give way to asking what is typed.
    const options =
      firstItem.kind === 'ask' && collection.items[0] !== firstItem
        ? collection.items.slice(0, 1)
        : collection.items;
    return [
      {
        id: collection.source.sourceId,
        label: firstItem.sourceLabel,
        isStale: firstItem.query !== query,
        isRecent: collection.source.sourceId === 'recent',
        source: collection.source,
        options,
      },
    ];
  });

  function getFormProps(): ComponentProps<'form'> {
    return {
      ...autocomplete.getFormProps({ inputElement }),
      ref: formRef,
      onSubmit: event => {
        event.preventDefault();
        if (canNavigate) chooseActive();
      },
    };
  }

  function getInputProps(): ComponentProps<'input'> {
    return {
      ...inputProps,
      ref: setInputElement,
      placeholder: canChat ? messages.placeholderWithAsk : messages.placeholder,
      enterKeyHint:
        canNavigate &&
        activeItem.kind === 'ask' &&
        query &&
        !activeItem.conversation
          ? 'send'
          : inputProps.enterKeyHint,
      role: 'combobox',
      'aria-expanded': state.isOpen,
      'aria-autocomplete': 'list',
      'aria-busy': isLoading,
      'aria-keyshortcuts': canChat ? 'Tab' : undefined,
      'aria-activedescendant': canNavigate
        ? inputProps['aria-activedescendant']
        : undefined,
      'aria-controls': currentItems.length
        ? inputProps['aria-controls']
        : undefined,
      onFocus: () => autocomplete.setIsOpen(true),
      onChange: event => {
        // Firefox reports composed text again once the composition ended.
        const isRepeated = event.currentTarget.value === composedRef.current;
        composedRef.current = null;
        if (isRepeated) return;
        inputProps.onChange(event);
        if (!(
          'isComposing' in event.nativeEvent && event.nativeEvent.isComposing
        ))
          search.setQuery(event.currentTarget.value);
      },
      onCompositionEnd: event => {
        composedRef.current = event.currentTarget.value;
        inputProps.onCompositionEnd(event);
        search.setQuery(event.currentTarget.value);
      },
      onKeyDown: event => {
        // Safari reports keys that end a composition with keyCode 229.
        // oxlint-disable-next-line typescript/no-deprecated
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          event.stopPropagation();
          return;
        }
        if (
          canChat &&
          event.key === 'Tab' &&
          !event.shiftKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.altKey
        ) {
          event.preventDefault();
          askCurrentQuery();
          return;
        }
        if (event.key === 'Escape') return;
        if (
          isLoading &&
          !canNavigate &&
          (event.key === 'ArrowDown' || event.key === 'ArrowUp')
        ) {
          event.preventDefault();
          return;
        }
        if (event.key === 'Enter') {
          const isModified = hasModifierKey(event.nativeEvent);
          // Autocomplete opens links in a new tab or window.
          if (canNavigate && isModified && getOptionUrl(activeItem)) {
            inputProps.onKeyDown(event);
            return;
          }
          event.preventDefault();
          if (canNavigate) chooseActive({ keepOpen: keepsOpen(event) });
          else if (!isModified) pendingEnterRef.current = query;
          return;
        }
        inputProps.onKeyDown(event);
      },
    };
  }

  /** Lets autocomplete close on touch scrolling outside its panel. */
  function onTouchMove(event: TouchEvent) {
    const formElement = formRef.current;
    const panelElement = listRef.current;
    if (inputElement && formElement && panelElement)
      autocomplete
        .getEnvironmentProps({ inputElement, formElement, panelElement })
        .onTouchMove(event);
  }

  return {
    id,
    config,
    messages,
    canChat,
    hasPreview,
    rawQuery: state.query,
    query,
    status: state.status,
    isLoading,
    isLeaving: search.isLeaving,
    hasError,
    hasVisiblePages,
    resultCount: pageItems.length,
    emptyHint,
    groups,
    activeOption: activeItem,
    statusMessage: status,
    list: { ref: bindList, canScrollDown },
    getFormProps,
    getLabelProps: () => autocomplete.getLabelProps(),
    getInputProps,
    getListProps: (group: SearchGroupModel) =>
      autocomplete.getListProps({ source: group.source }),
    getOptionProps: (option: SearchOption, group: SearchGroupModel) =>
      autocomplete.getItemProps({ item: option, source: group.source }),
    withLiveQuery,
    selectOption,
    openOptionLink,
    openChat,
    close,
    goBack,
    announce,
    onKeyDown: onDialogKeyDown,
    onTouchMove,
    // Both buttons leave as they act, so typing goes on in the input.
    retry: () => {
      setErrorQuery(null);
      void autocomplete.refresh();
      inputElement?.focus();
    },
    clearRecent: () => {
      stores.recentPages.set([]);
      config.emit({ type: 'search.clearRecent' });
      inputElement?.focus();
    },
  };
}

export type SearchApi = ReturnType<typeof useSearch>;
