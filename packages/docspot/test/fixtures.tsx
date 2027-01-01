import { expect, onTestFinished, vi } from 'vitest';

import type { DocspotResult } from '@/index';

export const results: DocspotResult[] = [
  {
    url: '/docs/query/sql-explorer#example',
    title: 'Example',
    pageTitle: 'SQL Explorer',
    breadcrumb: ['Lakehouse', 'SQL Explorer'],
    group: 'Lakehouse',
    type: 'section',
    excerpt: 'Join product usage to account data.',
    highlights: {
      title: [{ text: 'Example', highlighted: false }],
      breadcrumb: [
        [{ text: 'Lakehouse', highlighted: true }],
        [{ text: 'SQL Explorer', highlighted: false }],
      ],
      excerpt: [
        { text: 'Join ', highlighted: false },
        { text: 'product', highlighted: true },
        { text: ' usage to account data.', highlighted: false },
      ],
    },
  },
  {
    url: '/docs/query/http-api',
    title: 'HTTP API',
    breadcrumb: ['Lakehouse'],
    group: 'Lakehouse',
    type: 'page',
    excerpt: 'Run a SQL query over HTTP.',
  },
  {
    url: '/docs/agents/setup',
    title: 'Connect your agent',
    breadcrumb: ['Agents'],
    group: 'Agents',
    type: 'page',
  },
];

export function wait(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Collects the errors a site's code throws, which Docspot reports as
 * uncaught, and keeps them from failing the test. Call it in the test.
 */
export function collectReportedErrors() {
  const errors: unknown[] = [];
  const report = vi.spyOn(globalThis, 'reportError');
  report.mockImplementation(error => void errors.push(error));
  onTestFinished(() => report.mockRestore());
  return errors;
}

/** Waits until a position or size stops changing, and returns it. */
export async function settled(measure: () => number) {
  let value = measure();
  await vi.waitFor(async () => {
    const before = value;
    await wait(100);
    value = measure();
    expect(value).toBe(before);
  }, 5_000);
  return value;
}
