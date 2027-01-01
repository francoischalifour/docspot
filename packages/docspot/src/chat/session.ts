import { Chat } from '@ai-sdk/react';
import {
  type ChatTransport,
  type UIMessage,
  generateId,
  lastAssistantMessageIsCompleteWithToolCalls,
} from 'ai';

import {
  parsePage,
  type StoredConversation,
  type StoredMessage,
} from '@/core/storage';
import { stripHash } from '@/core/url';
import type {
  DocspotEvent,
  DocspotLoadPage,
  DocspotPage,
  DocspotPageContent,
  DocspotQuestionSource,
} from '@/types';
import {
  CONTEXT_FIELD,
  type ChatSessionOptions,
  type DocspotRequestContext,
} from '@/chat/contract';
import { getMessageText } from '@/chat/messages';

export type DocspotQuestionMetadata = {
  question: string;
  page?: DocspotPage;
  askedAt: string;
};

export type Session = Chat<UIMessage>;

const pendingResponses = new WeakMap<Session, Promise<void>>();
const queuedQuestions = new WeakMap<Session, symbol>();
const discardedSessions = new WeakSet<Session>();
const sessionInfo = new WeakMap<
  Session,
  {
    onEvent: (event: DocspotEvent) => void;
    title?: string;
  }
>();

/** The page attached to the latest question, if any. */
export function getQuestionPage(messages: UIMessage[]) {
  const metadata = messages.findLast(
    message => message.role === 'user'
  )?.metadata;
  return metadata && typeof metadata === 'object' && 'page' in metadata
    ? parsePage(metadata.page)
    : undefined;
}

export function toConversation(
  chat: Session,
  messages: UIMessage[] = chat.messages
): StoredConversation | null {
  const firstQuestion = messages.find(message => message.role === 'user');
  if (!firstQuestion) return null;
  return {
    id: chat.id,
    // The original question can fall outside the saved history window.
    title: sessionInfo.get(chat)?.title ?? getMessageText(firstQuestion),
    page: getQuestionPage(messages),
    messages: messages as StoredMessage[],
  };
}

const PAGE_CACHE_LIMIT = 5;

/**
 * Settles with the promise, or rejects as soon as the signal aborts, so a
 * site's `loadPage` or transport that ignores the signal can't hold an
 * answer the reader stopped.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined) {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason as Error);
    if (signal.aborted) abort();
    signal.addEventListener('abort', abort);
    void promise
      .then(resolve, reject)
      .then(() => signal.removeEventListener('abort', abort));
  });
}

type SendOptions = Parameters<ChatTransport<UIMessage>['sendMessages']>[0];

/**
 * Adds the attached page's content to requests, reusing the most recently
 * attached pages within this conversation.
 */
function withPageContent(
  transport: ChatTransport<UIMessage>,
  loadPage: DocspotLoadPage | undefined,
  siteUrl: string | undefined,
  onSend: (options: SendOptions) => void
): ChatTransport<UIMessage> {
  const contents = new Map<string, Promise<DocspotPageContent | null>>();
  function load(page: DocspotPage, signal: AbortSignal | undefined) {
    if (!loadPage) return Promise.resolve(null);
    const key = stripHash(page.url);
    let content = contents.get(key);
    if (content) {
      // Refresh insertion order so the oldest entry is least recently used.
      contents.delete(key);
    } else {
      const loading = loadPage(page, {
        signal: signal ?? new AbortController().signal,
      }).then(result =>
        typeof result === 'string' ? { content: result } : result
      );
      // Stopped, it leaves the cache, so asking again loads the page again.
      content = untilAborted(loading, signal);
      // An evicted request may fail after the page was loaded again.
      content.catch(() => {
        if (contents.get(key) === content) contents.delete(key);
      });
      if (contents.size >= PAGE_CACHE_LIMIT)
        contents.delete(contents.keys().next().value!);
    }
    contents.set(key, content);
    return content;
  }
  async function send(options: SendOptions) {
    const body = { ...(options.body as Record<string, unknown>) };
    const context = body[CONTEXT_FIELD] as DocspotRequestContext | undefined;
    if (context?.page) {
      const loaded = await load(context.page, options.abortSignal);
      options.abortSignal?.throwIfAborted();
      body[CONTEXT_FIELD] = {
        ...context,
        page: {
          ...context.page,
          url: new URL(
            context.page.url,
            siteUrl ??
              (typeof location === 'undefined'
                ? 'http://localhost'
                : location.href)
          ).href,
          title: loaded?.title ?? context.page.title,
          content: loaded?.content,
        },
      } satisfies DocspotRequestContext;
    }
    return transport.sendMessages({ ...options, body });
  }
  return {
    sendMessages(options) {
      onSend(options);
      return untilAborted(send(options), options.abortSignal);
    },
    reconnectToStream: options => transport.reconnectToStream(options),
  };
}

export function createSession(
  transport: ChatTransport<UIMessage>,
  saved: StoredConversation | undefined,
  { loadPage, siteUrl, onSave, onEvent }: ChatSessionOptions
): Session {
  const id = saved?.id ?? generateId();
  function save() {
    if (discardedSessions.has(chat)) return;
    const conversation = toConversation(chat);
    if (conversation) onSave(conversation);
  }
  const chat = new Chat<UIMessage>({
    id,
    messages: saved?.messages as UIMessage[] | undefined,
    transport: withPageContent(transport, loadPage, siteUrl, ({ trigger }) => {
      // A reload before the answer completes finds the question, to retry.
      // Retrying keeps the saved answer until the new one replaces it.
      if (trigger !== 'regenerate-message') save();
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    onError: error =>
      onEvent({ type: 'chat.error', conversationId: id, error }),
    onFinish: options => {
      if (discardedSessions.has(chat)) return;
      // Older AI SDK 5 releases only report the message.
      const { message, isAbort, isError } = options as typeof options & {
        isAbort?: boolean;
        isError?: boolean;
      };
      const answeredAt = new Date().toISOString();
      chat.messages = chat.messages.map(candidate =>
        candidate.id === message.id
          ? {
              ...candidate,
              metadata: {
                ...(candidate.metadata as object),
                answeredAt,
                // A partial answer says so, rather than looking complete. A
                // page reloading cuts its answer, which reports an error.
                ...((isAbort || isError) && { stopped: true }),
              },
            }
          : candidate
      );
      save();
      if (isAbort) onEvent({ type: 'chat.stop', conversationId: id });
      else if (!isError) onEvent({ type: 'chat.answer', conversationId: id });
    },
  });
  sessionInfo.set(chat, { onEvent, title: saved?.title });
  return chat;
}

function track(chat: Session, response: Promise<void>) {
  pendingResponses.set(chat, response);
  function clear() {
    if (pendingResponses.get(chat) === response) pendingResponses.delete(chat);
  }
  void response.then(clear, clear);
  return response;
}

/** Sends a question, replacing any answer still in progress. */
export async function ask(
  chat: Session,
  question: string,
  page: DocspotPage | undefined,
  source: DocspotQuestionSource
) {
  queuedQuestions.delete(chat);
  const pending = pendingResponses.get(chat);
  // An answer that continues after a tool's output is not in `pending`.
  if (pending || chat.status === 'submitted' || chat.status === 'streaming') {
    // Only the newest replacement may start after the current answer stops.
    const questionId = Symbol();
    queuedQuestions.set(chat, questionId);
    await chat.stop();
    await pending?.catch(() => {});
    if (queuedQuestions.get(chat) !== questionId) return;
    queuedQuestions.delete(chat);
  }
  const text = question.trim();
  const attached = page && { url: page.url, title: page.title };
  const metadata: DocspotQuestionMetadata = {
    question: text,
    page: attached,
    askedAt: new Date().toISOString(),
  };
  sessionInfo.get(chat)?.onEvent({
    type: 'chat.submit',
    conversationId: chat.id,
    question: text,
    page: attached?.url,
    source,
  });
  return track(
    chat,
    chat.sendMessage(
      { parts: [{ type: 'text', text }], metadata },
      { body: { [CONTEXT_FIELD]: { page: attached } } }
    )
  );
}

/** Retries the latest answer in place, with the page its question used. */
export function retry(chat: Session) {
  sessionInfo
    .get(chat)
    ?.onEvent({ type: 'chat.retry', conversationId: chat.id });
  chat.clearError();
  return track(
    chat,
    chat.regenerate({
      body: { [CONTEXT_FIELD]: { page: getQuestionPage(chat.messages) } },
    })
  );
}

export function stop(chat: Session) {
  queuedQuestions.delete(chat);
  void chat.stop();
}

/** Stops a removed conversation without saving it again. */
export function discard(chat: Session) {
  discardedSessions.add(chat);
  stop(chat);
}
