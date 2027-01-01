import {
  type ComponentProps,
  type MouseEvent,
  createContext,
  use,
  useMemo,
} from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { ExternalIcon } from '@/ui/icons';
import { SlotIcon } from '@/ui/SlotIcon';
import { completeStreamingMarkdown } from '@/chat/messages';
import { AnswerLink } from '@/chat/AnswerLink';

type MarkdownLinks = {
  onNavigate: (url: string, event: MouseEvent<HTMLAnchorElement>) => void;
  toInternalUrl: (url: string) => string | null;
};

type MarkdownProps = MarkdownLinks & {
  text: string;
  streaming: boolean;
};

export function Markdown({
  text,
  streaming,
  onNavigate,
  toInternalUrl,
}: MarkdownProps) {
  const links = useMemo(
    () => ({ onNavigate, toInternalUrl }),
    [onNavigate, toInternalUrl]
  );
  return (
    <MarkdownLinksContext value={links}>
      <div className="docspot-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {streaming ? completeStreamingMarkdown(text) : text}
        </ReactMarkdown>
      </div>
    </MarkdownLinksContext>
  );
}

const MarkdownLinksContext =
  /* @__PURE__ */ createContext<MarkdownLinks | null>(null);

// Shared by every render: a new component would replace each link as more of
// the answer arrives, and lose the reader's focus.
const components: Components = { a: MarkdownLink };

function MarkdownLink({ href, children }: ComponentProps<'a'>) {
  const { onNavigate, toInternalUrl } = use(MarkdownLinksContext)!;
  return (
    <AnswerLink
      href={href}
      onNavigate={onNavigate}
      toInternalUrl={toInternalUrl}
      externalIcon={
        <SlotIcon
          name="external"
          icon={ExternalIcon}
          size={12}
          className="docspot-external-icon"
        />
      }
    >
      {children}
    </AnswerLink>
  );
}
