// The council's Pay / Apply / Request page, at /pay/<council>/: one section per branch, each with
// the services that branch offers. Built from the server's answers with textContent, never HTML.

const council = location.pathname.split('/').filter(Boolean)[1] || '';
const $sections = document.getElementById('sections');
const $quick = document.getElementById('quick');
const SVG = 'http://www.w3.org/2000/svg';

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

// Line icons drawn here (no images): a car for parking, a document for anything else.
const ICONS = {
  parking: ['M5 16h14', 'M6 16l1.5-5.5A2 2 0 0 1 9.4 9h5.2a2 2 0 0 1 1.9 1.5L18 16', 'M4 16v3h3v-3', 'M17 16v3h3v-3'],
  other: ['M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 12h5', 'M10 16h5'],
};
function icon(kind) {
  const s = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '28', height: '28', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico' })) s.setAttribute(k, v);
  for (const d of ICONS[kind] || ICONS.other) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

async function json(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function card(title, text, action, href) {
  return h('article', { class: 'svc' },
    h('h3', {}, title),
    h('p', {}, text),
    h('a', { class: 'btn primary', href }, action));
}

function section(s, info, open) {
  const name = s.branchName;
  const kind = /park/i.test(s.branch) ? 'parking' : 'other';
  const methods = (info && info.providers) || [];
  const cards = [
    card('Pay a fine', methods.length
      ? `Pay online by ${methods.map((m) => m.label).join(' or ')}. You will need the infringement number and the number plate.`
      : 'Find your notice and see the amount to pay. Other ways to pay are printed on your notice.', 'Pay a fine', s.link),
    card('Check your notice', 'See what was recorded, when and where, and the photos taken when the notice was issued.', 'Find my notice', s.link),
    info && info.reviewPath ? card('Request a review', 'Think the notice should not have been issued? Ask the council to review it before the due date.', 'Request a review', info.reviewPath) : null,
  ];
  const d = h('details', { class: 'acc', open },
    h('summary', {}, icon(kind), h('span', { class: 'acc-title' }, `${name} fines`), h('span', { class: 'chev', 'aria-hidden': 'true' })),
    h('div', { class: 'svc-grid' }, cards));
  return d;
}

function quick(label, href) {
  return h('li', {}, h('a', { href }, h('span', {}, label), h('span', { class: 'chev-r', 'aria-hidden': 'true' })));
}

async function main() {
  const hub = await json(`/api/public/pay/${encodeURIComponent(council)}`);
  document.querySelectorAll('[data-council]').forEach((el) => { el.textContent = hub.councilName; });
  document.querySelectorAll('[data-council-crumb]').forEach((el) => { el.textContent = hub.councilName; });
  document.title = `Pay, apply or request · ${hub.councilName}`;
  const infos = await Promise.all(hub.services.map((s) => json(`/api/public/pay/${encodeURIComponent(council)}/${encodeURIComponent(s.branch)}/info`).catch(() => null)));
  $sections.replaceChildren(
    ...hub.services.map((s, i) => section(s, infos[i], i === 0)),
    h('details', { class: 'acc' },
      h('summary', {}, icon('other'), h('span', { class: 'acc-title' }, 'Paying safely'), h('span', { class: 'chev', 'aria-hidden': 'true' })),
      h('div', { class: 'prose' },
        h('p', {}, 'Payments made here go to the council\'s own account. Before you pay, your bank shows you the payee name: check it matches the name on this page.'),
        h('p', {}, 'These pages never ask for your card number, your bank login or a one-time code. If a message asks for those, do not reply.'))));
  const review = infos.find((x) => x && x.reviewPath);
  $quick.replaceChildren(...[
    ...hub.services.map((s) => quick(`Pay a ${s.branchName.toLowerCase()} fine`, s.link)),
    review ? quick('Request a review', review.reviewPath) : null,
    ...hub.services.slice(0, 1).map((s) => quick('See the photos on my notice', s.link)),
  ].filter(Boolean));
}

main().catch(() => {
  $sections.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Page not found'), h('p', {}, 'Check the link printed on your notice.')));
});
