import type { SignForForm } from '../../../../src/lib/signForm';

/** One line on how the sign's photo was read, above the rows it filled in. */
export function SignStatus({ sign }: { sign: SignForForm }) {
  const lines: string[] = [];
  if (sign.state === 'reading') lines.push('Reading the sign in the photo…');
  else if (sign.state === 'failed') lines.push('The photo could not be read. Type the restriction in from the photo.');
  else {
    const { rows, already, differs } = sign;
    const filled = rows.restrictions.length + rows.signs.length;
    if (filled) lines.push('The fields outlined in gold were read from the photo. Check them against it.');
    if (already.length) lines.push(`Already on this list: ${already.join('; ')}.`);
    const known = filled + already.length + differs.length > 0;
    if (rows.unread) lines.push(known ? `${rows.unread === 1 ? 'Another sign' : `${rows.unread} more signs`} in the photo could not be read. Add ${rows.unread === 1 ? 'it' : 'them'} from the photo.` : 'The sign in the photo could not be read. Type the restriction in from the photo.');
    else if (!known) lines.push('Nothing could be read from the photo. Type the restriction in from the photo.');
  }
  if (!lines.length) return null;
  return (
    <div role="status" data-testid="kerb-sign-status" data-state={sign.state} className="grid gap-0.5 rounded-lg border border-civic-accent/60 bg-civic-accent/10 px-4 py-2.5 text-sm">
      {lines.map((l) => <span key={l}>{l}</span>)}
    </div>
  );
}
