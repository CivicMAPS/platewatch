import { describe, expect, it } from 'vitest';
import { PRINT_REASON_MAX, printFailure } from '../src/lib/printFailure';

describe('printFailure', () => {
  it('names the stage and the message the officer saw', () => {
    expect(printFailure('profile', new Error('Check the printer resolution and configured print width.')))
      .toEqual({ stage: 'profile', reason: 'Check the printer resolution and configured print width.' });
  });

  it('keeps the plugin code', () => {
    const e = Object.assign(new Error('Turn on Bluetooth before printing.'), { code: 'NOT_SENT' });
    expect(printFailure('send', e)).toEqual({ stage: 'send', code: 'NOT_SENT', reason: 'Turn on Bluetooth before printing.' });
  });

  it('accepts a plain string and folds whitespace', () => {
    expect(printFailure('stock', '  Check the council\n and sensor ')).toEqual({ stage: 'stock', reason: 'Check the council and sensor' });
  });

  it('cuts long messages and says unknown when there is none', () => {
    expect(printFailure('layout', new Error('x'.repeat(500))).reason).toHaveLength(PRINT_REASON_MAX);
    expect(printFailure('label', {})).toEqual({ stage: 'label', reason: 'unknown' });
    expect(printFailure('label', null)).toEqual({ stage: 'label', reason: 'unknown' });
  });
});

it('distinguishes a connection failure from an interrupted write', () => {
  for (const stage of ['connect', 'write']) {
    expect(printFailure('send', { data: { stage, ms: 52, error: 'IOException' } }))
      .toMatchObject({ native: stage, nativeMs: 52, error: 'IOException' });
  }
});
