/**
 * Why a print failed, for diagnostics (16/12/2026: a notice print failed 1 ms after it started and the
 * export could not say which check stopped it). The stage is the step that threw; the reason is the
 * message the officer saw. Every print-path message is fixed wording (app checks and the Zebra plugin),
 * never the notice, the plate or the printer's address, and it is cut short all the same.
 */
export type PrintStage = 'printer' | 'profile' | 'stock' | 'layout' | 'label' | 'send';

export const PRINT_REASON_MAX = 160;

/**
 * Native stages the Zebra plugin reports with a rejection (workplan 17/12/2026, P0.2): where in
 * Android the job stopped, from the adapter to the readiness snapshot after the write.
 */
export const NATIVE_PRINT_STAGES = ['permission', 'adapter', 'device', 'bond', 'connect', 'language', 'identify', 'ready', 'validate', 'write', 'status'] as const;
export type NativePrintStage = (typeof NATIVE_PRINT_STAGES)[number];

export interface PrintFailure {
  stage: PrintStage;
  code?: string;
  reason: string;
  /** The plugin's own stage, when the native side stopped the job. */
  native?: NativePrintStage;
  /** Milliseconds the native side spent before it stopped. */
  nativeMs?: number;
  /** The Java exception's class name only (e.g. IOException): never its message, which can hold an address. */
  error?: string;
}

export function printFailure(stage: PrintStage, e: unknown): PrintFailure {
  const code = typeof (e as { code?: unknown } | null)?.code === 'string' ? (e as { code: string }).code : undefined;
  const message = e instanceof Error ? e.message : typeof e === 'string' ? e : typeof (e as { message?: unknown } | null)?.message === 'string' ? (e as { message: string }).message : '';
  const reason = message.replace(/\s+/g, ' ').trim().slice(0, PRINT_REASON_MAX) || 'unknown';
  const data = (e as { data?: Record<string, unknown> } | null)?.data;
  const native = (NATIVE_PRINT_STAGES as readonly string[]).includes(data?.stage as string) ? (data!.stage as NativePrintStage) : undefined;
  const nativeMs = typeof data?.ms === 'number' && Number.isFinite(data.ms) && data.ms >= 0 ? Math.round(data.ms) : undefined;
  const error = typeof data?.error === 'string' && /^[A-Za-z][A-Za-z0-9]{0,59}$/.test(data.error) ? data.error : undefined;
  return { stage, ...(code ? { code } : {}), reason, ...(native ? { native } : {}), ...(nativeMs !== undefined ? { nativeMs } : {}), ...(error ? { error } : {}) };
}
