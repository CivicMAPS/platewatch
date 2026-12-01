/**
 * Loads the council's offence table from the host (EnforcementMAPS, or the field-test backend) at
 * start and after the backend changes (OQ30-8). The last table is kept on the device so labels are
 * right offline; without one, PlateWatch's built-in labels are used.
 */
import { host } from './host';
import { setCouncilOffenceLabels } from './offence';

const KEY = 'platewatch-offence-table';

export async function loadOffenceTable(): Promise<void> {
  try {
    const cached = localStorage.getItem(KEY);
    if (cached) setCouncilOffenceLabels(JSON.parse(cached) as { code: string; label: string }[]);
  } catch {
    /* storage unavailable: built-in labels */
  }
  const h = host();
  if (!h?.offenceTable) return;
  try {
    const rows = await h.offenceTable();
    setCouncilOffenceLabels(rows);
    try {
      localStorage.setItem(KEY, JSON.stringify(rows));
    } catch {
      /* not cached: next start uses the host again */
    }
  } catch {
    /* host unreachable: keep the cached or built-in labels */
  }
}
