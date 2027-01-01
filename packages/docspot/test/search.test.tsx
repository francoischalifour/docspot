import { type ComponentProps, use } from 'react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import {
  Docspot,
  type DocspotHandoffContext,
  type DocspotResult,
  createSearch,
  useDocspot,
} from '@/index';
import { chatGptHandoff, claudeHandoff } from '@/handoffs';
import { collectReportedErrors, results, wait } from '@test/fixtures';
import { createTestChat } from '@test/testing';

const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control';
const searchInput = () =>
  page.getByRole('combobox', { name: 'Search documentation' });
const searchDialog = () =>
  page.getByRole('dialog', { name: 'Search documentation' });

/** Waits for the preload once the page is idle, then counts from zero. */
async function idlePreload(preload: ReturnType<typeof vi.fn>) {
  await vi.waitFor(() => expect(preload).toHaveBeenCalled());
  preload.mockClear();
}

async function openSearch(name = 'Search docs') {
  await page.getByRole('button', { name }).click();
  await expect.element(searchInput()).toHaveFocus();
}

it('groups highlighted results, previews the active one, and opens it with Enter', async () => {
  const navigate = vi.fn();
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('product');

  const lakehouse = page.getByRole('region', { name: 'Lakehouse' });
  await expect.element(lakehouse).toBeVisible();
  await expect
    .element(page.getByRole('region', { name: 'Agents' }))
    .toBeVisible();
  const first = lakehouse.getByRole('option').first();
  await expect.element(first).toHaveAttribute('aria-selected', 'true');
  await expect
    .element(first.getByText('product', { exact: true }))
    .toHaveProperty('tagName', 'MARK');
  // Without a preview slot, there is no preview pane.
  await expect
    .element(page.getByRole('region', { name: 'Result preview' }))
    .not.toBeInTheDocument();

  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(navigate).toHaveBeenCalledWith('/docs/query/http-api', {});
  await expect.element(searchDialog()).not.toBeInTheDocument();
});

it('stays open until the navigation it starts settles', async () => {
  const navigations: Array<() => void> = [];
  const navigate = vi.fn(
    () => new Promise<void>(resolve => navigations.push(resolve))
  );
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('http');
  await page.getByRole('option', { name: /HTTP API/ }).click();

  expect(navigate).toHaveBeenCalledWith(
    '/docs/query/http-api',
    expect.anything()
  );
  // Search covers the page being left until the next one shows.
  await expect.element(searchDialog()).toHaveAttribute('aria-busy', 'true');
  await expect
    .element(page.getByRole('status').getByText('Opening page'))
    .toBeInTheDocument();
  navigations[0]?.();
  await expect.element(searchDialog()).not.toBeInTheDocument();
});

it('stays closed when closed while a navigation is pending', async () => {
  const navigations: Array<() => void> = [];
  const navigate = () =>
    new Promise<void>(resolve => navigations.push(resolve));
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('http{Enter}');
  await expect.element(searchDialog()).toHaveAttribute('aria-busy', 'true');
  await searchDialog().getByRole('button', { name: 'Close' }).click();
  await expect.element(searchDialog()).not.toBeInTheDocument();

  // Opened again, search ignores the navigation it no longer waits for.
  await openSearch();
  navigations[0]?.();
  await userEvent.keyboard('api');
  await expect.element(searchInput()).toHaveValue('api');
  await expect.element(searchDialog()).toBeVisible();
  await expect.element(searchDialog()).not.toHaveAttribute('aria-busy');
});

it('keeps search usable when navigation fails', async () => {
  let attempts = 0;
  await render(
    <Docspot
      search={() => results}
      navigate={async () => {
        if (++attempts === 1) throw new Error('Navigation failed');
      }}
    />
  );
  await openSearch();
  await userEvent.keyboard('http{Enter}');
  await expect.element(searchDialog()).toBeVisible();
  await expect.element(searchDialog()).not.toHaveAttribute('aria-busy');
  await expect.element(searchInput()).toHaveValue('http');
  await userEvent.keyboard('{Enter}');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  expect(attempts).toBe(2);
});

it('aborts an early search when its root unmounts', async () => {
  const signals: AbortSignal[] = [];
  function OpenSearch() {
    const { openSearch } = useDocspot();
    return <button onClick={() => openSearch('http')}>Find HTTP</button>;
  }
  const screen = await render(
    <Docspot.Root
      search={({ signal }) => {
        signals.push(signal);
        return new Promise(() => {});
      }}
      preload={false}
    >
      <OpenSearch />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Find HTTP' }).click();
  expect(signals).toHaveLength(1);
  expect(signals[0]?.aborted).toBe(false);
  await screen.unmount();
  expect(signals[0]?.aborted).toBe(true);
});

it('is ready again when the page it left comes back from memory', async () => {
  const navigate = () => new Promise<void>(() => {});
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('http{Enter}');
  await expect.element(searchDialog()).toHaveAttribute('aria-busy', 'true');

  window.dispatchEvent(
    new PageTransitionEvent('pageshow', { persisted: true })
  );
  await expect.element(searchDialog()).not.toHaveAttribute('aria-busy');
  await expect.element(searchInput()).toHaveValue('http');
});

it('closes at once for a section of the current page by default', async () => {
  const url = `${location.pathname}${location.search}#http-api`;
  await render(
    <Docspot search={() => [{ title: 'HTTP API', url, group: 'Query' }]} />
  );
  await openSearch();
  await userEvent.keyboard('http{Enter}');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  expect(location.hash).toBe('#http-api');
  history.replaceState(null, '', location.pathname + location.search);
});

it('opens what Enter chose once results for the typed query arrive', async () => {
  const navigate = vi.fn();
  const httpApi = results.find(result => result.url.endsWith('/http-api'))!;
  const search = createSearch(async ({ query }) => {
    if (query === 'h') return results;
    await wait(300);
    return [httpApi];
  });
  await render(<Docspot search={search} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('h');
  await expect.element(page.getByRole('option').first()).toBeVisible();
  // Enter lands while results for "http" are still loading.
  await userEvent.keyboard('ttp{Enter}');
  expect(navigate).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(navigate).toHaveBeenCalledWith(httpApi.url, {})
  );
});

it('opens results on the site in place, with their path, wherever it is served', async () => {
  const navigate = vi.fn();
  const handoff = vi.fn((context: DocspotHandoffContext) => ({
    id: 'elsewhere',
    title: 'Ask elsewhere',
    action: `https://example.org/?q=${context.results[0]?.url}`,
  }));
  await render(
    <Docspot
      search={() => [
        { title: 'Install guide', url: 'https://docs.example.com/install#npm' },
        { title: 'Other site', url: 'https://example.org/page' },
      ]}
      siteUrl="https://docs.example.com"
      handoffs={[handoff]}
      navigate={navigate}
    />
  );
  await openSearch();
  await userEvent.keyboard('install');
  const own = page.getByRole('option', { name: /Install guide/ });
  await expect.element(own).toHaveAttribute('href', '/install#npm');
  await expect.element(own).not.toHaveAttribute('target');
  await expect
    .element(page.getByRole('option', { name: /Other site/ }))
    .toHaveAttribute('target', '_blank');
  // Handoffs get the provider's URLs, for use elsewhere.
  expect(handoff).toHaveBeenLastCalledWith(
    expect.objectContaining({
      results: [
        expect.objectContaining({
          url: 'https://docs.example.com/install#npm',
        }),
        expect.anything(),
      ],
    })
  );
  await userEvent.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledWith('/install#npm', {});
});

it('marks matching text in titles from a search provider without highlights', async () => {
  await render(
    <Docspot search={() => [{ title: 'Configuration', url: '/config' }]} />
  );
  await openSearch();
  await userEvent.keyboard('config');
  await expect
    .element(page.getByRole('option').getByText('Config', { exact: true }))
    .toHaveProperty('tagName', 'MARK');
});

it('shows previews only when the search viewport is at least 640px wide', async () => {
  await page.viewport(390, 800);
  try {
    let finish!: (results: DocspotResult[]) => void;
    const pending = new Promise<DocspotResult[]>(resolve => {
      finish = resolve;
    });
    await render(
      <Docspot
        search={() => pending}
        slots={{ preview: ({ result }) => <p>{result.title} preview</p> }}
      />
    );
    await openSearch();
    await userEvent.keyboard('http');
    await expect
      .element(page.getByRole('paragraph').filter({ hasText: /^Searching$/ }))
      .toBeVisible();
    await expect
      .element(page.getByRole('status', { name: 'Loading preview' }))
      .not.toBeInTheDocument();

    await page.viewport(640, 800);
    await expect
      .element(page.getByRole('status', { name: 'Loading preview' }))
      .toBeVisible();
    finish(results);
    await expect.element(page.getByText('Example preview')).toBeVisible();

    await page.viewport(639, 800);
    await expect.element(page.getByText('Example preview')).not.toBeVisible();
    await expect.element(page.getByRole('option').first()).toBeVisible();
  } finally {
    await page.viewport(1440, 900);
  }
});

it('shows a skeleton for the first preview, then keeps the last one dimmed while the next loads', async () => {
  type Document = { promise: Promise<string>; resolve: (text: string) => void };
  const documents = new Map<string, Document>();
  const load = (url: string) => {
    let document = documents.get(url);
    if (!document) {
      let resolve!: (text: string) => void;
      const promise = new Promise<string>(done => {
        resolve = done;
      });
      document = { promise, resolve };
      documents.set(url, document);
    }
    return document;
  };
  function Preview({ result }: { result: DocspotResult }) {
    return <p>{use(load(result.url).promise)}</p>;
  }
  await render(
    <Docspot
      search={() => results}
      defaultItems={[
        { url: '/docs/start', title: 'Introduction', group: 'Popular' },
        { url: '/docs/faq', title: 'FAQ', group: 'Popular' },
      ]}
      slots={{ preview: Preview }}
    />
  );
  await openSearch();
  const loading = page.getByRole('status', { name: 'Loading preview' });
  await expect.element(loading).toBeVisible();
  load('/docs/start').resolve('Introduction document');
  await expect.element(page.getByText('Introduction document')).toBeVisible();

  await userEvent.keyboard('{ArrowDown}');
  const frame = page
    .getByText('Introduction document')
    .element()
    .closest('.docspot-search-preview')!;
  await expect.poll(() => frame.hasAttribute('inert')).toBe(true);
  expect(frame.getAttribute('aria-busy')).toBe('true');
  expect(frame.querySelector('.docspot-stale')).not.toBeNull();
  await expect.element(loading).not.toBeInTheDocument();

  load('/docs/faq').resolve('FAQ document');
  await expect.element(page.getByText('FAQ document')).toBeVisible();
  await expect
    .element(page.getByText('Introduction document'))
    .not.toBeInTheDocument();
  expect(frame.hasAttribute('inert')).toBe(false);
});

it('shows the Enter hint only on the selected result, beside its title', async () => {
  await render(<Docspot search={() => results} />);
  await openSearch();
  await userEvent.keyboard('product');
  const [first, second] = page.getByRole('option').all();
  await expect.element(first!).toHaveAttribute('aria-selected', 'true');
  const enterHint = (option: typeof first) =>
    option!.element().querySelector('[data-docspot-hints] svg');
  const title = first!.element().querySelector('.docspot-result-title')!;
  const titleBounds = title.getBoundingClientRect();
  const hintBounds = enterHint(first)!.getBoundingClientRect();
  expect(hintBounds.top + hintBounds.height / 2).toBeCloseTo(
    titleBounds.top + titleBounds.height / 2,
    0
  );
  // Hidden by CSS on other rows, so moving the selection renders less.
  const isShown = (option: typeof first) =>
    (enterHint(option)?.getClientRects().length ?? 0) > 0;
  expect(isShown(second)).toBe(false);
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(second!).toHaveAttribute('aria-selected', 'true');
  expect(isShown(first)).toBe(false);
  expect(isShown(second)).toBe(true);
});

it('keeps native link behavior for modified clicks', async () => {
  const navigate = vi.fn();
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('http');
  const link = page.getByRole('option', { name: /HTTP API/ });
  await expect.element(link).toHaveAttribute('href', '/docs/query/http-api');
  // A modified click is left to the browser, which opens a new tab.
  link
    .element()
    .addEventListener('click', event => event.preventDefault(), { once: true });
  await link.click({ modifiers: [modifier === 'Meta' ? 'Meta' : 'Control'] });
  expect(navigate).not.toHaveBeenCalled();
  await expect.element(searchDialog()).toBeVisible();

  await link.click();
  expect(navigate).toHaveBeenCalledWith(
    '/docs/query/http-api',
    expect.anything()
  );
});

it('cancels outdated requests and never shows or opens a stale result', async () => {
  const navigate = vi.fn();
  const signals: Record<string, AbortSignal> = {};
  const search = createSearch(async ({ query, signal }) => {
    signals[query] = signal;
    if (query === 'slow') await wait(400);
    return query === 'slow'
      ? [{ url: '/stale', title: 'Stale result' }]
      : [{ url: '/fresh', title: `Fresh ${query}` }];
  });
  await render(<Docspot search={search} navigate={navigate} />);
  await openSearch();
  await userEvent.keyboard('slow');
  await wait(50);
  await userEvent.keyboard('{Backspace>4/}fresh');
  await expect
    .element(page.getByRole('option', { name: /Fresh fresh/ }))
    .toBeVisible();
  expect(signals.slow?.aborted).toBe(true);
  await wait(450);
  await expect.element(page.getByText('Stale result')).not.toBeInTheDocument();
  await userEvent.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledWith('/fresh', {});
});

it('never reports no results while a request is pending', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  const settled: string[] = [];
  // Like a real network: slow, and it rejects when aborted.
  const search = createSearch(
    ({ query, signal }) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => {
            settled.push(query);
            resolve(results);
          },
          query.includes('slow') ? 60_000 : 400
        );
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      })
  );
  let sawNoResults = false;
  const observer = new MutationObserver(() => {
    if (document.body.textContent.includes('No results')) sawNoResults = true;
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  await render(<Docspot search={search} chat={chat} />);
  await openSearch('Search or ask docs');

  // Nothing to keep yet: the list says it is searching.
  await userEvent.keyboard('deploy');
  await expect
    .element(page.getByRole('paragraph').filter({ hasText: /^Searching$/ }))
    .toBeVisible();
  await expect.poll(() => settled).toContain('deploy');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();

  // Each keystroke aborts the previous request; the results stay meanwhile.
  await userEvent.keyboard(' b');
  await expect.element(searchInput()).toHaveAttribute('aria-busy', 'true');
  await expect.element(page.getByText('HTTP API')).toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /“deploy b”/ }))
    .toBeVisible();
  await expect.poll(() => settled).toContain('deploy b');
  await expect.element(searchInput()).toHaveAttribute('aria-busy', 'false');

  // A request that never returns keeps loading and keeps Ask AI live.
  await userEvent.keyboard(' slow');
  await wait(1000);
  await expect.element(searchInput()).toHaveAttribute('aria-busy', 'true');
  await expect.element(page.getByText('HTTP API')).toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /“deploy b slow”/ }))
    .toBeVisible();
  observer.disconnect();
  expect(sawNoResults).toBe(false);
});

it('offers the page questions as rows when there is nothing else to list', async () => {
  const { chat, requests } = createTestChat({
    answer: () => ({ text: 'Answer.' }),
  });
  await render(
    <Docspot
      search={() => results}
      chat={chat}
      context={{
        page: {
          url: '/docs/query',
          title: 'Query data',
          suggestions: ['How do I join tables?', 'Can I export results?'],
        },
      }}
    />
  );
  await openSearch('Search or ask docs');
  await expect
    .element(page.getByText('Type to search the docs.'))
    .toBeVisible();
  const ask = page.getByRole('region', { name: 'Ask AI' });
  await expect.element(ask.getByRole('option')).toHaveLength(2);
  await expect
    .element(page.getByRole('textbox', { name: /ask/i }))
    .not.toBeInTheDocument();
  await userEvent.keyboard('{ArrowDown}{Enter}');
  await expect
    .element(
      page.getByRole('complementary', { name: 'Ask AI' }).getByText('Answer.')
    )
    .toBeVisible();
  expect(requests[0]?.question).toBe('Can I export results?');
});

it('shows the full breadcrumb, even the part the group heading names', async () => {
  await render(<Docspot search={() => results} />);
  await openSearch();
  await userEvent.keyboard('sql');
  const group = page.getByRole('region', { name: 'Lakehouse' });
  const section = group.getByRole('option', { name: /Example/ });
  await expect.element(section).toBeVisible();
  expect(
    section.element().querySelector('.docspot-result-path')?.textContent
  ).toBe('Lakehouse › SQL Explorer');
});

it('reports failures, retries, and recovers from no matches', async () => {
  let fail = true;
  const search = createSearch(({ query }) => {
    if (fail) throw new Error('offline');
    return query === 'nothing' ? [] : results;
  });
  await render(<Docspot search={search} />);
  await openSearch();
  await userEvent.keyboard('sql');
  await expect.element(page.getByText('Search is unavailable')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect
    .element(page.getByRole('option', { name: /Example/ }))
    .toBeVisible();
  // The button leaves as it retries; typing goes on in the input.
  await expect.element(searchInput()).toHaveFocus();

  await userEvent.fill(searchInput(), 'nothing');
  await expect
    .element(page.getByText('No results for “nothing”'))
    .toBeVisible();
  await expect.element(page.getByText('Try a different term.')).toBeVisible();
});

it('says when nothing matches or search fails, beside what is offered for any query', async () => {
  const { chat } = createTestChat();
  await render(
    <Docspot
      search={({ query }) => {
        if (query === 'offline') throw new Error('offline');
        return [];
      }}
      chat={chat}
      items={[{ id: 'mode', title: 'Offline mode', action: () => {} }]}
      handoffs={[claudeHandoff()]}
    />
  );
  await openSearch('Search or ask docs');
  await userEvent.keyboard('nothing');
  await expect
    .element(page.getByText('No results for “nothing”'))
    .toBeVisible();
  await expect.element(page.getByText('0 results')).toBeInTheDocument();
  // These docs' own AI comes before asking elsewhere.
  await expect
    .element(page.getByRole('option', { name: /Ask AI/ }))
    .toHaveAttribute('aria-selected', 'true');
  await expect
    .element(page.getByRole('option', { name: /Ask Claude/ }))
    .toBeVisible();

  await userEvent.fill(searchInput(), 'offline');
  await expect.element(page.getByText('Search is unavailable')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Try again' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /Offline mode/ }))
    .toBeVisible();
});

it('clears with Escape, closes with a second Escape, and restores focus', async () => {
  await render(<Docspot search={() => results} />);
  await openSearch();
  await userEvent.keyboard('sql');
  await expect.element(page.getByRole('option').first()).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchInput()).toHaveValue('');
  await expect.element(searchDialog()).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Search docs' }))
    .toHaveFocus();
});

it('toggles with the shortcut, once while held, and opens with slash', async () => {
  await render(<Docspot search={() => results} />);
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  await expect.element(searchDialog()).not.toBeInTheDocument();

  await userEvent.keyboard(`{${modifier}>}{k>3}{/k}{/${modifier}}`);
  await expect.element(searchDialog()).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchDialog()).not.toBeInTheDocument();

  await userEvent.keyboard('/');
  await expect.element(searchInput()).toHaveFocus();
});

it('shows default results and recent pages before typing, with separate clearing', async () => {
  const defaults: DocspotResult[] = [
    { url: '/docs/start', title: 'Getting started' },
    { url: '/docs/query/http-api', title: 'HTTP API' },
  ];
  const onEvent = vi.fn();
  await render(
    <Docspot
      search={({ query }) =>
        results.filter(result => result.title.toLowerCase().includes(query))
      }
      defaultItems={defaults}
      navigate={() => {}}
      history
      onEvent={onEvent}
    />
  );
  await openSearch();
  const suggested = page.getByRole('region', { name: 'Suggested pages' });
  await expect.element(suggested.getByRole('option')).toHaveLength(2);
  await expect
    .element(page.getByRole('region', { name: 'Recent' }))
    .not.toBeInTheDocument();

  await userEvent.keyboard('http{Enter}');
  await openSearch();
  const recent = page.getByRole('region', { name: 'Recent' });
  await expect
    .element(recent.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  // A recent page is not suggested twice.
  await expect.element(suggested.getByRole('option')).toHaveLength(1);

  await recent.getByRole('button', { name: 'Clear history' }).click();
  await expect.element(recent).not.toBeInTheDocument();
  expect(onEvent).toHaveBeenCalledWith({ type: 'search.clearRecent' });
  await expect.element(suggested.getByRole('option')).toHaveLength(2);
  await expect.element(searchInput()).toHaveFocus();
});

it('copies the selected link with Mod+C but keeps copying selected query text', async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue();
  await render(<Docspot search={() => results} />);
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.keyboard(`{ArrowDown}{${modifier}>}c{/${modifier}}`);
  expect(writeText).toHaveBeenCalledWith(
    `${location.origin}/docs/query/http-api`
  );
  await expect
    .element(page.getByText('Link to “HTTP API” copied'))
    .toBeVisible();

  writeText.mockClear();
  await userEvent.keyboard(
    `{${modifier}>}a{/${modifier}}{${modifier}>}c{/${modifier}}`
  );
  expect(writeText).not.toHaveBeenCalled();
});

it('renders slots for previews, page actions, and branding', async () => {
  function Preview({
    result,
    navigate,
  }: {
    result: DocspotResult;
    navigate: (url: string) => void;
  }) {
    return (
      <div>
        <p>Preview of {result.title}</p>
        <button type="button" onClick={() => navigate('/docs/related')}>
          Related
        </button>
      </div>
    );
  }
  const navigate = vi.fn();
  await render(
    <Docspot
      search={() => results}
      navigate={navigate}
      slots={{
        preview: Preview,
        pageActions: ({ result }) => (
          <button type="button">Share {result.title}</button>
        ),
        branding: () => <span>Search by Example</span>,
      }}
    />
  );
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(page.getByText('Preview of HTTP API')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Share HTTP API' }))
    .toBeVisible();
  await expect.element(page.getByText('Search by Example')).toBeVisible();
  await page.getByRole('button', { name: 'Related' }).click();
  expect(navigate).toHaveBeenCalledWith('/docs/related', {});
});

it('gives the preview and the page actions the same props', async () => {
  const navigate = vi.fn();
  await render(
    <Docspot
      search={() => results}
      navigate={navigate}
      slots={{
        preview: ({ result, close }) => (
          <button type="button" onClick={close}>
            Dismiss {result.title}
          </button>
        ),
        pageActions: ({ result, navigate }) => (
          <button type="button" onClick={() => navigate(`${result.url}.md`)}>
            View source
          </button>
        ),
      }}
    />
  );
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.keyboard('{ArrowDown}');
  await page.getByRole('button', { name: 'View source' }).click();
  expect(navigate).toHaveBeenCalledWith(
    expect.stringMatching(/\.md$/),
    expect.anything()
  );
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

  await openSearch();
  await userEvent.keyboard('http');
  await userEvent.keyboard('{ArrowDown}');
  await page.getByRole('button', { name: 'Dismiss HTTP API' }).click();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(navigate).toHaveBeenCalledTimes(1);
});

it('records pages opened from the preview in recent pages and selection events', async () => {
  const onEvent = vi.fn();
  await render(
    <Docspot
      search={() => results}
      onEvent={onEvent}
      navigate={() => {}}
      slots={{ preview: () => null }}
    />
  );
  await openSearch();
  await userEvent.keyboard('product');
  await page.getByRole('link', { name: 'Open page' }).click();
  expect(onEvent).toHaveBeenCalledWith({
    type: 'search.select',
    query: 'product',
    position: 0,
    result: results[0],
  });
  await openSearch();
  await expect
    .element(
      page
        .getByRole('region', { name: 'Recent' })
        .getByRole('option', { name: /Example/ })
    )
    .toBeVisible();
});

it('overrides messages partially', async () => {
  await render(
    <Docspot
      search={() => []}
      messages={{
        trigger: { search: 'Find in docs' },
        search: {
          emptyTitle: 'Look something up',
          placeholder: 'Find a page…',
          placeholderWithAsk: 'Find a page or ask…',
        },
      }}
    />
  );
  await openSearch('Find in docs');
  await expect.element(page.getByText('Look something up')).toBeVisible();
  await expect
    .element(searchInput())
    .toHaveAttribute('placeholder', 'Find a page…');
  await expect
    .element(page.getByRole('button', { name: 'Close' }))
    .toBeVisible();
});

it('opens results on other sites in a new tab', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const navigate = vi.fn();
  await render(
    <Docspot
      search={({ query }) => [
        {
          url: `https://chat.example/?q=${encodeURIComponent(query)}`,
          title: 'Ask Example',
          group: 'Open in chat',
        },
      ]}
      navigate={navigate}
      history
    />
  );
  await openSearch();
  await userEvent.keyboard('zoom');
  const option = page.getByRole('option', { name: /Ask Example/ });
  await expect.element(option).toHaveAttribute('target', '_blank');
  await userEvent.keyboard('{Enter}');
  expect(open).toHaveBeenCalledWith(
    'https://chat.example/?q=zoom',
    '_blank',
    'noopener,noreferrer'
  );
  expect(navigate).not.toHaveBeenCalled();
  await expect.element(searchDialog()).toBeVisible();
  // Another site's page is not one of this site's recent pages.
  expect(localStorage.getItem('docspot:recent-pages')).toBeNull();
});

it('shows a handoff with the title, description, and icon it is given', async () => {
  await render(
    <Docspot
      search={() => results}
      handoffs={[
        claudeHandoff({
          title: 'Discuss in Claude',
          description: 'Opens with your plan’s limits.',
          icon: <svg data-testid="own-logo" />,
        }),
      ]}
      slots={{ preview: () => null }}
    />
  );
  await openSearch();
  await userEvent.keyboard('product');
  const option = page.getByRole('option', { name: /Discuss in Claude/ });
  await expect.element(option.getByTestId('own-logo')).toBeInTheDocument();
  await userEvent.keyboard('{ArrowUp}');
  await expect
    .element(page.getByText('Opens with your plan’s limits.'))
    .toBeVisible();
});

it('hands the query to other sites after the results, without recording it', async () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const onEvent = vi.fn();
  await render(
    <Docspot
      search={() => results}
      handoffs={[
        chatGptHandoff({
          prompt: ({ query, results }) => `${query}\n\nRead ${results[0]!.url}`,
        }),
        claudeHandoff(),
      ]}
      history
      onEvent={onEvent}
    />
  );
  await openSearch();
  await userEvent.keyboard('product');
  const chatGpt = page.getByRole('option', { name: /Ask ChatGPT/ });
  await expect
    .element(chatGpt)
    .toHaveAttribute(
      'href',
      `https://chatgpt.com/?q=${encodeURIComponent(`product\n\nRead ${results[0]!.url}`).replaceAll('%20', '+')}`
    );
  await expect
    .element(page.getByRole('option', { name: /Ask Claude/ }))
    .toHaveAttribute('href', 'https://claude.ai/new?q=product');
  const options = page.getByRole('option').all();
  expect(options.at(-1)!.element()).toHaveAccessibleName(/Ask Claude/);

  await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}');
  expect(open).toHaveBeenCalledWith(
    chatGpt.element().getAttribute('href'),
    '_blank',
    'noopener,noreferrer'
  );
  expect(onEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'search.select',
      item: expect.objectContaining({ id: 'chatgpt' }),
    })
  );
  await userEvent.keyboard('{Escape}');
  await expect.element(searchInput()).toHaveValue('');
  await expect
    .element(page.getByRole('region', { name: 'Recent' }))
    .not.toBeInTheDocument();
});

it('previews what a handoff sends', async () => {
  await render(
    <Docspot
      search={() => []}
      handoffs={[claudeHandoff()]}
      slots={{ preview: () => <p>Page preview</p> }}
    />
  );
  await openSearch();
  await userEvent.keyboard('product');
  await page.getByRole('option', { name: /Ask Claude/ }).hover();
  const preview = page.getByRole('region', { name: 'Result preview' });
  await expect.element(preview.getByText('“product”')).toBeVisible();
  await expect
    .element(preview.getByText('Opens a new tab with your question.'))
    .toBeVisible();
  await expect
    .element(preview.getByRole('link', { name: 'Open in new tab' }))
    .toHaveAttribute('href', 'https://claude.ai/new?q=product');
});

it('warms search when a reader shows intent to search', async () => {
  const preload = vi.fn();
  const search = createSearch(() => results, { preload });
  await render(<Docspot search={search} />);
  await idlePreload(preload);
  await page.getByRole('button', { name: 'Search docs' }).hover();
  expect(preload).toHaveBeenCalledTimes(1);
  // The shortcut's modifier comes first, then opening runs it again.
  await userEvent.keyboard(`{${modifier}>}`);
  expect(preload).toHaveBeenCalledTimes(2);
  await userEvent.keyboard(`k{/${modifier}}`);
  await expect.element(searchInput()).toHaveFocus();
  expect(preload).toHaveBeenCalledTimes(3);
});

it('warms search once the page has loaded and the browser is idle', async () => {
  const preload = vi.fn();
  await render(<Docspot search={createSearch(() => results, { preload })} />);
  // Well before a fixed delay would have run it.
  await vi.waitFor(() => expect(preload).toHaveBeenCalled(), {
    timeout: 1_000,
  });
});

it('warms search only when asked to, without preload', async () => {
  const preload = vi.fn();
  const search = createSearch(() => results, { preload });
  function CustomTrigger() {
    const { preloadSearch, openSearch } = useDocspot();
    return (
      <button
        type="button"
        onPointerEnter={preloadSearch}
        onClick={() => openSearch()}
      >
        Find
      </button>
    );
  }
  await render(
    <Docspot.Root search={search} preload={false}>
      <Docspot.SearchTrigger />
      <CustomTrigger />
      <Docspot.SearchDialog />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Search docs' }).hover();
  await userEvent.keyboard(`{${modifier}}`);
  expect(preload).not.toHaveBeenCalled();

  await page.getByRole('button', { name: 'Find' }).hover();
  expect(preload).toHaveBeenCalledTimes(1);
});

it('searches for the query search opens with once, while the dialog loads', async () => {
  const search = vi.fn(() => results);
  history.replaceState(null, '', '/?q=http');
  await render(<Docspot search={search} syncUrl />);
  await expect.element(searchInput()).toHaveValue('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  expect(search).toHaveBeenCalledTimes(1);
  expect(search).toHaveBeenCalledWith(
    expect.objectContaining({ query: 'http' })
  );
});

it('keeps trigger behavior when consumers pass a ref and handlers', async () => {
  const preload = vi.fn();
  const search = createSearch(() => results, { preload });
  const ref = { current: null as HTMLButtonElement | null };
  const onFocus = vi.fn();
  const onPointerEnter = vi.fn();
  await render(
    <Docspot.Root search={search}>
      <Docspot.SearchTrigger
        ref={ref}
        onFocus={onFocus}
        onPointerEnter={onPointerEnter}
      />
      <Docspot.SearchDialog />
    </Docspot.Root>
  );
  const trigger = page.getByRole('button', { name: 'Search docs' });
  expect(ref.current).toBe(trigger.element());
  await idlePreload(preload);
  await trigger.hover();
  expect(onPointerEnter).toHaveBeenCalledTimes(1);
  expect(preload).toHaveBeenCalledTimes(1);

  // Focus still returns to the trigger, which its own ref also holds.
  await userEvent.keyboard('/');
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(trigger).toHaveFocus();
  expect(onFocus).toHaveBeenCalled();
  expect(preload).toHaveBeenCalledTimes(3);
});

it('applies a base message override when its WithAsk variant is not overridden', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  await render(
    <Docspot
      search={() => []}
      chat={chat}
      messages={{
        trigger: { search: 'Find in docs' },
        search: { placeholder: 'Find a page…' },
      }}
    />
  );
  await openSearch('Find in docs');
  await expect
    .element(searchInput())
    .toHaveAttribute('placeholder', 'Find a page…');
});

it('selects results with the accent a dark theme sets', async () => {
  document.documentElement.dataset.theme = 'dark';
  document.documentElement.style.setProperty(
    '--docspot-accent',
    'rgb(1, 2, 3)'
  );
  try {
    await render(<Docspot search={() => results} />);
    await openSearch();
    await userEvent.keyboard('product');
    const selected = page.getByRole('option', { selected: true });
    await expect
      .element(selected)
      .toHaveStyle({ backgroundColor: 'rgb(1, 2, 3)' });
  } finally {
    document.documentElement.removeAttribute('data-theme');
  }
});

it('renders a trigger as another element or with a function', async () => {
  const onClick = vi.fn();
  function Button({ className, ...props }: ComponentProps<'button'>) {
    return <button {...props} className={`${className} ds-button`} />;
  }
  await render(
    <Docspot.Root search={() => results}>
      <Docspot.SearchTrigger render={<Button onClick={onClick} />} />
      <Docspot.SearchTrigger
        render={(props, state) => (
          <button {...props}>{state.open ? 'Searching' : 'Find'}</button>
        )}
      />
      <Docspot.SearchDialog />
    </Docspot.Root>
  );
  const trigger = page.getByRole('button', { name: 'Search docs' });
  await expect.element(trigger).toHaveClass('docspot-trigger');
  await expect.element(trigger).toHaveClass('ds-button');
  await expect
    .element(trigger)
    .toHaveAttribute('aria-keyshortcuts', 'Meta+K Control+K /');
  await trigger.click();
  expect(onClick).toHaveBeenCalledTimes(1);
  await expect.element(searchInput()).toHaveFocus();
  await expect
    .element(
      page.getByRole('button', { name: 'Searching', includeHidden: true })
    )
    .toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  await expect.element(trigger).toHaveFocus();
  await expect
    .element(page.getByRole('button', { name: 'Find' }))
    .toBeInTheDocument();
});

it('opens with the shortcut on non-Latin and remapped keyboard layouts', async () => {
  await render(<Docspot search={() => results} />);
  const press = (key: string, code: string) =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
  // Ctrl+K on a Russian layout types “л”.
  press('л', 'KeyK');
  await expect.element(searchInput()).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchDialog()).not.toBeInTheDocument();
  // On Dvorak, the key in QWERTY's K position types “t”: not a shortcut.
  press('t', 'KeyK');
  await new Promise(requestAnimationFrame);
  expect(searchDialog().query()).toBeNull();
  // And the key labeled K, in QWERTY's V position, is.
  press('k', 'KeyV');
  await expect.element(searchInput()).toHaveFocus();
});

it('does not repeat a search when saving the selected result', async () => {
  const search = vi.fn(() => results);
  await render(<Docspot search={search} navigate={() => {}} />);
  await openSearch();
  await searchInput().fill('http');
  await page.getByRole('option', { name: /HTTP API/ }).click();
  await expect.element(searchDialog()).not.toBeInTheDocument();
  await openSearch();
  await expect
    .element(page.getByRole('region', { name: 'Recent' }))
    .toBeVisible();
  expect(search).toHaveBeenCalledTimes(1);
});

it('does not let an old navigation close a reopened controlled search', async () => {
  let finish!: () => void;
  const navigation = new Promise<void>(resolve => {
    finish = resolve;
  });
  const props = {
    search: () => results,
    navigate: () => navigation,
    onSearchOpenChange: vi.fn(),
  };
  const screen = await render(<Docspot {...props} searchOpen />);
  await searchInput().fill('http');
  await page.getByRole('option', { name: /HTTP API/ }).click();
  await expect.element(searchDialog()).toHaveAttribute('aria-busy', 'true');
  await screen.rerender(<Docspot {...props} searchOpen={false} />);
  await screen.rerender(<Docspot {...props} searchOpen />);
  await expect.element(searchDialog()).not.toHaveAttribute('aria-busy');
  finish();
  await navigation;
  expect(props.onSearchOpenChange).not.toHaveBeenCalled();
});

it('lists results when a handoff, analytics, or preloading throws', async () => {
  const errors = collectReportedErrors();
  const fail = (message: string) => () => {
    throw new Error(message);
  };
  await render(
    <Docspot
      search={createSearch(() => results, { preload: fail('preload') })}
      handoffs={[fail('handoff'), chatGptHandoff()]}
      onEvent={fail('analytics')}
    />
  );
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /ChatGPT/ }))
    .toBeVisible();
  expect(new Set(errors.map(error => (error as Error).message))).toEqual(
    new Set(['preload', 'handoff', 'analytics'])
  );
});

it('says nothing was copied when the clipboard refuses', async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
  await render(<Docspot search={() => results} />);
  await openSearch();
  await userEvent.keyboard('http');
  await expect
    .element(page.getByRole('option', { name: /HTTP API/ }))
    .toBeVisible();
  await userEvent.keyboard(`{ArrowDown}{${modifier}>}c{/${modifier}}`);
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
  await wait(50);
  // Checked at once: waiting would outlast the message.
  expect(page.getByText(/copied/).query()).toBeNull();
  await expect.element(searchDialog()).toBeVisible();
});

it('leaves keys to an input method composing text', async () => {
  const navigate = vi.fn();
  await render(<Docspot search={() => results} navigate={navigate} />);
  await openSearch();
  await userEvent.fill(searchInput(), '検索');
  await expect.element(page.getByRole('option').first()).toBeVisible();
  // Browsers can't be driven through a real input method here. Safari
  // reports the key that ends a composition with keyCode 229 instead.
  for (const composing of [{ isComposing: true }, { keyCode: 229 }])
    searchInput()
      .element()
      .dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
          ...composing,
        })
      );
  expect(navigate).not.toHaveBeenCalled();
  await userEvent.keyboard('{Enter}');
  expect(navigate).toHaveBeenCalledTimes(1);
});

it('searches once for composed text that Firefox reports twice', async () => {
  const search = vi.fn(() => results);
  const onSearchQueryChange = vi.fn();
  await render(
    <Docspot search={search} onSearchQueryChange={onSearchQueryChange} />
  );
  await openSearch();
  onSearchQueryChange.mockClear();
  const input = searchInput().element() as HTMLInputElement;
  // As the browser changes it, past React's own record of the value.
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value'
  )!.set!;
  setValue.call(input, '検索');
  // Firefox ends the composition first, then reports the change.
  input.dispatchEvent(
    new CompositionEvent('compositionend', { bubbles: true })
  );
  input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  await expect.element(page.getByRole('option').first()).toBeVisible();
  expect(search).toHaveBeenCalledTimes(1);
  expect(onSearchQueryChange.mock.calls).toEqual([['検索']]);
  await userEvent.keyboard('x');
  await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2));
});

it('stays open when Escape closes something a preview opened', async () => {
  await render(
    <Docspot
      search={() => results}
      slots={{
        preview: () => (
          <input
            aria-label="Filter"
            onKeyDown={event => {
              if (event.key === 'Escape') event.preventDefault();
            }}
          />
        ),
      }}
    />
  );
  await openSearch();
  await userEvent.keyboard('product');
  await page.getByLabelText('Filter').click();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchInput()).toHaveValue('product');
  await searchInput().click();
  await userEvent.keyboard('{Escape}');
  await expect.element(searchInput()).toHaveValue('');
});

it.each([{ saveData: true }, { effectiveType: 'slow-2g' }])(
  'loads nothing ahead for a reader with %o',
  async connection => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: connection,
    });
    onTestFinished(() => {
      // Uncovers the browser's own.
      Reflect.deleteProperty(navigator, 'connection');
    });
    const preload = vi.fn();
    // Without a trigger, which the mouse may rest on and so preload search.
    await render(
      <Docspot.Root search={createSearch(() => results, { preload })}>
        <Docspot.SearchDialog />
      </Docspot.Root>
    );
    // Callbacks run in order, so Docspot's would have run by then. Safari
    // has no idle callbacks, so Docspot uses a timer there.
    await new Promise<unknown>(resolve =>
      'requestIdleCallback' in window
        ? requestIdleCallback(resolve)
        : setTimeout(resolve)
    );
    expect(preload).not.toHaveBeenCalled();
    await userEvent.keyboard('/');
    await expect.element(searchInput()).toHaveFocus();
    expect(preload).toHaveBeenCalled();
  }
);

it('closes when the reader clicks outside it', async () => {
  await render(<Docspot search={() => results} />);
  await openSearch();
  await searchDialog().click({ position: { x: 300, y: 20 } });
  await expect.element(searchDialog()).toBeVisible();
  const { left } = searchDialog().element().getBoundingClientRect();
  expect(left).toBeGreaterThan(10);
  await userEvent.click(document.documentElement, {
    position: { x: 5, y: 5 },
    force: true,
  });
  await expect.element(searchDialog()).not.toBeInTheDocument();
});

it('tells screen readers that it searches, and when search is unavailable', async () => {
  let fail!: (error: Error) => void;
  await render(
    <Docspot
      search={() =>
        new Promise((_, reject) => {
          fail = reject;
        })
      }
    />
  );
  await openSearch();
  const status = (name: string) =>
    page.getByRole('status').getByText(name, { exact: true });
  await userEvent.fill(searchInput(), 'sql');
  await expect.element(status('Searching')).toBeInTheDocument();
  fail(new Error('Offline'));
  await expect.element(status('Search unavailable')).toBeInTheDocument();
});

it('hints what Escape and Enter do next', async () => {
  const { chat } = createTestChat();
  await render(<Docspot search={() => results} chat={chat} />);
  await openSearch('Search or ask docs');
  // The dialog's description, for screen readers, ends its sentences.
  const hint = (text: string) =>
    searchDialog().getByText(new RegExp(`${text}$`));
  await expect.element(hint('to close')).toBeVisible();
  await userEvent.keyboard('product');
  await expect.element(hint('to clear')).toBeVisible();
  await expect.element(hint('to open')).toBeVisible();
  // Up from the first result wraps to Ask AI, the last option.
  await userEvent.keyboard('{ArrowUp}');
  await expect
    .element(page.getByRole('option', { name: /Ask AI/ }))
    .toHaveAttribute('aria-selected', 'true');
  await expect.element(hint('to open')).not.toBeInTheDocument();
});
