/** A position from a handset: metres of accuracy and the time, when known. */
export type Fix = { lat: number; lng: number; accuracyM?: number | null; at?: number };
