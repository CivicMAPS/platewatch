/**
 * The Google Maps browser key for the console image (Live and the sighting drawer). It is public once
 * built (it is in the console's script), so Google restricts it by website, but it is not kept in the
 * repository. A deploy without it stops: the console would fall back to a plain plan and nobody would be told.
 */
export function mapsKeyFor(setting: string, value: string | undefined): string | undefined {
  if (setting !== 'on' && setting !== 'off') throw new Error('googleMaps must be on or off.');
  if (setting === 'off') return undefined;
  const key = value?.trim() ?? '';
  if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) throw new Error('Set PLATEWATCH_GOOGLE_MAPS_KEY to the console\'s Google Maps browser key (deploy/aws/README.md), or pass -c googleMaps=off to deploy without the map.');
  return key;
}
