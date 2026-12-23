const key = import.meta.env.VITE_GOOGLE_MAPS_API_KEY?.trim();
export const googleMapsConfigured = Boolean(key);
export const historyMapId = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID?.trim() || 'DEMO_MAP_ID';

type MapsWindow = Window & { plateWatchGoogleMapsReady?: () => void; gm_authFailure?: () => void };
type MapsLibraries = google.maps.MapsLibrary & google.maps.MarkerLibrary;

let loading: Promise<MapsLibraries> | undefined;
let authFailed = false;
const authListeners = new Set<() => void>();

export function onMapsAuthFailure(listener: () => void): () => void {
  authListeners.add(listener);
  return () => authListeners.delete(listener);
}

/** Load on the first history map, then share the SDK across views. The script and its libraries have 10 s together (review PW16). */
export function loadGoogleMaps(): Promise<MapsLibraries> {
  if (!key || authFailed) return Promise.reject(new Error('Google Maps is unavailable'));
  if (loading) return loading;
  let timeout: number | undefined;
  loading = Promise.race([
    loadScript().then(loadLibraries),
    new Promise<never>((_, reject) => { timeout = window.setTimeout(() => reject(new Error('Google Maps could not load')), 10000); }),
  ]).catch((error: unknown) => {
    loading = undefined;
    throw error;
  }).finally(() => window.clearTimeout(timeout));
  return loading;
}

async function loadLibraries(): Promise<MapsLibraries> {
  const [maps, marker] = await Promise.all([
    google.maps.importLibrary('maps'),
    google.maps.importLibrary('marker'),
  ]);
  if (authFailed) throw new Error('Google Maps authorisation failed');
  return { ...maps, ...marker };
}

let script: Promise<void> | undefined;

/** The SDK script: added once, and kept when only a library stalled. */
function loadScript(): Promise<void> {
  script ??= new Promise<void>((resolve, reject) => {
    const mapsWindow: MapsWindow = window;
    const tag = document.createElement('script');
    const params = new URLSearchParams({
      key: key!, v: 'quarterly', loading: 'async', callback: 'plateWatchGoogleMapsReady', auth_referrer_policy: 'origin',
    });
    tag.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    tag.referrerPolicy = 'origin';
    tag.async = true;
    const fail = () => {
      window.clearTimeout(timeout);
      delete mapsWindow.plateWatchGoogleMapsReady;
      tag.remove();
      script = undefined;
      reject(new Error('Google Maps could not load'));
    };
    const timeout = window.setTimeout(fail, 10000);
    mapsWindow.plateWatchGoogleMapsReady = () => {
      window.clearTimeout(timeout);
      delete mapsWindow.plateWatchGoogleMapsReady;
      resolve();
    };
    mapsWindow.gm_authFailure = () => {
      authFailed = true;
      if (mapsWindow.plateWatchGoogleMapsReady) fail();
      for (const listener of authListeners) listener();
    };
    tag.onerror = fail;
    document.head.append(tag);
  });
  return script;
}
