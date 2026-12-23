import { describe, expect, it } from 'vitest';
import { plateFromLines, type TextLine } from '../src/lib/nativeOcr';

const line = (text: string, x: number, y: number, width: number, height: number): TextLine => ({ text, x, y, width, height });
const image = { width: 1200, height: 400 };

describe('plate from ML Kit lines', () => {
  it('picks the plate over the state slogan and dealer text around it', () => {
    const r = plateFromLines(
      [
        line('CITY MOTORS', 40, 20, 260, 30),
        line('1AB 2CD', 300, 120, 600, 150),
        line('VIC - THE EDUCATION STATE', 350, 300, 500, 30),
      ],
      image,
    );
    expect(r.plate).toBe('1AB2CD');
    expect(r.candidates[0]).toBe('1AB2CD');
    expect(r.rawText).toContain('1AB 2CD');
    expect(r.engine).toBe('mlkit');
  });

  it('prefers the larger plate characters to small text in the middle of the frame', () => {
    const r = plateFromLines([line('NO 55', 560, 190, 80, 20), line('XYZ789', 100, 60, 500, 140)], image);
    expect(r.plate).toBe('XYZ789');
  });

  it('drops the VIC triangle read as X between the groups (field test 1QRX6QX)', () => {
    const r = plateFromLines([line('1QR X 6QX', 300, 120, 600, 150), line('VICTORIA - THE EDUCATION STATE', 350, 300, 500, 30)], image);
    expect(r.plate).toBe('1QR6QX');
  });

  it('drops a plate-frame edge read as a leading E (field test EQXS987)', () => {
    expect(plateFromLines([line('EQXS 987', 300, 120, 600, 150)], image).plate).toBe('QXS987');
  });

  it('returns no plate when nothing plate-like was read', () => {
    expect(plateFromLines([], image).plate).toBe('');
    expect(plateFromLines([line('A', 600, 200, 20, 20)], image).plate).toBe('');
  });
});

describe('make from the whole saved frame (field test item 7)', () => {
  it('reads a badge above the plate, outside the guide, and scales the plate box to the decoded image', async () => {
    const { makeFromFrameLines } = await import('../src/lib/nativeOcr');
    // Frame 1000x2000 decoded at half size; plate box given in frame pixels.
    const lines = [line('TOYOTA', 180, 300, 80, 20), line('1AB2CD', 150, 400, 150, 50)];
    const make = makeFromFrameLines(lines, { width: 500, height: 1000 }, { width: 1000, height: 2000 }, { x: 300, y: 800, width: 300, height: 100 }, '1AB2CD');
    expect(make).toMatchObject({ make: 'Toyota', why: 'read' });
  });

  it("ignores another vehicle's badge far from the plate", async () => {
    const { makeFromFrameLines } = await import('../src/lib/nativeOcr');
    const lines = [line('MAZDA', 10, 10, 60, 20)];
    expect(makeFromFrameLines(lines, image, image, { x: 600, y: 300, width: 150, height: 50 }, '1AB2CD')).toMatchObject({ make: '', why: 'too_far' });
  });
});
