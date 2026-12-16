/**
 * Why a print failed, for diagnostics (16/12/2026: a notice print failed 1 ms after it started and the
 * export could not say which check stopped it). The stage is the step that threw; the reason is the
 * message the officer saw. Every print-path message is fixed wording (app checks and the Zebra plugin),
 * never the notice, the plate or the printer's address, and it is cut short all the same.
 */
export type PrintStage = 'printer' | 'profile' | 'stock' | 'layout' | 'label' | 'send';

export const PRINT_REASON_MAX = 160;

export function printFailure(stage: PrintStage, e: unknown): { stage: PrintStage; code?: string; reason: string } {
  const code = typeof (e as { code?: unknown } | null)?.code === 'string' ? (e as { code: string }).code : undefined;
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const reason = message.replace(/\s+/g, ' ').trim().slice(0, PRINT_REASON_MAX) || 'unknown';
  return { stage, ...(code ? { code } : {}), reason };
}
