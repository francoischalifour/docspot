import { expect, it } from 'vitest';
import { commands, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Docspot } from '@/index';
import { createTestChat } from '@test/testing';

it('contrast', async () => {
  const read = () =>
    ['more', 'less', 'custom', 'no-preference'].filter(
      value => matchMedia(`(prefers-contrast: ${value})`).matches
    );
  const before = read();
  await commands.emulateMedia({ contrast: 'more' });
  await new Promise(resolve => setTimeout(resolve, 500));
  const parent = window.parent.matchMedia('(prefers-contrast: more)').matches;
  expect({ before, after: read(), parent }).toEqual('shown');
});

it.each(Array.from({ length: 25 }, (_, index) => index))(
  'tooltip %i',
  async () => {
    const log: string[] = [];
    const start = performance.now();
    for (const type of ['pointerover', 'pointerout', 'pointerdown', 'focusin', 'blur', 'toggle'])
      document.addEventListener(
        type,
        event => {
          const target = event.target as Element;
          log.push(
            `${Math.round(performance.now() - start)} ${type} ${target.tagName}.${target.getAttribute?.('class')} ${(event as PointerEvent).pointerType ?? ''} ${(event as PointerEvent).clientX ?? ''},${(event as PointerEvent).clientY ?? ''}`
          );
        },
        true
      );
    const { chat } = createTestChat({ answer: () => 'About Alpha.' });
    await render(<Docspot chat={chat} />);
    await page.getByRole('button', { name: 'Ask AI' }).first().click();
    const panel = page.getByRole('complementary', { name: 'Ask AI' });
    await expect.element(panel.getByRole('textbox')).toHaveFocus();
    await userEvent.keyboard('Alpha{Enter}');
    await expect.element(panel.getByText('About Alpha.')).toBeVisible();
    log.push(`${Math.round(performance.now() - start)} hover`);
    await panel.getByRole('button', { name: 'Hide Ask AI' }).hover();
    await new Promise(resolve => setTimeout(resolve, 800));
    const open = page.getByText('Hide Ask AI').element().matches(':popover-open');
    if (!open) throw new Error(log.join('\n'));
  }
);
