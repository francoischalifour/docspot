import { expect, it, onTestFinished, vi } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import {
  Docspot,
  type DocspotLoadPage,
  type DocspotIconProps,
  type DocspotPage,
  type DocspotTooltipProps,
  importDocspotHistory,
  useDocspot,
} from '@/index';
import { type DocspotToolProps, createChat } from '@/chat';
import type { DocspotUrlAdapter } from '@/types';
import { collectReportedErrors, wait } from '@test/fixtures';
import { createTestChat } from '@test/testing';

const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control';
const panel = () => page.getByRole('complementary', { name: 'Ask AI' });
const composer = () => panel().getByRole('textbox');
const answers = () => panel().getByRole('article', { name: 'Docs answer' });

const guide: DocspotPage = {
  url: '/docs/guides/zoom',
  title: 'Zoom guide',
  suggestions: ['How do I zoom an image?'],
};

async function openChat() {
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await expect.element(composer()).toHaveFocus();
}

it('loads chat only on opening when automatic preload is disabled', async () => {
  const { transport } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  let loads = 0;
  const chat = createChat({
    transport: async () => {
      loads += 1;
      return transport;
    },
  });
  await render(
    <Docspot.Root chat={chat} preload={false}>
      <Docspot.ChatLauncher />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  const launcher = page.getByRole('button', { name: 'Ask AI' });
  await launcher.hover();
  await userEvent.keyboard('{Tab}');
  await expect.element(launcher).toHaveFocus();
  expect(loads).toBe(0);
  await launcher.click();
  await expect.element(composer()).toHaveFocus();
  expect(loads).toBe(1);
});

it('floats a launcher while chat is hidden, and returns focus to it', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  let allow = false;
  await render(
    <Docspot.Root chat={chat}>
      <Docspot.ChatLauncher
        className="site-launcher"
        onClick={event => {
          if (!allow) event.preventDefault();
        }}
      />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  const launcher = page.getByRole('button', { name: 'Ask AI', exact: true });
  await expect.element(launcher).toHaveClass('docspot-launcher site-launcher');
  // The site's handler runs first and can keep chat closed.
  await launcher.click();
  await expect.element(panel()).not.toBeInTheDocument();
  allow = true;
  await launcher.click();
  await expect.element(composer()).toHaveFocus();
  await expect.element(launcher).not.toBeInTheDocument();
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  await expect.element(launcher).toHaveFocus();
});

it('renders the launcher as another element, as triggers do', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  await render(
    <Docspot.Root chat={chat}>
      <Docspot.ChatLauncher
        render={(props, { open }) => (
          <button {...props} data-open={open}>
            Help
          </button>
        )}
      />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  const launcher = page.getByRole('button', { name: 'Help' });
  await expect.element(launcher).toHaveClass('docspot-launcher');
  await expect.element(launcher).toHaveAttribute('aria-expanded', 'false');
  await expect.element(launcher).toHaveAttribute('data-open', 'false');
  await launcher.click();
  await expect.element(composer()).toHaveFocus();
  // It stays mounted while hidden, so focus returns to it.
  await expect.element(launcher).not.toBeInTheDocument();
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  await expect.element(launcher).toHaveFocus();
});

it('works without search: prompts, page context, streaming Markdown, and sources', async () => {
  // The test streams the first answer; the second is scripted.
  const { chat, requests, nextRequest } = createTestChat({
    answer: ({ index }) => (index === 0 ? undefined : 'Without the page.'),
  });
  const loadPage = vi.fn<DocspotLoadPage>(async () => ({
    content: '# Zoom guide\nUse zoom().',
  }));
  await render(
    <Docspot
      chat={chat}
      context={{ page: guide, suggestions: ['Default question'], loadPage }}
    />
  );
  // Chat-only exposes chat controls and shortcuts, not search.
  await expect
    .element(page.getByRole('button', { name: /Search/ }))
    .not.toBeInTheDocument();
  await userEvent.keyboard(`{${modifier}>}k{/${modifier}}`);
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

  await openChat();
  await expect
    .element(panel().getByRole('heading', { name: 'Ask AI about these docs' }))
    .toBeVisible();
  await expect.element(panel().getByText('Page context:')).toBeInTheDocument();
  await panel()
    .getByRole('button', { name: 'How do I zoom an image?' })
    .click();
  // The suggestions leave once asked; typing goes on in the composer.
  await expect.element(composer()).toHaveFocus();

  // Bold text renders while it is still streaming.
  const reply = await nextRequest();
  reply.text('Call **zoom');
  await expect
    .element(answers().getByText('zoom', { exact: true }))
    .toHaveProperty('tagName', 'STRONG');
  reply.text('()** on the image.');
  reply.source({ url: '/docs/guides/zoom', title: 'Zoom guide' });
  reply.end();
  await expect.element(answers().getByText(/on the image/)).toBeVisible();
  await expect
    .element(answers().getByRole('link', { name: 'Zoom guide' }))
    .toHaveAttribute('href', '/docs/guides/zoom');
  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }))
    .toBeInTheDocument();
  expect(panel().element().querySelector('time')).not.toBeNull();

  expect(loadPage).toHaveBeenCalledTimes(1);
  // Backends receive the page's absolute URL.
  expect(requests[0]?.page).toEqual({
    url: `${location.origin}/docs/guides/zoom`,
    title: 'Zoom guide',
    content: '# Zoom guide\nUse zoom().',
  });

  // Removing the page sends the next question without it.
  await panel().getByRole('button', { name: 'Remove page context' }).click();
  await userEvent.fill(composer(), 'And without the page?');
  await userEvent.keyboard('{Enter}');
  await expect.element(answers()).toHaveLength(2);
  expect(requests[1]?.page).toBeUndefined();
});

it('keeps completing inline Markdown after a streamed code block closes', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Show an example{Enter}');
  const reply = await nextRequest();
  reply.text('```ts\nconst value = 1;\n```\n\nThis is **bold');
  await expect
    .element(answers().getByText('bold', { exact: true }))
    .toHaveProperty('tagName', 'STRONG');
  reply.text(' text**.');
  reply.end();
  await expect
    .element(answers().getByText('bold text', { exact: true }))
    .toHaveProperty('tagName', 'STRONG');
});

it('shows tool progress, stops, and retries the latest answer in place', async () => {
  const { chat, requests, nextRequest } = createTestChat({
    answer: ({ index }) => (index === 0 ? undefined : `Answer ${index}.`),
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('What is the margin?{Enter}');
  // The search runs until the reader stops it.
  (await nextRequest()).tool('searchDocs', { query: 'zoom margin' });
  await expect
    .element(
      panel().getByRole('status').getByText('Searching for “zoom margin”')
    )
    .toBeVisible();
  await panel().getByRole('button', { name: 'Stop response' }).click();
  await expect
    .element(panel().getByRole('button', { name: 'Send question' }))
    .toBeVisible();
  expect(requests[0]?.signal?.aborted).toBe(true);

  await userEvent.fill(composer(), 'Try once more');
  await userEvent.keyboard('{Enter}');
  await expect.element(answers().getByText('Answer 1.')).toBeVisible();
  await panel().getByRole('button', { name: 'Retry answer' }).click();
  await expect.element(answers().getByText('Answer 2.')).toBeVisible();
  await expect
    .element(answers().getByText('Answer 1.'))
    .not.toBeInTheDocument();
  expect(requests[2]?.question).toBe('Try once more');
});

it('recovers from a failed answer', async () => {
  const { chat } = createTestChat({
    answer: ({ index }) =>
      index === 0 ? { status: 500 } : { text: 'Recovered.' },
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Hello?{Enter}');
  const alert = panel().getByRole('alert');
  await expect
    .element(alert)
    .toHaveTextContent('Couldn’t get an answer.Try again');
  await expect
    .element(panel().getByRole('status').getByText('Answer failed'))
    .toBeInTheDocument();
  await expect
    .element(panel().getByText('Answer ready'))
    .not.toBeInTheDocument();
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect.element(answers().getByText('Recovered.')).toBeVisible();
});

it('replaces an in-flight answer when a new question arrives', async () => {
  const { chat, requests, nextRequest } = createTestChat({
    // The first answer never finishes.
    answer: ({ question }) =>
      question === 'First' ? undefined : 'Second answer.',
  });
  function AskButton() {
    const docspot = useDocspot();
    return (
      <button type="button" onClick={() => docspot.submitQuestion('Second')}>
        Ask second
      </button>
    );
  }
  await render(
    <Docspot.Root chat={chat}>
      <Docspot.ChatTrigger />
      <AskButton />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('First{Enter}');
  (await nextRequest()).text('Slow');
  await expect.element(answers().getByText('Slow')).toBeVisible();
  await page.getByRole('button', { name: 'Ask second' }).click();
  await expect.element(answers().getByText('Second answer.')).toBeVisible();
  expect(requests[0]?.signal?.aborted).toBe(true);
  expect(requests[1]?.question).toBe('Second');
});

it('asks only the newest of the questions that arrive during an answer', async () => {
  const { chat, requests, nextRequest } = createTestChat({
    answer: ({ question }) =>
      question === 'First' ? undefined : `About ${question}.`,
  });
  function AskTwoButton() {
    const docspot = useDocspot();
    return (
      <button
        type="button"
        onClick={() => {
          docspot.submitQuestion('Second');
          docspot.submitQuestion('Third');
        }}
      >
        Ask two
      </button>
    );
  }
  await render(
    <Docspot chat={chat}>
      <AskTwoButton />
    </Docspot>
  );
  await openChat();
  await userEvent.keyboard('First{Enter}');
  (await nextRequest()).text('Slow');
  await expect.element(answers().getByText('Slow')).toBeVisible();
  await page.getByRole('button', { name: 'Ask two' }).click();
  await expect.element(answers().getByText('About Third.')).toBeVisible();
  expect(requests.map(({ question }) => question)).toEqual(['First', 'Third']);
});

it('replaces the earlier question when submissions happen in one event', async () => {
  const { chat, requests } = createTestChat({
    // The first answer never finishes; nothing drives it.
    answer: ({ question }) =>
      question === 'First' ? undefined : 'Second answer.',
  });
  function AskBothButton() {
    const docspot = useDocspot();
    return (
      <button
        type="button"
        onClick={() => {
          docspot.submitQuestion('First');
          docspot.submitQuestion('Second');
        }}
      >
        Ask both
      </button>
    );
  }
  await render(
    <Docspot.Root chat={chat}>
      <Docspot.ChatTrigger />
      <AskBothButton />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await page.getByRole('button', { name: 'Ask both' }).click();
  await expect.element(answers().getByText('Second answer.')).toBeVisible();
  expect(requests.at(-1)?.question).toBe('Second');
  expect(requests[0]?.signal?.aborted).toBe(true);
});

it('restores the open panel, its conversation, and the draft after a reload', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  const screen = await render(<Docspot chat={chat} history />);
  await openChat();
  await userEvent.keyboard('First question{Enter}');
  await expect
    .element(answers().getByText('About First question.'))
    .toBeVisible();
  await userEvent.fill(composer(), 'Unsent draft');
  await screen.unmount();

  await render(<Docspot chat={chat} history />);
  await expect
    .element(panel().getByText('About First question.'))
    .toBeVisible();
  await expect.element(composer()).toHaveValue('Unsent draft');
});

it('starts closed on a phone after a reload', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  const screen = await render(<Docspot chat={chat} history />);
  await openChat();
  await page.viewport(390, 800);
  await screen.unmount();
  await render(<Docspot chat={chat} history />);
  await wait(200);
  await expect.element(panel()).not.toBeInTheDocument();
  await page.viewport(1440, 900);
});

it('switches, deletes, and clears conversations', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  await render(<Docspot chat={chat} history />);
  await openChat();
  for (const question of ['Alpha', 'Beta']) {
    await userEvent.fill(composer(), question);
    await userEvent.keyboard('{Enter}');
    await expect
      .element(answers().getByText(`About ${question}.`))
      .toBeVisible();
    await panel().getByRole('button', { name: 'New chat' }).click();
  }
  await panel().getByRole('button', { name: 'Switch chat, New chat' }).click();
  const menu = page.getByRole('menu');
  await menu.getByRole('menuitem', { name: 'Alpha', exact: true }).click();
  await expect.element(answers().getByText('About Alpha.')).toBeVisible();

  await panel().getByRole('button', { name: 'Switch chat, Alpha' }).click();
  await menu.getByRole('menuitem', { name: 'Delete chat, Beta' }).click();
  await expect
    .element(menu.getByRole('menuitem', { name: 'Beta', exact: true }))
    .not.toBeInTheDocument();
  // Focus moves on to the next row, so the keyboard keeps working.
  await expect
    .element(menu.getByRole('menuitem', { name: 'Alpha', exact: true }))
    .toHaveFocus();
  await userEvent.keyboard('{End}');
  await expect
    .element(menu.getByRole('menuitem', { name: 'Clear history…' }))
    .toHaveFocus();
  await menu.getByRole('menuitem', { name: 'Clear history…' }).click();
  await menu.getByRole('menuitem', { name: 'Confirm clear history' }).click();
  await expect
    .element(panel().getByRole('heading', { name: 'Ask AI about these docs' }))
    .toBeVisible();
  await expect.element(composer()).toHaveFocus();
  await panel().getByRole('button', { name: 'Switch chat, New chat' }).click();
  await expect.element(menu.getByText('No recent chats')).toBeVisible();
});

it('opens from question links and removes them from the URL', async () => {
  history.replaceState(
    null,
    '',
    '/docs?tab=react&prompt=How%20to%20zoom%3F&askPage=%2Fdocs%2Fguides%2Fzoom'
  );
  const { chat, requests } = createTestChat({
    answer: () => ({ text: 'Like this.' }),
  });
  await render(
    <Docspot
      chat={chat}
      syncUrl
      context={{ resolvePage: url => (url === guide.url ? guide : undefined) }}
    />
  );
  await expect.element(answers().getByText('Like this.')).toBeVisible();
  expect(location.search).toBe('?tab=react');
  expect(requests[0]?.question).toBe('How to zoom?');
  expect(requests[0]?.page).toMatchObject({
    url: `${location.origin}/docs/guides/zoom`,
    title: 'Zoom guide',
  });
  await expect.element(panel().getByText('Zoom guide')).toBeVisible();

  history.pushState(null, '', '/docs?draft=Edit%20me');
  dispatchEvent(new PopStateEvent('popstate'));
  await expect.element(composer()).toHaveValue('Edit me');
  expect(location.search).toBe('');
  expect(requests).toHaveLength(1);
});

it('opens the same question link again after router navigation', async () => {
  let search = '?prompt=Ask%20again';
  let notifyLocationChange: (() => void) | undefined;
  const adapter: DocspotUrlAdapter = {
    read: () => search,
    write(next) {
      search = next ? `?${next}` : '';
    },
    subscribe(listener) {
      notifyLocationChange = listener;
      return () => {
        notifyLocationChange = undefined;
      };
    },
  };
  const { chat, requests } = createTestChat({
    answer: () => ({ text: 'Again.' }),
  });
  await render(<Docspot chat={chat} syncUrl={adapter} />);
  await expect.element(answers().getByText('Again.')).toBeVisible();
  expect(search).toBe('');

  search = '?prompt=Ask%20again';
  notifyLocationChange?.();
  await expect.poll(() => requests).toHaveLength(2);
});

it('closes with Escape and the shortcut, returning focus', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Hi.' }) });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('{Escape}');
  await expect.element(panel()).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Ask AI' }).first())
    .toHaveFocus();
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  await expect.element(composer()).toHaveFocus();
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  await expect.element(panel()).not.toBeInTheDocument();
});

it('anchors a streamed answer at its start instead of following its end', async () => {
  const { chat, nextRequest } = createTestChat({ holdFirstStep: true });
  await render(<Docspot search={() => []} chat={chat} />);
  await page.getByRole('button', { name: 'Search or ask docs' }).click();
  await userEvent.keyboard('How do I query my data?{Tab}');
  // The agent narrates, searches, then answers.
  const reply = await nextRequest();
  reply.text('One moment please.');
  reply.tool('searchDocs', { query: 'query data' }).output({ hits: 3 });
  reply.text('Start reading here.\n\n');
  const answer = answers().first();
  await expect.element(answer).toHaveTextContent('Start reading here.');
  const viewport = panel()
    .element()
    .querySelector<HTMLElement>('.docspot-scroller-viewport')!;
  const expectAnswerStart = () => {
    const top = answer.element().getBoundingClientRect().top;
    const bounds = viewport.getBoundingClientRect();
    expect(top).toBeGreaterThanOrEqual(bounds.top);
    expect(top).toBeLessThan(bounds.top + 48);
  };
  await vi.waitFor(expectAnswerStart);
  // The answer grows past the viewport while it streams.
  for (let batch = 1; batch <= 4; batch++) {
    for (let line = 0; line < 10; line++)
      reply.text(`Detail ${batch}.${line} about querying your data.\n\n`);
    await expect.element(answer).toHaveTextContent(`Detail ${batch}.9`);
    expectAnswerStart();
  }
  expect(answer.element().getBoundingClientRect().height).toBeGreaterThan(
    viewport.clientHeight
  );
  // The rest of a long answer is below, so jumping to it is offered.
  await expect
    .element(panel().getByRole('button', { name: 'Jump to latest answer' }))
    .toBeInTheDocument();
});

it('starts a fresh session when the chat transport changes', async () => {
  const first = createTestChat({ answer: () => ({ text: 'First answer.' }) });
  const second = createTestChat({ answer: () => ({ text: 'Second answer.' }) });
  const screen = await render(<Docspot chat={first.chat} />);
  await openChat();
  await userEvent.keyboard('First question{Enter}');
  await expect.element(answers().getByText('First answer.')).toBeVisible();

  await screen.rerender(<Docspot chat={second.chat} />);
  await expect.element(panel()).not.toBeInTheDocument();
  await openChat();
  await userEvent.keyboard('Second question{Enter}');
  await expect.element(answers().getByText('Second answer.')).toBeVisible();
});

it('retries startup once and keeps a linked question for a manual retry', async () => {
  const errors = collectReportedErrors();
  const { transport, requests } = createTestChat({
    answer: () => ({
      text: 'Recovered.',
    }),
  });
  const load = vi
    .fn(async () => transport)
    .mockRejectedValueOnce(new Error('Offline'))
    .mockRejectedValueOnce(new Error('Offline'));
  history.replaceState(null, '', '?prompt=Pending&lang=en');
  await render(<Docspot chat={createChat({ transport: load })} syncUrl />);
  await expect.element(panel().getByText('Opening chat')).toBeVisible();
  await expect.element(panel().getByText('Couldn’t open chat.')).toBeVisible();
  // The reader sees a retry; the site's monitoring, the cause.
  expect(errors).toEqual([new Error('Offline')]);
  expect(load).toHaveBeenCalledTimes(2);
  expect(requests).toHaveLength(0);
  await panel().getByRole('button', { name: 'Try again' }).click();
  await expect.element(answers().getByText('Recovered.')).toBeVisible();
  expect(requests.map(request => request.question)).toEqual(['Pending']);
  expect(location.search).toBe('?lang=en');
});

it('opens after a transient startup failure without asking the reader to retry', async () => {
  const { transport, requests } = createTestChat({
    answer: () => ({
      text: 'Recovered.',
    }),
  });
  const load = vi
    .fn(async () => transport)
    .mockRejectedValueOnce(new Error('Offline'));
  history.replaceState(null, '', '?prompt=Pending');
  await render(<Docspot chat={createChat({ transport: load })} syncUrl />);
  await expect.element(answers().getByText('Recovered.')).toBeVisible();
  expect(load).toHaveBeenCalledTimes(2);
  expect(requests.map(request => request.question)).toEqual(['Pending']);
});

it('drops a pending linked question when chat closes during startup', async () => {
  const { transport, requests } = createTestChat({
    answer: () => ({
      text: 'Unexpected.',
    }),
  });
  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  history.replaceState(null, '', '?prompt=Cancelled&lang=en');
  await render(
    <Docspot
      chat={createChat({
        transport: async () => {
          await ready;
          return transport;
        },
      })}
      syncUrl
    />
  );
  await expect.element(panel().getByText('Opening chat')).toBeVisible();
  await panel().getByRole('button', { name: 'Hide Ask AI' }).click();
  release();
  expect(location.search).toBe('?lang=en');
  await openChat();
  await expect
    .element(panel().getByText('Ask AI about these docs'))
    .toBeVisible();
  expect(requests).toHaveLength(0);
});

it('opens sources on this site in place and others in a new tab', async () => {
  const { chat } = createTestChat({
    answer: () => ({
      text: 'See the guide.',
      sources: [
        { url: '/docs/guides/zoom', title: 'Zoom guide' },
        { url: 'https://example.org/zoom', title: 'Elsewhere' },
      ],
    }),
  });
  const navigate = vi.fn();
  await render(<Docspot chat={chat} navigate={navigate} />);
  await openChat();
  await userEvent.keyboard('Where is zoom?{Enter}');
  const internal = answers().getByRole('link', { name: 'Zoom guide' });
  await expect.element(internal).not.toHaveAttribute('target');
  const external = answers().getByRole('link', { name: 'Elsewhere' });
  await expect.element(external).toHaveAttribute('target', '_blank');
  // Other sites can't reach the page or learn which one it was.
  await expect.element(external).toHaveAttribute('rel', 'noopener noreferrer');
  await internal.click();
  expect(navigate).toHaveBeenCalledWith(
    '/docs/guides/zoom',
    expect.objectContaining({ event: expect.anything() })
  );
});

it.each([390, 1440])(
  'keeps chat usable when a source fails at %i px',
  async width => {
    await page.viewport(width, 900);
    try {
      const { chat } = createTestChat({
        answer: () => ({
          text: 'See the guide.',
          sources: [{ url: '/docs/guide', title: 'Guide' }],
        }),
      });
      await render(
        <Docspot
          chat={chat}
          navigate={async () => {
            throw new Error('Navigation failed');
          }}
        />
      );
      await openChat();
      await userEvent.keyboard('Where is the guide?{Enter}');
      await answers().getByRole('link', { name: 'Guide', exact: true }).click();
      await expect.element(panel()).toBeVisible();
      await composer().click();
      await userEvent.keyboard('Another question');
      await expect.element(composer()).toHaveValue('Another question');
    } finally {
      await page.viewport(1440, 900);
    }
  }
);

it('keeps the draft when starting a new chat', async () => {
  const { chat } = createTestChat({
    answer: ({ question }) => ({
      text: `About ${question}.`,
    }),
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Alpha{Enter}');
  await expect.element(answers().getByText('About Alpha.')).toBeVisible();
  await userEvent.keyboard('Meant for a new chat');
  await panel().getByRole('button', { name: 'New chat' }).click();
  await expect.element(answers()).not.toBeInTheDocument();
  await expect.element(composer()).toHaveValue('Meant for a new chat');
});

it('keeps a later answer in place after jumping to the latest one', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('First{Enter}');
  const first = await nextRequest();
  first.text('Start.\n\n');
  for (let k = 0; k < 6; k++) first.text(`Paragraph ${k}.\n\n`);
  await expect.element(answers().first()).toHaveTextContent('Paragraph 5');
  await commands.wheel('log', 'Chat', -150);
  for (let k = 6; k < 50; k++) first.text(`Paragraph ${k}.\n\n`);
  first.text('The very end.');
  first.end();
  await expect.element(answers().first()).toHaveTextContent('The very end.');
  await panel().getByRole('button', { name: 'Jump to latest answer' }).click();

  await composer().click();
  await userEvent.keyboard('Second{Enter}');
  const reply = await nextRequest();
  reply.text('Short second');
  const second = answers().nth(1);
  await expect.element(second).toHaveTextContent('Short second');
  const top = () => Math.round(second.element().getBoundingClientRect().top);
  const during = top();
  reply.text(' answer.');
  reply.end();
  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }).nth(1))
    .toBeInTheDocument();
  await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  // Finishing doesn't move the answer from where reading started.
  expect(top()).toBe(during);
});

it('covers the page on a phone until the page a source opens shows', async () => {
  await page.viewport(390, 800);
  try {
    const { chat } = createTestChat({
      answer: () => ({
        text: 'See the guide.',
        sources: [{ url: '/docs/guides/zoom', title: 'Zoom guide' }],
      }),
    });
    const navigations: Array<() => void> = [];
    const navigate = () =>
      new Promise<void>(resolve => navigations.push(resolve));
    await render(<Docspot chat={chat} navigate={navigate} />);
    await openChat();
    await userEvent.keyboard('Where is zoom?{Enter}');
    await answers().getByRole('link', { name: 'Zoom guide' }).click();
    // The full-screen panel stays over the page being left.
    await expect.element(panel()).toBeVisible();
    navigations[0]?.();
    await expect.element(panel()).not.toBeInTheDocument();
  } finally {
    await page.viewport(1440, 900);
  }
});

it('says when an answer was stopped, and offers to retry it', async () => {
  // The first two answers never finish; the reader stops them.
  const { chat, requests, nextRequest } = createTestChat({
    answer: ({ index }) => (index < 2 ? undefined : 'Full answer.'),
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  const log = () => panel().getByRole('log');
  const announcement = () =>
    panel()
      .getByRole('status')
      .filter({ hasText: /^Answer / });

  // Stopped before any text: the question waits with a way to retry it.
  await userEvent.keyboard('What is the margin?{Enter}');
  (await nextRequest()).tool('searchDocs', { query: 'zoom margin' });
  await expect
    .element(panel().getByText('Searching for “zoom margin”'))
    .toBeVisible();
  await panel().getByRole('button', { name: 'Stop response' }).click();
  await expect
    .element(log().getByText('Stopped', { exact: true }))
    .toBeVisible();
  await expect.element(announcement()).toHaveTextContent('Answer stopped');
  await log().getByRole('button', { name: 'Try again' }).click();

  // Stopped part-way: the answer says so rather than looking complete.
  (await nextRequest()).text('Partial answer');
  await expect.element(answers().getByText('Partial answer')).toBeVisible();
  await panel().getByRole('button', { name: 'Stop response' }).click();
  await expect
    .element(answers().getByText('Stopped', { exact: true }))
    .toBeVisible();
  await expect.element(announcement()).toHaveTextContent('Answer stopped');
  await panel().getByRole('button', { name: 'Retry answer' }).click();
  await expect.element(answers().getByText('Full answer.')).toBeVisible();
  await expect
    .element(answers().getByText('Stopped', { exact: true }))
    .not.toBeInTheDocument();
  await expect.element(announcement()).toHaveTextContent('Answer ready');
  expect(requests[2]?.question).toBe('What is the margin?');
});

it('offers to jump only when more of the answer is below', async () => {
  const { chat } = createTestChat({
    answer: () => ({ text: ['A short answer.', ' It fits.'] }),
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Is it short?{Enter}');
  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }))
    .toBeInTheDocument();
  // The space kept below a short answer for reading is not more to read.
  await expect
    .element(panel().getByRole('button', { name: 'Jump to latest answer' }))
    .not.toBeInTheDocument();
});

declare module 'vitest/browser' {
  interface BrowserCommands {
    wheel: (role: 'log', name: string, deltaY: number) => Promise<void>;
  }
}

it('stays where the reader scrolled while an answer streams, until they jump back', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Tell me everything{Enter}');
  const reply = await nextRequest();
  const paragraphs = (from: number, to: number) => {
    for (let index = from; index <= to; index++)
      reply.text(`Paragraph ${index} about querying data.\n\n`);
  };
  reply.text('Start reading here.\n\n');
  paragraphs(0, 5);
  const answer = answers().first();
  await expect.element(answer).toHaveTextContent('Paragraph 5');

  // Scrolling up while it streams leaves the reader there.
  await commands.wheel('log', 'Chat', -150);
  await vi.waitFor(() =>
    expect(answer.element().getBoundingClientRect().top).toBeGreaterThan(
      panel().element().getBoundingClientRect().top + 120
    )
  );
  // The wheel can scroll over several frames.
  let top: number;
  await vi.waitFor(async () => {
    top = answer.element().getBoundingClientRect().top;
    await wait(50);
    expect(answer.element().getBoundingClientRect().top).toBe(top);
  });
  paragraphs(6, 30);
  await expect.element(answer).toHaveTextContent('Paragraph 30');
  expect(
    Math.abs(answer.element().getBoundingClientRect().top - top!)
  ).toBeLessThan(2);

  paragraphs(31, 59);
  reply.text('The very end.');
  reply.end();
  await expect.element(answer).toHaveTextContent('The very end.');
  await panel().getByRole('button', { name: 'Jump to latest answer' }).click();
  await expect.element(answer.getByText('The very end.')).toBeInViewport();
});

it('renders tool calls with their renderers, and continues once the reader answers one', async () => {
  type Option = { name: string; defaultValue: string };
  const { chat, requests, nextRequest } = createTestChat({
    answer: ({ index }) =>
      index === 0
        ? undefined
        : index === 1
          ? // Waits for the reader's answer.
            { tools: [{ name: 'confirmReset', input: { option: 'port' } }] }
          : 'Reset to 3000.',
    tools: {
      showOption: ({
        state,
        output,
      }: DocspotToolProps<{ name: string }, Option>) =>
        state === 'output-available' && output ? (
          <p>{`${output.name} defaults to ${output.defaultValue}`}</p>
        ) : (
          <p>Looking up the option</p>
        ),
      confirmReset: ({
        state,
        addOutput,
      }: DocspotToolProps<unknown, boolean>) =>
        state === 'input-available' ? (
          <button type="button" onClick={() => addOutput(true)}>
            Reset the port
          </button>
        ) : (
          <p>Confirmed</p>
        ),
    },
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How do I change the port?{Enter}');
  // The renderer follows the call from its input to its output.
  const reply = await nextRequest();
  const lookup = reply.tool('showOption', { name: 'port' });
  await expect
    .element(answers().first().getByText('Looking up the option'))
    .toBeVisible();
  // The renderer shows the tool's progress, so the generic line doesn't.
  expect(panel().element().textContent).not.toContain('Thinking');
  lookup.output({ name: 'port', defaultValue: '3000' });
  reply.text('Change it in acme.json.');
  reply.end();
  await expect
    .element(answers().first().getByText('port defaults to 3000'))
    .toBeVisible();
  await expect
    .element(answers().first().getByText('Change it in acme.json.'))
    .toBeVisible();

  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }))
    .toBeInTheDocument();

  await userEvent.keyboard('Reset it{Enter}');
  await answers()
    .nth(1)
    .getByRole('button', { name: 'Reset the port' })
    .click();
  await expect.element(answers().nth(1).getByText('Confirmed')).toBeVisible();
  await expect
    .element(answers().nth(1).getByText('Reset to 3000.'))
    .toBeVisible();
  // The reply continues the same answer rather than starting another.
  await expect.element(answers()).toHaveLength(2);
  // The reader's answer reaches the agent with the conversation.
  const sent = JSON.stringify(requests.at(-1)?.messages.at(-1));
  expect(sent).toContain('"output":true');
});

it('shows tools without a renderer only as progress', async () => {
  const { chat } = createTestChat({
    answer: () => ({
      tools: [{ name: 'lookup', input: { q: 'port' }, output: { hits: 2 } }],
      text: 'Found it.',
    }),
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Where is the port?{Enter}');
  await expect.element(answers().getByText('Found it.')).toBeVisible();
  expect(answers().element().textContent).not.toContain('hits');
});

it('shows a search for the question as asked as thinking', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How do I change the port?{Enter}');
  const reply = await nextRequest();
  const search = reply.tool('searchDocs', {
    query: 'How do I change the port?',
  });
  await expect
    .element(panel().getByRole('status').getByText('Thinking'))
    .toBeInTheDocument();
  expect(panel().element().textContent).not.toContain('Searching for');
  search.output({ hits: 3 });
  reply.text('Set port in acme.json.');
  reply.end();
  await expect
    .element(answers().getByText('Set port in acme.json.'))
    .toBeVisible();
});

it('draws the attached page with the site’s icon for it', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  const pageIcon = ({
    page,
    size,
  }: DocspotIconProps & { page: DocspotPage }) => (
    <svg data-page-icon={page.url} width={size} height={size} />
  );
  await render(
    <Docspot chat={chat} context={{ page: guide }} slots={{ pageIcon }} />
  );
  await openChat();
  const chip = panel().getByText('Zoom guide');
  await expect.element(chip).toBeVisible();
  expect(
    panel().element().querySelector(`[data-page-icon="${guide.url}"]`)
  ).not.toBeNull();
});

// A site tooltip that adds no element, as headless libraries render them.
function BareTooltip({ children }: DocspotTooltipProps) {
  return children;
}

for (const [name, slots] of [
  ['its own tooltips', {}],
  ['a site’s tooltips', { tooltip: BareTooltip }],
] as const) {
  it(`ends the composer row with the send and stop button, with ${name}`, async () => {
    const { chat, nextRequest } = createTestChat({
      answer: ({ index }) => (index === 0 ? undefined : 'Answer.'),
    });
    await render(
      <Docspot chat={chat} context={{ page: guide }} slots={slots} />
    );
    await openChat();
    await expect.element(panel().getByText('Zoom guide')).toBeVisible();
    const form = composer().element().closest('form');
    if (!form) throw new Error('The composer has no form');
    const endGap = (button: Element) =>
      form.getBoundingClientRect().right - button.getBoundingClientRect().right;

    const send = panel().getByRole('button', { name: 'Send question' });
    expect(endGap(send.element())).toBeLessThan(12);

    await userEvent.keyboard('What is the margin?{Enter}');
    (await nextRequest()).tool('searchDocs', { query: 'zoom margin' });
    const stop = panel().getByRole('button', { name: 'Stop response' });
    await expect.element(stop).toBeVisible();
    expect(endGap(stop.element())).toBeLessThan(12);
  });
}

it('draws the send button as disabled until there is a question', async () => {
  const { chat } = createTestChat({ answer: () => ({ text: 'Answer.' }) });
  await render(<Docspot chat={chat} />);
  await openChat();
  const send = panel().getByRole('button', { name: 'Send question' });
  const style = () => getComputedStyle(send.element());
  const primary = getComputedStyle(send.element()).getPropertyValue(
    '--docspot-primary'
  );
  const probe = (color: string) => {
    const element = document.createElement('span');
    element.style.color = color;
    document.body.append(element);
    const value = getComputedStyle(element).color;
    element.remove();
    return value;
  };

  await expect.element(send).toHaveAttribute('aria-disabled', 'true');
  expect(style().backgroundColor).not.toBe(probe(primary));
  expect(style().borderColor).toBe('rgba(0, 0, 0, 0)');
  // Says why it does nothing, and sends nothing.
  await send.hover();
  await expect.element(page.getByText('Enter a question')).toBeVisible();
  await composer().click();
  await userEvent.keyboard('{Enter}');
  expect(answers().elements()).toHaveLength(0);

  // Whitespace is still no question.
  await userEvent.fill(composer(), '   ');
  await expect.element(send).toHaveAttribute('aria-disabled', 'true');

  await userEvent.fill(composer(), 'What is the margin?');
  await expect.element(send).not.toHaveAttribute('aria-disabled');
  expect(style().backgroundColor).toBe(probe(primary));
  expect(style().width).toBe('28px');
});

it('cancels linked questions when unmounted during startup', async () => {
  const { transport, requests } = createTestChat({
    answer: () => ({ text: 'Unexpected.' }),
  });
  let release!: (value: typeof transport) => void;
  const ready = new Promise<typeof transport>(resolve => {
    release = resolve;
  });
  const chat = createChat({ transport: () => ready });
  history.replaceState(null, '', '?prompt=Cancelled');
  const screen = await render(<Docspot chat={chat} syncUrl />);
  await expect.element(panel().getByText('Opening chat')).toBeVisible();
  await screen.unmount();
  release(transport);
  // A second instance finishes loading through the same transport.
  await render(<Docspot chat={chat} chatOpen />);
  await expect.element(composer()).toBeVisible();
  expect(location.search).toBe('?prompt=Cancelled');
  expect(requests).toHaveLength(0);
});

it('drops a deferred question when the reader leaves its URL', async () => {
  const { chat, requests } = createTestChat({
    answer: () => ({ text: 'Unexpected.' }),
  });
  const onChatOpenChange = vi.fn();
  history.replaceState(null, '', '?prompt=Cancelled');
  const screen = await render(
    <Docspot
      chat={chat}
      chatOpen={false}
      onChatOpenChange={onChatOpenChange}
      syncUrl
    />
  );
  expect(onChatOpenChange).toHaveBeenCalledWith(true);
  history.pushState(null, '', '/other');
  dispatchEvent(new PopStateEvent('popstate'));
  await screen.rerender(<Docspot chat={chat} chatOpen syncUrl />);
  await expect.element(composer()).toBeVisible();
  expect(requests).toHaveLength(0);
});

it('keeps controlled chat open across a transport change without forwarding a deferred question', async () => {
  const first = createTestChat({ answer: () => ({ text: 'First.' }) });
  const second = createTestChat({ answer: () => ({ text: 'Second.' }) });
  function Ask() {
    const { submitQuestion } = useDocspot();
    return <button onClick={() => submitQuestion('Private')}>Ask first</button>;
  }
  const screen = await render(
    <Docspot.Root chat={first.chat} chatOpen={false}>
      <Ask />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Ask first' }).click();
  await screen.rerender(
    <Docspot.Root chat={second.chat} chatOpen>
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await expect.element(composer()).toBeVisible();
  expect(second.requests).toHaveLength(0);
  await screen.rerender(
    <Docspot.Root chat={first.chat} chatOpen>
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await expect.element(composer()).toHaveFocus();
  await userEvent.keyboard('Hello{Enter}');
  await expect.element(answers().getByText('First.')).toBeVisible();
});

it.each(['', '%20%09'])(
  'opens a blank prompt (%s) without sending it',
  async prompt => {
    const { chat, requests } = createTestChat();
    history.replaceState(null, '', '/docs?lang=en&prompt=' + prompt);
    await render(<Docspot chat={chat} syncUrl />);
    await expect.element(composer()).toHaveFocus();
    await expect.element(composer()).toHaveValue('');
    expect(location.search).toBe('?lang=en');
    expect(requests).toHaveLength(0);
  }
);

it('only loads known pages from chat links', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Done.' });
  const loadPage = vi.fn<DocspotLoadPage>(async () => 'Guide content');
  history.replaceState(null, '', '/docs?prompt=Explain&askPage=/unknown');
  await render(
    <Docspot chat={chat} syncUrl context={{ page: guide, loadPage }} />
  );
  await expect.element(answers()).toHaveLength(1);
  expect(requests[0]?.page).toBeUndefined();
  expect(loadPage).not.toHaveBeenCalled();

  history.pushState(
    null,
    '',
    '/docs?draft=More&askPage=/docs/guides/zoom%23setup'
  );
  await expect.element(composer()).toHaveValue('More');
  await userEvent.keyboard('{Enter}');
  await expect.element(answers()).toHaveLength(2);
  expect(requests[1]?.page?.content).toBe('Guide content');
  expect(loadPage).toHaveBeenCalledTimes(1);
});

it('reuses recent pages and evicts old page content within a conversation', async () => {
  const { chat } = createTestChat({ answer: ({ index }) => 'Answer ' + index });
  const loaded: string[] = [];
  const loadPage: DocspotLoadPage = async ({ url }) => {
    loaded.push(url);
    return url;
  };
  const view = (url: string) => (
    <Docspot chat={chat} context={{ page: { url }, loadPage }} />
  );
  const screen = await render(view('/a'));
  await openChat();
  for (const [index, url] of [
    '/a',
    '/b',
    '/c',
    '/d',
    '/e',
    '/a#part',
    '/f',
    '/a',
    '/b',
  ].entries()) {
    await screen.rerender(view(url));
    await composer().fill('Explain this page');
    await userEvent.keyboard('{Enter}');
    await expect.element(answers().getByText('Answer ' + index)).toBeVisible();
  }
  expect(loaded).toEqual(['/a', '/b', '/c', '/d', '/e', '/f', '/b']);
});

it('opens a linked question without its page when the site fails to resolve it', async () => {
  const errors = collectReportedErrors();
  const { chat, requests } = createTestChat({ answer: () => 'Done.' });
  history.replaceState(null, '', '/docs?prompt=Explain&askPage=http://[');
  await render(
    <Docspot
      chat={chat}
      syncUrl
      context={{ resolvePage: url => ({ url: new URL(url).pathname }) }}
    />
  );
  await expect.element(answers()).toHaveLength(1);
  expect(requests[0]?.page).toBeUndefined();
  expect(errors).toHaveLength(1);
});

it('stops an answer whose page is still loading, and asks again', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Done.' });
  // Like a plain fetch, it ignores the signal.
  const loadPage = vi
    .fn<DocspotLoadPage>(async () => 'Guide content')
    .mockReturnValueOnce(new Promise(() => {}));
  await render(<Docspot chat={chat} context={{ page: guide, loadPage }} />);
  await openChat();
  await userEvent.keyboard('First{Enter}');
  await panel().getByRole('button', { name: 'Stop' }).click();
  await expect
    .element(panel().getByRole('button', { name: 'Try again' }))
    .toBeVisible();
  expect(requests).toHaveLength(0);
  await panel().getByRole('button', { name: 'Try again' }).click();
  await expect.element(answers().getByText('Done.')).toBeVisible();
  expect(requests[0]?.page?.content).toBe('Guide content');
});

it('replaces an answer that continues after a tool the reader answered', async () => {
  const { chat, nextRequest } = createTestChat({
    tools: {
      confirm: ({ addOutput }: DocspotToolProps<unknown, boolean>) => (
        <button type="button" onClick={() => addOutput(true)}>
          Confirm
        </button>
      ),
    },
  });
  function Ask() {
    const { submitQuestion } = useDocspot();
    return (
      <button type="button" onClick={() => submitQuestion('Second')}>
        Ask second
      </button>
    );
  }
  await render(
    <Docspot chat={chat}>
      <Ask />
    </Docspot>
  );
  await openChat();
  await userEvent.keyboard('First{Enter}');
  const first = await nextRequest();
  first.tool('confirm', {});
  first.end();
  await expect
    .element(panel().getByRole('button', { name: 'Copy answer' }))
    .not.toBeInTheDocument();
  await panel().getByRole('button', { name: 'Confirm' }).click();
  const continued = await nextRequest();
  await page.getByRole('button', { name: 'Ask second' }).click();
  const second = await nextRequest();
  expect(continued.request.signal?.aborted).toBe(true);
  second.text('Second answer');
  second.end();
  await expect.element(answers().getByText('Second answer')).toBeVisible();
});

it('leaves Enter to an input method composing text, then sends with it', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  const composer = panel().getByRole('textbox');
  await composer.fill('検索');
  // Browsers can't be driven through a real input method here.
  composer.element().dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    })
  );
  await expect.element(composer).toHaveValue('検索');
  await userEvent.keyboard('{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests.map(request => request.question)).toEqual(['検索']);
});

it('keeps focus on a link while the rest of the answer arrives', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await page.getByRole('button', { name: 'Ask AI' }).first().click();
  await userEvent.keyboard('Where is the guide?{Enter}');
  const reply = await nextRequest();
  reply.text('Read [the guide](/guide) first.\n\n');
  const link = page.getByRole('link', { name: 'the guide' });
  await expect.element(link).toBeVisible();
  (link.element() as HTMLElement).focus();
  reply.text('Then deploy.');
  await expect.element(page.getByText('Then deploy.')).toBeVisible();
  await expect.element(link).toHaveFocus();
  reply.end();
  await expect
    .element(page.getByRole('button', { name: 'Copy answer' }))
    .toBeVisible();
  await expect.element(link).toHaveFocus();
});

it('reports the answer that deleting its conversation stops', async () => {
  const onEvent = vi.fn();
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} onEvent={onEvent} />);
  await openChat();
  await userEvent.keyboard('Alpha{Enter}');
  const reply = await nextRequest();
  reply.text('Partial');
  await expect.element(answers().getByText('Partial')).toBeVisible();
  await panel().getByRole('button', { name: 'Switch chat, Alpha' }).click();
  await page.getByRole('menuitem', { name: 'Delete chat, Alpha' }).click();
  await expect.element(answers().getByText('Partial')).not.toBeInTheDocument();
  const [{ conversationId }] = onEvent.mock.calls
    .map(([event]) => event)
    .filter(event => event.type === 'conversation.delete');
  await vi.waitFor(() =>
    expect(onEvent).toHaveBeenCalledWith({ type: 'chat.stop', conversationId })
  );
});

it('attaches page content that loads synchronously', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(
    <Docspot
      chat={chat}
      context={{
        page: { url: '/install', title: 'Install' },
        loadPage: () => 'Run the installer.',
      }}
    />
  );
  await openChat();
  await userEvent.keyboard('How?{Enter}');
  const reply = await nextRequest();
  expect(reply.request.page?.content).toBe('Run the installer.');
  reply.end();
});

it('starts a new line with Shift+Enter', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('One{Shift>}{Enter}{/Shift}Two');
  await expect.element(composer()).toHaveValue('One\nTwo');
  await userEvent.keyboard('{Enter}');
  await expect.element(composer()).toHaveValue('');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests.map(request => request.question)).toEqual(['One\nTwo']);
});

it('draws tables in answers', async () => {
  const { chat } = createTestChat({
    answer: () => '| Option | Default |\n| --- | --- |\n| port | 3000 |',
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Which options?{Enter}');
  await expect
    .element(answers().getByRole('cell', { name: '3000' }))
    .toBeVisible();
});

it('hides the narration before a search with `holdFirstStep`, then streams the answer', async () => {
  const { chat, nextRequest } = createTestChat({ holdFirstStep: true });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('What is the port?{Enter}');
  const reply = await nextRequest();
  reply.text('Let me look that up.');
  const search = reply.tool('searchDocs', { query: 'default port' });
  // The search shows once the narration before it has arrived.
  await expect
    .element(panel().getByText('Searching for “default port”'))
    .toBeVisible();
  expect(panel().element().textContent).not.toContain('Let me look');
  search.output({ hits: 1 });
  reply.text('It is');
  await expect.element(answers().getByText('It is')).toBeVisible();
  reply.text(' 3000.');
  reply.end();
  await expect.element(answers().getByText('It is 3000.')).toBeVisible();
});

it('holds a first step that is still streaming, and shows it once complete', async () => {
  const { chat, nextRequest } = createTestChat({
    holdFirstStep: true,
    tools: { lookup: () => <p>Looking</p> },
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('What is the port?{Enter}');
  const reply = await nextRequest();
  reply.text('It is 3000.');
  // Long enough for streamed text to render.
  await wait(200);
  expect(panel().element().textContent).not.toContain('It is 3000.');
  reply.end();
  await expect.element(answers().getByText('It is 3000.')).toBeVisible();
});

it('tells a tool’s renderer why it failed, and draws tools declared at run time', async () => {
  const { chat, nextRequest } = createTestChat({
    tools: {
      showOption: ({ state, errorText }: DocspotToolProps) => (
        <p>{state === 'output-error' ? `Failed: ${errorText}` : 'Looking'}</p>
      ),
      showChart: ({ output }: DocspotToolProps<unknown, string>) => (
        <p>Chart of {output}</p>
      ),
    },
  });
  // As the AI SDK stores a tool it learns of at run time, such as from MCP.
  importDocspotHistory({
    conversations: [
      {
        id: 'charts',
        title: 'Show usage',
        messages: [
          {
            id: 'question',
            role: 'user',
            parts: [{ type: 'text', text: 'Show usage' }],
          },
          {
            id: 'answer',
            role: 'assistant',
            parts: [
              {
                type: 'dynamic-tool',
                toolName: 'showChart',
                toolCallId: 'chart',
                state: 'output-available',
                input: {},
                output: 'usage',
              },
              { type: 'text', text: 'Usage grows.' },
            ],
          },
        ],
      },
    ],
    panel: { open: true, conversationId: 'charts' },
  });
  await render(<Docspot chat={chat} history />);
  await expect.element(answers().getByText('Chart of usage')).toBeVisible();

  await userEvent.fill(composer(), 'Which port?');
  await userEvent.keyboard('{Enter}');
  const reply = await nextRequest();
  reply.tool('showOption', { name: 'port' }).error('Unknown option');
  reply.text('I could not find it.');
  reply.end();
  await expect
    .element(answers().last().getByText('Failed: Unknown option'))
    .toBeVisible();
});

it('stays open when Escape closes something a tool’s renderer opened', async () => {
  const { chat } = createTestChat({
    answer: () => ({
      tools: [{ name: 'pick', input: {}, output: 'dark' }],
      text: 'Done.',
    }),
    tools: {
      pick: () => (
        <button
          type="button"
          onKeyDown={event => {
            if (event.key === 'Escape') event.preventDefault();
          }}
        >
          Theme
        </button>
      ),
    },
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Pick one{Enter}');
  const button = answers().getByRole('button', { name: 'Theme' });
  await button.click();
  await expect.element(button).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(panel()).toBeVisible();
  await composer().click();
  await userEvent.keyboard('{Escape}');
  await expect.element(panel()).not.toBeInTheDocument();
});

it('asks again before clearing history each time the switcher opens', async () => {
  const { chat } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('Keep me{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  const switcher = panel().getByRole('button', { name: /^Switch chat/ });
  const clear = page.getByRole('menuitem', { name: 'Clear history…' });
  await switcher.click();
  await clear.click();
  await expect
    .element(page.getByRole('menuitem', { name: 'Confirm clear history' }))
    .toBeVisible();
  await userEvent.keyboard('{Escape}');
  await switcher.click();
  await expect.element(clear).toBeVisible();
});

it('draws nothing in an answer that could run code', async () => {
  const { chat } = createTestChat({
    answer: () =>
      'Read [this](javascript:alert(1)).\n\n<img src="x" onerror="alert(1)">',
  });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How?{Enter}');
  const link = answers().getByText('this', { exact: true });
  await expect.element(link).toBeVisible();
  expect(link.element().getAttribute('href') ?? '').not.toMatch(/javascript/i);
  await expect.element(answers().getByRole('img')).not.toBeInTheDocument();
});

it('leaves modified clicks on an answer’s links to the browser', async () => {
  const navigate = vi.fn();
  const { chat } = createTestChat({ answer: () => 'See [the guide](/guide).' });
  await render(<Docspot chat={chat} navigate={navigate} />);
  await openChat();
  await userEvent.keyboard('Where?{Enter}');
  const link = answers().getByRole('link', { name: 'the guide' });
  await expect.element(link).toBeVisible();
  // Keeps the browser from opening a tab, once Docspot has seen the click.
  const seen = vi.fn((event: Event) => {
    const wasPrevented = event.defaultPrevented;
    event.preventDefault();
    return wasPrevented;
  });
  addEventListener('click', seen);
  onTestFinished(() => removeEventListener('click', seen));
  await link.click({ modifiers: [modifier] });
  expect(seen).toHaveReturnedWith(false);
  expect(navigate).not.toHaveBeenCalled();
});

it('copies the question and the answer’s Markdown', async () => {
  const writeText = vi
    .spyOn(navigator.clipboard, 'writeText')
    .mockResolvedValue();
  const { chat } = createTestChat({ answer: () => 'Use **zoom**.' });
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How do I zoom?{Enter}');
  await panel().getByRole('button', { name: 'Copy answer' }).click();
  await expect
    .element(panel().getByRole('button', { name: 'Answer copied' }))
    .toBeVisible();
  await panel().getByRole('button', { name: 'Copy question' }).click();
  expect(writeText.mock.calls).toEqual([['Use **zoom**.'], ['How do I zoom?']]);
});

it('describes a page a question names by its URL with `resolvePage`', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  function AskButton() {
    const { submitQuestion } = useDocspot();
    return (
      <button
        type="button"
        onClick={() => submitQuestion('How?', { page: { url: '/zoom' } })}
      >
        Ask about zoom
      </button>
    );
  }
  await render(
    <Docspot.Root
      chat={chat}
      context={{ resolvePage: url => (url === '/zoom' ? guide : undefined) }}
    >
      <AskButton />
      <Docspot.ChatPanel />
    </Docspot.Root>
  );
  await page.getByRole('button', { name: 'Ask about zoom' }).click();
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  expect(requests[0]?.page).toEqual({
    url: `${location.origin}/docs/guides/zoom`,
    title: 'Zoom guide',
  });
});

it('stops the answer when the site removes Docspot', async () => {
  const { chat, nextRequest } = createTestChat();
  const screen = await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How?{Enter}');
  const { request } = await nextRequest();
  expect(request.signal?.aborted).toBe(false);
  await screen.unmount();
  await vi.waitFor(() => expect(request.signal?.aborted).toBe(true));
});

it('offers the questions of a page opened mid-conversation, until one is asked', async () => {
  const { chat, requests } = createTestChat({ answer: () => 'Answer.' });
  const view = (page: DocspotPage) => (
    <Docspot chat={chat} context={{ page }} />
  );
  const screen = await render(view({ url: '/install', title: 'Install' }));
  await openChat();
  await userEvent.keyboard('How do I install it?{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  const suggestion = panel().getByRole('button', {
    name: 'How do I zoom an image?',
  });
  await expect.element(suggestion).not.toBeInTheDocument();

  await screen.rerender(view(guide));
  await suggestion.click();
  await expect.element(answers()).toHaveLength(2);
  expect(requests[1]?.page?.title).toBe('Zoom guide');
  await expect.element(suggestion).not.toBeInTheDocument();
});

it('attaches the page being read again in a new chat', async () => {
  const { chat } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} context={{ page: guide }} />);
  await openChat();
  const remove = panel().getByRole('button', { name: 'Remove page context' });
  await remove.click();
  await expect.element(remove).not.toBeInTheDocument();
  await composer().click();
  await userEvent.keyboard('How?{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  await expect.element(remove).not.toBeInTheDocument();
  await panel().getByRole('button', { name: 'New chat' }).click();
  await expect.element(remove).toBeVisible();
});

it('tells screen readers when an answer starts and when it is ready', async () => {
  const { chat, nextRequest } = createTestChat();
  await render(<Docspot chat={chat} />);
  await openChat();
  await userEvent.keyboard('How?{Enter}');
  const reply = await nextRequest();
  const status = (name: string) => panel().getByRole('status').getByText(name);
  await expect.element(status('Answer in progress')).toBeInTheDocument();
  reply.text('Like this.');
  reply.end();
  await expect.element(status('Answer ready')).toBeInTheDocument();
});

it('opens and moves through the chat switcher with the arrow keys', async () => {
  const { chat } = createTestChat({ answer: () => 'Answer.' });
  await render(<Docspot chat={chat} />);
  await openChat();
  await expect
    .element(page.getByRole('button', { name: 'Ask AI', exact: true }))
    .toHaveAttribute('aria-expanded', 'true');
  await userEvent.keyboard('Alpha{Enter}');
  await expect.element(answers().getByText('Answer.')).toBeVisible();
  const switcher = panel().getByRole('button', { name: 'Switch chat, Alpha' });
  (switcher.element() as HTMLElement).focus();
  await userEvent.keyboard('{ArrowDown}');
  const item = (name: string) =>
    page.getByRole('menuitem', { name, exact: true });
  await expect.element(item('Alpha')).toHaveFocus();
  // It wraps around.
  await userEvent.keyboard('{ArrowUp}');
  await expect.element(item('Clear history…')).toHaveFocus();
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(item('Alpha')).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(switcher).toHaveFocus();
});

it('names a page or a source without a title', async () => {
  const { chat } = createTestChat({
    answer: () => ({ text: 'Here.', sources: [{ url: '/zoom' }] }),
  });
  await render(<Docspot chat={chat} context={{ page: { url: '/install' } }} />);
  await openChat();
  await expect.element(panel().getByText('/install')).toBeVisible();
  await userEvent.keyboard('Where?{Enter}');
  await expect
    .element(answers().getByRole('link', { name: 'Documentation' }))
    .toHaveAttribute('href', '/zoom');
});
