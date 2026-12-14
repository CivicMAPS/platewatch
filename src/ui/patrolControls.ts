import { html, nothing } from 'lit-html';
import { icon } from './components';

export function patrolControls(options: {
  zone?: string;
  assigned: boolean;
  status: string;
  retry?: () => void;
  navigate: (path: string) => void;
  inspect: () => void;
}) {
  const button = 'grid h-12 w-12 place-items-center rounded-full border border-primary-light bg-primary-dark text-white shadow-lg';
  return html`
    <div class="absolute left-3 right-20 top-3 z-20 flex max-w-md flex-col items-start gap-2 font-mono text-xs font-bold">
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
    </div>
    <nav class="absolute right-3 top-3 z-20 flex flex-col gap-2" aria-label="Map navigation">
      <button class=${button} aria-label="Back to Home" @click=${() => options.navigate('/') }>${icon('back')}</button>
      <button class=${button} aria-label="Settings" @click=${() => options.navigate('/settings')}>${icon('settings')}</button>
    </nav>`;
}
