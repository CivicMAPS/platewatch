import { html, nothing } from 'lit-html';
import { council } from '../lib/backend';
import { capabilities, inspectPrinter, lastPrint, printSample, saveStock, stockFor, usableWidth, type Capabilities, type PairedPrinter } from '../lib/printer';
import { effectiveContent, layout, type Stationery } from '../lib/stationery';

const measurements = {
  mediaMm: 'Roll width (mm)', content: 'Content width', header: 'Header', footer: 'Footer',
  length: 'Length (0 continuous)', x: 'Horizontal offset', y: 'Vertical offset',
  quiet: 'Quiet zone', tear: 'Tear target',
};

export function printerControls(update: () => void) {
  let stock: Stationery | undefined;
  let profile: Capabilities | undefined;
  let last: Awaited<ReturnType<typeof lastPrint>>;
  let message = '';
  let busy = false;
  let address = '';

  async function load(p: PairedPrinter) {
    address = p.address;
    message = '';
    stock = undefined;
    const values = await Promise.all([stockFor(await council()), capabilities(p), lastPrint(p)] as const);
    if (address === p.address) [stock, profile, last] = values;
    update();
  }

  async function run(p: PairedPrinter, task: () => Promise<string>) {
    if (busy) return;
    busy = true;
    message = 'Working…';
    update();
    try { message = await task(); }
    catch (error) { message = (error as Error).message; }
    finally {
      busy = false;
      last = await lastPrint(p);
      update();
    }
  }

  function view(p: PairedPrinter) {
    const s = stock;
    if (!s || address !== p.address) return nothing;
    const c = profile;
    return html`<fieldset class="grid gap-3 text-sm" ?disabled=${busy}>
      <button class="btn-secondary" @click=${() => run(p, async () => {
        profile = undefined;
        profile = await inspectPrinter(p);
        usableWidth(profile);
        return profile.ready ? 'Connected and ready at inspection.' : 'Connected. Check paper, cover or pending jobs.';
      })}>Inspect printer</button>
      ${c ? html`<p>Last inspection · ${c.model || 'Unknown'} · ${c.manual ? 'Manual (managed) ' + c.manual : c.maximum ? 'Detected' : 'Unverified, 384-dot limit'}
        <br>Firmware ${c.firmware || 'unknown'} · ${c.language || 'language unknown'} · ${c.dpm || '?'} dots/mm
        <br>Maximum ${c.maximum || '?'} · configured ${c.width || '?'} dots · ${c.media || 'unknown media'}
        ${effectiveContent(s, c.width) !== s.content ? html`<br>Using ${effectiveContent(s, c.width)} content dots to keep both 16-dot margins.` : nothing}
        <br>Battery ${c.battery || 'unknown'} · ${c.ready ? 'Ready' : 'Readiness unverified'}</p>` : nothing}
      <p>Last job · ${last ? last.outcome + ' ' + last.at : 'none'}</p>
      <details><summary>Stationery · ${s.council} · ${s.id} r${s.revision}</summary>
        <p>Test stock only. All measurements in dots unless marked. Set sensor and tear position on the printer separately.</p>
        <div class="grid grid-cols-2 gap-2">${(Object.keys(measurements) as (keyof typeof measurements)[]).map(k =>
          html`<label class="min-w-0">${measurements[k]}<input class="field" type="number" .value=${String(s[k])}
            @input=${(e: Event) => { s[k] = (e.target as HTMLInputElement).valueAsNumber; }}></label>`)}</div>
        <label>Sensor<select class="field" @change=${(e: Event) => { s.sensor = (e.target as HTMLSelectElement).value as Stationery['sensor']; }}>
          ${['continuous','mark','gap/notch'].map(v => html`<option ?selected=${v === s.sensor}>${v}</option>`)}</select></label>
        <label class="block"><input type="checkbox" .checked=${s.orientation === 'I'} @change=${() => { s.orientation = s.orientation === 'I' ? 'N' : 'I'; }}> Inverted</label>
        ${(['branding','statutory'] as const).map(k => html`<label class="block"><input type="checkbox" .checked=${s[k]}
          @change=${() => { s[k] = !s[k]; }}> Preprinted ${k === 'branding' ? 'heading' : 'statutory terms'}</label>`)}
        <button class="btn-secondary" @click=${() => run(p, async () => {
          layout(s, usableWidth(c));
          await saveStock({ ...s, revision: s.revision + 1 });
          s.revision++;
          return 'Test measurements saved.';
        })}>Save test measurements</button>
      </details>
      <p>TEST PRINT — NOT A VALID INFRINGEMENT<br>Uses saved measurements. Inspect paper before retrying.</p>
      ${(['calibration','representative','stress'] as const).map(kind => html`<button class="btn-secondary"
        @click=${() => run(p, async () => await printSample(s.council, kind) ? 'Physical copy confirmed.' : 'Physical copy unconfirmed.')}>Print ${kind} test</button>`)}
      <p role="status">${message}</p>
    </fieldset>`;
  }
  return { load, view, busy: () => busy };
}
