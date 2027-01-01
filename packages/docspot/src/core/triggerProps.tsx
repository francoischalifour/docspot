import type { ComponentProps } from 'react';

import { type Shortcut, toAriaKeyShortcuts, toKbdKeys } from '@/core/shortcuts';
import { Kbd } from '@/ui/Kbd';

/**
 * What every button that opens a surface shares: it announces the surface's
 * shortcuts, and loads the surface once the reader is about to use it.
 */
export function getTriggerProps(
  shortcuts: Shortcut[],
  preload: (() => void) | undefined
): ComponentProps<'button'> {
  return {
    type: 'button',
    'aria-keyshortcuts': toAriaKeyShortcuts(shortcuts),
    onPointerEnter: preload,
    // Touch has no hover; a press comes before its click.
    onPointerDown: preload,
    onFocus: preload,
  };
}

/** The first shortcut's keys beside a trigger's label. */
export function TriggerKeys({ shortcuts }: { shortcuts: Shortcut[] }) {
  const keys = toKbdKeys(shortcuts);
  return (
    keys && (
      <Kbd aria-hidden="true" keys={keys} className="docspot-trigger-kbd" />
    )
  );
}
