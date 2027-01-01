import { Component, type ReactNode, useEffect, useRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import {
  Docspot,
  type DocspotPage,
  createDocspotUrl,
  type DocspotSearch,
  useDocspot,
} from '@/index';
import { results } from '@test/fixtures';
import { createTestChat } from '@test/testing';

const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control';
const searchInput = () =>
  page.getByRole('combobox', { name: 'Search documentation' });
const searchDialog = () =>
  page.getByRole('dialog', { name: 'Search documentation' });
const panel = () => page.getByRole('complementary', { name: 'Ask AI' });
const answers = () => panel().getByRole('article', { name: 'Docs answer' });
const currentPage: DocspotPage = { url: '/docs/query', title: 'Query data' };

async function openSearch() {
  await page.getByRole('button', { name: 'Search or ask docs' }).click();
  await expect.element(searchInput()).toHaveFocus();
}

it('scopes shortcuts and the fixed chat inset to its owner', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  function ScopedDocspot() {
    const owner = useRef<HTMLDivElement>(null);
    return (
      <div ref={owner} data-testid="owner" tabIndex={-1}>
        <Docspot.Root owner={owner} search={() => results} chat={chat}>
          <Docspot.SearchTrigger />
          <Docspot.ChatTrigger />
          <Docspot.SearchDialog />
          <Docspot.ChatPanel />
        </Docspot.Root>
      </div>
    );
  }
  await render(<ScopedDocspot />);
  const owner = page.getByTestId('owner');
  owner.element().focus();
  await userEvent.keyboard(
    modifier === 'Meta' ? '{Meta>}k{/Meta}' : '{Control>}k{/Control}'
  );
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard('{Escape}{Escape}');

  await owner.getByRole('button', { name: 'Ask AI' }).click();
  await expect.element(panel()).toBeVisible();
  expect(owner.element().getAttribute('data-docspot-chat-open')).toBe('fixed');
  expect(document.documentElement.hasAttribute('data-docspot-chat-open')).toBe(
    false
  );
});

it('routes shortcuts to the closest owner that handles them', async () => {
  function NestedOwners() {
    const outer = useRef<HTMLElement>(null);
    const inner = useRef<HTMLElement>(null);
    return (
      <>
        <button>Outside</button>
        <section ref={outer}>
          <button>Outer content</button>
          <Docspot
            owner={outer}
            search={() => []}
            messages={{ search: { title: 'Outer search' } }}
          />
          <section ref={inner}>
            <button>Inner content</button>
            <Docspot
              owner={inner}
              search={() => []}
              messages={{ search: { title: 'Inner search' } }}
            />
          </section>
        </section>
      </>
    );
  }
  await render(<NestedOwners />);
  await page.getByRole('button', { name: 'Outside' }).click();
  await userEvent.keyboard('/');
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Inner content' }).click();
  await userEvent.keyboard('/');
  await expect
    .element(page.getByRole('dialog', { name: 'Inner search' }))
    .toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Outer content' }).click();
  await userEvent.keyboard('/');
  await expect
    .element(page.getByRole('dialog', { name: 'Outer search' }))
    .toBeVisible();
});

it('uses the messages written for asking when chat is available', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  await render(
    <Docspot
      search={() => []}
      chat={chat}
      messages={{
        search: {
          placeholder: 'Find a page…',
          placeholderWithAsk: 'Find a page or ask…',
        },
      }}
    />
  );
  await openSearch();
  await expect
    .element(searchInput())
    .toHaveAttribute('placeholder', 'Find a page or ask…');
});

it('hands the query to chat with Tab, with the page being read attached', async () => {
  const { chat, requests } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      context={{ page: currentPage }}
    />
  );
  await openSearch();
  await userEvent.keyboard('how do I join tables{Tab}');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  await expect
    .element(answers().getByText('About how do I join tables.'))
    .toBeVisible();
  expect(requests[0]?.page).toMatchObject({
    url: `${location.origin}/docs/query`,
  });

  // Search opened from chat returns to the composer when closed.
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(panel().getByRole('textbox')).toHaveFocus();

  // With an active conversation, search offers to continue it first.
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  const first = page.getByRole('option').first();
  await expect.element(first).toHaveTextContent(/how do I join tables/);
  await expect.element(first).toHaveTextContent(/Continue chat/);
});

it('sends the search query from the Ask AI preview with the current page', async () => {
  const { chat, requests } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      context={{ page: currentPage }}
      slots={{ preview: ({ result }) => <p>Preview of {result.title}</p> }}
    />
  );
  // The default layout has no floating launcher beside the search trigger.
  await expect
    .element(page.getByRole('button', { name: 'Ask AI' }))
    .not.toBeInTheDocument();
  await openSearch();
  await expect
    .element(searchDialog().getByRole('button', { name: /Ask AI/ }))
    .not.toBeInTheDocument();

  await userEvent.keyboard('how do I join tables?');
  const ask = page.getByRole('option', { name: /Ask AI/ });
  await ask.hover();
  const preview = page.getByRole('region', { name: 'Ask AI' });
  await expect.element(preview.getByText('Current page')).toBeVisible();
  await expect.element(preview.getByText('Query data')).toBeVisible();
  expect(
    searchDialog().element().querySelectorAll('input, textarea')
  ).toHaveLength(1);

  await preview.getByRole('button', { name: 'Send question' }).click();
  await expect
    .element(answers().getByText('About how do I join tables?.'))
    .toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]?.page).toMatchObject({
    url: `${location.origin}/docs/query`,
  });
});

it('leads with Ask AI only when the search response prioritizes chat', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  const search: DocspotSearch = ({ query }) => ({
    results,
    prioritizeChat: query.endsWith('?'),
  });
  await render(<Docspot search={search} chat={chat} />);
  await openSearch();
  await userEvent.keyboard('sql');
  await expect
    .element(page.getByRole('option').first())
    .toHaveTextContent(/Example/);
  await expect
    .element(page.getByRole('option').last())
    .toHaveTextContent(/Ask AI/);
  await userEvent.keyboard(' explorer?');
  await expect
    .element(page.getByRole('option').first())
    .toHaveTextContent(/“sql explorer\?”/);
  await userEvent.keyboard('{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
});

it('offers only search controls and shortcuts without chat', async () => {
  await render(<Docspot search={() => results} />);
  await page.getByRole('button', { name: 'Search docs' }).click();
  await expect.element(searchInput()).toHaveFocus();
  await expect
    .element(page.getByRole('button', { name: 'Ask AI' }))
    .not.toBeInTheDocument();
  await userEvent.keyboard('sql{Tab}');
  await expect.element(searchDialog()).toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /Ask AI/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard('{Escape}{Escape}');
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  await expect.element(panel()).not.toBeInTheDocument();
});

it('rejects a configuration without search or chat, with a relative site URL, or an unreadable shortcut', async () => {
  class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
    override state: { error?: Error } = {};
    static getDerivedStateFromError(error: Error) {
      return { error };
    }
    override render() {
      return this.state.error ? (
        <p>{this.state.error.message}</p>
      ) : (
        this.props.children
      );
    }
  }
  const onError = (event: ErrorEvent) => event.preventDefault();
  addEventListener('error', onError);
  await render(
    <Boundary>
      {/* @ts-expect-error At least one capability is required. */}
      <Docspot />
    </Boundary>
  );
  await expect
    .element(page.getByText('Docspot: configure `search`, `chat`, or both.'))
    .toBeVisible();

  // Either capability may be undefined while the other is set, and props
  // for a capability that is not configured are accepted and ignored.
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  const maybeSearch = undefined as DocspotSearch | undefined;
  void (
    <>
      <Docspot chat={chat} items={[]} />
      <Docspot chat={chat} search={maybeSearch} items={[]} />
      <Docspot search={() => results} chatOpen />
    </>
  );
  await render(
    <Boundary>
      <Docspot search={() => results} siteUrl="docs.example.com" />
    </Boundary>
  );
  await expect
    .element(
      page.getByText(
        'Docspot: `siteUrl` must be an absolute URL, such as https://example.com.'
      )
    )
    .toBeVisible();

  await render(
    <Boundary>
      <Docspot search={() => results} shortcuts={{ search: 'Hyper+K' }} />
    </Boundary>
  );
  removeEventListener('error', onError);
  await expect
    .element(page.getByText(/^Docspot: `shortcuts` can't read "Hyper\+K"/))
    .toBeVisible();
});

it('opens chat for a link a client router opens', async () => {
  const { chat, requests } = createTestChat({
    answer: () => ({ text: 'Answer.' }),
  });
  await render(<Docspot chat={chat} search={() => results} syncUrl />);
  // Routers push history entries, as a <Link> does, without popstate.
  history.pushState(
    null,
    '',
    createDocspotUrl('/docs', { prompt: 'Hi there' })
  );
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests[0]?.question).toBe('Hi there');
  history.pushState(null, '', createDocspotUrl('/docs', { query: 'sql' }));
  await expect.element(searchInput()).toHaveValue('sql');
});

it('keeps typing with an inline adapter whose router writes later', async () => {
  let search = '';
  const listeners = new Set<() => void>();
  function App() {
    const [query, setQuery] = useState('');
    return (
      <>
        <output>{query}</output>
        <Docspot
          search={() => results}
          onSearchQueryChange={setQuery}
          syncUrl={{
            read: () => search,
            // Like a router's navigate, which applies a moment later.
            write: next => {
              setTimeout(() => {
                search = next;
                listeners.forEach(listener => listener());
              }, 50);
            },
            subscribe: listener => {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          }}
        />
      </>
    );
  }
  await render(<App />);
  await page.getByRole('button', { name: 'Search docs' }).click();
  await userEvent.keyboard('abc');
  await vi.waitFor(() => expect(search).toBe('q=abc'));
  await userEvent.keyboard('d');
  await vi.waitFor(() => expect(search).toBe('q=abcd'));
  await expect.element(searchInput()).toHaveValue('abcd');
});

it('syncs the query with the URL, keeps other parameters and the hash, and follows history', async () => {
  history.replaceState(null, '', '/docs?tab=react#usage');
  await render(<Docspot search={() => results} syncUrl />);
  await page.getByRole('button', { name: 'Search docs' }).click();
  await expect.element(searchInput()).toHaveFocus();
  expect(location.search).toBe('?tab=react&q=');
  expect(location.hash).toBe('#usage');
  await userEvent.keyboard('sql');
  await expect.poll(() => location.search).toBe('?tab=react&q=sql');

  history.back();
  await expect.element(searchDialog()).not.toBeInTheDocument();
  expect(location.search).toBe('?tab=react');
  history.forward();
  await expect.element(searchInput()).toHaveValue('sql');
  await userEvent.keyboard('{Escape}{Escape}');
  await expect.poll(() => location.search).toBe('?tab=react');
});

it('opens search from a link', async () => {
  history.replaceState(null, '', '/docs?q=http');
  await render(<Docspot search={() => results} syncUrl />);
  await expect.element(searchInput()).toHaveValue('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
});

it('keeps browser navigation from being overwritten by a pending query write', async () => {
  history.replaceState(null, '', '/docs?q=earlier');
  await render(<Docspot search={() => results} syncUrl />);
  await expect.element(searchInput()).toHaveValue('earlier');
  await userEvent.keyboard(' later');

  history.replaceState(null, '', '/docs?q=history');
  dispatchEvent(new PopStateEvent('popstate'));
  await expect.element(searchInput()).toHaveValue('history');
  await new Promise(resolve => setTimeout(resolve, 350));
  expect(location.search).toBe('?q=history');
});

it('composes surfaces and controls them with useDocspot', async () => {
  const { chat, requests } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  function Controls() {
    const docspot = useDocspot();
    return (
      <>
        <button type="button" onClick={() => docspot.openSearch('http')}>
          Find HTTP
        </button>
        <button
          type="button"
          onClick={() => docspot.draftQuestion('Draft text', { page: null })}
        >
          Draft
        </button>
        <button type="button" onClick={() => docspot.startConversation()}>
          Fresh
        </button>
        <output>{docspot.isChatOpen ? 'chat open' : 'chat closed'}</output>
      </>
    );
  }
  await render(
    <Docspot.Root
      search={() => results}
      chat={chat}
      context={{ page: currentPage }}
    >
      <Docspot.SearchTrigger />
      <Controls />
      <Docspot.SearchDialog />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Find HTTP' }).click();
  await expect.element(searchInput()).toHaveValue('http');
  await userEvent.keyboard('{Escape}{Escape}');

  await page.getByRole('button', { name: 'Draft' }).click();
  await expect.element(panel().getByRole('textbox')).toHaveValue('Draft text');
  await expect.element(page.getByText('chat open')).toBeVisible();
  await expect
    .element(panel().getByText('Page context:'))
    .not.toBeInTheDocument();
  await userEvent.keyboard('{Enter}');
  await expect.element(answers().getByText('About Draft text.')).toBeVisible();
  expect(requests[0]?.page).toBeUndefined();
  expect(requests[0]?.question).toBe('Draft text');

  await page.getByRole('button', { name: 'Fresh' }).click();
  await expect
    .element(panel().getByRole('heading', { name: 'Ask AI about these docs' }))
    .toBeVisible();
});

it('reopens search with its query when going back from a result', async () => {
  history.replaceState(null, '', '/docs');
  await render(
    <Docspot
      search={() => results}
      syncUrl
      navigate={url => history.pushState(null, '', url)}
    />
  );
  await page.getByRole('button', { name: 'Search docs' }).click();
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard('http');
  await page.getByRole('option', { name: /HTTP API/ }).click();
  expect(location.pathname).toBe('/docs/query/http-api');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  history.back();
  await expect.element(searchInput()).toHaveValue('http');
  expect(location.search).toBe('?q=http');
});

it('keeps useDocspot methods stable across renders', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  const seen = new Set<unknown>();
  function Probe() {
    const docspot = useDocspot();
    const { openSearch } = docspot;
    seen.add(openSearch);
    useEffect(() => {
      // An effect that depends on a method runs once, not on every render.
      seen.add('effect');
    }, [openSearch]);
    return (
      <button type="button" onClick={() => docspot.openChat()}>
        {docspot.isChatOpen ? 'Opened' : 'Open'}
      </button>
    );
  }
  await render(
    <Docspot.Root search={() => results} chat={chat}>
      <Probe />
      <Docspot.SearchDialog />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Open' }).click();
  await expect
    .element(page.getByRole('button', { name: 'Opened' }))
    .toBeVisible();
  expect([...seen]).toHaveLength(2);
});

it('lets a parent control whether search is open and its query', async () => {
  const events: string[] = [];
  const onSearchOpenChange = vi.fn();
  function Page() {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    return (
      <>
        <button
          type="button"
          onClick={() => {
            setQuery('http');
            setOpen(true);
          }}
        >
          Find HTTP
        </button>
        <output>{`${open ? 'open' : 'closed'}: ${query}`}</output>
        <Docspot
          search={() => results}
          searchOpen={open}
          onSearchOpenChange={next => {
            onSearchOpenChange(next);
            setOpen(next);
          }}
          searchQuery={query}
          onSearchQueryChange={setQuery}
          onEvent={event => events.push(event.type)}
        />
      </>
    );
  }
  await render(<Page />);
  await page.getByRole('button', { name: 'Find HTTP' }).click();
  await expect.element(searchInput()).toHaveValue('http');
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard(' api');
  await expect.element(page.getByText('open: http api')).toBeInTheDocument();

  await userEvent.keyboard('{Escape}');
  await expect.element(searchInput()).toHaveValue('');
  await userEvent.keyboard('{Escape}');
  expect(onSearchOpenChange).toHaveBeenLastCalledWith(false);
  await expect.element(searchDialog()).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Find HTTP' }))
    .toHaveFocus();
  expect(
    events.filter(
      type => type.startsWith('search.o') || type === 'search.close'
    )
  ).toEqual(['search.open', 'search.close']);
});

it('only asks to open search when a parent keeps it closed', async () => {
  const onSearchOpenChange = vi.fn();
  await render(
    <Docspot
      search={() => results}
      searchOpen={false}
      onSearchOpenChange={onSearchOpenChange}
    />
  );
  await page.getByRole('button', { name: 'Search docs' }).click();
  expect(onSearchOpenChange).toHaveBeenCalledWith(true);
  await expect.element(searchDialog()).not.toBeInTheDocument();
});

it('sends a question once a parent controlling chat opens it', async () => {
  const { chat, requests } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  const onChatOpenChange = vi.fn();
  function Page() {
    const [chatOpen, setChatOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setChatOpen(true)}>
          Allow chat
        </button>
        <Docspot
          search={() => results}
          chat={chat}
          chatOpen={chatOpen}
          onChatOpenChange={next => {
            onChatOpenChange(next);
            if (!next) setChatOpen(false);
          }}
        />
      </>
    );
  }
  await render(<Page />);
  await openSearch();
  await userEvent.keyboard('How do I query?{Tab}');
  expect(onChatOpenChange).toHaveBeenLastCalledWith(true);
  // The panel loads on demand, so it may not exist yet.
  expect(panel().query()?.checkVisibility() ?? false).toBe(false);
  expect(requests).toHaveLength(0);

  await page.getByRole('button', { name: 'Allow chat' }).click();
  await expect
    .element(answers().getByText('About How do I query?.'))
    .toBeVisible();

  await panel().getByRole('button', { name: 'Hide Ask AI' }).click();
  expect(onChatOpenChange).toHaveBeenLastCalledWith(false);
  await expect
    .element(page.getByRole('button', { name: 'Hide Ask AI' }))
    .not.toBeInTheDocument();
});

it('keeps the URL in sync when a parent replaces a typed query', async () => {
  history.replaceState(null, '', '/docs?tab=api');
  function Page({ replacement }: { replacement?: string }) {
    const [query, setQuery] = useState('');
    return (
      <Docspot
        search={() => results}
        searchQuery={replacement ?? query}
        onSearchQueryChange={setQuery}
        syncUrl
      />
    );
  }
  const screen = await render(<Page />);
  await page.getByRole('button', { name: 'Search docs' }).click();
  await searchInput().fill('typed');
  await screen.rerender(<Page replacement="replacement" />);
  await expect.element(searchInput()).toHaveValue('replacement');
  await expect.poll(() => location.search).toBe('?tab=api&q=replacement');
  history.back();
  await expect.element(searchDialog()).not.toBeInTheDocument();
  expect(location.search).toBe('?tab=api');
});

it('offers to continue the open conversation first', async () => {
  const { chat } = createTestChat({ answer: () => 'Run the installer.' });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      defaultItems={[{ url: '/start', title: 'Getting started' }]}
    />
  );
  await openSearch();
  const options = page.getByRole('option');
  await expect.element(options.first()).toHaveTextContent('Getting started');
  await userEvent.keyboard('how to install{Tab}');
  await expect.element(answers().getByText('Run the installer.')).toBeVisible();
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  await expect.element(options.first()).toHaveTextContent('how to install');
  await userEvent.keyboard('{Enter}');
  await expect.element(answers().getByText('Run the installer.')).toBeVisible();
});

it('uses `siteUrl` for copied links and the page chat receives', async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue();
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      siteUrl="https://docs.example"
      context={{ page: { url: '/install' } }}
    />
  );
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.keyboard(`{ArrowDown}{${modifier}>}c{/${modifier}}`);
  await vi.waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      'https://docs.example/docs/query/http-api'
    )
  );
  await userEvent.keyboard('{Tab}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests[0]?.page?.url).toBe('https://docs.example/install');
});

it('offers the site’s suggested questions in the Ask AI preview', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      context={{ suggestions: ['What can I build?'] }}
      defaultItems={[{ url: '/start', title: 'Getting started' }]}
      slots={{ preview: () => null }}
    />
  );
  await openSearch();
  await page.getByRole('option', { name: /Ask AI/ }).hover();
  await page
    .getByRole('region', { name: 'Ask AI' })
    .getByRole('button', { name: 'What can I build?' })
    .click();
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests[0]?.question).toBe('What can I build?');
});
