import { expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { Docspot, type DocspotEvent, useDocspot } from '@/index';
import { results } from '@test/fixtures';
import { createTestChat } from '@test/testing';

const searchInput = () =>
  page.getByRole('combobox', { name: 'Search documentation' });
const panel = () => page.getByRole('complementary', { name: 'Ask AI' });
const composer = () => panel().getByRole('textbox');
const answers = () => panel().getByRole('article', { name: 'Docs answer' });

/** Records events; `take` returns those since it was last called. */
function recordEvents() {
  const events: DocspotEvent[] = [];
  return {
    onEvent: (event: DocspotEvent) => void events.push(event),
    take: () => events.splice(0),
  };
}

it('reports each step of a search, with what it is about', async () => {
  const { onEvent, take } = recordEvents();
  const failure = new Error('Offline');
  await render(
    <Docspot
      search={({ query }) => {
        if (query === 'offline') throw failure;
        return results.filter(({ title }) => title !== 'Example');
      }}
      navigate={() => {}}
      onEvent={onEvent}
    />
  );
  await page.getByRole('button', { name: 'Search docs' }).click();
  await expect.element(searchInput()).toHaveFocus();
  expect(take()).toEqual([{ type: 'search.open' }]);

  await userEvent.fill(searchInput(), 'offline');
  await expect.element(page.getByText('Search is unavailable')).toBeVisible();
  expect(take()).toEqual([
    { type: 'search.error', query: 'offline', error: failure },
  ]);

  await userEvent.fill(searchInput(), 'agent');
  const option = page.getByRole('option', { name: /Connect your agent/ });
  await expect.element(option).toBeVisible();
  expect(take()).toEqual([
    { type: 'search.results', query: 'agent', count: 2 },
  ]);

  await option.click();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(take()).toEqual([
    { type: 'search.select', query: 'agent', position: 1, result: results[2] },
    { type: 'search.close' },
  ]);

  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('button', { name: 'Clear history' }).click();
  expect(take()).toEqual([
    { type: 'search.open' },
    { type: 'search.clearRecent' },
  ]);
});

it('reports each step of a chat, naming its conversation', async () => {
  const { onEvent, take } = recordEvents();
  const { chat, nextRequest } = createTestChat();
  await render(
    <Docspot
      chat={chat}
      context={{ page: { url: '/install', suggestions: ['How do I start?'] } }}
      onEvent={onEvent}
    />
  );
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await panel().getByRole('button', { name: 'How do I start?' }).click();
  const first = await nextRequest();
  const [opened, submitted] = take();
  expect(opened).toEqual({ type: 'chat.open' });
  expect(submitted).toEqual({
    type: 'chat.submit',
    conversationId: expect.any(String),
    question: 'How do I start?',
    pageUrl: '/install',
    source: 'suggestion',
  });
  const { conversationId } = submitted as { conversationId: string };

  // A failed answer is no answer.
  first.fail();
  const retry = panel().getByRole('button', { name: 'Try again' });
  await expect.element(retry).toBeVisible();
  expect(take()).toEqual([
    { type: 'chat.error', conversationId, error: expect.any(Error) },
  ]);
  await retry.click();
  const second = await nextRequest();
  expect(take()).toEqual([{ type: 'chat.retry', conversationId }]);
  second.text('Run the installer.');
  second.end();
  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }))
    .toBeVisible();
  expect(take()).toEqual([{ type: 'chat.answer', conversationId }]);

  await panel().getByRole('button', { name: 'New chat' }).click();
  await userEvent.fill(composer(), 'And then?');
  await userEvent.keyboard('{Enter}');
  const third = await nextRequest();
  third.text('Deploy');
  await expect.element(answers().getByText('Deploy')).toBeVisible();
  await panel().getByRole('button', { name: 'Stop response' }).click();
  await expect
    .element(panel().getByRole('button', { name: 'Send question' }))
    .toBeVisible();
  const [created, asked, stopped] = take();
  expect(created).toEqual({
    type: 'conversation.new',
    conversationId: expect.any(String),
  });
  const { conversationId: nextId } = created as { conversationId: string };
  expect(nextId).not.toBe(conversationId);
  expect(asked).toEqual({
    type: 'chat.submit',
    conversationId: nextId,
    question: 'And then?',
    pageUrl: '/install',
    source: 'composer',
  });
  expect(stopped).toEqual({ type: 'chat.stop', conversationId: nextId });

  const openSwitcher = () =>
    panel()
      .getByRole('button', { name: /^Switch chat/ })
      .click();
  await openSwitcher();
  await page
    .getByRole('menuitem', { name: 'How do I start?', exact: true })
    .click();
  await expect.element(answers()).toHaveTextContent('Run the installer.');
  expect(take()).toEqual([{ type: 'conversation.resume', conversationId }]);

  await openSwitcher();
  await page.getByRole('menuitem', { name: 'Delete chat, And then?' }).click();
  expect(take()).toEqual([
    { type: 'conversation.delete', conversationId: nextId },
  ]);

  await userEvent.keyboard('{Escape}');
  await openSwitcher();
  await page.getByRole('menuitem', { name: 'Clear history…' }).click();
  await page.getByRole('menuitem', { name: 'Confirm clear history' }).click();
  await expect.element(answers()).not.toBeInTheDocument();
  // Clearing the open conversation starts a new one.
  expect(take()).toEqual([
    { type: 'conversation.clear' },
    { type: 'conversation.new', conversationId: expect.any(String) },
  ]);

  await panel().getByRole('button', { name: 'Hide Ask AI' }).click();
  await expect.element(panel()).not.toBeInTheDocument();
  expect(take()).toEqual([{ type: 'chat.close' }]);
});

it('reports where a question came from and the page it uses', async () => {
  const { onEvent, take } = recordEvents();
  const { chat, requests } = createTestChat({
    answer: ({ question }) => `About ${question}.`,
  });
  function AskAboutPlugins() {
    const { submitQuestion } = useDocspot();
    return (
      <button
        type="button"
        onClick={() =>
          submitQuestion('From code', { page: { url: '/plugins' } })
        }
      >
        Ask about plugins
      </button>
    );
  }
  history.replaceState(null, '', '/?prompt=From+a+link');
  await render(
    <Docspot.Root
      search={() => results}
      chat={chat}
      syncUrl
      context={{ page: { url: '/install' } }}
      onEvent={onEvent}
    >
      <AskAboutPlugins />
      <Docspot.SearchTrigger />
      <Docspot.SearchDialog />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await expect.element(answers().getByText('About From a link.')).toBeVisible();
  await page.getByRole('button', { name: 'Ask about plugins' }).click();
  await expect.element(answers().getByText('About From code.')).toBeVisible();
  await page.getByRole('button', { name: /Search/ }).click();
  await userEvent.fill(searchInput(), 'From search');
  await userEvent.keyboard('{Tab}');
  await expect.element(answers().getByText('About From search.')).toBeVisible();

  const submitted = take().flatMap(event =>
    event.type === 'chat.submit'
      ? [{ source: event.source, pageUrl: event.pageUrl }]
      : []
  );
  expect(submitted).toEqual([
    { source: 'url', pageUrl: '/install' },
    { source: 'api', pageUrl: '/plugins' },
    { source: 'search', pageUrl: '/install' },
  ]);
  expect(requests.map(request => request.page?.url)).toEqual([
    `${location.origin}/install`,
    `${location.origin}/plugins`,
    `${location.origin}/install`,
  ]);
});
