// Customer look-up for an infringement notice: number + registration -> the notice copy, the photos
// attached at issue, the place on a map tile, Pay now (Stripe hosted checkout) and Request a review.
// No inline script or style: the page runs under a strict CSP. Text is set with textContent only.

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const council = (params.get('council') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
const KEY = 'pw.notice.plate';

const GROUNDS = [
  ['incorrect_details', 'The details on the notice are wrong'],
  ['not_an_offence', 'No offence was committed'],
  ['exceptional_circumstances', 'Exceptional circumstances'],
  ['person_unaware', 'I was not aware of the notice (it was not left on the vehicle)'],
  ['other', 'Other'],
];

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}

const money = (cents) => (cents == null ? '—' : new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100));
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const day = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-AU', { dateStyle: 'medium' }) : '—');
const digits = (s) => s.replace(/\D/g, '');

async function api(path, body) {
  const res = await fetch(`/api/public/${encodeURIComponent(council)}/notices/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.message || 'Something went wrong. Try again.'), { status: res.status });
  return json;
}

function showError(target, message) {
  target.textContent = message;
  target.hidden = !message;
}

let current = null; // { number, plate }

async function find(number, plate, banner) {
  const err = $('find-error');
  showError(err, '');
  if (!council) return showError(err, 'This link is missing the council. Use the link printed on your notice.');
  if (number.length !== 20) return showError(err, 'The infringement number has 20 digits.');
  if (!plate.trim()) return showError(err, 'Enter the registration.');
  const button = $('find-form').querySelector('button');
  button.disabled = true;
  try {
    const notice = await api(`${number}/lookup`, { plate });
    current = { number, plate };
    sessionStorage.setItem(KEY, JSON.stringify(current));
    render(notice, banner);
  } catch (e) {
    showError(err, e.message);
  } finally {
    button.disabled = false;
  }
}

function render(n, banner) {
  $('council-name').textContent = n.council || '';
  $('find').hidden = true;
  const out = $('result');
  out.replaceChildren();
  out.hidden = false;
  out.className = 'stack';

  const statusText = { unpaid: 'Unpaid', paid: 'Paid', under_review: 'Under review' }[n.status] || n.status;
  const summary = el('section', { class: 'card' },
    n.test ? el('p', { class: 'test-banner', text: 'Training notice: this is not a real infringement.' }) : null,
    banner ? el('p', { class: banner.ok ? 'notice-ok' : 'error', role: 'status', text: banner.text }) : null,
    el('h1', { text: `Infringement ${n.number}` }),
    el('dl', { class: 'summary' },
      el('div', {}, el('dt', { text: 'Status' }), el('dd', {}, el('span', { class: `pill ${n.status}`, text: statusText }))),
      el('div', {}, el('dt', { text: 'Amount' }), el('dd', { class: 'amount', text: money(n.penaltyCents) })),
      el('div', {}, el('dt', { text: 'Pay by' }), el('dd', { text: day(n.dueDate) })),
      el('div', {}, el('dt', { text: 'Offence' }), el('dd', { text: `Code ${n.offenceCode}` })),
      el('div', {}, el('dt', { text: 'Date and time' }), el('dd', { text: when(n.offenceAt) })),
      n.paidAt ? el('div', {}, el('dt', { text: 'Paid' }), el('dd', { text: when(n.paidAt) })) : null,
      n.review ? el('div', {}, el('dt', { text: 'Review reference' }), el('dd', { text: n.review.reference })) : null,
    ),
    actions(n),
  );
  out.append(summary);

  if (n.review && n.review.status === 'submitted') {
    out.append(el('section', { class: 'card' },
      el('h2', { text: 'Your review request' }),
      el('p', { text: `We received your request on ${when(n.review.submittedAt)}. The council will write to you with its decision. You can still pay the notice while it is being reviewed.` })));
  }

  out.append(placeCard(n.location));
  out.append(photosCard(n.photos));
  out.append(copyCard(n.notice));
  out.append(el('p', {}, el('button', { type: 'button', onclick: reset, text: 'Look up another notice' })));
}

function actions(n) {
  const wrap = el('div', { class: 'actions' });
  const err = el('p', { class: 'error', role: 'alert', hidden: true });
  if (n.payOnline) {
    const pay = el('button', { type: 'button', class: 'primary', text: `Pay now ${money(n.penaltyCents)}` });
    pay.addEventListener('click', async () => {
      pay.disabled = true;
      showError(err, '');
      try {
        const { url } = await api(`${current.number}/checkout`, { plate: current.plate });
        if (!/^https:\/\/checkout\.stripe\.com\//.test(url)) throw new Error('Online payment is not available right now.');
        location.assign(url);
      } catch (e) {
        showError(err, e.message);
        pay.disabled = false;
      }
    });
    wrap.append(pay);
  } else if (n.status !== 'paid') {
    const why = {
      overdue: 'The due date has passed. Contact the council to pay this notice.',
      not_configured: 'Online payment is not available for this notice. Contact the council.',
      test_notice: 'Training notices cannot be paid.',
    }[n.payOnlineReason] || 'Online payment is not available for this notice. Contact the council.';
    wrap.append(el('p', { class: 'muted', text: why }));
  }
  if (n.canRequestReview) {
    wrap.append(el('button', { type: 'button', text: 'Request a review', onclick: (e) => { e.target.disabled = true; wrap.after(reviewForm(n)); } }));
  }
  return el('div', {}, wrap, err);
}

function reviewForm(n) {
  const err = el('p', { class: 'error', role: 'alert', hidden: true });
  const grounds = el('select', { name: 'grounds', required: true },
    el('option', { value: '', text: 'Choose…' }), GROUNDS.map(([v, t]) => el('option', { value: v, text: t })));
  const explanation = el('textarea', { name: 'explanation', maxlength: 4000, required: true });
  const name = el('input', { name: 'name', maxlength: 120, autocomplete: 'name', required: true });
  const email = el('input', { name: 'email', type: 'email', maxlength: 200, autocomplete: 'email', required: true });
  const phone = el('input', { name: 'phone', type: 'tel', maxlength: 30, autocomplete: 'tel' });
  const submit = el('button', { type: 'submit', class: 'primary', text: 'Send review request' });
  const form = el('form', { class: 'card', novalidate: true },
    el('h2', { text: 'Request a review' }),
    el('p', { class: 'muted', text: 'Tell the council why the notice should be withdrawn. Include anything that supports your request. The council replies in writing.' }),
    el('label', {}, 'Grounds', grounds),
    el('label', {}, 'Why should the notice be reviewed?', explanation),
    el('label', {}, 'Your name', name),
    el('label', {}, 'Email', email),
    el('label', {}, 'Phone (optional)', phone),
    submit, err);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError(err, '');
    submit.disabled = true;
    try {
      const r = await api(`${current.number}/review`, {
        plate: current.plate, grounds: grounds.value, explanation: explanation.value.trim(),
        name: name.value.trim(), email: email.value.trim(), phone: phone.value.trim() || undefined,
      });
      const notice = await api(`${current.number}/lookup`, { plate: current.plate });
      render(notice, { ok: true, text: `Review request sent. Your reference is ${r.reference}.` });
    } catch (ex) {
      showError(err, ex.message);
      submit.disabled = false;
    }
  });
  return form;
}

function placeCard(loc) {
  const words = [loc.street, loc.fromStreet && loc.toStreet ? `between ${loc.fromStreet} and ${loc.toStreet}` : null, loc.side ? `(${loc.side} side)` : null, loc.suburb]
    .filter(Boolean).join(' ');
  const card = el('section', { class: 'card' }, el('h2', { text: 'Where' }));
  const place = el('div', { class: 'place' }, el('p', { text: words || 'Location not recorded.' }));
  if (loc.point) place.prepend(mapTile(loc.point));
  card.append(place);
  return card;
}

/** OpenStreetMap tiles at zoom 17, centred on the offence point, with a pin. No map library, no cookies. */
function mapTile({ lat, lng }) {
  const z = 17, size = 256, w = 320, h = 240;
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const tx = Math.floor(x), ty = Math.floor(y);
  // Pixel offset of the point inside the 3x3 block whose centre tile holds it.
  const px = (x - tx + 1) * size, py = (y - ty + 1) * size;
  const box = el('div', { class: 'map', role: 'img', 'aria-label': 'Map of where the offence occurred' });
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const img = el('img', { src: `https://tile.openstreetmap.org/${z}/${(tx + dx + n) % n}/${ty + dy}.png`, alt: '', referrerpolicy: 'no-referrer' });
      img.style.left = `${Math.round((dx + 1) * size - px + w / 2)}px`;
      img.style.top = `${Math.round((dy + 1) * size - py + h / 2)}px`;
      box.append(img);
    }
  }
  const pin = el('span', { class: 'pin', 'aria-hidden': 'true' });
  pin.style.left = `${w / 2}px`;
  pin.style.top = `${h / 2}px`;
  box.append(pin);
  return el('figure', { class: 'mapfig' }, box,
    el('figcaption', { class: 'attrib muted' }, '© ', el('a', { href: 'https://www.openstreetmap.org/copyright', rel: 'noopener', target: '_blank', text: 'OpenStreetMap' }), ' contributors'));
}

function photosCard(photos) {
  const card = el('section', { class: 'card' }, el('h2', { text: 'Photos' }));
  if (!photos.length) {
    card.append(el('p', { class: 'muted', text: 'No photos are attached to this notice.' }));
    return card;
  }
  card.append(el('p', { class: 'muted', text: 'These are the photos attached to the notice when it was issued. Links expire after 15 minutes; look the notice up again to refresh them.' }));
  card.append(el('div', { class: 'photos' }, photos.map((p) => {
    const img = el('img', { src: p.url, alt: p.title || 'Photo', loading: 'lazy' });
    const link = el('a', { href: p.url, target: '_blank', rel: 'noopener' }, img);
    img.addEventListener('error', () => link.replaceWith(el('p', { class: 'muted photo-missing', text: 'This photo is not available yet. Try again later.' })));
    return el('figure', {}, link,
      el('figcaption', {}, el('strong', { text: p.title || 'Photo' }), el('br'), el('span', { class: 'muted', text: when(p.capturedAt) })));
  })));
  return card;
}

function copyCard(lines) {
  const card = el('section', { class: 'card' }, el('h2', { text: 'Copy of the notice' }));
  if (!lines || !lines.length) {
    card.append(el('p', { class: 'muted', text: 'A copy of the notice is not available online. Contact the council for a copy.' }));
    return card;
  }
  const copy = el('div', { class: 'copy' });
  for (const l of lines) copy.append(l.kind === 'rule' ? el('hr') : el('div', { text: l.text }));
  card.append(copy, el('p', {}, el('button', { type: 'button', text: 'Print', onclick: () => window.print() })));
  return card;
}

function reset() {
  sessionStorage.removeItem(KEY);
  current = null;
  $('result').hidden = true;
  $('find').hidden = false;
  history.replaceState(null, '', `?council=${encodeURIComponent(council)}`);
}

$('number').addEventListener('input', (e) => {
  const d = digits(e.target.value).slice(0, 20);
  e.target.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
});
$('find-form').addEventListener('submit', (e) => {
  e.preventDefault();
  find(digits($('number').value), $('plate').value);
});

// Coming back from Stripe: the number is in the address, the registration in this tab's session only.
const back = params.get('payment');
const number = digits(params.get('number') || '');
if (number) $('number').value = number.replace(/(\d{4})(?=\d)/g, '$1 ');
let saved = null;
try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { saved = null; }
if (number && saved && saved.number === number) {
  const banner = back === 'done'
    ? { ok: true, text: 'Thank you. Your payment is being confirmed; the status changes to Paid within a minute.' }
    : back === 'cancelled' ? { ok: false, text: 'Payment cancelled. Nothing was charged.' } : null;
  find(number, saved.plate, banner);
}
