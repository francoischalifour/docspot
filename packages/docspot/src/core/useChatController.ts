import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ChatRuntime, ChatSession } from '@/chat/contract';
import type { DocspotPage, DocspotProps, DocspotUrlAdapter } from '@/types';
import {
  type ChatIntent,
  type ChatLifecycle,
  type ChatLifecycleEvent,
  chatLifecycle,
  closedChat,
  pendingIntent,
} from '@/core/chatLifecycle';
import {
  type ChatController,
  type ChatRequest,
  type DocspotConfig,
  chatFrameLoader,
  warnMissing,
} from '@/core/context';
import {
  type ModuleLoader,
  isChatBesidePage,
  isElementVisible,
  runSiteCode,
  useIdlePreload,
} from '@/core/platform';
import {
  type PanelState,
  type StoredConversation,
  type TabState,
  addConversation,
  addDeleted,
  defaultPanelState,
} from '@/core/storage';
import type { TriggerRegistry } from '@/core/useTriggerRegistry';
import { isSamePage, readChatLink, removeChatLink } from '@/core/url';

/** Follows the page being read unless a request pins another page or none. */
type PageContext = { follow: true } | { page: DocspotPage | undefined };

/**
 * Chat's lifecycle, conversation, draft, and attached page. The lifecycle
 * is an explicit state machine in `chatLifecycle`; this hook runs the side
 * effects of its transitions.
 */
export function useChatController(
  props: DocspotProps,
  config: DocspotConfig,
  url: DocspotUrlAdapter | null,
  chatLoader: ModuleLoader<ChatRuntime> | null,
  triggers: TriggerRegistry
) {
  const { siteUrl, context } = props;
  const { canChat, emit, stores, currentPage } = config;
  const resolvePage = context?.resolvePage;
  const loadPage = context?.loadPage;

  const panel = useSyncExternalStore(
    stores.panel.subscribe,
    stores.panel.get,
    () => defaultPanelState
  );
  const draft =
    useSyncExternalStore(stores.tab.subscribe, stores.tab.get, () => null)
      ?.draft ?? '';
  const runtime = chatLoader?.get();
  const [lifecycle, setLifecycle] = useState<ChatLifecycle>(closedChat);
  // Async results check the latest state, not the one they started with.
  const lifecycleRef = useRef(lifecycle);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [pageContext, setPageContext] = useState<PageContext>({
    follow: true,
  });
  const [focusRequest, setFocusRequest] = useState(0);
  const sessionRef = useRef<ChatSession | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const focusPendingRef = useRef(false);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const launcherRef = useRef<HTMLElement | null>(null);
  // The chat link being applied, so a router reporting it again is ignored.
  const pendingLinkRef = useRef<string | null>(null);

  /**
   * Applies a lifecycle event and returns whether it changed the state, so
   * callers run a transition's effects once, and never for a stale intent.
   */
  function dispatch(event: ChatLifecycleEvent) {
    const previous = lifecycleRef.current;
    const next = chatLifecycle(previous, event);
    if (next === previous) return false;
    lifecycleRef.current = next;
    setLifecycle(next);
    const wasShown = previous.status !== 'closed';
    const isShown = next.status !== 'closed';
    if (wasShown !== isShown) {
      emit({ type: isShown ? 'chat.open' : 'chat.close' });
      // A full-screen panel would cover the page on the next visit.
      updatePanel({ open: isShown && isChatBesidePage() });
    }
    return true;
  }

  function getContextPage(context: PageContext) {
    return 'follow' in context ? currentPage : context.page;
  }

  function contextFor(
    page: DocspotPage | null,
    fromLink: boolean
  ): PageContext {
    if (!page) return { page: undefined };
    if (isSamePage(page, currentPage)) return { follow: true };
    const known = runSiteCode(() => resolvePage?.(page.url));
    // Only the site can supply a page for an untrusted link.
    if (fromLink) return { page: known };
    return { page: known ? { ...page, ...known } : page };
  }

  /** This tab's panel, or the last one used, in a new tab. */
  function getTab(): TabState {
    return stores.tab.get() ?? { ...stores.panel.get(), draft: '' };
  }

  /** Updates this tab's panel, and how a new tab starts. */
  function updatePanel(
    change: Partial<Pick<PanelState, 'open' | 'conversationId'>>
  ) {
    const { open, conversationId, draft } = { ...getTab(), ...change };
    stores.tab.set({ open, conversationId, draft });
    stores.panel.set(state => ({ ...state, open, conversationId }));
  }

  function setDraft(draft: string) {
    const { open, conversationId } = getTab();
    stores.tab.set({ open, conversationId, draft });
  }

  function saveConversation(conversation: StoredConversation) {
    // Deleted in another tab, it stays deleted, and this tab leaves it.
    stores.deletedConversations.refresh();
    if (stores.deletedConversations.get().includes(conversation.id)) return;
    stores.conversations.set(list => addConversation(list, conversation));
  }

  function createSession(
    loaded: ChatRuntime,
    saved?: StoredConversation
  ): ChatSession {
    return loaded.createSession(saved, {
      loadPage,
      siteUrl,
      onSave: saveConversation,
      onEvent: emit,
    });
  }

  function replaceSession(loaded: ChatRuntime, next: ChatSession) {
    if (sessionRef.current) loaded.stop(sessionRef.current);
    sessionRef.current = next;
    setSession(next);
    updatePanel({ conversationId: next.id });
    return next;
  }

  function findLastConversation() {
    const id = getTab().conversationId;
    return stores.conversations.get().find(item => item.id === id);
  }

  /** Remembers where focus was, to return there when chat closes. */
  function captureReturnFocus() {
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== document.body &&
      !focused.closest('[data-docspot-chat], [data-docspot-search]')
    )
      returnFocusRef.current = focused;
  }

  function applyRequest(loaded: ChatRuntime, request: ChatRequest | undefined) {
    const current = sessionRef.current;
    // Opening without a request shows the last active conversation.
    if (!request) {
      if (!current)
        replaceSession(loaded, createSession(loaded, findLastConversation()));
      return;
    }
    if (request.action === 'reset') {
      startConversation(loaded);
      return;
    }
    if (request.action === 'resume') {
      // The attached page stays the one being read, not the chat's old page.
      if (current?.id !== request.conversation.id) {
        replaceSession(loaded, createSession(loaded, request.conversation));
        setPageContext({ follow: true });
        emit({
          type: 'conversation.resume',
          conversationId: request.conversation.id,
        });
      }
      return;
    }
    const nextContext =
      request.page === undefined
        ? pageContext
        : contextFor(request.page, request.source === 'url');
    setPageContext(nextContext);
    const target = current ?? replaceSession(loaded, createSession(loaded));
    if (request.action === 'draft') {
      setDraft(request.text);
      return;
    }
    setDraft('');
    void loaded.ask(
      target,
      request.text,
      getContextPage(nextContext),
      request.source ?? 'api'
    );
  }

  /** What the reader was typing carries over, never lost. */
  function startConversation(loaded: ChatRuntime) {
    replaceSession(loaded, createSession(loaded));
    setPageContext({ follow: true });
    emit({ type: 'conversation.new' });
  }

  function deleteConversations(ids: string[]) {
    stores.conversations.set(list =>
      list.filter(item => !ids.includes(item.id))
    );
    stores.deletedConversations.set(deleted => addDeleted(deleted, ids));
  }

  // Deleting the open conversation, here or in another tab, starts a new one.
  const leaveDeleted = useEffectEvent(() => {
    const current = sessionRef.current;
    const loaded = chatLoader?.get();
    if (!current || !loaded) return;
    if (!stores.deletedConversations.get().includes(current.id)) return;
    const hadFocus = document.activeElement?.closest('[data-docspot-chat]');
    loaded.discard(current);
    startConversation(loaded);
    if (hadFocus) setFocusRequest(count => count + 1);
  });
  useEffect(
    () => stores.deletedConversations.subscribe(() => leaveDeleted()),
    [stores]
  );

  function getActiveConversation() {
    return sessionRef.current && runtime
      ? runtime.toConversation(sessionRef.current)
      : null;
  }

  function consumeLink(key?: string) {
    if (!key || !url || JSON.stringify(readChatLink(url.read())) !== key)
      return;
    url.write(removeChatLink(url.read()), { replace: true });
    if (!readChatLink(url.read())) pendingLinkRef.current = null;
  }

  /** Opens chat and applies the request once the runtime has loaded. */
  function openNow(
    request?: ChatRequest,
    { focus = true, linkKey }: { focus?: boolean; linkKey?: string } = {}
  ) {
    if (!chatLoader) {
      warnMissing('chat');
      return;
    }
    const previous = pendingIntent(lifecycleRef.current);
    const intent: ChatIntent = { request, focus, linkKey };
    if (previous?.linkKey !== linkKey) consumeLink(previous?.linkKey);
    captureReturnFocus();
    dispatch({ type: 'open', intent });

    const loaded = chatLoader.get();
    if (loaded) return settle(intent, loaded);
    void chatLoader.load().then(
      module => settle(intent, module),
      (error: unknown) => {
        if (dispatch({ type: 'loadFailed', intent })) reportError(error);
      }
    );
  }

  function settle(intent: ChatIntent, loaded: ChatRuntime) {
    if (!dispatch({ type: 'loaded', intent })) return;
    consumeLink(intent.linkKey);
    applyRequest(loaded, intent.request);
    if (intent.focus) setFocusRequest(count => count + 1);
  }

  function closeNow() {
    const pending = pendingIntent(lifecycleRef.current);
    if (!dispatch({ type: 'close' })) return;
    consumeLink(pending?.linkKey);
    // After the launcher reappears, so focus can return to it.
    requestAnimationFrame(() => {
      const target = returnFocusRef.current;
      if (target && isElementVisible(target))
        target.focus({ preventScroll: true });
      else if (launcherRef.current && isElementVisible(launcherRef.current))
        launcherRef.current.focus({ preventScroll: true });
      else triggers.findVisible()?.focus({ preventScroll: true });
    });
  }

  // ── Controlled open state ───────────────────────────────────────────
  const isControlled = props.chatOpen !== undefined;
  const chatOpenRef = useRef(props.chatOpen);
  chatOpenRef.current = props.chatOpen;
  // A request made while a parent keeps chat closed, applied once it opens.
  const deferredRef = useRef<{
    request?: ChatRequest;
    options: { focus?: boolean; linkKey?: string };
  } | null>(null);

  /**
   * Asks to open chat with a request. A parent controlling `chatOpen`
   * decides; the request waits until it opens chat.
   */
  function requestChat(
    request?: ChatRequest,
    options: { focus?: boolean; linkKey?: string } = {}
  ) {
    if (isControlled && !chatOpenRef.current) {
      if (!chatLoader) return openNow(request, options);
      deferredRef.current = { request, options };
      props.onChatOpenChange?.(true);
      return;
    }
    if (lifecycleRef.current.status === 'closed')
      props.onChatOpenChange?.(true);
    openNow(request, options);
  }

  /** Asks to close chat; a parent controlling `chatOpen` decides. */
  function close() {
    deferredRef.current = null;
    if (isControlled) {
      if (chatOpenRef.current) props.onChatOpenChange?.(false);
      return;
    }
    if (lifecycleRef.current.status !== 'closed')
      props.onChatOpenChange?.(false);
    closeNow();
  }

  // A parent controlling `chatOpen` opens and closes chat by changing it.
  const followChatOpen = useEffectEvent((open: boolean) => {
    if (open) {
      if (lifecycleRef.current.status !== 'closed') return;
      const deferred = deferredRef.current;
      deferredRef.current = null;
      openNow(deferred?.request, deferred?.options);
    } else if (lifecycleRef.current.status !== 'closed') closeNow();
  });
  useEffect(() => {
    if (props.chatOpen !== undefined) followChatOpen(props.chatOpen);
  }, [props.chatOpen, chatLoader]);

  function toggle() {
    if (lifecycleRef.current.status === 'closed') requestChat();
    else close();
  }

  function attachComposer(composer: HTMLTextAreaElement | null) {
    composerRef.current = composer;
    if (composer && focusPendingRef.current) {
      focusPendingRef.current = false;
      focusAtEnd(composer);
    }
  }

  // The composer may still be loading; it takes focus once it mounts.
  useEffect(() => {
    if (!focusRequest) return;
    if (composerRef.current) focusAtEnd(composerRef.current);
    else focusPendingRef.current = true;
  }, [focusRequest]);

  // A reload reopens the panel where it sits beside the page.
  const restorePanel = useEffectEvent(() => {
    const link = url && canChat ? readChatLink(url.read()) : null;
    if (!link && getTab().open && isChatBesidePage())
      requestChat(undefined, { focus: false });
  });
  useEffect(() => {
    if (canChat) restorePanel();
  }, [canChat, stores]);

  // A pending load and its session belong to the same transport and history namespace.
  useLayoutEffect(() => {
    setLifecycle(closedChat);
    setSession(null);
    setPageContext({ follow: true });
    return () => {
      const current = sessionRef.current;
      if (current) chatLoader?.get()?.stop(current);
      // A late loader must not submit after unmount or a provider change.
      lifecycleRef.current = closedChat;
      deferredRef.current = null;
      sessionRef.current = null;
      focusPendingRef.current = false;
      pendingLinkRef.current = null;
    };
  }, [chatLoader]);

  /**
   * Follows chat links such as `?prompt=`: opens chat with them, then
   * removes them. Routers may report the same location again before the
   * removal lands.
   */
  function syncLinkFromUrl(search: string) {
    const link = canChat ? readChatLink(search) : null;
    const linkKey = link && JSON.stringify(link);
    if (linkKey === pendingLinkRef.current) return;
    pendingLinkRef.current = linkKey;
    if (link && linkKey) {
      requestChat(
        {
          action: link.action,
          text: link.text,
          page: link.pageUrl ? { url: link.pageUrl } : undefined,
          source: 'url',
        },
        { linkKey }
      );
    } else if (
      deferredRef.current?.options.linkKey ||
      pendingIntent(lifecycleRef.current)?.linkKey
    )
      close();
  }

  const preload = useMemo(
    () =>
      chatLoader
        ? () => {
            void chatFrameLoader.load().catch(() => {});
            if (!pendingIntent(lifecycleRef.current))
              void chatLoader.load().catch(() => {});
          }
        : undefined,
    [chatLoader]
  );
  useIdlePreload(config.preload ? preload : undefined);

  const pending = pendingIntent(lifecycle);
  const controller: ChatController = {
    isOpen: lifecycle.status !== 'closed',
    focusStartup: pending?.focus ?? false,
    keepsTyping:
      lifecycle.status === 'starting' &&
      !session &&
      pending?.focus === true &&
      !pending.request,
    retryStartup:
      lifecycle.status === 'failed'
        ? () => openNow(lifecycle.intent.request, lifecycle.intent)
        : undefined,
    runtime,
    session,
    draft,
    setDraft,
    contextPage: getContextPage(pageContext),
    removeContext: () => setPageContext({ page: undefined }),
    composerRef: attachComposer,
    width: panel.width,
    setWidth: width => stores.panel.set(state => ({ ...state, width })),
    open(request, options) {
      if (!request && pendingIntent(lifecycleRef.current)) return;
      requestChat(request, options);
    },
    close,
    toggle,
    getActiveConversation,
    deleteConversation(id) {
      emit({ type: 'conversation.delete', conversationId: id });
      deleteConversations([id]);
    },
    clearConversations() {
      const active = getActiveConversation();
      emit({ type: 'conversation.clear' });
      deleteConversations([
        ...stores.conversations.get().map(item => item.id),
        ...(active ? [active.id] : []),
      ]);
    },
    registerLauncher(button) {
      launcherRef.current = button;
    },
    preload: () => preload?.(),
  };
  return { controller, requestChat, syncLinkFromUrl };
}

/** Focuses the composer to continue its draft where it ends. */
function focusAtEnd(composer: HTMLTextAreaElement) {
  composer.focus({ preventScroll: true });
  const end = composer.value.length;
  composer.setSelectionRange(end, end);
}
