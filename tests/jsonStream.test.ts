import { describe, expect, it } from 'vitest';
import { blobText, streamJsonObject } from '../src/lib/jsonStream';

/** Run the stream over `json` cut into pieces of `size` characters. */
async function run(json: string, size: number, stream = new Set(['scans', 'dismissed'])) {
  const values: Record<string, unknown> = {};
  const elements: [string, unknown][] = [];
  const chunks: string[] = [];
  for (let i = 0; i < json.length; i += size) chunks.push(json.slice(i, i + size));
  await streamJsonObject(chunks, stream, (k, v) => { values[k] = v; }, (k, e) => elements.push([k, e]));
  return { values, elements };
}

const doc = {
  schema: 'platewatch.backup', version: 2, n: -1.5e3, t: true, f: false, z: null, empty: {},
  lists: [{ id: 'L1', name: 'Quote " and \\ backslash, {braces} [brackets] é 🚗' }],
  scans: [{ id: 's1', image: `data:image/jpeg;base64,${'A'.repeat(5000)}`, nested: { a: [1, { b: '}' }] } }, { id: 's2', text: 'a\\"b' }],
  dismissed: [],
  tail: 7,
};

describe('streaming a large JSON object (large backup restore)', () => {
  it('gives every top-level value and every streamed element, whatever the chunk size', async () => {
    const json = JSON.stringify(doc, null, 1);
    for (const size of [1, 2, 3, 7, 64, 4096, json.length]) {
      const { values, elements } = await run(json, size);
      const { scans, dismissed, ...rest } = doc;
      expect(values).toEqual(rest);
      expect(elements).toEqual(scans.map((s) => ['scans', s]));
      expect(dismissed).toEqual([]);
    }
  });

  it('streams nothing for an empty object and a value that is not an array', async () => {
    expect(await run('{}', 1)).toEqual({ values: {}, elements: [] });
    expect((await run('{"scans":null}', 2)).values).toEqual({ scans: null });
  });

  it('rejects anything but one well-formed object', async () => {
    for (const bad of ['', '[]', '{', '{"a":1', '{"a":1,}', '{"a" 1}', '{"scans":[1,]}', '{"a":1}x', 'not json', '{"a":tru}'])
      await expect(run(bad, 3), bad).rejects.toThrow('File is not valid JSON.');
  });

  it('decodes a Blob chunk by chunk, multi-byte characters across chunk ends included', async () => {
    const text = `{"v":"${'é🚗'.repeat(50_000)}"}`;
    let out = '';
    for await (const s of blobText(new Blob([text]))) out += s;
    expect(out).toBe(text);
  });
});
