import { afterEach } from 'vitest';
import { commands } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';

import '@/styles.css';

declare module 'vitest/browser' {
  interface BrowserCommands {
    parkPointer: () => Promise<void>;
  }
}

afterEach(async () => {
  await cleanup();
  // Left where the next test's trigger appears, it would hover it already.
  await commands.parkPointer();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  document.documentElement.removeAttribute('style');
});
