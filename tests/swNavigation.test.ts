import { describe, expect, it } from 'vitest';
import { NAVIGATE_FALLBACK_DENYLIST } from '../scripts/sw-navigation.mjs';

// Workbox tests each regex against the navigation's pathname and search.
const leftToServer = (path: string) => NAVIGATE_FALLBACK_DENYLIST.some((r) => r.test(path));

describe('handset service worker navigations (review F3)', () => {
  it('leaves the API, the console and the public pay and notice pages to the server', () => {
    for (const p of ['/api/health', '/console', '/console/', '/console/live', '/pay', '/pay/', '/pay/com/', '/pay/com/parking/?n=1', '/notices', '/notices/', '/notices/?q=1',
      // Codex on #133: Workbox tests the pathname and search, so a slashless page with a query must match too.
      '/notices?council=com', '/pay?n=1', '/console?next=live'])
      expect(leftToServer(p), p).toBe(true);
  });
  it('still answers the handset its own pages offline', () => {
    for (const p of ['/', '/index.html', '/?x=1', '/payments', '/noticesx', '/paycheck', '/settings/api', '/noticesx?council=com', '/paycheck?x=1'])
      expect(leftToServer(p), p).toBe(false);
  });
});
