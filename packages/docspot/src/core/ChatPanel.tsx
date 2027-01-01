import { type ComponentProps, Suspense } from 'react';

import {
  type ChatController,
  chatFrameLoader,
  useDocspotInternal,
} from '@/core/context';
import { useModule, useTypedText } from '@/core/platform';

/**
 * `<aside>` props, including `ref`, except its content, `id`, and `hidden`,
 * which Docspot owns. Handlers run before Docspot's; calling
 * `preventDefault` skips Docspot's.
 */
export type ChatPanelProps = Omit<
  ComponentProps<'aside'>,
  'children' | 'id' | 'hidden'
> & {
  /**
   * `fixed` (default) pins the docked panel to the window's end edge.
   * `inline` docks it as a flex item where it is rendered, beside the page.
   */
  dock?: 'fixed' | 'inline';
};

/**
 * The chat panel. Renders nothing without `chat`. Add `Docspot.ChatTrigger`
 * or `Docspot.ChatLauncher` to open it.
 */
export function ChatPanel(props: ChatPanelProps) {
  const { config, chat } = useDocspotInternal('Docspot.ChatPanel');
  if (!config.canChat) return null;
  // The frame loads with chat, so pages without chat never load it.
  return <LoadedChatPanel {...props} chat={chat} />;
}

function LoadedChatPanel({
  chat,
  ...props
}: ChatPanelProps & { chat: ChatController }) {
  const loaded = useModule(chatFrameLoader, chat.isOpen, error => {
    // Loading ahead fails quietly; opening chat loads it again.
    if (!chat.isOpen) return;
    reportError(error);
    chat.close();
  });
  return (
    <>
      {chat.keepsTyping && <TypedDraft chat={chat} />}
      {loaded && (
        <Suspense>
          <loaded.ChatPanelFrame {...props} />
        </Suspense>
      )}
    </>
  );
}

/** Keeps what is typed while chat starts, for the composer it opens with. */
function TypedDraft({ chat }: { chat: ChatController }) {
  useTypedText(chat.draft, chat.setDraft, chat.close);
  return null;
}
