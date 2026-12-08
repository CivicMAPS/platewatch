/**
 * Type-to-complete picker (field test 2026-12-08 item 3): a text field with the matching options
 * below it while it has focus, prefix matches first, in list order (makes: best-selling first).
 * Tapping an option sets it; typed text that matches an option is spelled as on the list.
 */
import { html, nothing, type TemplateResult } from 'lit-html';
import { canonicalOption, complete } from '../lib/vehicle';

export function comboField(o: {
  id: string;
  label: string | TemplateResult;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  placeholder?: string;
  testid?: string;
}): TemplateResult {
  const testid = o.testid ?? o.id;
  const exact = o.options.some((x) => x.toLowerCase() === o.value.trim().toLowerCase());
  const matches = exact ? [] : complete(o.options, o.value);
  return html`<div class="group relative">
    <label class="field-label" for=${o.id}>${o.label}</label>
    <input id=${o.id} class="field" data-testid=${testid} role="combobox" aria-autocomplete="list" aria-controls="${o.id}-options"
      autocomplete="off" autocapitalize="words" maxlength="50" placeholder=${o.placeholder ?? ''}
      .value=${o.value}
      @input=${(e: Event) => o.onChange((e.target as HTMLInputElement).value)}
      @change=${(e: Event) => {
        const typed = (e.target as HTMLInputElement).value;
        const spelled = canonicalOption(o.options, typed);
        if (spelled !== typed) o.onChange(spelled);
      }} />
    ${matches.length
      ? html`<div id="${o.id}-options" role="listbox" data-testid="${testid}-options"
          class="absolute inset-x-0 top-full z-20 mt-1 hidden max-h-60 overflow-auto rounded-md border border-neutral-300 bg-surface shadow-lg group-focus-within:grid">
          ${matches.map((m) => html`<button type="button" role="option" class="min-h-11 px-3 py-2 text-left hover:bg-neutral-100 focus:bg-neutral-100" data-value=${m}
            @mousedown=${(e: Event) => e.preventDefault()}
            @click=${(e: Event) => { o.onChange(m); (e.currentTarget as HTMLElement).blur(); }}>${m}</button>`)}
        </div>`
      : nothing}
  </div>`;
}
