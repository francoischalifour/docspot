import { type ComponentProps, use } from 'react';

import { useIsApplePlatform } from '@/core/platform';
import { cx } from '@/ui/cx';
import { LocaleContext } from '@/ui/LocaleContext';

const keySymbols: Record<string, string> = {
  meta: '⌘',
  enter: '↵',
  tab: '⇥',
  shift: '⇧',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
};

type KbdProps = ComponentProps<'kbd'> & {
  keys: string[];
  variant?: 'default' | 'ghost';
};

/**
 * Keyboard keys, named as `aria-keyshortcuts` names them, in any case.
 * `mod` is ⌘ on Apple platforms and Ctrl elsewhere, and `alt` is ⌥ on Apple
 * platforms.
 */
export function Kbd({
  keys,
  variant = 'default',
  className,
  ...props
}: KbdProps) {
  const isApple = useIsApplePlatform();
  const labels = use(LocaleContext).keys;

  function print(key: string) {
    const name = key.toLowerCase();
    if (name === 'mod') return isApple ? '⌘' : labels.control;
    if (name === 'control') return labels.control;
    if (name === 'alt') return isApple ? '⌥' : 'Alt';
    if (name === 'escape') return labels.escape;
    // Letters print as on the keycap: ⌘K, not ⌘k.
    return keySymbols[name] ?? (key.length === 1 ? key.toUpperCase() : key);
  }

  return (
    <kbd
      data-ghost={variant === 'ghost' || undefined}
      className={cx('docspot-kbd', className)}
      {...props}
    >
      {keys.map(key => (
        <span key={key}>{print(key)}</span>
      ))}
    </kbd>
  );
}
