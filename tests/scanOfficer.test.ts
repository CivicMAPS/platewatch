// Review R06: the capturing officer is kept apart from the officer who sends the scan.
import { expect, it } from 'vitest';
import { scanOfficer, verifiedOfficer } from '../server/scanOfficer';

it('keeps the officer at the shutter; verified when the sender is the same officer, else kept as claimed', () => {
  expect(scanOfficer({ officerNumber: '5123' }, '', undefined)).toEqual({ officer: '5123', source: 'capture' });
  expect(scanOfficer({ officerNumber: '5123' }, '', '05123')).toEqual({ officer: '5123', source: 'capture' });
  // A shared handset: A captured, B is signed in to send it. A is kept, not verified; B is the uploader.
  expect(scanOfficer({ officerNumber: '5123' }, '', '4471')).toEqual({ officer: null, source: 'claimed', claimed: '5123' });
});

it('a scan captured before 1.6.7 has an unknown officer; an older handset sends the officer at send time', () => {
  expect(scanOfficer({ officerNumber: '' }, '', '4471')).toEqual({ officer: null, source: null });
  expect(scanOfficer({}, '4471', undefined)).toEqual({ officer: '4471', source: 'upload' });
  expect(scanOfficer({}, '', '4471')).toEqual({ officer: '4471', source: 'upload' });
  expect(scanOfficer(undefined, '', undefined)).toEqual({ officer: null, source: null });
});

it('review round 13: an account or device with no officer number ("unknown") verifies no officer', () => {
  expect(verifiedOfficer(undefined, 'unknown')).toBeUndefined();
  expect(verifiedOfficer('', ' unknown ')).toBeUndefined();
  expect(verifiedOfficer('unknown', '4471')).toBe('4471');
  expect(verifiedOfficer(' 5123 ', '4471')).toBe('5123');
  // A capture by 5123 sent where the sender's number is not held: the capture officer, not "claimed".
  expect(scanOfficer({ officerNumber: '5123' }, '', verifiedOfficer(undefined, 'unknown'))).toEqual({ officer: '5123', source: 'capture' });
});
