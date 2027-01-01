import type { ComponentProps } from 'react';

import { TriggerKeys, getTriggerProps } from '@/core/triggerProps';
import { type RenderProp, mergeProps, renderElement } from '@/ui/renderElement';
import type { ChatTriggerState } from '@/core/ChatTrigger';
import { useDocspotInternal } from '@/core/context';

/**
 * Button props, including `ref`. Handlers run before Docspot's; calling
 * `preventDefault` skips Docspot's, so in `onClick` it keeps chat closed.
 */
export type ChatLauncherProps = Omit<
  ComponentProps<'button'>,
  'type' | 'hidden' | 'aria-expanded' | 'aria-controls'
> & {
  /** Replaces the `<button>`, as for `SearchTriggerProps`. */
  render?: RenderProp<ComponentProps<'button'>, ChatTriggerState>;
};

/**
 * A floating button where the panel opens, shown while chat is hidden, so
 * the chat's place on screen is clear. Renders nothing without `chat`.
 */
export function ChatLauncher({ render, ...props }: ChatLauncherProps) {
  const { config, chat } = useDocspotInternal('Docspot.ChatLauncher');
  if (!config.canChat) return null;
  const own: ComponentProps<'button'> = {
    ...getTriggerProps(
      config.shortcuts.chat,
      config.preload ? chat.preload : undefined
    ),
    ref: chat.registerLauncher,
    className: 'docspot-launcher',
    onClick: () => chat.open(),
    children: (
      <>
        {config.messages.chat.launcher}
        <TriggerKeys shortcuts={config.shortcuts.chat} />
      </>
    ),
  };
  return (
    <span
      className="docspot-tooltip-anchor docspot-launcher-anchor"
      data-side="left"
      hidden={chat.isOpen}
    >
      {renderElement(
        render,
        {
          ...mergeProps(own, props),
          // They describe the panel, so they follow its state.
          'aria-expanded': false,
          'aria-controls': config.chatPanelId,
          // Stays mounted while hidden, so focus can return to it.
          hidden: chat.isOpen,
        },
        { open: chat.isOpen },
        buttonProps => (
          <button {...buttonProps} />
        )
      )}
    </span>
  );
}
