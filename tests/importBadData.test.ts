import { describe, expect, it } from 'vitest';
import { CSV_TEMPLATES, parseImportFile, planImport } from '../src/lib/importer';

// Owner 28/12/2026: bad data in a file is reported, never accepted in silence. Made-up plates and streets.
const read = (...lines: string[]) => parseImportFile(lines.join('\n'), 'x.csv');
const permitHeader = 'list_name,plate,valid_from,valid_to';

describe('dates that do not exist', () => {
  it.each(['2027-02-31', '31/02/2027', '2027-13-01', '2027-02-29'])('a permit row ending %s is not imported', (date) => {
    const r = read(permitHeader, `COPP-RPA-24,ZZZ999,,${date}`, 'COPP-RPA-24,ZZZ998,,2027-12-31');
    expect(r.issues).toEqual([{ file: 'x.csv', row: 2, message: `valid_to "${date}" is not a real date.` }]);
    expect(r.drafts.flatMap((d) => (d.kind === 'allow' ? d.list.entries.map((e) => e.plate) : []))).toEqual(['ZZZ998']);
  });
  it('valid_from is checked too, and a real leap day is accepted', () => {
    expect(read(permitHeader, 'L,ZZZ999,2027-04-31,').issues[0]!.message).toBe('valid_from "2027-04-31" is not a real date.');
    expect(read(permitHeader, 'L,ZZZ999,2028-02-29,2028-12-31').issues).toEqual([]);
  });
  it('dates in the wrong order say so', () => {
    expect(read(permitHeader, 'L,ZZZ999,2027-12-31,2027-01-01').issues[0]!.message).toBe('valid_from is after valid_to.');
  });
  it('a refused row leaves the permit already held as it was', () => {
    const held = planImport(read(permitHeader, 'L,ZZZ999,,2027-12-31').drafts, [], { updateExisting: true }).created;
    const p = planImport(read(permitHeader, 'L,ZZZ999,,2027-02-31', 'L,ZZZ998,,').drafts, held, { updateExisting: true });
    expect(p.updated[0]).toMatchObject({ entries: [{ plate: 'ZZZ999', validTo: '2027-12-31' }, { plate: 'ZZZ998' }] });
  });
});

describe('plates over 10 characters', () => {
  it.each([['permit', 'list_name,plate', ''], ['hot', 'list_name,plate,risk_level', ',high']])('are not imported to a %s list', (_, header, rest) => {
    const r = read(header, `L,ZZZZZZZZZZ9${rest}`, `L,ZZZ 999 ZZZ 9${rest}`);
    expect(r.issues).toEqual([{ file: 'x.csv', row: 2, message: 'plate "ZZZZZZZZZZ9" has 11 letters and digits; a number plate has up to 10.' }]);
    expect(r.drafts.flatMap((d) => (d.kind === 'allow' || d.kind === 'hot' ? d.list.entries.map((e) => e.plate) : []))).toEqual(['ZZZ999ZZZ9']);
  });
});

describe('column names', () => {
  const kerb = 'road,between_from,between_to,side,sign_code';
  const kerbRow = 'Example Street,First Street,Second Street,north,2P';
  it.each([
    ['a kerb file', `${kerb},permitarea`, `${kerbRow},24`, 'permitarea', 'permit_area'],
    ['a kerb file', `${kerb},dyas`, `${kerbRow},Mon-Fri`, 'dyas', 'days'],
    ['a permit file', 'list_name,plate,vaild_to', 'L,ZZZ999,2027-12-31', 'vaild_to', 'valid_to'],
    ['a hot list', 'list_name,plate,risk_level,alert_mesage', 'L,ZZZ999,high,x', 'alert_mesage', 'alert_message'],
    ['a disability file', 'plate,kind,expirse', 'ZZZ999,disability,2099-01-01', 'expirse', 'expires'],
    ['a bays file', 'road,between_from,between_to,bay,sidee', 'Example Street,First Street,Second Street,1,north', 'sidee', 'side'],
  ])('%s with a misspelt column (%#) is not imported', (_, header, row, wrong, right) => {
    const r = read(header, row);
    expect(r.issues).toEqual([{ file: 'x.csv', row: 1, message: `Column "${wrong}" is not recognised: did you mean "${right}"? Nothing in this file was imported.` }]);
    expect(r.drafts).toEqual([]);
    expect(r.permits ?? []).toEqual([]);
  });
  it('a column PlateWatch has no use for is listed, and the file still imports', () => {
    const r = read(`${kerb},segment_sequence,`, `${kerbRow},7,`);
    expect(r.issues).toEqual([]);
    expect(r.unusedColumns).toEqual(['segment_sequence']);
    expect(r.drafts).toHaveLength(1);
  });
  it('a second spelling of a column the file has is only listed', () => {
    const r = read(`${kerb},days,day`, `${kerbRow},Mon-Fri,Monday`);
    expect([r.issues, r.unusedColumns, r.drafts.length]).toEqual([[], ['day'], 1]);
  });
  it.each(['list_name,plate,risklvl,risks', 'list_name,plate,risk_levl', 'list_name,plate,alert_message'])('a hot list without its risk_level column is not read as permits (%s)', (header) => {
    const r = read(header, 'Officer safety,ZZZ999,high,Aggressive');
    expect(r.issues[0]!.message).toMatch(/risk_level/);
    expect(r.drafts).toEqual([]);
  });
  it('templates and older column names are all recognised', () => {
    for (const kind of Object.keys(CSV_TEMPLATES) as (keyof typeof CSV_TEMPLATES)[]) {
      const r = parseImportFile(`${CSV_TEMPLATES[kind].header}\n${CSV_TEMPLATES[kind].example}`, 'x.csv', Date.parse('2026-12-28T00:00:00Z'));
      expect([kind, r.issues, r.unusedColumns]).toEqual([kind, [], undefined]);
    }
    expect(read('list_name,plate,vehicle,body_type,color,rpa,streets', 'L,ZZZ999,Mazda,suv,White,24,').unusedColumns).toBeUndefined();
    expect(read('street,from_street,to_street,side,sign,minutes,grace,suburb,sub_from,sub_to', 'Example Street,A Street,B Street,north,2P,120,5,,,').unusedColumns).toBeUndefined();
  });
});
