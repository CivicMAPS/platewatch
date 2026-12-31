import { html, nothing } from 'lit-html';
import { icon } from './components';

/** The map's round control, as in EnforcementMAPS; the caller gives the size. */
export const mapRound = 'grid place-items-center rounded-full border border-primary-light bg-primary-dark text-white shadow-lg';

export function patrolControls(options: {
  street?: { heading: string; side?: string; name: string; detail: string; open: () => void };
  zone?: string;
  assigned: boolean;
  status: string;
  retry?: () => void;
  recentre: { following: boolean; ready: boolean; run: () => void };
  navigate: (path: string) => void;
  back: () => void;
  inspect: () => void;
}) {
  const button = `${mapRound} h-12 w-12`;
  return html`
    <div class="pointer-events-none [&>*]:pointer-events-auto absolute left-3 right-20 top-3 z-20 flex max-w-md flex-col items-start gap-2 font-mono text-xs font-bold">
      ${options.zone ? html`<button class="flex min-h-11 max-w-full items-center gap-2 rounded-lg border border-primary-light bg-primary-dark px-3 uppercase text-white shadow-lg"
        @click=${options.inspect} data-testid="current-zone">
        <span class="truncate">${options.zone}</span>
        ${options.assigned ? html`<span class="text-accent">Assigned</span>` : nothing}
        ${icon('info', 'h-4 w-4 shrink-0')}
      </button>` : nothing}
      <div class="flex items-center gap-2 rounded-lg border border-primary-light bg-primary-dark px-3 py-2 text-white shadow-lg">
        ${icon('locate', 'h-4 w-4 shrink-0 text-accent')}
        <span role="status" data-testid="map-gps">${options.status}</span>
        ${options.retry ? html`<button class="min-h-11 underline" @click=${options.retry}>Retry</button>` : nothing}
      </div>
      ${options.street ? html`<button class="max-w-full rounded-lg border border-primary-light bg-primary-dark px-3 py-2 text-left text-white shadow-lg"
        data-testid="patrol-street" data-side=${options.street.side ?? ''} @click=${options.street.open}>
        <span class="block text-accent">${options.street.heading}</span>
        <span class="block truncate">${options.street.name}</span>
        <span class="block truncate">${options.street.detail}</span>
      </button>` : nothing}
    </div>
    <nav class="absolute right-3 top-3 z-20 flex flex-col gap-2 landscape:flex-row-reverse" aria-label="Map navigation">
      <button class=${button} aria-label="Back" data-back="page" @click=${options.back}>${icon('back')}</button>
      <button class=${button} aria-label="Settings" @click=${() => options.navigate('/settings')}>${icon('settings')}</button>
      <button class=${`${button} disabled:opacity-50 ${options.recentre.following ? 'ring-2 ring-pending' : ''}`} aria-label=${options.recentre.following ? 'Following your position' : 'Recentre on your position'}
        aria-pressed=${options.recentre.following} ?disabled=${!options.recentre.ready} data-testid="map-recentre" @click=${options.recentre.run}>${icon('locate')}</button>
    </nav>`;
}
