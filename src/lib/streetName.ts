const streetSuffixes: Record<string, string> = {
  st: 'street', rd: 'road', ave: 'avenue', pl: 'place', ln: 'lane', pde: 'parade', dr: 'drive',
  cres: 'crescent', tce: 'terrace', blvd: 'boulevard', hwy: 'highway', cl: 'close', ct: 'court',
};

/** Preserve the street type: Smith Road and Smith Street can be distinct streets. */
export function permitStreet(value: string): string {
  return value.trim().toLowerCase().replace(/[’‘]/g, "'").replace(/\./g, '').replace(/\s+/g, ' ')
    .replace(/\b[a-z]+$/, (suffix) => streetSuffixes[suffix] ?? suffix);
}
