import { expect, it, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import { Docspot } from '@/index';
import { collectReportedErrors } from '@test/fixtures';
import { createTestChat } from '@test/testing';

// Each surface fails once here, in a file of its own: loaded code stays loaded.
it('keeps the page and search usable when the search dialog fails to load once', async () => {
  const errors = collectReportedErrors();
  await commands.failRequests('SearchDialogFrame.tsx');
  await render(
    <>
      <h1>Site</h1>
      <Docspot search={async () => []} preload={false} />
    </>
  );
  const trigger = page.getByRole('button', { name: /Search docs/ });
  await trigger.click();
  await vi.waitFor(() => expect(errors).toHaveLength(1));
  await expect
    .element(page.getByRole('heading', { name: 'Site' }))
    .toBeVisible();

  await commands.restoreRequests('SearchDialogFrame.tsx');
  await trigger.click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  expect(errors).toHaveLength(1);
});

it('keeps the page and chat usable when the chat panel fails to load once', async () => {
  const errors = collectReportedErrors();
  await commands.failRequests('ChatPanelFrame.tsx');
  const { chat } = createTestChat();
  await render(
    <>
      <h1>Site</h1>
      <Docspot chat={chat} preload={false} />
    </>
  );
  const trigger = page.getByRole('button', { name: /Ask AI/ });
  await trigger.click();
  await vi.waitFor(() => expect(errors).toHaveLength(1));
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect
    .element(page.getByRole('heading', { name: 'Site' }))
    .toBeVisible();

  await commands.restoreRequests('ChatPanelFrame.tsx');
  await trigger.click();
  await expect
    .element(page.getByRole('complementary', { name: 'Ask AI' }))
    .toBeVisible();
  expect(errors).toHaveLength(1);
});
