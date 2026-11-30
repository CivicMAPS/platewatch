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

/** Load on the first history map, then share the SDK across views. */
export function loadGoogleMaps(): Promise<MapsLibraries> {
  if (!key || authFailed) return Promise.reject(new Error('Google Maps is unavailable'));
  if (loading) return loading;
  const mapsWindow: MapsWindow = window;
  loading = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const params = new URLSearchParams({
      key, v: 'quarterly', loading: 'async', callback: 'plateWatchGoogleMapsReady', auth_referrer_policy: 'origin',
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.referrerPolicy = 'origin';
    script.async = true;

    const settle = (ok: boolean) => {
      window.clearTimeout(timeout);
      delete mapsWindow.plateWatchGoogleMapsReady;
      if (ok) resolve();
      else {
        script.remove();
        reject(new Error('Google Maps could not load'));
      }
    };
    const timeout = window.setTimeout(() => settle(false), 10000);
    mapsWindow.plateWatchGoogleMapsReady = () => settle(true);
    mapsWindow.gm_authFailure = () => {
      authFailed = true;
      if (mapsWindow.plateWatchGoogleMapsReady) settle(false);
      for (const listener of authListeners) listener();
    };
    script.onerror = () => settle(false);
    document.head.append(script);
  }).then(async () => {
    const [maps, marker] = await Promise.all([
      google.maps.importLibrary('maps'),
      google.maps.importLibrary('marker'),
    ]);
    if (authFailed) throw new Error('Google Maps authorisation failed');
    return { ...maps, ...marker };
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
