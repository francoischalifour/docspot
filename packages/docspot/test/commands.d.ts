// Browser commands defined in vitest.config.ts, for tests to call.
import 'vitest/browser';

declare module 'vitest/browser' {
  interface BrowserCommands {
    /** Fails the requests for a file, as offline or after a new deploy. */
    failRequests: (file: string) => Promise<void>;
    /** Lets the requests `failRequests` stopped through again. */
    restoreRequests: (file: string) => Promise<void>;
    /** Switches media features, as Playwright's page.emulateMedia does. */
    emulateMedia: (options: {
      colorScheme?: 'light' | 'dark' | null;
      forcedColors?: 'active' | 'none' | null;
      contrast?: 'more' | 'no-preference' | null;
      media?: 'print' | 'screen' | null;
    }) => Promise<void>;
  }
}
