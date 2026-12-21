/**
 * Navigations the handset's service worker must leave to the server (Workbox navigateFallbackDenylist).
 * When the backend serves the handset, the same origin also serves its API, the console and the public
 * pay and notice pages. Without these a browser that once opened the handset showed the scanner in
 * place of a public page, even online (review F3, 22/12/2026). Workbox tests the pathname and search,
 * so "/notices?council=com" must match as well as "/notices/".
 */
export const NAVIGATE_FALLBACK_DENYLIST = [/^\/api\//, /^\/console([/?]|$)/, /^\/pay([/?]|$)/, /^\/notices([/?]|$)/];
