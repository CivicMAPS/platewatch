// Pay-your-fine portal: one page for every council branch, at /pay/<council>/<branch>/.
// Everything from the server is set with textContent, never HTML. The number and the plate go in
// request bodies only, never in a URL, and are kept for this page view only.

const parts = location.pathname.split('/').filter(Boolean); // ['pay', council, branch]
const API = `/api/public/pay/${encodeURIComponent(parts[1] || '')}/${encodeURIComponent(parts[2] || '')}`;
const $app = document.getElementById('app');
const S = { info: null, number: '', plate: '', notice: null, error: null, busy: false, photoUrls: new Map() };

const ROLE = { scan: 'Number plate', vehicle: 'Vehicle', plate: 'Number plate', signage: 'Signage', tyre_valve: 'Tyre valve', context: 'Position in the space', other: 'Photo' };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

const money = (cents) => `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Every time in the council's time zone, wherever the payer is. A due date is a calendar date.
const tz = () => (S.info && S.info.timeZone) || 'Australia/Melbourne';
const day = (v) => {
  if (!v) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T12:00:00Z`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return new Date(v).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: tz() });
};
const when = (v) => (v ? new Date(v).toLocaleString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz() }) : '—');

async function call(path, body, opts = {}) {
  const res = await fetch(API + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (opts.blob) {
    if (!res.ok) return null;
    return res.blob();
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw new Error((data && data.message) || 'Something went wrong. Try again.');
  return data;
}

const who = () => ({ number: S.number, plate: S.plate });

function render() {
  $app.replaceChildren(S.notice ? noticeView() : findView());
}

function findView() {
  const number = h('input', { name: 'number', required: true, inputmode: 'numeric', autocomplete: 'off', value: S.number, 'aria-describedby': 'number-hint' });
  const plate = h('input', { name: 'plate', required: true, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', value: S.plate, maxlength: 12 });
  const submit = h('button', { class: 'btn primary', type: 'submit', disabled: S.busy }, S.busy ? 'Finding your notice…' : 'Find my notice');
  return h('form', { class: 'card stack', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    S.number = number.value.replace(/[\s-]/g, '');
    S.plate = plate.value.trim().toUpperCase();
    if (!/^\d{20}$/.test(S.number)) { S.error = 'The infringement number is the 20 digits printed on your notice.'; return render(); }
    if (!S.plate) { S.error = 'Enter the number plate shown on your notice.'; return render(); }
    S.busy = true; S.error = null; render();
    try { S.notice = await call('/notice', who()); } catch (err) { S.error = err.message; }
    S.busy = false; render();
  } },
    h('h2', {}, 'Find your notice'),
    S.error ? h('div', { class: 'notice alert', role: 'alert' }, S.error) : null,
    h('label', { class: 'f' }, 'Infringement number', h('span', { class: 'hint', id: 'number-hint' }, '20 digits, printed near the top of your notice'), number),
    h('label', { class: 'f' }, 'Number plate', plate),
    h('div', {}, submit));
}

function noticeView() {
  const n = S.notice;
  const status = { unpaid: 'Unpaid', paid: 'Paid', withdrawn: 'Withdrawn' }[n.state];
  const loc = n.location && [n.location.street, n.location.fromStreet && n.location.toStreet ? `between ${n.location.fromStreet} and ${n.location.toStreet}` : null, n.location.suburb].filter(Boolean).join(', ');
  return h('div', {},
    n.test ? h('div', { class: 'notice test' }, 'TEST - NOT A VALID NOTICE') : null,
    h('section', { class: 'card' },
      h('div', { class: 'row' }, h('span', { class: `status ${n.state}` }, status), h('span', { class: 'muted small mono' }, n.displayNumber)),
      n.state === 'unpaid' && n.amountCents ? h('div', {}, h('div', { class: 'amount' }, money(n.amountCents)), h('div', { class: 'small' }, `Due by ${day(n.dueDate)}`)) : null,
      n.state === 'paid' ? h('div', { class: 'notice good' }, `Paid${n.paidAt ? ` on ${day(n.paidAt)}` : ''}. Thank you, there is nothing more to do.`) : null,
      n.state === 'withdrawn' ? h('div', { class: 'notice info' }, 'This notice has been withdrawn. You do not need to pay it.') : null,
      h('dl', { class: 'kv' },
        h('dt', {}, 'Number plate'), h('dd', { class: 'mono' }, n.plate || S.plate),
        h('dt', {}, 'Offence'), h('dd', {}, [n.offence.code, n.offence.wording].filter(Boolean).join(' – ') || '—'),
        h('dt', {}, 'When'), h('dd', {}, when(n.offenceAt || n.issuedAt)),
        loc ? [h('dt', {}, 'Where'), h('dd', {}, loc)] : null,
        h('dt', {}, 'Issued'), h('dd', {}, when(n.issuedAt)))),
    n.state === 'unpaid' ? payView(n) : null,
    n.photos.length ? h('section', { class: 'card' }, h('h2', {}, 'Photos taken when the notice was issued'), h('div', { class: 'photos' }, n.photos.map(photo))) : null,
    n.copy.length ? h('section', { class: 'card' }, h('details', {}, h('summary', {}, 'Copy of your notice'), h('pre', { class: 'copy' }, n.copy.join('\n')))) : null,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { S.notice = null; S.error = null; S.photoUrls.forEach((u) => URL.revokeObjectURL(u)); S.photoUrls.clear(); render(); } }, 'Look up another notice')));
}

function photo(p) {
  const caption = `${ROLE[p.role] || 'Photo'} · ${when(p.capturedAt)}`;
  const fig = h('figure', {}, h('div', { class: 'muted small' }, 'Loading…'), h('figcaption', {}, caption));
  const have = S.photoUrls.get(p.id);
  const show = (u) => fig.replaceChildren(u ? h('img', { src: u, alt: caption }) : h('div', { class: 'muted small' }, 'Photo not available yet'), h('figcaption', {}, caption));
  if (have) show(have);
  else call('/photo', { ...who(), photoId: p.id }, { blob: true }).then((b) => {
    const u = b ? URL.createObjectURL(b) : null;
    if (u) S.photoUrls.set(p.id, u);
    show(u);
  }).catch(() => show(null));
  return fig;
}

function payView(n) {
  const open = n.payments[0];
  if (open) return instructionsView(n, open);
  if (!n.amountCents) return h('section', { class: 'card' }, h('h2', {}, 'Pay'), h('p', {}, 'Contact the council for the amount to pay.'));
  if (!n.providers.length) {
    return h('section', { class: 'card' }, h('h2', {}, 'Pay'), h('p', {}, 'Online payment is not available for this notice yet. Use one of the other ways to pay printed on your notice.'));
  }
  return h('section', { class: 'card' },
    h('h2', {}, 'How would you like to pay?'),
    S.error ? h('div', { class: 'notice alert', role: 'alert' }, S.error) : null,
    h('div', { class: 'methods' }, n.providers.map((p) => h('button', { class: 'btn', disabled: S.busy, onclick: () => start(p.kind) },
      h('span', {}, p.label, p.kind === 'payid' ? h('span', { class: 'muted small' }, ' · from your banking app') : null), h('span', { 'aria-hidden': 'true' }, '›')))));
}

async function start(kind) {
  S.busy = true; S.error = null; render();
  try {
    const { payment } = await call('/payments', { ...who(), provider: kind });
    S.notice.payments = [payment, ...S.notice.payments.filter((p) => p.id !== payment.id)];
  } catch (err) { S.error = err.message; }
  S.busy = false; render();
}

function copyButton(text, label) {
  return h('button', { class: 'btn', type: 'button', onclick: async (e) => {
    try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select and copy'; }
  } }, `Copy ${label}`);
}

function detail(label, value, copy, mono = true) {
  return h('div', { class: 'pay-detail' }, h('span', { class: 'label' }, label), h('div', { class: 'row' }, h('span', { class: mono ? 'value mono' : 'value' }, value), copy ? copyButton(value, copy) : null));
}

function instructionsView(n, p) {
  const i = p.instructions || {};
  const reported = p.status === 'reported';
  const others = n.providers.filter((x) => x.kind !== p.provider);
  return h('section', { class: 'card' },
    S.error ? h('div', { class: 'notice alert', role: 'alert' }, S.error) : null,
    p.provider === 'payid' ? [
      h('h2', {}, 'Pay with PayID'),
      reported
        ? h('div', { class: 'notice good' }, 'Thank you. The council will match your payment to this notice when it reaches its account, and this page will then show Paid. Keep the receipt from your bank until then.')
        : h('ol', { class: 'steps' },
          h('li', {}, 'Open your banking app and choose to pay someone by PayID (email).'),
          h('li', {}, 'Enter the PayID below. Check your bank shows the payee name below before you pay.'),
          h('li', {}, 'Pay the exact amount and enter the reference exactly as shown, so the council can match it to your notice.')),
      detail('PayID (email)', i.payId, 'PayID'),
      detail('Payee name', i.payeeName, null, false),
      detail('Amount', money(p.amountCents), null),
      detail('Reference', p.reference, 'reference'),
      reported ? null : h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: S.busy, onclick: () => report(p) }, 'I have made the payment')),
      h('p', { class: 'small muted' }, 'If your bank shows a different payee name, do not pay. Contact the council.'),
    ] : null,
    p.provider === 'test' ? [
      h('h2', {}, 'Test payment'),
      h('div', { class: 'notice test' }, 'Development only: no money moves.'),
      detail('Amount', money(p.amountCents)),
      detail('Reference', p.reference),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: S.busy, onclick: () => simulate(p) }, 'Simulate a successful payment')),
    ] : null,
    !reported && others.length ? h('p', { class: 'small' }, 'Or pay another way: ', others.map((o) => h('button', { class: 'btn link', onclick: () => start(o.kind) }, o.label))) : null);
}

async function report(p) {
  S.busy = true; S.error = null; render();
  try {
    const { payment } = await call(`/payments/${encodeURIComponent(p.id)}/reported`, who());
    S.notice.payments = S.notice.payments.map((x) => (x.id === payment.id ? payment : x));
  } catch (err) { S.error = err.message; }
  S.busy = false; render();
}

async function simulate(p) {
  S.busy = true; S.error = null; render();
  try {
    await call(`/payments/${encodeURIComponent(p.id)}/simulate`, who());
    S.notice = await call('/notice', who());
  } catch (err) { S.error = err.message; }
  S.busy = false; render();
}

// The help column beside the flow, as on the council's Pay / Apply / Request page.
function renderSide() {
  const i = S.info;
  document.getElementById('side').replaceChildren(
    h('section', { class: 'card side-card' },
      h('h2', {}, 'You will need'),
      h('ul', { class: 'ticks' },
        h('li', {}, 'The 20-digit infringement number from your notice'),
        h('li', {}, 'The number plate of the vehicle'))),
    h('section', { class: 'card side-card' },
      h('h2', {}, 'Other things you can do'),
      h('ul', { class: 'links' },
        i.reviewPath ? h('li', {}, h('a', { href: i.reviewPath }, 'Request a review of a notice')) : null,
        h('li', {}, h('a', { href: '../' }, 'All payments and requests')))),
    h('section', { class: 'card side-card' },
      h('h2', {}, 'Paying safely'),
      h('p', { class: 'small' }, 'Check the payee name your bank shows matches the one on this page. We never ask for your card number, bank login or a one-time code.')));
}

call('/info').then((info) => {
  S.info = info;
  document.getElementById('council').textContent = info.councilName;
  document.getElementById('branch').textContent = info.branchName ? `${info.branchName} fines` : '';
  if (info.branchName) document.getElementById('crumb-here').textContent = `Pay a ${info.branchName.toLowerCase()} fine`;
  document.title = `Pay an infringement notice · ${info.councilName}`;
  renderSide();
  render();
}).catch(() => {
  $app.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Payment page not found'), h('p', {}, 'Check the link printed on your notice.')));
});
