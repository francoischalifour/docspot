import type { ComponentProps } from 'react';

import { TriggerKeys, getTriggerProps } from '@/core/triggerProps';
import { type RenderProp, mergeProps, renderElement } from '@/ui/renderElement';
import { useDocspotInternal } from '@/core/context';

export type ChatTriggerState = {
  /** Whether the chat panel is open. */
  open: boolean;
};

/** Button props, as for `SearchTriggerProps`. */
export type ChatTriggerProps = Omit<
  ComponentProps<'button'>,
  'type' | 'aria-expanded' | 'aria-controls'
> & {
  /** Replaces the `<button>`, as for `SearchTriggerProps`. */
  render?: RenderProp<ComponentProps<'button'>, ChatTriggerState>;
};

/** Opens or hides chat. Renders nothing without `chat`. */
export function ChatTrigger({ render, ...props }: ChatTriggerProps) {
  const { config, chat } = useDocspotInternal('Docspot.ChatTrigger');
  if (!config.canChat) return null;
  const own: ComponentProps<'button'> = {
    ...getTriggerProps(
      config.shortcuts.chat,
      config.preload ? chat.preload : undefined
    ),
    className: 'docspot-trigger docspot-chat-trigger',
    onClick: () => chat.toggle(),
    children: (
      <>
        <span className="docspot-trigger-text">
          {config.messages.trigger.chat}
        </span>
        <TriggerKeys shortcuts={config.shortcuts.chat} />
      </>
    ),
  };
  return renderElement(
    render,
    {
      ...mergeProps(own, props),
      // They describe the panel, so they follow its state.
      'aria-expanded': chat.isOpen,
      'aria-controls': config.chatPanelId,
    },
    { open: chat.isOpen },
    buttonProps => <button {...buttonProps} />
  );
}
