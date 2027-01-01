import { expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';

import {
  Docspot,
  type DocspotPreviewProps,
  type DocspotResult,
  type DocspotSlots,
} from '@/index';
import { collectReportedErrors } from '@test/fixtures';

const preview = () => page.getByRole('region', { name: 'Result preview' });

const guide: DocspotResult = {
  url: '/guide#deploy',
  title: 'Deploy',
  pageTitle: 'The guide',
  excerpt: 'Ship it in one command.',
};

async function previewGuide(slot: DocspotSlots['preview']) {
  const navigate = vi.fn();
  await render(
    <Docspot
      search={() => [guide]}
      navigate={navigate}
      slots={{ preview: slot }}
    />
  );
  await page.getByRole('button', { name: 'Search docs' }).click();
  await userEvent.keyboard('deploy');
  await expect.element(preview()).toBeVisible();
  return navigate;
}

it.each(['id', 'data-docspot-anchor'])(
  'opens a page’s preview at the section found, marked with %s',
  async attribute => {
    await previewGuide(() => (
      <>
        <h3>Install</h3>
        <div style={{ height: 3000 }} />
        <h3 {...{ [attribute]: 'deploy' }}>Deploy section</h3>
        <div style={{ height: 3000 }} />
      </>
    ));
    await expect
      .element(preview().getByRole('heading', { name: 'Deploy section' }))
      .toBeInViewport();
    await expect
      .element(preview().getByRole('heading', { name: 'Install' }))
      .not.toBeInViewport();
  }
);

it('shows the result’s own text when its preview fails to render', async () => {
  // React reports the error it caught.
  collectReportedErrors();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await previewGuide(() => {
    throw new Error('No content');
  });
  await expect
    .element(preview().getByText('Ship it in one command.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('option', { name: /Deploy/ }))
    .toBeVisible();
  log.mockRestore();
});

it.each([
  ['a page', '/install', '/install'],
  ['a section of the page shown', '#rollback', '/guide#rollback'],
])(
  'opens a preview’s link to %s in place, and closes search',
  async (_, href, url) => {
    const navigate = await previewGuide(() => <a href={href}>Read on</a>);
    await preview().getByRole('link', { name: 'Read on' }).click();
    expect(navigate).toHaveBeenCalledWith(url, {});
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  }
);

it('shows what a preview notifies inside search', async () => {
  await previewGuide(({ notify }: DocspotPreviewProps) => (
    <button type="button" onClick={() => notify('Markdown copied')}>
      Copy Markdown
    </button>
  ));
  await preview().getByRole('button', { name: 'Copy Markdown' }).click();
  await expect
    .element(page.getByRole('dialog').getByText('Markdown copied'))
    .toBeVisible();
});

it('names an item when its own preview fails to render', async () => {
  collectReportedErrors();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  await render(
    <Docspot
      search={() => []}
      items={[
        {
          id: 'export',
          title: 'Export',
          description: 'Downloads your data.',
          action: () => {},
          preview: () => {
            throw new Error('No preview');
          },
        },
      ]}
      slots={{ preview: () => null }}
    />
  );
  await page.getByRole('button', { name: 'Search docs' }).click();
  await userEvent.keyboard('export');
  await expect
    .element(preview().getByText('Downloads your data.'))
    .toBeVisible();
  await expect
    .element(preview().getByRole('button', { name: 'Run' }))
    .toBeVisible();
  log.mockRestore();
});
