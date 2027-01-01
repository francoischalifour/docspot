import { expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { Docspot, importDocspotHistory } from '@/index';
import { results } from '@test/fixtures';
import { createTestChat } from '@test/testing';

const searchInput = () =>
  page.getByRole('combobox', { name: 'Search documentation' });
const recent = () => page.getByRole('region', { name: 'Recent' });

async function openSearch() {
  await page
    .getByRole('button', { name: /Search/ })
    .first()
    .click();
  await expect.element(searchInput()).toHaveFocus();
}

async function visit(title: string) {
  await openSearch();
  await userEvent.fill(searchInput(), title.toLowerCase());
  await page.getByRole('option', { name: new RegExp(title) }).click();
}

const search = ({ query }: { query: string }) =>
  results.filter(result => result.title.toLowerCase().includes(query));

it('keeps history in memory without the history prop', async () => {
  const screen = await render(<Docspot search={search} navigate={() => {}} />);
  await visit('HTTP API');
  await openSearch();
  await expect.element(recent()).toBeVisible();
  expect(localStorage.length).toBe(0);
  await screen.unmount();
  await render(<Docspot search={search} navigate={() => {}} />);
  await openSearch();
  await expect.element(recent()).not.toBeInTheDocument();
});

it('scopes persisted history by id', async () => {
  const screen = await render(
    <Docspot id="product-a" search={search} navigate={() => {}} history />
  );
  await visit('HTTP API');
  await screen.unmount();

  const other = await render(
    <Docspot id="product-b" search={search} navigate={() => {}} history />
  );
  await openSearch();
  await expect.element(recent()).not.toBeInTheDocument();
  await other.unmount();

  await render(
    <Docspot id="product-a" search={search} navigate={() => {}} history />
  );
  await openSearch();
  await expect
    .element(recent().getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
});

it('bounds recent pages to the five most recent', async () => {
  const many = Array.from({ length: 7 }, (_, index) => ({
    url: `/docs/page-${index}`,
    title: `Page ${index}`,
  }));
  await render(
    <Docspot
      search={({ query }) =>
        many.filter(item => item.title.toLowerCase() === query)
      }
      navigate={() => {}}
      history
    />
  );
  for (const item of many) await visit(item.title);
  await openSearch();
  await expect.element(recent().getByRole('option')).toHaveLength(5);
  await expect
    .element(recent().getByRole('option').first())
    .toHaveTextContent('Page 6');
  await userEvent.keyboard('{Escape}');

  // Opening one again moves it first, without listing it twice.
  await visit('Page 4');
  await openSearch();
  await expect
    .element(recent().getByRole('option').first())
    .toHaveTextContent('Page 4');
  await expect
    .element(recent().getByRole('option', { name: /Page 4/ }))
    .toHaveLength(1);
});

it('ignores invalid or outdated records', async () => {
  localStorage.setItem('docspot:recent-pages', '{not json');
  localStorage.setItem(
    'docspot:conversations',
    JSON.stringify({ version: 99, value: [] })
  );
  localStorage.setItem(
    'docspot:panel',
    JSON.stringify({
      version: 1,
      value: { open: 'yes', draft: 42, width: 'wide' },
    })
  );
  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  await render(<Docspot search={search} chat={chat} history />);
  await openSearch();
  await expect
    .element(page.getByRole('option', { name: /Ask AI/ }))
    .toBeVisible();
  await expect.element(recent()).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('complementary', { name: 'Ask AI' }))
    .not.toBeInTheDocument();
});

it('ignores malformed page metadata when retrying a restored conversation', async () => {
  localStorage.setItem(
    'docspot:conversations',
    JSON.stringify({
      version: 1,
      value: [
        {
          id: 'restored',
          title: 'Previous question',
          messages: [
            {
              id: 'question',
              role: 'user',
              parts: [{ type: 'text', text: 'Previous question' }],
              metadata: { question: 'Previous question', page: { url: 42 } },
            },
            {
              id: 'answer',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Previous answer.' }],
            },
          ],
        },
      ],
    })
  );
  localStorage.setItem(
    'docspot:panel',
    JSON.stringify({
      version: 1,
      value: { open: true, conversationId: 'restored', draft: '' },
    })
  );
  const loadPage = vi.fn();
  const { chat } = createTestChat({
    answer: () => ({ text: 'Retried answer.' }),
  });
  await render(<Docspot chat={chat} history context={{ loadPage }} />);
  await page.getByRole('button', { name: 'Retry answer' }).click();
  await expect.element(page.getByText('Retried answer.')).toBeVisible();
  expect(loadPage).not.toHaveBeenCalled();
});

it('keeps working when storage is unavailable or full', async () => {
  const setItem = vi
    .spyOn(Storage.prototype, 'setItem')
    .mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
  await render(<Docspot search={search} navigate={() => {}} history />);
  await visit('HTTP API');
  await openSearch();
  await expect
    .element(recent().getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  setItem.mockRestore();
});

it('refreshes when another tab changes history', async () => {
  await render(<Docspot search={search} navigate={() => {}} history />);
  await openSearch();
  await expect.element(recent()).not.toBeInTheDocument();
  const value = JSON.stringify({
    version: 1,
    value: [{ url: '/docs/elsewhere', title: 'Visited elsewhere' }],
  });
  localStorage.setItem('docspot:recent-pages', value);
  dispatchEvent(
    new StorageEvent('storage', {
      key: 'docspot:recent-pages',
      newValue: value,
    })
  );
  await expect
    .element(recent().getByRole('option', { name: /Visited elsewhere/ }))
    .toBeVisible();
});

it('ignores session storage events when syncing persisted history', async () => {
  await render(<Docspot search={search} navigate={() => {}} history />);
  await visit('HTTP API');
  await openSearch();
  localStorage.removeItem('docspot:recent-pages');
  dispatchEvent(
    new StorageEvent('storage', {
      key: 'docspot:recent-pages',
      storageArea: sessionStorage,
    })
  );
  await userEvent.fill(searchInput(), 'http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.fill(searchInput(), '');
  await expect
    .element(recent().getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
});

it('updates the open conversation menu when another tab saves a chat', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer' }) });
  await render(<Docspot chat={chat} history />);
  await page.getByRole('button', { name: 'Ask AI', exact: true }).click();
  await page.getByRole('button', { name: /Switch chat/ }).click();
  const value = JSON.stringify({
    version: 1,
    value: [{ id: 'other', title: 'From another tab', messages: [] }],
  });
  localStorage.setItem('docspot:conversations', value);
  dispatchEvent(
    new StorageEvent('storage', {
      key: 'docspot:conversations',
      newValue: value,
    })
  );
  await expect
    .element(
      page.getByRole('menuitem', { name: 'From another tab', exact: true })
    )
    .toBeVisible();
});

it('imports history from a previous implementation once', async () => {
  expect(
    importDocspotHistory({
      recentPages: [{ url: '/docs/imported', title: 'Imported page' }],
      conversations: [
        {
          id: 'old',
          title: 'Imported question',
          messages: [
            {
              id: 'q',
              role: 'user',
              parts: [{ type: 'text', text: 'Imported question' }],
            },
            {
              id: 'a',
              role: 'assistant',
              parts: [{ type: 'text', text: 'Imported answer.' }],
            },
          ],
        },
      ],
      panel: { open: true, conversationId: 'old', draft: 'Imported draft' },
    })
  ).toBe(true);
  expect(
    importDocspotHistory({
      recentPages: [{ url: '/docs/other', title: 'Other' }],
    })
  ).toBe(false);

  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  await render(<Docspot search={search} chat={chat} history />);
  const panel = page.getByRole('complementary', { name: 'Ask AI' });
  await expect.element(panel.getByText('Imported answer.')).toBeVisible();
  await expect
    .element(panel.getByRole('textbox'))
    .toHaveValue('Imported draft');
  await openSearch();
  await expect
    .element(recent().getByRole('option', { name: /Imported page/ }))
    .toBeVisible();
});

it('starts a fresh session when the history instance changes', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  const screen = await render(<Docspot id="first" chat={chat} history />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('First question{Enter}');
  await expect.element(page.getByText('About First question.')).toBeVisible();

  await screen.rerender(<Docspot id="second" chat={chat} history />);
  await expect
    .element(page.getByRole('complementary', { name: 'Ask AI' }))
    .not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Second question{Enter}');
  await expect.element(page.getByText('About Second question.')).toBeVisible();

  expect(localStorage.getItem('docspot:first:conversations')).toContain(
    'First question'
  );
  expect(localStorage.getItem('docspot:first:conversations')).not.toContain(
    'Second question'
  );
  expect(localStorage.getItem('docspot:second:conversations')).toContain(
    'Second question'
  );
});

it('retains the last 50 questions with their replies without shortening the live chat', async () => {
  const messages = Array.from({ length: 51 }, (_, index) => [
    {
      id: 'q' + index,
      role: 'user' as const,
      parts: [{ type: 'text', text: 'Question ' + index }],
    },
    {
      id: 'a' + index,
      role: 'assistant' as const,
      parts: [{ type: 'text', text: 'Answer ' + index }],
    },
  ]).flat();
  importDocspotHistory({
    conversations: [{ id: 'long', title: 'Question 0', messages }],
    panel: { open: true, conversationId: 'long' },
  });
  const { chat } = createTestChat({ answer: () => 'Newest answer' });
  const view = <Docspot chat={chat} history />;
  const screen = await render(view);
  const log = page.getByRole('log');
  const line = (text: string) => log.getByText(text, { exact: true });
  await expect.element(line('Question 1')).toBeInTheDocument();
  expect(line('Answer 0').query()).toBeNull();
  await page.getByRole('textbox').fill('Newest question');
  await userEvent.keyboard('{Enter}');
  await expect.element(line('Newest answer')).toBeInTheDocument();
  await expect.element(line('Question 1')).toBeInTheDocument();
  const saved = localStorage.getItem('docspot:conversations');
  expect(saved).toContain('Newest answer');
  expect(saved).not.toContain('"Answer 1"');
  await screen.unmount();
  await render(view);
  await expect.element(line('Newest answer')).toBeInTheDocument();
  await expect.element(line('Question 2')).toBeInTheDocument();
  expect(line('Answer 1').query()).toBeNull();
  await expect
    .element(page.getByRole('button', { name: 'Switch chat, Question 0' }))
    .toBeVisible();
});

/** Writes a record as another tab does, which tells this one later or never. */
function writeElsewhere(name: string, value: unknown) {
  localStorage.setItem(
    'docspot:' + name,
    JSON.stringify({ version: 1, value })
  );
}

function readSaved(name: string) {
  return JSON.parse(localStorage.getItem('docspot:' + name)!).value;
}

it('keeps a question whose answer a reload interrupts, to retry', async () => {
  const { chat, nextRequest } = createTestChat();
  const view = <Docspot chat={chat} history />;
  const screen = await render(view);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Interrupted question{Enter}');
  const reply = await nextRequest();
  reply.text('Partial');
  await expect.element(page.getByText('Partial')).toBeVisible();
  // A reload runs no cleanup, so it finds only what is saved by now.
  const saved = localStorage.getItem('docspot:conversations')!;
  const panel = localStorage.getItem('docspot:panel')!;
  await screen.unmount();
  localStorage.setItem('docspot:conversations', saved);
  localStorage.setItem('docspot:panel', panel);

  await render(view);
  const log = page.getByRole('log');
  await expect.element(log.getByText('Interrupted question')).toBeVisible();
  await page.getByRole('button', { name: 'Try again' }).click();
  const retried = await nextRequest();
  expect(retried.request.question).toBe('Interrupted question');
  retried.text('Complete answer');
  retried.end();
  await expect.element(log.getByText('Complete answer')).toBeVisible();
});

it.each([
  { when: 'before its text', partial: undefined },
  { when: 'partway', partial: 'Partial' },
])('offers to retry an answer a reload cuts off $when', async ({ partial }) => {
  const { chat, nextRequest } = createTestChat();
  const view = <Docspot chat={chat} history />;
  const screen = await render(view);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Cut off{Enter}');
  const reply = await nextRequest();
  if (partial) {
    reply.text(partial);
    await expect.element(page.getByText(partial)).toBeVisible();
  } else {
    reply.tool('searchDocs', { query: 'ports' });
    await expect.element(page.getByText('Searching for “ports”')).toBeVisible();
  }
  // A page going away loses its connection, and saves what it has.
  reply.cut();
  await expect.element(page.getByRole('alert')).toBeVisible();
  await screen.unmount();

  await render(view);
  const log = page.getByRole('log');
  await expect.element(log.getByText('Stopped', { exact: true })).toBeVisible();
  await expect.element(log.getByText('Answer ready')).not.toBeInTheDocument();
  await log
    .getByRole('button', { name: partial ? 'Retry answer' : 'Try again' })
    .click();
  const retried = await nextRequest();
  expect(retried.request.question).toBe('Cut off');
  retried.text('Complete answer');
  retried.end();
  await expect.element(log.getByText('Complete answer')).toBeVisible();
});

it('keeps the saved answer until its retry completes', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} history />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Question{Enter}');
  const first = await nextRequest();
  first.text('First answer');
  first.end();
  await page.getByRole('button', { name: 'Retry answer' }).click();
  const second = await nextRequest();
  expect(JSON.stringify(readSaved('conversations'))).toContain('First answer');
  second.text('Second answer');
  second.end();
  await vi.waitFor(() => {
    const saved = JSON.stringify(readSaved('conversations'));
    expect(saved).toContain('Second answer');
    expect(saved).not.toContain('First answer');
  });
});

it('merges a conversation continued in two tabs, in the order asked', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => 'About ' + question,
  });
  await render(<Docspot chat={chat} history />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('One{Enter}');
  await expect.element(page.getByText('About One')).toBeVisible();
  const [conversation, ...others] = readSaved('conversations');
  const askedAt = new Date().toISOString();
  await vi.waitFor(() => expect(new Date().toISOString() > askedAt).toBe(true));
  const text = (text: string) => [{ type: 'text', text }];
  writeElsewhere('conversations', [
    {
      ...conversation,
      messages: [
        ...conversation.messages,
        { id: 'q', role: 'user', parts: text('Two'), metadata: { askedAt } },
        { id: 'a', role: 'assistant', parts: text('About Two') },
      ],
    },
    ...others,
  ]);
  await userEvent.keyboard('Three{Enter}');
  await expect.element(page.getByText('About Three')).toBeVisible();
  await vi.waitFor(() =>
    expect(
      readSaved('conversations')[0].messages.flatMap(
        (message: { parts: Array<{ text?: string }> }) =>
          message.parts.flatMap(part => part.text ?? [])
      )
    ).toEqual(['One', 'About One', 'Two', 'About Two', 'Three', 'About Three'])
  );
});

it('adds to what another tab just saved, before hearing of it', async () => {
  await render(<Docspot search={search} navigate={() => {}} history />);
  await openSearch();
  writeElsewhere('recent-pages', [
    { url: '/docs/elsewhere', title: 'Visited elsewhere' },
  ]);
  await userEvent.fill(searchInput(), 'http api');
  await page.getByRole('option', { name: /HTTP API/ }).click();
  expect(
    readSaved('recent-pages').map((saved: { title: string }) => saved.title)
  ).toEqual(['HTTP API', 'Visited elsewhere']);
});

it('keeps the newest conversations when storage is full', async () => {
  const { chat } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} history />);
  const log = page.getByRole('log');
  const composer = page.getByRole('complementary').getByRole('textbox');
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await composer.fill(`Oldest ${'a'.repeat(4_000)}`);
  await userEvent.keyboard('{Enter}');
  await expect.element(log.getByText('Answer.')).toBeVisible();

  // The site's own data takes the rest of the storage.
  onTestFinished(() => localStorage.removeItem('site'));
  let filler = '';
  for (let size = 4_000_000; size >= 500; size = Math.floor(size / 2))
    try {
      localStorage.setItem('site', filler + 'x'.repeat(size));
      filler += 'x'.repeat(size);
    } catch {
      // Too much; a smaller piece may fit.
    }

  await page.getByRole('button', { name: 'New chat' }).click();
  await composer.fill(`Newest ${'b'.repeat(2_000)}`);
  await userEvent.keyboard('{Enter}');
  await expect.element(log.getByText('Answer.')).toBeVisible();
  await vi.waitFor(() => {
    const saved = JSON.stringify(readSaved('conversations'));
    expect(saved).toContain('Newest');
    expect(saved).not.toContain('Oldest');
  });
});

/** Tells this tab what `writeElsewhere` wrote, as the browser does. */
function announce(name: string) {
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: 'docspot:' + name,
      storageArea: localStorage,
    })
  );
}

it('keeps this tab’s draft and conversation through a reload, whatever another tab does', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => 'About ' + question,
  });
  const view = <Docspot chat={chat} history />;
  const screen = await render(view);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Mine{Enter}');
  await expect.element(page.getByText('About Mine')).toBeVisible();
  await userEvent.keyboard('Unsent');
  const composer = page.getByRole('complementary').getByRole('textbox');
  await expect.element(composer).toHaveValue('Unsent');

  writeElsewhere('panel', { open: false, conversationId: 'theirs', draft: '' });
  announce('panel');
  await expect.element(composer).toHaveValue('Unsent');

  await screen.unmount();
  await render(view);
  await expect.element(page.getByText('About Mine')).toBeVisible();
  await expect.element(composer).toHaveValue('Unsent');
});

it('opens a new tab on the last conversation, without another tab’s draft', async () => {
  const { chat } = createTestChat({ answer: () => 'Saved answer.' });
  const view = <Docspot chat={chat} history />;
  const screen = await render(view);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Question{Enter}');
  await expect.element(page.getByText('Saved answer.')).toBeVisible();
  await userEvent.keyboard('Unsent');
  await screen.unmount();
  sessionStorage.clear();

  await render(view);
  await expect.element(page.getByText('Saved answer.')).toBeVisible();
  await expect
    .element(page.getByRole('complementary').getByRole('textbox'))
    .toHaveValue('');
});

it.each(['hears of it at once', 'hears of it only as it saves'])(
  'leaves a conversation deleted in another tab mid-answer, when it %s',
  async when => {
    const { chat, nextRequest } = createTestChat();
    await render(<Docspot chat={chat} history />);
    await page.getByRole('button', { name: 'Ask AI' }).first().click();
    await userEvent.keyboard('Secret{Enter}');
    const reply = await nextRequest();
    reply.text('Partial');
    await expect.element(page.getByText('Partial')).toBeVisible();
    await userEvent.keyboard('Unsent');

    const [conversation] = readSaved('conversations');
    writeElsewhere('conversations', []);
    writeElsewhere('deleted-conversations', [conversation.id]);
    if (when === 'hears of it at once') {
      announce('conversations');
      announce('deleted-conversations');
      await vi.waitFor(() => expect(reply.request.signal?.aborted).toBe(true));
    } else reply.end();

    await expect.element(page.getByText('Partial')).not.toBeInTheDocument();
    const composer = page.getByRole('complementary').getByRole('textbox');
    await expect.element(composer).toHaveValue('Unsent');
    await expect.element(composer).toHaveFocus();
    expect(readSaved('conversations')).toEqual([]);

    // The new conversation saves as usual.
    await userEvent.keyboard('{Enter}');
    const next = await nextRequest();
    next.text('Next answer');
    next.end();
    await vi.waitFor(() =>
      expect(JSON.stringify(readSaved('conversations'))).toContain(
        'Next answer'
      )
    );
    expect(JSON.stringify(readSaved('conversations'))).not.toContain('Secret');
  }
);

it('keeps the 20 most recent conversations', async () => {
  importDocspotHistory({
    conversations: Array.from({ length: 20 }, (_, index) => ({
      id: `saved-${index}`,
      title: `Saved ${index}`,
      messages: [
        {
          id: `question-${index}`,
          role: 'user',
          parts: [{ type: 'text', text: `Saved ${index}` }],
        },
      ],
    })),
  });
  const { chat } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} history />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  const panel = page.getByRole('complementary', { name: 'Ask AI' });
  await expect.element(panel.getByRole('textbox')).toHaveFocus();
  await userEvent.keyboard('Newest{Enter}');
  await expect.element(panel.getByText('Answer.')).toBeVisible();
  await panel.getByRole('button', { name: 'Switch chat, Newest' }).click();
  // Every chat in the menu has its own button to delete it.
  const chats = page.getByRole('menuitem', { name: /^Delete chat/ });
  await expect.element(chats).toHaveLength(20);
  await expect
    .element(chats.first())
    .toHaveAccessibleName('Delete chat, Newest');
  // The oldest made room for it.
  await expect
    .element(chats.last())
    .toHaveAccessibleName('Delete chat, Saved 18');
});

it('shows where a recent page sits, after a reload too', async () => {
  const screen = await render(
    <Docspot search={search} navigate={() => {}} history />
  );
  await visit('HTTP API');
  await screen.unmount();
  await render(<Docspot search={search} navigate={() => {}} history />);
  await openSearch();
  await expect
    .element(recent().getByRole('option', { name: /HTTP API/ }))
    .toHaveTextContent('Lakehouse');
});
