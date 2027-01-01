import type { DocspotPage } from '@/types';

const VERSION = 1;
const RECENT_PAGE_LIMIT = 5;
const CONVERSATION_LIMIT = 20;
const QUESTION_LIMIT = 50;
const DELETED_LIMIT = 100;

export type StoredPage = {
  url: string;
  title: string;
  pageTitle?: string;
  breadcrumb?: string[];
  group?: string;
  type?: 'page' | 'section';
};

/** A message in the AI SDK's UI message format. */
export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  parts: Array<{ type: string; [key: string]: unknown }>;
  metadata?: unknown;
};

export type StoredConversation = {
  id: string;
  title: string;
  page?: DocspotPage;
  messages: StoredMessage[];
};

/** The panel as last used in any tab, which is how a new tab starts. */
export type PanelState = {
  open: boolean;
  conversationId: string | null;
  width?: number;
};

const defaultPanelState: PanelState = {
  open: false,
  conversationId: null,
};

/** The panel in this tab, kept through reloads apart from other tabs. */
export type TabState = {
  open: boolean;
  conversationId: string | null;
  draft: string;
};

type Store<T> = {
  get: () => T;
  set: (update: T | ((current: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
};

type StorageArea = 'local' | 'session';

type StoreOptions<T> = {
  /** Persists under this key; null keeps state in memory. */
  key: string | null;
  /** `local` is shared by every tab; `session` belongs to this one. */
  area?: StorageArea;
  fallback: T;
  parse: (value: unknown) => T | null;
  /** Makes a smaller value when storage is full, or null to give up. */
  shrink?: (value: T) => T | null;
};

function getStorage(area: StorageArea = 'local'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    // Access throws where site data is blocked.
    return null;
  }
}

function createStore<T>({
  key,
  area,
  fallback,
  parse,
  shrink,
}: StoreOptions<T>): Store<T> & {
  onStorage: (event: StorageEvent) => void;
  /** Takes over what another tab wrote, without waiting for its event. */
  refresh: () => void;
} {
  const listeners = new Set<() => void>();
  let value = fallback;
  let loaded = false;
  // What storage last held, to notice another tab's changes. A write that
  // fails leaves it, so memory keeps what storage couldn't.
  let stored: string | null = null;

  function parseRecord(raw: string | null): T {
    if (raw === null) return fallback;
    try {
      const record: unknown = JSON.parse(raw);
      if (
        !record ||
        typeof record !== 'object' ||
        !('version' in record) ||
        record.version !== VERSION ||
        !('value' in record)
      )
        return fallback;
      return parse(record.value) ?? fallback;
    } catch {
      return fallback;
    }
  }

  /** Takes over what storage holds if it changed, and returns whether it did. */
  function refresh() {
    loaded = true;
    const storage = key ? getStorage(area) : null;
    if (!storage || !key) return false;
    const current = storage.getItem(key);
    if (current === stored) return false;
    stored = current;
    value = parseRecord(current);
    return true;
  }

  function write(next: T) {
    const storage = key ? getStorage(area) : null;
    if (!storage || !key) return;
    let candidate: T | null = next;
    while (candidate !== null) {
      try {
        const serialized = JSON.stringify({
          version: VERSION,
          value: candidate,
        });
        storage.setItem(key, serialized);
        stored = serialized;
        return;
      } catch {
        // Quota exceeded: keep the newest records that fit.
        candidate = shrink ? shrink(candidate) : null;
      }
    }
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  function onStorage(event: StorageEvent) {
    if (event.storageArea && event.storageArea !== getStorage(area)) return;
    if (event.key !== key && event.key !== null) return;
    if (refresh()) notify();
  }

  function get() {
    if (!loaded && typeof window !== 'undefined') refresh();
    return value;
  }

  return {
    get,
    onStorage,
    refresh() {
      if (refresh()) notify();
    },
    set(update) {
      // Another tab may have written since; its event can still be on its way.
      refresh();
      const current = value;
      const next =
        typeof update === 'function'
          ? (update as (current: T) => T)(current)
          : update;
      if (Object.is(next, current)) return;
      value = next;
      write(next);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function getNamespace(id: string | undefined) {
  return id ? `docspot:${id}` : 'docspot';
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function parsePage(value: unknown): DocspotPage | undefined {
  if (!isRecord(value) || !isString(value.url)) return undefined;
  return {
    url: value.url,
    title: isString(value.title) ? value.title : undefined,
    suggestions: isStringArray(value.suggestions)
      ? value.suggestions
      : undefined,
  };
}

function parseRecentPages(value: unknown): StoredPage[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((entry): StoredPage[] => {
      if (!isRecord(entry) || !isString(entry.url) || !isString(entry.title))
        return [];
      return [
        {
          url: entry.url,
          title: entry.title,
          pageTitle: isString(entry.pageTitle) ? entry.pageTitle : undefined,
          breadcrumb: isStringArray(entry.breadcrumb)
            ? entry.breadcrumb
            : undefined,
          group: isString(entry.group) ? entry.group : undefined,
          type:
            entry.type === 'page' || entry.type === 'section'
              ? entry.type
              : undefined,
        },
      ];
    })
    .slice(0, RECENT_PAGE_LIMIT);
}

function isMessage(value: unknown): value is StoredMessage {
  return (
    isRecord(value) &&
    isString(value.id) &&
    (value.role === 'user' || value.role === 'assistant') &&
    Array.isArray(value.parts) &&
    value.parts.every(
      part =>
        isRecord(part) &&
        isString(part.type) &&
        (part.type !== 'text' || isString(part.text)) &&
        (part.type !== 'source-url' ||
          (isString(part.url) &&
            isString(part.sourceId) &&
            (part.title === undefined || isString(part.title))))
    )
  );
}

/** Keep replies and tool calls with the question that started them. */
function recentMessages(messages: StoredMessage[]) {
  let questions = 0;
  for (let i = messages.length - 1; i > 0; i--) {
    if (messages[i]!.role === 'user' && ++questions === QUESTION_LIMIT)
      return messages.slice(i);
  }
  return messages;
}

function parseConversations(value: unknown): StoredConversation[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .flatMap((entry): StoredConversation[] =>
      isRecord(entry) &&
      isString(entry.id) &&
      isString(entry.title) &&
      Array.isArray(entry.messages) &&
      entry.messages.every(isMessage)
        ? [
            {
              id: entry.id,
              title: entry.title,
              page: parsePage(entry.page),
              messages: recentMessages(entry.messages),
            },
          ]
        : []
    )
    .slice(0, CONVERSATION_LIMIT);
}

function parsePanel(value: unknown): PanelState | null {
  if (!isRecord(value)) return null;
  return {
    ...parseActive(value),
    width:
      typeof value.width === 'number' && Number.isFinite(value.width)
        ? value.width
        : undefined,
  };
}

function parseActive(value: Record<string, unknown>) {
  return {
    open: value.open === true,
    conversationId: isString(value.conversationId)
      ? value.conversationId
      : null,
  };
}

function parseTab(value: unknown): TabState | null {
  if (!isRecord(value)) return null;
  return {
    ...parseActive(value),
    draft: isString(value.draft) ? value.draft : '',
  };
}

/** Saved conversations. One deleted in any tab is never saved again. */
export type ConversationStore = Pick<
  Store<StoredConversation[]>,
  'get' | 'subscribe'
> & {
  save: (conversation: StoredConversation) => void;
  delete: (ids: string[]) => void;
  isDeleted: (id: string) => boolean;
  subscribeToDeletes: (listener: () => void) => () => void;
};

/** This tab's panel. A new tab starts on the last one used, without a draft. */
export type TabStore = {
  get: () => TabState;
  subscribe: (listener: () => void) => () => void;
  update: (change: Partial<Omit<TabState, 'draft'>>) => void;
  setDraft: (draft: string) => void;
};

export type DocspotStores = {
  sync: () => (() => void) | undefined;
  recentPages: Store<StoredPage[]>;
  conversations: ConversationStore;
  panel: Store<PanelState>;
  tab: TabStore;
};

export function createStores({
  id,
  persist,
}: {
  id: string | undefined;
  persist: boolean;
}): DocspotStores {
  const namespace = getNamespace(id);
  const key = (name: string) => (persist ? `${namespace}:${name}` : null);
  const recentPages = createStore({
    key: key('recent-pages'),
    fallback: [],
    parse: parseRecentPages,
  });
  const conversations = createStore({
    key: key('conversations'),
    fallback: [],
    parse: parseConversations,
    shrink: saved => (saved.length > 1 ? saved.slice(0, -1) : null),
  });
  const deleted = createStore<string[]>({
    key: key('deleted-conversations'),
    fallback: [],
    parse: value => (isStringArray(value) ? value : null),
  });
  const panel = createStore({
    key: key('panel'),
    fallback: defaultPanelState,
    parse: parsePanel,
  });
  // Null until this tab uses chat.
  const tab = createStore<TabState | null>({
    key: key('tab'),
    area: 'session',
    fallback: null,
    parse: parseTab,
  });

  function getTab(): TabState {
    const { open, conversationId } = panel.get();
    return tab.get() ?? { open, conversationId, draft: '' };
  }

  return {
    sync() {
      if (!persist) return;
      function onStorage(event: StorageEvent) {
        for (const store of [recentPages, conversations, deleted, panel, tab])
          store.onStorage(event);
      }
      window.addEventListener('storage', onStorage);
      return () => window.removeEventListener('storage', onStorage);
    },
    recentPages,
    conversations: {
      get: conversations.get,
      subscribe: conversations.subscribe,
      save(conversation) {
        // Another tab may have just deleted it.
        deleted.refresh();
        if (deleted.get().includes(conversation.id)) return;
        conversations.set(saved => addConversation(saved, conversation));
      },
      delete(ids) {
        conversations.set(saved =>
          saved.filter(conversation => !ids.includes(conversation.id))
        );
        deleted.set(earlier =>
          [...new Set([...ids, ...earlier])].slice(0, DELETED_LIMIT)
        );
      },
      isDeleted: id => deleted.get().includes(id),
      subscribeToDeletes: deleted.subscribe,
    },
    panel,
    tab: {
      get: getTab,
      subscribe: tab.subscribe,
      update(change) {
        tab.set({ ...getTab(), ...change });
        panel.set(last => ({ ...last, ...change }));
      },
      setDraft: draft => tab.set({ ...getTab(), draft }),
    },
  };
}

/** Adds a page to the front of recent pages, without duplicates. */
export function addRecentPage(pages: StoredPage[], page: StoredPage) {
  return [page, ...pages.filter(item => item.url !== page.url)].slice(
    0,
    RECENT_PAGE_LIMIT
  );
}

/** Each question with the replies that follow it. */
function splitTurns(messages: StoredMessage[]) {
  const turns: StoredMessage[][] = [];
  for (const message of messages) {
    const turn = turns.at(-1);
    if (message.role === 'user' || !turn) turns.push([message]);
    else turn.push(message);
  }
  return turns;
}

function getAskedAt([question]: StoredMessage[]) {
  const metadata = question?.metadata;
  return isRecord(metadata) && isString(metadata.askedAt)
    ? metadata.askedAt
    : '';
}

/**
 * The conversation with the questions another tab asked in it meanwhile,
 * which only its saved copy has, in the order they were asked.
 */
function mergeTurns(messages: StoredMessage[], saved: StoredMessage[]) {
  const ids = new Set(messages.map(message => message.id));
  const added = splitTurns(saved).filter(
    ([question]) => question?.role === 'user' && !ids.has(question.id)
  );
  if (!added.length) return messages;
  const turns = splitTurns(messages);
  for (const turn of added) {
    const askedAt = getAskedAt(turn);
    const next = turns.findIndex(other => getAskedAt(other) > askedAt);
    turns.splice(next < 0 ? turns.length : next, 0, turn);
  }
  return turns.flat();
}

/** Saves a conversation at the front, merged with its earlier copy. */
function addConversation(
  conversations: StoredConversation[],
  conversation: StoredConversation
) {
  const saved = conversations.find(item => item.id === conversation.id);
  const messages = saved
    ? mergeTurns(conversation.messages, saved.messages)
    : conversation.messages;
  return [
    { ...conversation, messages: recentMessages(messages) },
    ...conversations.filter(item => item.id !== conversation.id),
  ].slice(0, CONVERSATION_LIMIT);
}

export type DocspotHistoryImport = {
  /** Matches the `id` prop of the Docspot instance to import into. */
  id?: string;
  recentPages?: StoredPage[];
  conversations?: StoredConversation[];
  /** `draft` is left for the tab that imports it. */
  panel?: Partial<PanelState & TabState>;
};

/**
 * Seeds persisted history, for example from a previous implementation. Only
 * fills records that do not exist yet, so it is safe to run on every load.
 * Returns whether anything was written.
 */
export function importDocspotHistory({
  id,
  recentPages,
  conversations,
  panel,
}: DocspotHistoryImport): boolean {
  if (!getStorage()) return false;
  const namespace = getNamespace(id);
  let imported = false;
  function seed(name: string, value: unknown, area?: StorageArea) {
    const storage = getStorage(area);
    const key = `${namespace}:${name}`;
    try {
      if (storage?.getItem(key) !== null) return false;
      storage.setItem(key, JSON.stringify({ version: VERSION, value }));
      imported = true;
      return true;
    } catch {
      // Unavailable or full storage leaves history empty.
      return false;
    }
  }
  if (recentPages?.length)
    seed('recent-pages', parseRecentPages(recentPages) ?? []);
  if (conversations?.length)
    seed('conversations', parseConversations(conversations) ?? []);
  if (panel && seed('panel', parsePanel(panel)) && panel.draft)
    seed('tab', parseTab(panel), 'session');
  return imported;
}
