// PlateWatch console — CommandMAPS stand-in (development and field testing). docs/BACKEND.md.
// Everything that came from a device (plates, notes, names) is set with textContent, never HTML.

const $app = document.getElementById('app');
const S = { auth: null, mode: 'development', tab: 'live', selected: null, data: {}, timer: null, tick: null };
const ROLE_LABEL = { officer: 'Officer', dispatch: 'Dispatch', team_supervisor: 'Team supervisor', compliance_lead: 'Compliance lead' };
/** The officer's answer on the hot-list pop-up (Dismiss sends safe_clear; Confirmed sends interaction). */
const RESPONSE_LABEL = { safe_clear: 'SAFE & CLEAR', interaction: 'INTERACTION', code1: 'CODE 1' };
const isManager = () => S.auth && (S.auth.role === 'team_supervisor' || S.auth.role === 'compliance_lead');
/** Review R07: a notice's class, fixed when issued; only the server's mode class is acted on. */
const CASE_CLASS = { operational: 'Operational', test: 'Test notice (not valid)', unknown: 'Unknown (not acted on)', legacy: 'From before classes (not acted on until a supervisor classes it)' };
const ALERT_STATUS = { active: ['alert', 'Active'], radio_requested: ['alert', 'Radio response requested'], resolved: ['active', 'Resolved — officer OK'], escalated: ['inactive', 'Escalated to Code 1'], acknowledged: ['alert', 'Acknowledged'], cleared: ['active', 'Cleared'], cancelled: ['inactive', 'Cancelled'] };
const OPEN = new Set(['active', 'radio_requested', 'acknowledged']);
const INF_PILL = { allocated: ['pending', 'Allocated'], issued: ['issued', 'PIN issued'], cancelled: ['inactive', 'Cancelled'], void_requested: ['alert', 'Void requested'], voided: ['inactive', 'Voided'], paid: ['active', 'Paid'], rejected: ['alert', 'Rejected'] };
const SERVICE_LABEL = { hand: 'Handed to the driver', affix: 'Affixed to the vehicle', post: 'Post' };
const PHOTO_ROLE = { vehicle: 'Vehicle', plate: 'Number plate', signage: 'Signage', tyre_valve: 'Tyre valve', context: 'Position in the space', notice_affixed: 'Notice on the windscreen', other: 'Photo' };
const VOID_LABEL = { officer_error: 'Officer error', permit_displayed: 'Permit displayed', incorrect_offence: 'Incorrect offence', incorrect_vehicle_details: 'Incorrect vehicle details', non_conforming_signage: 'Non-conforming signage', other: 'Other' };
const VARIANT_LABEL = { no_payment: 'No valid payment', expired_session: 'Paid session expired (702e)', unknown: 'Unknown (no payment check)', '': '—' };

/* ───────────── DOM ───────────── */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v; // CSSOM: allowed by the console's CSP (no inline style attributes)
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const pill = (tone, text) => h('span', { class: `pill ${tone}` }, text);
const plate = (p) => h('span', { class: 'plate' }, p || '—');
const pad = (n) => String(n).padStart(2, '0');
const stamp = (v) => { if (v === null || v === undefined) return '—'; const d = new Date(v); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const clock = (v) => { const d = new Date(v); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const fmtIN = (n) => (n && n.length === 20 ? `${n.slice(0, 5)} ${n.slice(5, 11)} ${n.slice(11, 14)} ${n.slice(14, 18)} ${n.slice(18)}` : n);
const where = (l) => (l ? h('span', { class: 'mono' }, `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}${l.accuracyM ? ` ±${Math.round(l.accuracyM)} m` : ''}`) : 'no GPS fix');
const mapLink = (l) => (l ? h('a', { href: `https://www.openstreetmap.org/?mlat=${l.lat}&mlon=${l.lng}#map=19/${l.lat}/${l.lng}`, target: '_blank', rel: 'noopener noreferrer' }, 'Map') : null);

function toast(msg) {
  document.querySelectorAll('.toast').forEach((x) => x.remove());
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
}

/* ───────────── API ───────────── */
/** An account session (WS4 S1b) replaces the console token and the roster pick (legacy, D31). */
function authHeaders() {
  if (S.auth.session) return { 'X-PlateWatch-Session': S.auth.session, ...(S.auth.context ? { 'X-CivicMAPS-Context': S.auth.context } : {}) };
  return { Authorization: `Bearer ${S.auth.token}`, ...(S.auth.staffId ? { 'X-Staff-Id': S.auth.staffId } : {}) };
}
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { ...authHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error((data && data.message) || `HTTP ${res.status}`);
    // The server's reason (e.g. duplicate_name) and details, for screens that answer a refusal.
    err.status = res.status; err.code = data && data.error; err.details = data && data.details;
    throw err;
  }
  return data;
}
async function imageUrl(path) {
  const res = await fetch(path, { headers: authHeaders() });
  if (!res.ok) return null;
  return URL.createObjectURL(await res.blob());
}
function img(path, caption) {
  const fig = h('figure', {}, h('div', { class: 'muted small' }, 'Loading…'), h('figcaption', {}, caption));
  imageUrl(path).then((u) => fig.replaceChildren(u ? h('img', { src: u, alt: caption }) : h('div', { class: 'muted small' }, 'Not uploaded yet'), h('figcaption', {}, caption)));
  return fig;
}

/* ───────────── Login ───────────── */
/** Account sign-in (WS4 S1b): email or badge number and password. */
function accountLoginView(error) {
  const who = h('input', { required: true, autocomplete: 'username', placeholder: 'Email or badge number' });
  const pass = h('input', { type: 'password', required: true, autocomplete: 'current-password' });
  return h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: who.value.trim(), password: pass.value }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
      S.auth = { session: data.token, account: data.account, contexts: data.contexts };
      afterAccountLogin(pass.value);
    } catch (err) { S.auth = null; render(accountLoginView(err.message)); }
  } },
    h('h2', {}, 'PlateWatch console'),
    error ? h('div', { class: 'notice alert' }, error) : null,
    h('div', { class: 'stack' }, h('label', { class: 'f' }, 'Email or badge number', who), h('label', { class: 'f' }, 'Password', pass),
      h('button', { class: 'btn primary', type: 'submit' }, 'Sign in'),
      h('button', { class: 'btn', type: 'button', 'data-testid': 'legacy-login', onclick: () => render(loginView()) }, 'Use a console token (legacy)')));
}

async function afterAccountLogin(current) {
  if (S.auth.account.mustChangePassword) return render(changePasswordView(current));
  const list = S.auth.contexts || [];
  if (!list.length) { S.auth = null; return render(accountLoginView('Your account has no context yet. Ask your compliance lead.')); }
  if (list.length > 1 && !S.auth.context) return render(contextPickView());
  S.auth.context = S.auth.context || list[0].id;
  try {
    const me = await api('GET', '/api/console/me');
    Object.assign(S.auth, { role: me.role, name: me.name, team: me.team, branch: me.branch, council: me.council, radioEscalateSeconds: me.radioEscalateSeconds, testIssues: !!me.testIssues, timeZone: me.timeZone });
    sessionStorage.setItem('pw-console', JSON.stringify(S.auth));
    start();
  } catch (err) { S.auth = null; render(accountLoginView(err.message)); }
}

function changePasswordView(current, error) {
  const next = h('input', { type: 'password', required: true, minlength: 12, autocomplete: 'new-password' });
  return h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/auth/change-password', { currentPassword: current, newPassword: next.value });
      S.auth.account.mustChangePassword = false;
      afterAccountLogin();
    } catch (err) { render(changePasswordView(current, err.message)); }
  } },
    h('h2', {}, 'Choose your password'),
    h('p', { class: 'muted small' }, 'At least 12 characters.'),
    error ? h('div', { class: 'notice alert' }, error) : null,
    h('div', { class: 'stack' }, h('label', { class: 'f' }, 'New password', next), h('button', { class: 'btn primary', type: 'submit' }, 'Save')));
}

function contextPickView() {
  const pick = h('select', {}, S.auth.contexts.map((c) => h('option', { value: c.id }, `${c.councilName} · ${c.branchName}`)));
  return h('form', { class: 'card login', onsubmit: (e) => { e.preventDefault(); S.auth.context = pick.value; afterAccountLogin(); } },
    h('h2', {}, 'Where are you working?'),
    h('div', { class: 'stack' }, h('label', { class: 'f' }, 'Council and branch', pick), h('button', { class: 'btn primary', type: 'submit' }, 'Continue')));
}

/** Legacy (D31): step 1 console token; step 2 who you are, from the roster (or bootstrap the first manager). */
function loginView(error) {
  const token = h('input', { type: 'password', autocomplete: 'off', required: true });
  return h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    S.auth = { token: token.value.trim() };
    try {
      const dir = await api('GET', '/api/console/directory');
      if (S.mode === 'oidc') {
        const me = await api('GET', '/api/console/me');
        Object.assign(S.auth, me);
        sessionStorage.setItem('pw-console', JSON.stringify(S.auth));
        start();
      } else render(dir.bootstrap ? bootstrapView(dir) : pickView(dir));
    } catch (err) { S.auth = null; render(loginView(err.message)); }
  } },
    h('h2', {}, 'PlateWatch console'),
    h('p', { class: 'muted small' }, S.mode === 'oidc' ? 'Use a console access token issued by your identity provider.' : 'Development sign-in · CommandMAPS field-test console'),
    error ? h('div', { class: 'notice alert' }, error) : null,
    h('div', { class: 'stack' }, h('label', { class: 'f' }, S.mode === 'oidc' ? 'OIDC access token' : 'Development console token', token), h('button', { class: 'btn primary', type: 'submit' }, 'Continue'),
      S.accounts ? h('button', { class: 'btn', type: 'button', onclick: () => render(accountLoginView()) }, 'Sign in with an account') : null));
}

function pickView(dir, error) {
  const who = h('select', { required: true }, dir.staff.map((x) => h('option', { value: x.id }, `${x.name} · ${ROLE_LABEL[x.role]}${x.team ? ` · team ${x.team}` : ''} (${x.id})`)));
  return h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    S.auth.staffId = who.value;
    try {
      const me = await api('GET', '/api/console/me');
      Object.assign(S.auth, { role: me.role, name: me.name, team: me.team, branch: me.branch, council: me.council, radioEscalateSeconds: me.radioEscalateSeconds, testIssues: !!me.testIssues, timeZone: me.timeZone });
      sessionStorage.setItem('pw-console', JSON.stringify(S.auth));
      start();
    } catch (err) { render(pickView(dir, err.message)); }
  } },
    h('h2', {}, 'Who are you?'),
    error ? h('div', { class: 'notice alert' }, error) : null,
    h('div', { class: 'stack' }, h('label', { class: 'f' }, 'Staff member', who), h('button', { class: 'btn primary', type: 'submit' }, 'Sign in')));
}

function bootstrapView(dir, error) {
  const id = h('input', { required: true, placeholder: 'Staff number' });
  const name = h('input', { required: true, placeholder: 'Name' });
  const role = h('select', {}, h('option', { value: 'team_supervisor' }, 'Team supervisor'), h('option', { value: 'compliance_lead' }, 'Compliance lead'));
  const team = h('input', { placeholder: 'Team (supervisors)' });
  const branch = h('input', { value: 'parking' });
  return h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault();
    try {
      await api('POST', '/api/console/staff', { id: id.value, name: name.value, role: role.value, team: team.value, branch: branch.value });
      render(pickView(await api('GET', '/api/console/directory')));
    } catch (err) { render(bootstrapView(dir, err.message)); }
  } },
    h('h2', {}, 'Set up the roster'),
    h('p', { class: 'muted small' }, 'The roster is empty. Add the first manager (team supervisor or compliance lead); they then add everyone else under Roster.'),
    error ? h('div', { class: 'notice alert' }, error) : null,
    h('div', { class: 'stack' }, h('label', { class: 'f' }, 'Staff number', id), h('label', { class: 'f' }, 'Name', name), h('label', { class: 'f' }, 'Role', role), h('label', { class: 'f' }, 'Team', team), h('label', { class: 'f' }, 'Branch', branch),
      h('button', { class: 'btn primary', type: 'submit' }, 'Create')));
}

function render(node) { $app.replaceChildren(node); }

/* ───────────── Shell ───────────── */
const TABS = [['live', 'Live'], ['infringements', 'Infringements'], ['posting', 'To post'], ['sightings', 'Sightings'], ['analytics', '701 / 702'], ['payments', 'Paid sessions (test)'], ['reviews', 'Review requests'], ['online', 'Online payments'], ['pay', 'Pay portal'], ['roster', 'Roster'], ['lists', 'Lists'], ['tags', 'Tagged vehicles'], ['devices', 'Devices'], ['duty', 'Duty'], ['accounts', 'Accounts'], ['audit', 'Audit']];
/** Top bar: Live on its own (officer safety, one click), the rest in three menus. */
const GROUPS = [
  ['operational', 'Operational', ['infringements', 'posting', 'reviews', 'online', 'pay', 'sightings', 'lists', 'tags', 'payments']],
  ['staff', 'Staff', ['roster', 'duty', 'accounts', 'devices']],
  ['review', 'Audit / review', ['analytics', 'audit']],
];
const TAB_LABEL = Object.fromEntries(TABS);
const isLead = () => S.auth && S.auth.session && S.auth.role === 'compliance_lead';
const ROLE_ACCOUNT = { OFFICER: 'Officer', DISPATCHER: 'Dispatch', TEAM_SUPERVISOR: 'Team supervisor', COMPLIANCE_LEAD: 'Compliance lead' };

async function refresh() {
  try {
    const [summary, alerts] = await Promise.all([api('GET', '/api/console/summary'), api('GET', '/api/console/alerts')]);
    S.data.summary = summary;
    S.data.alerts = alerts.alerts;
    if (S.tab === 'infringements') S.data.inf = (await api('GET', '/api/console/infringements')).infringements;
    if (S.tab === 'posting') S.data.posting = (await api('GET', '/api/console/posting-queue')).infringements;
    if (S.tab === 'sightings') S.data.scans = (await api('GET', '/api/console/scans?limit=200')).scans;
    if (S.tab === 'devices') S.data.devices = (await api('GET', '/api/console/devices')).devices;
    if (S.tab === 'tags') S.data.tags = await api('GET', '/api/console/tags');
    if (S.tab === 'lists') S.data.lists = await api('GET', '/api/console/lists');
    if (S.tab === 'pay') {
      const [pay, list] = await Promise.all([api('GET', '/api/console/pay'), api('GET', `/api/console/pay/payments${S.payFilter === 'all' ? '' : '?status=open'}`)]);
      S.data.pay = pay; S.data.payList = list.payments;
    }
    if (S.tab === 'reviews') S.data.reviews = (await api('GET', '/api/console/review-requests')).reviews;
    if (S.tab === 'online') S.data.online = (await api('GET', '/api/console/online-payments')).payments;
    if (S.tab === 'payments') S.data.paid = (await api('GET', '/api/console/paid-sessions')).sessions;
    if (S.tab === 'analytics') S.data.analytics = await api('GET', '/api/console/analytics/offences');
    if (S.tab === 'audit' && isManager()) S.data.audit = (await api('GET', '/api/console/audit')).audit;
    if (S.tab === 'roster') S.data.roster = await api('GET', '/api/console/staff');
    if (S.tab === 'duty') S.data.duty = (await api('GET', '/api/console/duty')).staff;
    if (S.tab === 'accounts' && isLead()) S.data.accounts = await api('GET', '/api/accounts');
    if (S.tab === 'live') {
      S.data.allAlerts = (await api('GET', '/api/console/alerts?scope=all')).alerts;
      S.data.hits = (await api('GET', '/api/console/hits')).hits;
    }
    S.error = null;
  } catch (e) { S.error = e.message; }
  siren();
  // Under someone typing, redraw only the safety banners (forms keep their values): a focused field
  // left unattended must never hide a soft Code 1 or a Code 1.
  const a = document.activeElement;
  if (a && ['INPUT', 'SELECT', 'TEXTAREA'].includes(a.tagName) && a.closest('main')) {
    const current = document.querySelector('.banners');
    if (current) current.replaceWith(banners());
    else draw();
    return;
  }
  draw();
}

/**
 * Banners (S3 3b shape): Code 1 red, always above; soft Code 1 amber, only for its recipients
 * (dispatch and the designated supervisors / compliance lead). Each stays until its life cycle closes.
 */
function banners() {
  const open = (S.data.alerts || []).filter((a) => OPEN.has(a.status) && a.forMe);
  open.sort((x, y) => (x.kind === y.kind ? y.raisedAt - x.raisedAt : x.kind === 'code1' ? -1 : 1));
  return h('div', { class: 'banners', 'aria-live': 'assertive' }, open.map((a) => {
    const code1 = a.kind === 'code1';
    const actions = [];
    if (!code1 && a.status === 'active') actions.push(h('button', { class: 'btn ack', onclick: () => act(a.id, 'acknowledge') }, 'ACKNOWLEDGE — REQUEST RADIO'));
    if (!code1 && a.status === 'radio_requested') {
      actions.push(h('button', { class: 'btn ok', onclick: () => act(a.id, 'radio-ok', { note: prompt('Radio response received. Note (optional):') ?? '' }) }, 'RADIO OK — OFFICER SAFE'));
      actions.push(h('button', { class: 'btn danger', onclick: () => confirm('No radio response: escalate to a Code 1 for the whole branch?') && act(a.id, 'escalate', { note: 'No radio response' }) }, 'NO RESPONSE — CODE 1'));
    }
    if (code1 && a.status === 'active') actions.push(h('button', { class: 'btn ack', onclick: () => act(a.id, 'acknowledge') }, 'ACKNOWLEDGE'));
    if (code1) actions.push(h('button', { class: 'btn ack', onclick: () => { const o = prompt('Clear this Code 1. Outcome (required):'); if (o) act(a.id, 'clear', { outcome: o }); } }, 'CLEAR'));
    const since = a.status === 'radio_requested' ? a.acknowledgedAt : a.raisedAt;
    return h('div', { class: `hot-banner ${code1 ? 'code1' : ''}`, role: 'alert', 'data-alert': a.id, 'data-kind': a.kind, 'data-status': a.status },
      h('span', { class: 'beacon', 'aria-hidden': 'true' }),
      h('div', {},
        h('div', { class: 'row' }, h('span', { class: 'label' }, code1 ? 'CODE 1' : 'SOFT CODE 1 · HOT LIST'), a.hit ? plate(a.hit.plate) : null, a.hit?.entry?.riskLevel ? pill('alert', `Risk ${a.hit.entry.riskLevel}`) : null,
          a.status === 'radio_requested' ? pill('alert', `Radio requested by ${a.acknowledgedBy}`) : a.acknowledgedBy ? pill('active', `Ack ${a.acknowledgedBy}`) : null,
          a.officerResponse ? pill('active', `Officer answered ${RESPONSE_LABEL[a.officerResponse] || a.officerResponse}`) : null),
        h('div', { class: 'meta' }, `${a.officerName ? `${a.officerName} · ` : 'Officer '}${a.officerNumber}${a.team ? ` · team ${a.team}` : ''} · `, where(a.location), ' ', mapLink(a.location), ` · ${stamp(a.raisedAt)}`)),
      h('span', { class: 'timer', 'data-since': since }, elapsed(since)),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { S.tab = 'live'; S.selected = { kind: 'alert', id: a.id }; draw(); loadDetail(); } }, 'Open'), actions));
  }));
}
function elapsed(since) { const s = Math.max(0, Math.floor((Date.now() - since) / 1000)); return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`; }

async function act(id, action, body) {
  try { const r = await api('POST', `/api/console/alerts/${encodeURIComponent(id)}/${action}`, body || {}); toast(`Done: ${r.status.replace(/_/g, ' ')}`); } catch (e) { toast(e.message); }
  await refresh();
  if (S.selected?.kind === 'alert') loadDetail();
}

/**
 * Audible alarm until acknowledged (needs one click on the page first): a Code 1 siren, or for a
 * soft Code 1 waiting for this console a softer repeating chime.
 */
let audioCtx = null;
let sirenTimer = null;
let sirenMode = null;
function siren() {
  const mine = (S.data.alerts || []).filter((a) => a.status === 'active' && a.forMe);
  const mode = mine.some((a) => a.kind === 'code1') ? 'code1' : mine.some((a) => a.kind === 'soft_code1') ? 'soft' : null;
  if (mode === sirenMode) return;
  if (sirenTimer) { clearInterval(sirenTimer); sirenTimer = null; }
  sirenMode = mode;
  if (!mode) return;
  const tones = mode === 'code1' ? { type: 'sawtooth', freqs: [980, 740, 980], gain: 0.15, every: 2000 } : { type: 'sine', freqs: [660, 880], gain: 0.1, every: 4000 };
  const beep = () => {
    try {
      audioCtx ??= new AudioContext();
      tones.freqs.forEach((f, i) => {
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.type = tones.type; o.frequency.value = f; g.gain.value = tones.gain;
        o.connect(g).connect(audioCtx.destination); o.start(audioCtx.currentTime + i * 0.3); o.stop(audioCtx.currentTime + i * 0.3 + 0.25);
      });
    } catch { /* no audio */ }
  };
  beep();
  sirenTimer = setInterval(beep, tones.every);
}

function draw() {
  const a = document.activeElement;
  const keep = a && a.dataset && a.dataset.testid && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? { id: a.dataset.testid, start: a.selectionStart, end: a.selectionEnd } : null;
  drawPage();
  if (keep) {
    const el = document.querySelector(`[data-testid="${keep.id}"]`);
    if (el) { el.focus(); try { if (keep.start !== null && keep.start !== undefined) el.setSelectionRange(keep.start, keep.end); } catch { /* not a text field */ } }
  }
}

function drawPage() {
  const s = S.data.summary || {};
  const counts = { live: s.alerts_active, infringements: s.void_requests, devices: s.devices_pending };
  render(h('div', {},
    h('header', { class: 'topbar' },
      h('h1', {}, 'PlateWatch console'),
      h('span', { class: 'small' }, `Council ${S.auth.council || ''} · CommandMAPS stand-in`),
      h('div', { class: 'who' }, `${ROLE_LABEL[S.auth.role]} · ${S.auth.name}${S.auth.team ? ` · team ${S.auth.team}` : ''}`, h('button', { onclick: async () => { if (S.auth.session) await api('POST', '/api/auth/logout').catch(() => {}); sessionStorage.removeItem('pw-console'); location.reload(); } }, 'Sign out'))),
    nav(counts),
    banners(),
    h('main', {}, S.error ? h('div', { class: 'notice alert' }, S.error) : null, VIEWS[S.tab]())));
}

function go(k) { S.tab = k; S.selected = null; S.menu = null; draw(); refresh(); }
function nav(counts) {
  const allowed = (k) => (k !== 'audit' || isManager()) && (k !== 'accounts' || isLead());
  const badge = (n) => (n ? h('span', { class: 'count' }, n) : null);
  return h('nav', { class: 'tabs', 'aria-label': 'Sections' },
    h('button', { 'data-tab': 'live', 'aria-current': S.tab === 'live' ? 'page' : null, onclick: () => go('live') }, 'Live', badge(counts.live)),
    GROUPS.map(([g, label, keys]) => {
      const items = keys.filter(allowed);
      if (!items.length) return null;
      const open = S.menu === g;
      const here = items.includes(S.tab);
      const total = items.reduce((n, k) => n + (Number(counts[k]) || 0), 0);
      return h('div', { class: 'menu' },
        h('button', { 'aria-haspopup': 'true', 'aria-expanded': open ? 'true' : 'false', 'aria-current': here ? 'page' : null, 'data-menu': g,
          onclick: (e) => { e.stopPropagation(); S.menu = open ? null : g; draw(); } },
          label, here ? h('span', { class: 'sub' }, TAB_LABEL[S.tab]) : null, badge(total), h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾')),
        open ? h('div', { class: 'menu-list', role: 'menu' }, items.map((k) =>
          h('button', { role: 'menuitem', 'data-tab': k, 'aria-current': S.tab === k ? 'page' : null, onclick: (e) => { e.stopPropagation(); go(k); } }, TAB_LABEL[k], badge(counts[k])))) : null);
    }));
}
// A menu closes on a click elsewhere or Escape.
document.addEventListener('click', () => { if (S.menu) { S.menu = null; draw(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.menu) { const g = S.menu; S.menu = null; draw(); document.querySelector(`[data-menu="${g}"]`)?.focus(); } });

/* ───────────── Views ───────────── */
const detailBox = h('div');
function selectRow(kind, id) { S.selected = { kind, id }; draw(); loadDetail(); }

const PAY_STATUS = { awaiting_payment: ['pending', 'Awaiting payment'], reported: ['alert', 'Payer says paid'], confirmed: ['active', 'Confirmed'], cancelled: ['inactive', 'Cancelled'] };
const VIEWS = {
  /** The pay-your-fine portal (owner 17/12/2026): this branch's link, its switch, and payments to confirm. */
  pay() {
    const d = S.data.pay;
    if (!d) return h('p', { class: 'muted' }, 'Loading…');
    const lead = S.auth.role === 'compliance_lead';
    const link = `${location.origin}${d.portalPath}`;
    const save = async (kind, settings) => {
      try { await api('PUT', '/api/console/pay/settings', { providers: { [kind]: settings } }); toast('Saved.'); } catch (e) { toast(e.message); }
      refresh();
    };
    const route = (p) => {
      const on = !!p.settings.enabled;
      const fields = [];
      let payId, payee;
      if (p.kind === 'payid') {
        payId = h('input', { type: 'email', value: p.settings.payId || '', placeholder: p.defaultPayId || 'council@example.com.au', disabled: !lead });
        payee = h('input', { value: p.settings.payeeName || '', placeholder: 'Account name the bank shows', disabled: !lead });
        fields.push(h('label', { class: 'f' }, `PayID (email)${p.defaultPayId ? ` · default ${p.defaultPayId}` : ''}`, payId), h('label', { class: 'f' }, 'Payee name', payee));
      }
      const settings = (enabled) => (p.kind === 'payid' ? { enabled, payId: payId.value.trim(), payeeName: payee.value.trim() } : { enabled });
      return h('div', { class: 'card' },
        h('div', { class: 'row' }, h('strong', {}, p.label), p.live ? pill('active', 'On') : on ? pill('alert', 'On, not usable') : pill('inactive', 'Off'),
          h('span', { class: 'muted small' }, p.confirmation === 'staff' ? 'Staff confirm each payment from the bank statement' : 'Confirmed by the provider')),
        p.unavailable ? h('p', { class: 'muted small' }, p.unavailable) : null,
        fields.length ? h('div', { class: 'stack' }, fields) : null,
        lead ? h('div', { class: 'row' },
          p.kind === 'payid' ? h('button', { class: 'btn', onclick: () => save(p.kind, settings(on)) }, 'Save details') : null,
          h('button', { class: `btn ${on ? '' : 'primary'}`, onclick: () => save(p.kind, settings(!on)) }, on ? 'Switch off' : 'Switch on')) : null);
    };
    const confirmPay = async (x) => {
      const ref = prompt(`Bank transaction reference for ${fmtIN(x.number)} (${money(x.amountCents)}, reference ${x.reference}):`);
      if (!ref) return;
      try { await api('POST', `/api/console/pay/payments/${encodeURIComponent(x.id)}/confirm`, { bankReference: ref, amountCents: x.amountCents }); toast('Payment confirmed: the notice is paid.'); } catch (e) { toast(e.message); }
      refresh();
    };
    const cancelPay = async (x) => {
      const note = prompt('Why is this payment cancelled?');
      if (note === null) return;
      try { await api('POST', `/api/console/pay/payments/${encodeURIComponent(x.id)}/cancel`, { note }); toast('Cancelled.'); } catch (e) { toast(e.message); }
      refresh();
    };
    const rows = S.data.payList || [];
    return h('div', { class: 'stack' },
      h('section', { class: 'card' }, h('h2', {}, 'Online payments'),
        h('p', { class: 'small' }, 'Payment page for this branch: ', h('a', { href: d.portalPath, target: '_blank', rel: 'noopener' }, link)),
        h('p', { class: 'muted small' }, 'The same page serves every branch; each has its own link. Payers enter the infringement number and number plate. A notice is marked paid only when a payment is confirmed.',
          lead ? '' : ' Only the compliance lead can switch payment routes on or off.'),
        d.updatedBy ? h('p', { class: 'muted small' }, `Last changed by ${d.updatedBy} on ${stamp(d.updatedAt)}.`) : null),
      d.providers.map(route),
      h('section', { class: 'card' },
        h('div', { class: 'row' }, h('h2', {}, 'Payments'),
          h('button', { class: 'btn', onclick: () => { S.payFilter = S.payFilter === 'all' ? 'open' : 'all'; refresh(); } }, S.payFilter === 'all' ? 'Show open only' : 'Show all')),
        rows.length ? table(['Started', 'Infringement', 'Route', 'Amount', 'Reference', 'Status', ...(isManager() ? [''] : [])], rows.map((x) => [
          stamp(x.createdAt), h('span', { class: 'mono' }, fmtIN(x.number)), x.provider, money(x.amountCents), h('span', { class: 'mono' }, x.reference),
          h('span', {}, pill(...(PAY_STATUS[x.status] || ['inactive', x.status])), x.providerRef ? h('div', { class: 'muted small' }, `${x.providerRef} · ${x.confirmedBy || ''}`) : null),
          ...(isManager() ? [['awaiting_payment', 'reported'].includes(x.status) ? h('div', { class: 'row' },
            x.provider === 'payid' ? h('button', { class: 'btn primary', onclick: () => confirmPay(x) }, 'Confirm received') : null,
            h('button', { class: 'btn', onclick: () => cancelPay(x) }, 'Cancel')) : null] : []),
        ])) : h('p', { class: 'muted' }, 'No payments.')));
  },
  /** WS4 S1b: who is on duty. Staff without an account still count from the Roster's shifts (D35). */
  duty() {
    const rows = S.data.duty || [];
    const act = async (id, on) => { try { await api('POST', `/api/duty/officers/${encodeURIComponent(id)}/${on ? 'sign-on' : 'sign-off'}`, {}); } catch (e) { toast(e.message); } refresh(); };
    return h('section', { class: 'card' }, h('h2', {}, 'Duty'),
      h('p', { class: 'muted small' }, 'Signed on now. Roster-only staff (no account) count from today’s shifts.'),
      table(['Name', 'Role', 'Team', 'Status', ...(isManager() ? [''] : [])], rows.map((x) => [
        x.name, ROLE_LABEL[x.role] || x.role, x.team || '—',
        !x.hasAccount ? pill('inactive', 'Roster only') : x.dutyId ? pill('active', `On since ${clock(x.signedOnAt)}`) : pill('inactive', 'Off'),
        ...(isManager() ? [x.hasAccount ? h('button', { class: 'btn', onclick: () => act(x.id, !x.dutyId) }, x.dutyId ? 'Sign off' : 'Sign on') : null] : []),
      ])));
  },
  /** WS4 S1b: compliance leads manage accounts and grants (D18, D33). */
  accounts() {
    const d = S.data.accounts;
    if (!d) return h('p', { class: 'muted' }, 'Loading…');
    const ctxName = (id) => { const c = d.contexts.find((x) => x.id === id); return c ? `${c.councilName} · ${c.branchName}` : id; };
    const shown = (title, temp) => alert(`${title}\n\nTemporary password: ${temp}\n\nGive it to the person; they must change it when they sign in.`);
    const email = h('input', { type: 'email', required: true, placeholder: 'Email' });
    const name = h('input', { required: true, placeholder: 'Name' });
    const role = h('select', {}, ['OFFICER', 'DISPATCHER', 'TEAM_SUPERVISOR', 'COMPLIANCE_LEAD'].map((r) => h('option', { value: r }, ROLE_ACCOUNT[r])));
    const badge = h('input', { placeholder: 'Badge number (officers)', inputmode: 'numeric' });
    const team = h('input', { placeholder: 'Team' });
    const ctx = h('select', {}, d.contexts.map((c) => h('option', { value: c.id }, `${c.councilName} · ${c.branchName}`)));
    const create = async (e) => {
      e.preventDefault();
      const r = role.value;
      try {
        const out = await api('POST', '/api/accounts', { email: email.value, name: name.value, role: r.endsWith('_LEAD') || r === 'TEAM_SUPERVISOR' ? 'SUPERVISOR' : r, roleTier: r === 'TEAM_SUPERVISOR' || r === 'COMPLIANCE_LEAD' ? r : undefined, badgeNumber: badge.value, team: team.value, contextIds: [ctx.value] });
        shown(`Account created for ${out.account.name}.`, out.temporaryPassword);
      } catch (err) { toast(err.message); }
      refresh();
    };
    const reset = async (a) => { try { shown(`Password reset for ${a.name}.`, (await api('POST', `/api/accounts/${a.id}/reset-password`)).temporaryPassword); } catch (e) { toast(e.message); } };
    const setActive = async (a) => { try { await api('POST', `/api/accounts/${a.id}/active`, { active: !a.active }); } catch (e) { toast(e.message); } refresh(); };
    const revoke = async (a, g) => { try { await api('POST', `/api/accounts/${a.id}/grants/${g.id}/revoke`); } catch (e) { toast(e.message); } refresh(); };
    const grant = async (a, contextId) => { try { await api('POST', `/api/accounts/${a.id}/grants`, { contextId }); } catch (e) { toast(e.message); } refresh(); };
    return h('div', { class: 'stack' },
      h('section', { class: 'card' }, h('h2', {}, 'New account'),
        h('form', { class: 'row', onsubmit: create }, email, name, role, badge, team, ctx, h('button', { class: 'btn primary', type: 'submit' }, 'Create'))),
      h('section', { class: 'card' }, h('h2', {}, 'Accounts'),
        table(['Name', 'Email', 'Badge', 'Role', 'Contexts', ''], d.accounts.map((a) => [
          h('span', {}, a.name, a.active ? null : [' ', pill('inactive', 'Disabled')]), a.email, a.badgeNumber || '—',
          ROLE_ACCOUNT[a.roleTier || a.role] || a.role,
          h('div', {}, a.grants.map((g) => h('div', {}, ctxName(g.contextId), ' ', h('button', { class: 'btn', onclick: () => revoke(a, g) }, 'Remove'))),
            d.contexts.filter((c) => !a.grants.some((g) => g.contextId === c.id)).map((c) => h('button', { class: 'btn', onclick: () => grant(a, c.id) }, `Add ${c.councilName} · ${c.branchName}`))),
          h('div', {}, h('button', { class: 'btn', onclick: () => reset(a) }, 'Reset password'), ' ', h('button', { class: 'btn', onclick: () => setActive(a) }, a.active ? 'Disable' : 'Enable')),
        ]))));
  },
  live() {
    const rows = S.data.allAlerts || [];
    const hits = S.data.hits || [];
    return h('div', { class: 'grid2' },
      h('div', { class: 'stack' },
        h('section', { class: 'card' }, h('h2', {}, 'Officer-safety alerts'),
          h('p', { class: 'muted small' }, 'Soft Code 1: the officer did not answer the hot-list pop-up in time. It goes to dispatch and the officer’s team supervisor (not on shift: every team supervisor on shift and the compliance lead). Acknowledge to request a radio response, then mark the officer safe or escalate to Code 1. Code 1: the whole branch, with the officer’s location.'),
          rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Raised'), h('th', {}, 'Kind'), h('th', {}, 'Officer'), h('th', {}, 'Plate'), h('th', {}, 'Status'))),
            h('tbody', {}, rows.map((a) => h('tr', { class: `clickable ${S.selected?.id === a.id ? 'selected' : ''}`, onclick: () => selectRow('alert', a.id) },
              h('td', { class: 'mono small' }, stamp(a.raisedAt)), h('td', {}, a.kind === 'code1' ? h('span', { class: 'pill code1' }, 'Code 1') : pill('alert', 'Soft Code 1')),
              h('td', { class: 'mono' }, a.officerNumber), h('td', {}, a.hit ? plate(a.hit.plate) : '—'), h('td', {}, pill(...(ALERT_STATUS[a.status] || ['inactive', a.status])))))))
            : h('p', { class: 'muted' }, 'No alerts.')),
        h('section', { class: 'card' }, h('h2', {}, 'Hot-list hits'),
          hits.length ? table(['When', 'Plate', 'Officer', 'Answer', 'Note', 'Where'], hits.map((x) => [stamp(x.at), plate(x.plate), h('span', { class: 'mono' }, x.officerNumber),
            [x.response === 'code1' ? h('span', { class: 'pill code1' }, 'Code 1') : x.response === 'safe_clear' ? pill('active', 'SAFE & CLEAR') : x.response === 'interaction' ? pill('alert', 'INTERACTION') : pill('alert', 'No answer yet'), x.respondedBy && x.respondedBy !== x.officerNumber ? h('span', { class: 'small' }, ` by ${x.respondedBy}`) : null], x.note || '—', h('span', { class: 'small' }, x.entry?.listName || '', ' ', mapLink(x.location))]))
            : h('p', { class: 'muted' }, 'No hits yet.'))),
      h('section', { class: 'card' }, S.selected?.kind === 'alert' ? detailBox : h('p', { class: 'muted' }, 'Select an alert to see the officer’s location, the vehicle profile and the life cycle.')));
  },
  roster() {
    const r = S.data.roster;
    if (!r) return h('p', { class: 'muted' }, 'Loading…');
    const mgr = isManager();
    const f = { id: h('input', { required: true, placeholder: 'Staff number' }), name: h('input', { required: true, placeholder: 'Name' }), role: h('select', {}, Object.entries(ROLE_LABEL).map(([v, l]) => h('option', { value: v }, l))),
      officerNumber: h('input', { placeholder: 'Officers: e.g. 4471', inputmode: 'numeric' }), team: h('input', { placeholder: 'e.g. A' }), branch: h('input', { value: S.auth.branch || 'parking' }) };
    const form = h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/console/staff', Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]))); toast('Saved.'); refresh(); } catch (err) { toast(err.message); }
    } }, h('h2', {}, 'Add or update staff'), h('p', { class: 'muted small' }, 'Same staff number updates the record. Officers need their handset officer number; a team links officers to their team supervisor.'),
      h('div', { class: 'formgrid' }, Object.entries({ id: 'Staff number', name: 'Name', role: 'Role', officerNumber: 'Officer number', team: 'Team', branch: 'Branch' }).map(([k, l]) => h('label', { class: 'f' }, l, f[k]))),
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save')));
    const patrolArea = (x) => {
      const label = x.patrolArea ? `${x.patrolArea.type === 'rpa' ? 'RPA' : 'Zone'} ${x.patrolArea.value}` : 'Unassigned';
      if (!mgr || !x.active || !x.officerNumber) return label;
      const type = h('select', { 'aria-label': `Area type for ${x.name}` },
        [['', 'Unassigned'], ['patrol_zone', 'Patrol zone'], ['rpa', 'RPA']].map(([value, text]) =>
          h('option', { value, selected: (x.patrolArea?.type ?? '') === value }, text)));
      const value = h('input', { 'aria-label': `Area ID for ${x.name}`, value: x.patrolArea?.value ?? '', placeholder: 'Area ID', maxlength: 64, size: 8 });
      return h('form', { class: 'row', 'data-patrol-area': x.id, onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('POST', `/api/console/staff/${encodeURIComponent(x.id)}/patrol-area`, { patrolArea: type.value ? { type: type.value, value: value.value } : null });
          toast('Patrol area saved.');
          refresh();
        } catch (err) { toast(err.message); }
      } }, type, value, h('button', { class: 'btn', type: 'submit' }, 'Save area'));
    };
    return h('div', { class: 'stack' }, mgr ? form : h('div', { class: 'notice' }, 'Team supervisors and the compliance lead manage the roster.'),
      h('section', { class: 'card' }, h('h2', {}, `Roster · on shift ${r.day}`),
        table(['Staff', 'Name', 'Role', 'Officer no.', 'Team', 'Branch', 'Patrol area', 'On shift today'], r.staff.map((x) => [h('span', { class: 'mono' }, x.id), x.name, ROLE_LABEL[x.role], h('span', { class: 'mono' }, x.officerNumber || '—'), x.team || '—', x.branch, patrolArea(x),
          mgr ? h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: x.onShift, 'data-shift': x.id, onchange: async (e) => { try { await api('POST', `/api/console/staff/${encodeURIComponent(x.id)}/shift`, { day: r.day, on: e.target.checked }); } catch (err) { toast(err.message); } refresh(); } }), x.onShift ? 'On shift' : 'Off')
            : x.onShift ? pill('active', 'On shift') : pill('inactive', 'Off')]))));
  },
  infringements() {
    const rows = S.data.inf || [];
    return h('div', { class: 'grid2' },
      h('section', { class: 'card' }, h('h2', {}, 'Infringements'),
        h('p', { class: 'muted small' }, 'Numbers are generated and signed on the officer’s handset; this server only verifies and accepts them. A void with a reissue needs no approval; a void without one needs a supervisor.'),
        rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'I-N'), h('th', {}, 'Plate'), h('th', {}, 'Offence'), h('th', {}, 'Status'), h('th', {}, 'Issued'))),
          h('tbody', {}, rows.map((x) => h('tr', { class: `clickable ${S.selected?.id === x.number ? 'selected' : ''}`, onclick: () => selectRow('inf', x.number) },
            h('td', { class: 'mono small' }, fmtIN(x.number)), h('td', {}, x.plate ? plate(x.plate) : '—'), h('td', { class: 'mono' }, x.offenceCode || '—'),
            h('td', {}, pill(...(INF_PILL[x.status] || ['inactive', x.status]))), h('td', { class: 'mono small' }, stamp(x.issuedAt))))))
          : h('p', { class: 'muted' }, 'No infringements yet.')),
      h('section', { class: 'card' }, S.selected?.kind === 'inf' ? detailBox : h('p', { class: 'muted' }, 'Select an infringement.')));
  },
  posting() {
    const rows = S.data.posting || [];
    return h('section', { class: 'card' }, h('h2', {}, 'Notices to post'),
      h('p', { class: 'muted small' }, 'Infringements the officer chose to serve by post (or changed to post on the street, with the reason). Post the notice to the registered owner, then mark it posted: the time and who posted it go on the life cycle and the evidence package.'),
      rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'I-N'), h('th', {}, 'Plate'), h('th', {}, 'Offence'), h('th', {}, 'Issued'), h('th', {}, 'Officer'), h('th', {}, 'Why post'), h('th', {}, ''))),
        h('tbody', {}, rows.map((x) => h('tr', {},
          h('td', { class: 'mono small' }, fmtIN(x.number)), h('td', {}, x.plate ? plate(x.plate) : '—'), h('td', { class: 'mono' }, x.offenceCode || '—'), h('td', { class: 'mono small' }, stamp(x.issuedAt)),
          h('td', { class: 'mono' }, x.officerNumber || '—'), h('td', { class: 'small' }, x.service?.plannedMethod ? `Changed from ${SERVICE_LABEL[x.service.plannedMethod]}: ${x.service.changeReason}` : 'Chosen at issue'),
          h('td', {}, h('button', { class: 'btn', onclick: () => markPosted(x.number) }, 'Mark posted'))))))
        : h('p', { class: 'muted' }, 'Nothing to post.'));
  },
  sightings() {
    const rows = S.data.scans || [];
    return h('section', { class: 'card' }, h('h2', {}, 'Scans synced from handsets'),
      rows.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Captured'), h('th', {}, 'Plate'), h('th', {}, 'Outcome'), h('th', {}, 'Officer'), h('th', {}, 'Location'), h('th', {}, 'Payment'), h('th', {}, 'Evidence'))),
        h('tbody', {}, rows.map((x) => h('tr', {}, h('td', { class: 'mono small' }, stamp(x.capturedAt)), h('td', {}, plate(x.plate)), h('td', {}, x.outcome,
            x.warning && ['701', '702', '728'].includes(x.warning.offenceCode) && Number.isFinite(x.warning.at)
              ? h('div', { class: 'small' }, `Official warning · ${x.warning.offenceCode} · ${stamp(x.warning.at)} · Officer ${x.warning.officerNumber || '—'}`)
              : null), h('td', { class: 'mono' }, x.officerNumber ? [x.officerNumber, x.officerSource === 'upload' ? h('span', { class: 'small', title: 'Sent by an older handset: the officer when it was sent, not necessarily at capture' }, ' (sender)') : null]
                : x.claimedOfficer ? [x.claimedOfficer, h('span', { class: 'small', title: 'Recorded at capture on a handset another officer was signed in to send from: not verified' }, ' (unverified)')] : '—'),
          h('td', { class: 'small' }, where(x.location), ' ', mapLink(x.location)),
          h('td', { class: 'small' }, x.payment ? `${x.payment.status === 'paid' ? 'Paid' : 'Not found'} · ${x.payment.source}${x.payment.paidTo ? ` to ${clock(x.payment.paidTo)}` : ''}` : '—'),
          h('td', { class: 'small' }, x.hasEvidence ? 'Uploaded' : x.hasThumb ? 'Thumbnail' : '—')))))
        : h('p', { class: 'muted' }, 'Nothing synced yet.'));
  },
  analytics() {
    const a = S.data.analytics;
    if (!a) return h('p', { class: 'muted' }, 'Loading…');
    const total702 = a.byCode.filter((x) => x.offence_code === '702').reduce((n, x) => n + x.n, 0) || 1;
    return h('div', { class: 'grid2' },
      h('section', { class: 'card' }, h('h2', {}, a.caseClass === 'test' ? 'Offences issued · test notices' : 'Offences issued'),
        h('p', { class: 'muted small' }, 'Internal analytics. Legally and on every notice a payment offence is 702; the split below is derived by PlateWatch from the payment check, never chosen by the officer, and never sent to the customer or Fines Victoria.'),
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Code'), h('th', {}, 'Internal'), h('th', {}, 'Count'), h('th', {}, ''))),
          h('tbody', {}, a.byCode.map((x) => h('tr', {}, h('td', { class: 'mono' }, x.offence_code), h('td', {}, x.offence_code === '702' ? VARIANT_LABEL[x.variant] : '—'), h('td', { class: 'mono' }, x.n),
            h('td', { style: 'width:40%' }, x.offence_code === '702' ? h('div', { class: `bar ${x.variant === 'expired_session' ? 'exp' : ''}`, style: `width:${Math.round((x.n / total702) * 100)}%` }) : null))))),
        h('h2', { style: 'margin-top:16px' }, 'Paid session expired — shortfall'),
        h('dl', { class: 'kv' }, h('dt', {}, 'Infringements'), h('dd', { class: 'mono' }, a.shortfall.n), h('dt', {}, 'Average'), h('dd', { class: 'mono' }, `${a.shortfall.avg} min`), h('dt', {}, 'Median'), h('dd', { class: 'mono' }, `${a.shortfall.median} min`), h('dt', {}, 'Longest'), h('dd', { class: 'mono' }, `${a.shortfall.max} min`))),
      h('section', { class: 'card' }, h('h2', {}, '702 by zone and segment'), table(['Zone', 'Segment', 'Internal', 'Count'], a.byZone.map((x) => [x.zone, x.segment, VARIANT_LABEL[x.variant], x.n])),
        h('h2', { style: 'margin-top:16px' }, `702 by hour issued (${a.timeZone || 'council time'})`), table(['Hour', 'Internal', 'Count'], a.byHour.map((x) => [`${pad(x.h)}:00`, VARIANT_LABEL[x.variant], x.n])),
        h('h2', { style: 'margin-top:16px' }, '702 by payment source'), table(['Source', 'Internal', 'Count'], a.bySource.map((x) => [x.source, VARIANT_LABEL[x.variant], x.n]))));
  },
  reviews() {
    const rows = S.data.reviews || [];
    const open = rows.filter((r) => r.status === 'submitted').length;
    return h('section', { class: 'card' }, h('h2', {}, `Review requests${open ? ` · ${open} open` : ''}`),
      h('p', { class: 'muted small' }, 'Sent by customers from the public notice look-up. Closing a request records the outcome on the notice; write to the customer with the decision.'),
      rows.length ? h('div', { class: 'stack' }, rows.map(reviewCard)) : h('p', { class: 'muted' }, 'No review requests.'));
  },
  online() {
    const tone = { paid: 'active', refund_required: 'alert', expired: 'inactive', created: 'pending' };
    const label = { paid: 'Paid', refund_required: 'Refund required', expired: 'Abandoned', created: 'At checkout' };
    return h('section', { class: 'card' }, h('h2', {}, 'Online payments (Stripe)'),
      h('p', { class: 'muted small' }, 'Payments from the public notice look-up, on the council’s connected Stripe account. A payment that arrives after a notice was voided or already paid is kept as Refund required: refund it in the Stripe dashboard.'),
      table(['Notice', 'Plate', 'Amount', 'Status', 'Started', 'Settled', 'Stripe session', 'Note'], (S.data.online || []).map((p) => [
        h('a', { href: '#', class: 'mono', onclick: (e) => { e.preventDefault(); openNotice(p.number); } }, fmtIN(p.number)), plate(p.plate), h('span', { class: 'mono' }, money(p.amountCents)),
        pill(tone[p.status] || 'pending', `${label[p.status] || p.status}${p.livemode ? '' : ' (test)'}`), h('span', { class: 'mono small' }, stamp(p.createdAt)), h('span', { class: 'mono small' }, stamp(p.settledAt)),
        h('span', { class: 'mono small' }, p.sessionId), p.problem || ''])));
  },
  payments() {
    const plateIn = h('input', { required: true, placeholder: '1QR6QX', autocomplete: 'off' });
    const source = h('select', {}, ['easypark', 'paystay', 'meter', 'ticket', 'other'].map((v) => h('option', { value: v }, v)));
    const area = h('input', { placeholder: 'Parking area ID' });
    const segment = h('input', { placeholder: 'Road segment ID' });
    const side = h('select', {}, ['', 'both', 'north', 'south', 'east', 'west', 'centre', 'odd', 'even'].map((value) => h('option', { value }, value || 'Select side')));
    const ref = h('input', { placeholder: '7514', autocomplete: 'off' });
    const now = new Date();
    const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const from = h('input', { type: 'datetime-local', value: local(now), required: true });
    const to = h('input', { type: 'datetime-local', value: local(new Date(now.getTime() + 3600_000)), required: true });
    const form = h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try { await api('POST', '/api/console/paid-sessions', { plate: plateIn.value, source: source.value, sourceRef: ref.value, parkingAreaId: area.value, segmentId: segment.value, side: side.value, paidFrom: new Date(from.value).getTime(), paidTo: new Date(to.value).getTime() }); toast('Paid session created.'); refresh(); } catch (err) { toast(err.message); }
    } }, h('h2', {}, 'Create a paid session (test provider)'),
      h('p', { class: 'muted small' }, 'Synthetic data only. Paid-space scans look up the plate automatically when the test provider is enabled.'),
      h('div', { style: 'display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(160px,1fr))' }, h('label', { class: 'f' }, 'Plate', plateIn), h('label', { class: 'f' }, 'Source', source), h('label', { class: 'f' }, 'Area / meter', ref), h('label', { class: 'f' }, 'Parking area ID', area), h('label', { class: 'f' }, 'Road segment ID', segment), h('label', { class: 'f' }, 'Side', side), h('label', { class: 'f' }, 'Paid from', from), h('label', { class: 'f' }, 'Paid to', to)),
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Create')));
    return h('div', { class: 'grid2' }, form, h('section', { class: 'card' }, h('h2', {}, 'Paid sessions'), table(['Plate', 'Source', 'Ref', 'Location', 'From', 'To', 'By'], (S.data.paid || []).map((p) => [plate(p.plate), p.source, p.sourceRef, [p.parkingAreaId, p.segmentId, p.side].filter(Boolean).join(' · '), stamp(p.paidFrom), stamp(p.paidTo), p.createdBy]))));
  },
  devices() {
    const sup = isManager();
    return h('section', { class: 'card' }, h('h2', {}, 'Handset signing keys'),
      h('p', { class: 'muted small' }, 'A handset’s infringement numbers are accepted only once its key is approved. Production requires hardware key attestation and two-person approval; this development backend takes one team supervisor or the compliance lead.'),
      table(['Key', 'Device', 'Officer', 'Status', 'Registered', 'Last seen', ''], (S.data.devices || []).map((d) => [
        h('span', { class: 'mono' }, d.keyId), h('span', { class: 'small' }, d.label), h('span', { class: 'mono' }, d.officerNumber || '—'),
        d.status === 'approved' ? pill('active', 'Approved') : d.status === 'revoked' ? pill('inactive', 'Revoked') : pill('alert', 'Pending'),
        h('span', { class: 'mono small' }, stamp(d.registeredAt)), h('span', { class: 'mono small' }, stamp(d.lastSeenAt)),
        sup ? h('div', { class: 'row' },
          d.status !== 'approved' ? h('button', { class: 'btn primary', onclick: () => decideDevice(d.keyId, true) }, 'Approve') : null,
          d.status !== 'revoked' ? h('button', { class: 'btn', onclick: () => decideDevice(d.keyId, false) }, 'Revoke') : null) : '',
      ])));
  },
  // WS3 4.3: tags made on handsets; supervisors and above remove one with a reason (audited).
  tags() {
    const sup = isManager();
    const d = S.data.tags || { tags: [], reasons: {} };
    const KIND = { disability: 'Disability permit', px2: 'PX2 permit', emergency: 'Emergency services', permit: 'Resident permit' };
    // A permit tag applies only where its permit does: show the council and area, or the street.
    // A disability / PX2 permit added on a handset: its number, issuing state and expiry.
    // A permit added at the vehicle (owner 15/12/2026): where it applies, then its number and dates.
    const details = (t) => [t.permit && t.permit.state, t.permit && t.permit.number, t.permit && t.permit.validFrom ? `from ${t.permit.validFrom}` : '', t.permit && t.permit.expires ? `exp ${t.permit.expires}` : ''];
    const place = (t) => (t.where
      ? [[t.where.council, t.where.rpa ? `RPA ${t.where.rpa}` : '', t.where.rpa ? '' : t.where.street].filter(Boolean).join(' '), ...(t.source === 'manual' ? [...details(t), 'added at the vehicle'] : [])].filter(Boolean).join(' · ')
      : [...details(t), t.source === 'manual' ? 'added on handset' : ''].filter(Boolean).join(' · '));
    const DEVICE_REASON = { not_confirmed: 'Not confirmed at a vehicle check', removed_on_device: 'Removed on the handset (development)' };
    const f = S.tagForm;
    const form = (t) => h('div', { class: 'stack', 'data-testid': 'tag-remove-form' },
      h('select', { 'aria-label': 'Removal reason', 'data-testid': 'tag-reason', onchange: (e) => { f.reason = e.target.value; } },
        h('option', { value: '' }, 'Choose a reason…'), Object.entries(d.reasons).map(([k, l]) => h('option', { value: k, selected: f.reason === k }, l))),
      h('input', { type: 'text', maxlength: 500, placeholder: 'Note (required for Other)', 'data-testid': 'tag-note', value: f.note, oninput: (e) => { f.note = e.target.value; } }),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', 'data-testid': 'tag-remove-confirm', onclick: () => removeTag(t.key) }, 'Remove tag'),
        h('button', { class: 'btn', onclick: () => { S.tagForm = null; draw(); } }, 'Cancel')));
    return h('section', { class: 'card' }, h('h2', {}, 'Tagged vehicles'),
      h('p', { class: 'muted small' }, 'Plates tagged on handsets after a disability-permit, resident-permit or emergency-services dismissal, and disability or PX2 permits officers added to the permit list (interstate permits). A removal reaches every handset at its next sync.'),
      table(['Plate', 'Tag', 'Tagged', 'Officer', 'Status', ''], d.tags.map((t) => [
        plate(t.plate), place(t) ? `${KIND[t.kind] || t.kind} · ${place(t)}` : KIND[t.kind] || t.kind, h('span', { class: 'mono small' }, stamp(t.createdAt)), h('span', { class: 'mono' }, t.officerNumber || '—'),
        t.removedAt ? h('span', {}, pill('inactive', 'Removed'), ' ', h('span', { class: 'small' }, `${d.reasons[t.removalReason] || DEVICE_REASON[t.removalReason] || t.removalReason}${t.removalNote ? ` — ${t.removalNote}` : ''} · ${t.removedBy || ''} · ${stamp(t.removedAt)}`)) : pill('active', 'Active'),
        sup && !t.removedAt ? (f && f.key === t.key ? form(t) : h('button', { class: 'btn', 'data-testid': 'tag-remove', onclick: () => { S.tagForm = { key: t.key, reason: '', note: '' }; draw(); } }, 'Remove…')) : '',
      ])));
  },
  // WS5 (owner, 2026-12-07): the lists every handset shares, kept in PostgreSQL.
  // Owner 16/12/2026: search and filters as on the handset's Home (street, cross streets, suburb, PEA,
  // RPA, PayStay and meters, sign codes, permits), pages instead of one long table, a duplicate check
  // (two lists on one kerb, side and part) and deleting many lists at once.
  lists() {
    const sup = isManager();
    // Owner 18/12/2026: a list opens to show and edit its entries.
    if (S.listEdit) return listEditor();
    if (!S.data.lists) return h('section', { class: 'card' }, h('h2', {}, 'Lists'), h('p', { class: 'muted', 'data-testid': 'lists-loading' }, 'Loading lists…'));
    const d = S.data.lists;
    const ui = listUi();
    const all = d.lists;
    const dup = duplicateGroups(all);
    // Owner 18/12/2026: permit and hot lists with the same name ("COPP-RPA-9" / "COPP-RPA-09"), to merge.
    const named = nameGroupsById(d.nameDuplicates || []);
    const namedCount = (d.nameDuplicates || []).length;
    const shown = filterLists(all, ui, dup, named);
    const pages = Math.max(1, Math.ceil(shown.length / ui.size));
    if (ui.page > pages) ui.page = pages;
    const rows = shown.slice((ui.page - 1) * ui.size, ui.page * ui.size);
    const TYPE = { timed: 'Timed kerb', permit_zone: 'Permit zone', allow: 'Allow (permits)', hot: 'Hot list' };
    const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'PlateWatch backup or lists file', 'data-testid': 'lists-file' });
    const removal = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'List removal file', 'data-testid': 'lists-removal-file', onchange: () => selectFromFile(removal) });
    const set = (k, v) => { ui[k] = v; if (k !== 'page') ui.page = 1; draw(); };
    const select = (k, label, options) => h('label', { class: 'small' }, `${label} `,
      h('select', { 'data-testid': `lists-filter-${k}`, onchange: (e) => set(k, e.target.value) },
        options.map(([v, t]) => h('option', { value: v, selected: ui[k] === v ? true : null }, t))));
    const zones = [...new Set(all.map((l) => l.patrolZone).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
    const areas = [...new Set(all.map((l) => (l.rpa ? String(l.rpa).toUpperCase() : '')).filter(Boolean))].sort((x, y) => x.localeCompare(y, 'en', { numeric: true }));
    const dupCount = all.filter((l) => dup.has(l.id)).length;
    const pageAll = rows.length > 0 && rows.every((l) => ui.selected.has(l.id));
    const tick = (l) => h('input', { type: 'checkbox', 'aria-label': `Select ${l.name || l.id}`, 'data-testid': 'list-select', checked: ui.selected.has(l.id) ? true : null,
      onchange: (e) => { if (e.target.checked) ui.selected.add(l.id); else ui.selected.delete(l.id); draw(); } });
    const where = (l) => {
      const g = l.segment;
      const bits = [g && g.suburb, l.patrolZone && `PEA ${l.patrolZone}`, l.rpa && `RPA ${l.rpa}`, l.payStay && l.payStay.length && `PayStay ${l.payStay.join(', ')}`, l.meters && l.meters.length && `Meter ${l.meters.join(', ')}`, l.codes && l.codes.length && l.codes.map(controlLabel).join(' · ')].filter(Boolean);
      return bits.length ? h('div', { class: 'muted small' }, bits.join(' · ')) : null;
    };
    const pager = () => h('div', { class: 'row pager', 'data-testid': 'lists-pager' },
      h('button', { class: 'btn', 'data-testid': 'lists-prev', disabled: ui.page <= 1 ? true : null, onclick: () => set('page', ui.page - 1) }, '‹ Previous'),
      h('span', { class: 'small', 'data-testid': 'lists-page' }, `Page ${ui.page} of ${pages} · ${shown.length} of ${all.length} list${all.length === 1 ? '' : 's'}`),
      h('button', { class: 'btn', 'data-testid': 'lists-next', disabled: ui.page >= pages ? true : null, onclick: () => set('page', ui.page + 1) }, 'Next ›'),
      h('label', { class: 'small' }, 'Per page ', h('select', { 'data-testid': 'lists-size', onchange: (e) => { ui.size = Number(e.target.value); ui.page = 1; draw(); } },
        [25, 50, 100, 200].map((n) => h('option', { value: n, selected: ui.size === n ? true : null }, String(n))))));
    const firstGroup = namedCount ? (d.nameDuplicates[0].ids || []).map((id) => (all.find((l) => l.id === id) || {}).name || id) : [];
    return h('section', { class: 'card' }, h('h2', {}, 'Lists'),
      S.listMerge ? mergeCard() : null,
      namedCount && ui.show !== 'names' ? h('div', { class: 'notice alert', 'data-testid': 'lists-name-duplicates' },
        h('strong', {}, `${namedCount} ${namedCount === 1 ? 'list name is' : 'list names are'} used more than once`),
        ` (e.g. ${firstGroup.join(' and ')}). Each permit or hot list should exist once: merge them so every plate is on one list. `,
        h('button', { class: 'btn', 'data-testid': 'lists-show-names', onclick: () => set('show', 'names') }, 'Review and merge')) : null,
      h('p', { class: 'muted small' }, d.mode === 'enforcementmaps'
        ? 'EnforcementMAPS mode: the lists published here reach every handset, read-only. Officers\' own lists are kept for each officer.'
        : 'Development mode: every list syncs both ways between all handsets; the latest edit wins. Lists published here reach every handset too.'),
      sup ? h('p', { class: 'small', 'data-testid': 'lists-target' }, 'Publishing to ', h('strong', {}, publishTarget(d.council)), d.mode === 'enforcementmaps'
        ? '. Lists that belong to another council are refused: sign in to that council\'s context to publish them.'
        : '. Lists that belong to another council are published only after you confirm a warning; in EnforcementMAPS mode they are refused.') : null,
      sup ? h('div', { class: 'row' }, file,
        h('button', { class: 'btn primary', 'data-testid': 'lists-publish', onclick: () => publishLists(file) }, 'Publish to all handsets')) : null,
      h('div', { class: 'row filters', 'data-testid': 'lists-filters' },
        h('input', { type: 'search', class: 'grow', placeholder: 'Search street, cross street, suburb, PayStay, meter, sign, plate or permit', 'aria-label': 'Search lists', 'data-testid': 'lists-search',
          value: ui.q, oninput: (e) => set('q', e.target.value) }),
        select('type', 'Type', [['', 'All'], ['timed', 'Timed kerbs'], ['permit_zone', 'Permit zones'], ['allow', 'Permits'], ['hot', 'Hot lists']]),
        select('source', 'Source', [['', 'All'], ['system', 'System'], ['officer', 'Officer']]),
        select('pea', 'PEA', [['', 'All'], ['-', 'None'], ...zones.map((z) => [z, z])]),
        select('rpa', 'RPA', [['', 'All'], ['-', 'None'], ...areas.map((a) => [a, a])]),
        select('show', 'Show', [['', 'All lists'], ['names', `Same name (${named.size})`], ['duplicates', `Duplicates (${dupCount})`], ['unsigned', 'Kerbs with no signs'], ['unplaced', `Kerbs with no map position (${all.filter(isUnplaced).length})`], ['selected', `Selected (${ui.selected.size})`]]),
        ui.q || ui.type || ui.source || ui.pea || ui.rpa || ui.show ? h('button', { class: 'btn', 'data-testid': 'lists-clear', onclick: () => { Object.assign(ui, { q: '', type: '', source: '', pea: '', rpa: '', show: '', page: 1 }); draw(); } }, 'Clear') : null),
      ui.show === 'duplicates' ? h('p', { class: 'muted small' }, 'Two or more lists on the same kerb (street, cross streets, side and part). Each group is shown together; keep one list and delete the others.') : null,
      ui.show === 'names' ? h('p', { class: 'muted small' }, 'Permit and hot lists whose names match when case, spacing and leading zeros are ignored (COPP-RPA-9 = COPP-RPA-09). Each group is shown together: Merge… combines its entries into one list, one entry per plate, and deletes the others.') : null,
      sup ? h('div', { class: 'row', 'data-testid': 'lists-bulk' },
        h('span', { class: 'small', 'data-testid': 'lists-selected' }, `${ui.selected.size} selected`),
        h('button', { class: 'btn', 'data-testid': 'lists-select-matching', disabled: shown.length ? null : true, onclick: () => { shown.forEach((l) => ui.selected.add(l.id)); draw(); } }, `Select all ${shown.length} matching`),
        ui.selected.size ? h('button', { class: 'btn', 'data-testid': 'lists-select-none', onclick: () => { ui.selected.clear(); draw(); } }, 'Clear selection') : null,
        h('label', { class: 'small' }, 'Select from removal file ', removal),
        h('button', { class: 'btn danger', 'data-testid': 'lists-delete-selected', disabled: ui.selected.size ? null : true, onclick: () => deleteSelected() }, `Delete selected (${ui.selected.size})…`)) : null,
      pager(),
      table([sup ? h('input', { type: 'checkbox', 'aria-label': 'Select this page', 'data-testid': 'lists-select-page', checked: pageAll ? true : null,
        onchange: (e) => { rows.forEach((l) => (e.target.checked ? ui.selected.add(l.id) : ui.selected.delete(l.id))); draw(); } }) : '', 'List', 'Type', 'Source', 'Entries', 'Updated', 'By', ''], rows.map((l) => [
        sup ? tick(l) : '',
        h('div', {}, h('button', { class: 'linkish', 'data-testid': 'list-open', title: 'Open this list', onclick: () => openList(l.id) }, l.name || l.id),
          dup.has(l.id) ? h('span', {}, ' ', pill('pending', `Duplicate ×${dup.get(l.id)}`)) : null,
          named.has(l.id) ? h('span', {}, ' ', pill('alert', `Same name ×${named.get(l.id).length}`)) : null, where(l)),
        TYPE[l.type] || l.type,
        l.source === 'system' ? pill('active', 'System') : h('span', {}, pill('pending', 'Officer'), ' ', h('span', { class: 'mono small' }, l.ownerOfficer || '')),
        l.type === 'hot' || l.type === 'allow' ? String(l.entries ?? 0) : '—',
        h('span', { class: 'mono small' }, stamp(l.updatedAt)), l.updatedBy || '—',
        h('div', { class: 'row nowrap' },
          h('button', { class: 'btn', 'data-testid': 'list-open-button', onclick: () => openList(l.id) }, 'Open'),
          sup && named.has(l.id) ? h('button', { class: 'btn primary', 'data-testid': 'list-merge', onclick: () => openMerge(named.get(l.id)) }, 'Merge…') : null,
          sup ? h('button', { class: 'btn', 'data-testid': 'list-delete', onclick: () => deleteServerList(l) }, 'Delete') : null),
      ])),
      rows.length ? pager() : null);
  },
  audit() {
    return h('section', { class: 'card' }, h('h2', {}, 'Console audit log'), table(['When', 'Who', 'Role', 'Action', 'Record'], (S.data.audit || []).map((a) => [stamp(a.at), a.actor, ROLE_LABEL[a.role] || a.role, a.action, `${a.entity} ${a.entity_id}`])));
  },
};

function table(heads, rows) {
  if (!rows.length) return h('p', { class: 'muted' }, 'Nothing yet.');
  return h('table', {}, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))));
}

async function removeTag(key) {
  const f = S.tagForm;
  try {
    await api('POST', `/api/console/tags/${encodeURIComponent(key)}/remove`, { reason: f.reason, note: f.note });
    S.tagForm = null;
    toast('Tag removed');
    await refresh();
  } catch (e) { toast(e.message); }
}

/** The council and branch a publish reaches: the signed-in context, else the server's council. */
function publishTarget(council) {
  const ctx = S.auth && S.auth.contexts && S.auth.contexts.find((c) => c.id === S.auth.context);
  if (ctx) return `${ctx.councilName} · ${ctx.branchName} (${ctx.council})`;
  const code = council || (S.auth && S.auth.council) || '';
  return code ? `council ${code} handsets` : 'this server\'s handsets';
}

/** WS5: publish the lists in a PlateWatch backup (Settings → Export backup) or a JSON array of lists. */
async function publishLists(input) {
  const f = input.files && input.files[0];
  if (!f) { toast('Choose a PlateWatch backup file first.'); return; }
  try {
    const data = JSON.parse(await f.text());
    const lists = Array.isArray(data) ? data : Array.isArray(data.lists) ? data.lists : [];
    if (!lists.length) throw new Error('No lists in this file.');
    const addOnly = data.schema === 'platewatch.melbourne_system_lists.v1';
    // Check the whole file first (valid lists, this context's council), so a refused batch publishes nothing.
    let otherCouncil = 0;
    const dupNames = new Set();
    for (let i = 0; i < lists.length; i += 200) {
      const chk = await api('POST', '/api/console/lists/publish', { lists: lists.slice(i, i + 200), from: f.name, checkOnly: true });
      otherCouncil += chk.warning ? chk.warning.count : 0;
      // Owner 18/12/2026: permit or hot lists that match a list already held by name (COPP-RPA-9 / COPP-RPA-09).
      for (const g of (chk.duplicates && chk.duplicates.groups) || []) dupNames.add([...g.incoming, ...g.held].map((x) => x.name).filter((n, k, a) => a.indexOf(n) === k).join(' = '));
    }
    // And lists in this file that match each other (the check sees one batch at a time).
    const inFile = new Map();
    for (const l of lists) {
      if (!l || (l.type !== 'allow' && l.type !== 'hot')) continue;
      const k = `${l.type} ${listNameKey(l.name)}`;
      if (listNameKey(l.name)) inFile.set(k, [...(inFile.get(k) || []), l]);
    }
    for (const g of inFile.values()) if (new Set(g.map((l) => l.id)).size > 1) dupNames.add(g.map((l) => l.name).join(' = '));
    if (otherCouncil && !confirm(`${otherCouncil} of these lists belong to another council than ${publishTarget(S.data.lists && S.data.lists.council)}. Development mode publishes them to every handset on this server. Publish anyway?`)) return;
    const merge = dupNames.size > 0;
    if (merge) {
      const sample = [...dupNames].slice(0, 8).map((n) => `• ${n}`).join('\n');
      if (!confirm(`${dupNames.size} list${dupNames.size === 1 ? ' has' : 's have'} the same name as another list:\n\n${sample}${dupNames.size > 8 ? `\n… and ${dupNames.size - 8} more` : ''}\n\nA list is never published twice. Merge each group into one list (one entry per plate; this file's entries win where they disagree)? Cancel publishes nothing.`)) return;
    }
    let published = 0; let merged = 0;
    for (let i = 0; i < lists.length; i += 200) {
      const r = await api('POST', '/api/console/lists/publish', { lists: lists.slice(i, i + 200), from: f.name, ...(addOnly ? { addOnly } : {}), ...(merge ? { mergeDuplicates: true } : {}) });
      published += r.published; merged += r.mergedDuplicates || 0;
    }
    toast(`${published} list${published === 1 ? '' : 's'} published to every handset.${merged ? ` ${merged} duplicate list${merged === 1 ? '' : 's'} merged in.` : ''}${addOnly ? ` ${lists.length - published} already held.` : ''}`);
    await refresh();
  } catch (e) { toast(e.message); }
}

const CONTROL_LABEL = { permit_zone: 'Permit zone', no_stopping: 'No stopping', no_parking: 'No parking', loading_zone: 'Loading zone', clearway: 'Clearway', bus_zone: 'Bus zone', taxi_zone: 'Taxi zone', accessible: 'Disabled only', works_zone: 'Works zone', time_limit: 'Time limit', metered: 'Metered', ticket: 'Ticket', other: 'Other control' };
/** A sign code as on the handset ("2P") or an untimed control's name ("Permit zone"). */
const controlLabel = (c) => CONTROL_LABEL[c] || c;

/** Console Lists page state: search, filters, page and selection (kept while the page polls). */
function listUi() {
  if (!S.listUi) S.listUi = { q: '', type: '', source: '', pea: '', rpa: '', show: '', page: 1, size: 50, selected: new Set() };
  return S.listUi;
}

const STREET_TYPES = { street: 'st', road: 'rd', avenue: 'ave', parade: 'pde', place: 'pl', lane: 'ln', esplanade: 'esp', crescent: 'cres', grove: 'gr', terrace: 'tce', drive: 'dr', boulevard: 'bvd', court: 'ct', close: 'cl', highway: 'hwy', stret: 'st' };
/** A street name for comparing: lower case, no punctuation, street types abbreviated (Street = St). */
function streetKey(v) {
  return String(v || '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
    .split(' ').map((w) => STREET_TYPES[w] || w).join(' ');
}
/** One kerb: street, the two cross streets in either order, side, and part (extent or sub-extent). */
function kerbKey(l) {
  const g = l.segment;
  if (!g || !(l.type === 'timed' || l.type === 'permit_zone')) return null;
  const a = streetKey(g.fromStreet); const b = streetKey(g.toStreet);
  const part = (l.externalId && l.externalId.split(':')[2]) || [streetKey(g.subFrom), streetKey(g.subTo)].filter(Boolean).join('>') || 'all';
  return [streetKey(g.street), a < b ? `${a}|${b}` : `${b}|${a}`, String(g.side || '').toLowerCase(), part === 'all' ? '' : part].join('::');
}
/** Lists that share a kerb with another list: id → how many lists are on that kerb. */
function duplicateGroups(lists) {
  const by = new Map();
  for (const l of lists) { const k = kerbKey(l); if (k) by.set(k, [...(by.get(k) || []), l.id]); }
  const out = new Map();
  for (const ids of by.values()) if (ids.length > 1) ids.forEach((id) => out.set(id, ids.length));
  return out;
}
/** Every word of the search must appear in the list's name, street, cross streets, suburb, IDs, zones, payment numbers, signs or permits. */
function listHaystack(l) {
  const g = l.segment || {};
  return [l.name, g.street, g.fromStreet, g.toStreet, g.suburb, g.subFrom, g.subTo, l.externalId, l.displayId, l.patrolZoneName, l.patrolZone && `pea ${l.patrolZone}`, l.rpa && `rpa ${l.rpa}`,
    ...(l.payStay || []), ...(l.meters || []), ...(l.codes || []).map(controlLabel), ...(l.codes || []), ...(l.plates || []), ...(l.permitNos || []), l.ownerOfficer, l.updatedBy]
    .filter(Boolean).join(' ').toLowerCase();
}
function filterLists(all, ui, dup, named = new Map()) {
  const words = ui.q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = all.filter((l) =>
    (!ui.type || l.type === ui.type) &&
    (!ui.source || l.source === ui.source) &&
    (!ui.pea || (ui.pea === '-' ? !l.patrolZone : l.patrolZone === ui.pea)) &&
    (!ui.rpa || (ui.rpa === '-' ? !l.rpa : String(l.rpa || '').toUpperCase() === ui.rpa)) &&
    (ui.show !== 'duplicates' || dup.has(l.id)) &&
    (ui.show !== 'names' || named.has(l.id)) &&
    (ui.show !== 'unsigned' || ((l.type === 'timed') && !(l.codes || []).length)) &&
    (ui.show !== 'unplaced' || isUnplaced(l)) &&
    (ui.show !== 'selected' || ui.selected.has(l.id)) &&
    (!words.length || (() => { const hay = listHaystack(l); return words.every((w) => hay.includes(w)); })()));
  if (ui.show === 'duplicates') out.sort((x, y) => (kerbKey(x) || '').localeCompare(kerbKey(y) || '') || (x.source === y.source ? 0 : x.source === 'system' ? -1 : 1));
  if (ui.show === 'names') out.sort((x, y) => `${x.type} ${listNameKey(x.name)}`.localeCompare(`${y.type} ${listNameKey(y.name)}`, 'en', { numeric: true }) || (y.entries || 0) - (x.entries || 0));
  return out;
}

/** Ticks the lists named in a removal file ({ lists: [{ id, name }] } or an array of IDs) that the server holds. */
async function selectFromFile(input) {
  const f = input.files && input.files[0];
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const items = Array.isArray(data) ? data : Array.isArray(data.lists) ? data.lists : [];
    const ids = items.map((x) => (typeof x === 'string' ? x : x && x.id)).filter(Boolean);
    if (!ids.length) throw new Error('No list IDs in this file.');
    const held = new Set(((S.data.lists && S.data.lists.lists) || []).map((l) => l.id));
    const ui = listUi();
    let n = 0;
    for (const id of ids) if (held.has(id)) { ui.selected.add(id); n++; }
    ui.show = 'selected'; ui.page = 1;
    toast(`${n} of ${ids.length} list${ids.length === 1 ? '' : 's'} in the file selected${ids.length - n ? `; ${ids.length - n} not held (already deleted?)` : ''}. Review them, then Delete selected.`);
    draw();
  } catch (e) { toast(e.message); }
}

/** Deletes the selected lists after a check and a confirmation naming how many and the first few. */
async function deleteSelected() {
  const ui = listUi();
  const ids = [...ui.selected];
  if (!ids.length) return;
  try {
    let found = 0; const names = []; let scanned = 0; let last = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const chk = await api('POST', '/api/console/lists/delete', { ids: ids.slice(i, i + 500), checkOnly: true });
      found += chk.found; names.push(...chk.lists.map((l) => l.name || l.id));
      scanned += chk.scannedToday || 0; last = Math.max(last, chk.lastScanAt || 0);
    }
    if (!found) { toast('None of the selected lists is held any more.'); ui.selected.clear(); await refresh(); return; }
    const sample = names.slice(0, 8).map((n) => `• ${n}`).join('\n');
    if (!confirm(`Delete ${found} list${found === 1 ? '' : 's'} from every handset?\n\n${sample}${found > 8 ? `\n… and ${found - 8} more` : ''}${scannedWarning(scanned, last)}\n\nThis cannot be undone here: publish the lists again to restore them.`)) return;
    let deleted = 0;
    for (let i = 0; i < ids.length; i += 500) deleted += (await api('POST', '/api/console/lists/delete', { ids: ids.slice(i, i + 500), reason: 'Console clean-up' })).deleted;
    ui.selected.clear(); ui.show = ''; ui.page = 1;
    toast(`${deleted} list${deleted === 1 ? '' : 's'} deleted.`);
  } catch (e) { toast(e.message); }
  await refresh();
}

/** A delete check's warning when lists were scanned today: officers may have timings running on them. */
function scannedWarning(lists, last) {
  if (!lists) return '';
  return `\n\n⚠ ${lists === 1 ? '1 list was' : `${lists} lists were`} scanned today (last ${clock(last)}). Deleting ends any timings running on ${lists === 1 ? 'it' : 'them'}: wait until the patrol ends.`;
}

async function deleteServerList(l) {
  let warn = '';
  try { const chk = await api('POST', '/api/console/lists/delete', { ids: [l.id], checkOnly: true }); warn = scannedWarning(chk.scannedToday || 0, chk.lastScanAt || 0); } catch { /* the delete itself reports errors */ }
  if (!confirm(`Delete "${l.name || l.id}" from every handset?${warn}`)) return;
  try { await api('POST', `/api/console/lists/${encodeURIComponent(l.id)}/delete`); toast('List deleted.'); } catch (e) { toast(e.message); }
  await refresh();
}

/* ───────────── Owner 18/12/2026: open a list, edit its entries, merge lists with the same name ───────────── */

/** A kerb list with no published map position (owner 18/12/2026): it cannot be ordered nearest first on a handset. */
const isUnplaced = (l) => (l.type === 'timed' || l.type === 'permit_zone') && !(l.segment && l.segment.placed);

/** Mirrors src/lib/listDuplicates.ts listNameKey: case, punctuation and leading zeros ignored (COPP-RPA-9 = COPP-RPA-09). */
function listNameKey(name) {
  const parts = String(name || '').replace(/İ/g, 'I').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z]+|[0-9]+/g) || [];
  return parts.map((p) => (/^[0-9]+$/.test(p) ? p.replace(/^0+(?=[0-9])/, '') : p)).join(' ');
}
/** Mirrors src/lib/plate.ts plateKey: the plate for comparing (upper case, letters and digits only). */
const plateKeyOf = (p) => String(p || '').replace(/İ/g, 'I').normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/** The server's same-name groups as list id → the ids in its group. */
function nameGroupsById(groups) {
  const out = new Map();
  for (const g of groups) for (const id of g.ids) out.set(id, g.ids);
  return out;
}
/** Plates entered more than once: plate → the entries' indexes. */
function repeatedIn(entries) {
  const by = new Map();
  entries.forEach((e, i) => { const k = plateKeyOf(e.plate); if (k) by.set(k, [...(by.get(k) || []), i]); });
  return new Map([...by].filter(([, ix]) => ix.length > 1));
}
const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
/**
 * Mirrors dedupeEntries (latest added kept, blanks filled from the others), for the editor's "Combine" button.
 * The kept entry of each plate keeps its ID, so an open edit of a plate that was not repeated stays open with
 * its unsaved changes (Codex review, PR #108); the editor closes only an edit of a combined plate.
 */
function combineRepeats(entries) {
  const groups = new Map(); const order = [];
  entries.forEach((e, i) => {
    const k = plateKeyOf(e.plate) || `#${i}`;
    if (!groups.has(k)) { groups.set(k, []); order.push(k); }
    groups.get(k).push({ e, i });
  });
  return order.map((k) => {
    const ranked = groups.get(k).sort((a, b) => ((b.e.addedAt || 0) - (a.e.addedAt || 0)) || (b.i - a.i));
    const kept = { ...ranked[0].e, ...(plateKeyOf(ranked[0].e.plate) ? { plate: plateKeyOf(ranked[0].e.plate), key: plateKeyOf(ranked[0].e.plate) } : {}) };
    for (const { e } of ranked.slice(1)) for (const [f, v] of Object.entries(e)) if (!['id', 'key', 'plate', 'addedAt'].includes(f) && isBlank(kept[f]) && !isBlank(v)) kept[f] = v;
    return kept;
  });
}

const ENTRY_FIELDS = {
  allow: [['plate', 'Plate', 'text'], ['permitNo', 'Permit number', 'text'], ['label', 'Label (resident, address)', 'text'], ['validFrom', 'Valid from', 'date'], ['validTo', 'Valid to', 'date'],
    ['rpa', 'RPA', 'text'], ['registrationState', 'State', 'text'], ['make', 'Make', 'text'], ['colour', 'Colour', 'text']],
  hot: [['plate', 'Plate', 'text'], ['riskLevel', 'Risk level', 'risk'], ['alertMessage', 'Alert message (shown first on the pop-up)', 'text'], ['make', 'Make', 'text'], ['colour', 'Colour', 'text'], ['notes', 'Notes', 'textarea']],
};
const RISK_LEVEL = { caution: 'Caution', high: 'High risk', extreme: 'Extreme risk' };
const RISK_TAG = { aggressive: 'Aggressive', previous_assault: 'Previous assault', spitting: 'Spitting', verbal_abuse: 'Verbal abuse', threats: 'Threats / intimidation', weapon_sighted: 'Weapon sighted', flees_evades: 'Flees / evades', other: 'Other' };
const LIST_TYPE = { timed: 'Timed kerb', permit_zone: 'Permit zone', allow: 'Allow (permits)', hot: 'Hot list' };

async function openList(id) {
  S.listMerge = null;
  S.listEdit = { id, loading: true, q: '', form: null, error: null, deleted: [] };
  draw();
  await loadList(id);
}
async function loadList(id) {
  try {
    const data = await api('GET', `/api/console/lists/${encodeURIComponent(id)}`);
    if (!S.listEdit || S.listEdit.id !== id) return;
    const l = data.list || {};
    // An entry from an older import may have no ID, or share one with another entry (two imports
    // numbered the same way): give it its own here (the server keeps it on save), so the editor can
    // follow each entry by ID.
    if (Array.isArray(l.entries)) {
      const seen = new Set();
      l.entries = l.entries.map((e, i) => {
        const id = e && e.id && !seen.has(e.id) ? e.id : `e-loaded-${i}-${Math.random().toString(36).slice(2, 8)}`;
        seen.add(id);
        return id === (e && e.id) ? e : { ...e, id };
      });
    }
    Object.assign(S.listEdit, {
      loading: false, data, error: null, form: null, deleted: [],
      draft: { name: l.name || '', notes: l.notes || '', entries: (Array.isArray(l.entries) ? l.entries : []).map((e) => ({ ...e })) },
    });
  } catch (e) {
    if (S.listEdit && S.listEdit.id === id) Object.assign(S.listEdit, { loading: false, error: e.message });
  }
  draw();
}
/** What changed against the opened version: entries added, changed and deleted; name or notes. */
function listChanges(ed) {
  const base = new Map(((ed.data && ed.data.list && ed.data.list.entries) || []).map((e) => [e.id, JSON.stringify(e)]));
  const ids = new Set(ed.draft.entries.map((e) => e.id));
  const added = ed.draft.entries.filter((e) => !base.has(e.id)).length;
  const changed = ed.draft.entries.filter((e) => base.has(e.id) && base.get(e.id) !== JSON.stringify(e)).length;
  const removed = [...base.keys()].filter((id) => !ids.has(id)).length;
  const l = ed.data.list;
  const meta = ed.draft.name !== (l.name || '') || ed.draft.notes !== (l.notes || '');
  return { added, changed, removed, meta, any: added + changed + removed > 0 || meta };
}
function closeList() {
  const ed = S.listEdit;
  if (ed && ed.data && ed.draft && ed.data.editable && listChanges(ed).any && !confirm('Discard your unsaved changes to this list?')) return;
  S.listEdit = null;
  draw();
  refresh();
}

function listEditor() {
  const ed = S.listEdit;
  const back = h('button', { class: 'btn', 'data-testid': 'list-back', onclick: closeList }, '‹ All lists');
  if (ed.loading) return h('section', { class: 'card' }, back, h('p', { class: 'muted' }, 'Loading list…'));
  if (!ed.data) return h('section', { class: 'card' }, back, h('div', { class: 'notice alert' }, ed.error || 'This list could not be opened.'));
  const d = ed.data; const l = d.list; const type = d.type;
  const entryList = type === 'allow' || type === 'hot';
  const can = d.editable;
  const draft = ed.draft;
  const ch = can ? listChanges(ed) : { any: false };
  const repeats = repeatedIn(draft.entries);
  const summaries = (S.data.lists && S.data.lists.lists) || [];
  const key = listNameKey(draft.name);
  const twins = entryList && key ? summaries.filter((x) => x.id !== d.id && x.type === type && listNameKey(x.name) === key) : [];
  const header = h('div', { class: 'stack' },
    h('div', { class: 'row' }, back, h('h2', { class: 'grow-title' }, l.name || d.id)),
    h('div', { class: 'row small muted' }, LIST_TYPE[type] || type, ' · ', d.source === 'system' ? pill('active', 'System') : h('span', {}, pill('pending', 'Officer'), ' ', d.ownerOfficer || ''),
      entryList ? ` · ${(l.entries || []).length} entr${(l.entries || []).length === 1 ? 'y' : 'ies'}` : '', ` · updated ${stamp(d.updatedAt)}${d.updatedBy ? ` by ${d.updatedBy}` : ''}`),
    ed.error ? h('div', { class: 'notice alert', 'data-testid': 'list-error' }, ed.error.text || ed.error,
      ed.error.reopen ? h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => openList(d.id) }, 'Reopen the current version')) : null,
      ed.error.merge ? h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { S.listEdit = null; openMerge([d.id, ...ed.error.merge.map((x) => x.id)]); } }, 'Merge them instead…')) : null) : null);
  if (!entryList) {
    const sum = summaries.find((x) => x.id === d.id) || {};
    const g = l.segment || {};
    return h('section', { class: 'card' }, header,
      h('p', { class: 'notice' }, 'A kerb list has no plate entries. Its restrictions and signs are published from the kerb release, not edited on handsets. Officers report a missing or wrong list from the handset.'),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Street'), h('dd', {}, [g.side, g.street].filter(Boolean).join(' ') || '—'),
        h('dt', {}, 'Between'), h('dd', {}, [g.fromStreet, g.toStreet].filter(Boolean).join(' and ') || '—'),
        h('dt', {}, 'Suburb'), h('dd', {}, g.suburb || '—'),
        h('dt', {}, 'Map position'), h('dd', { 'data-testid': 'list-map-position' }, Array.isArray(g.points) && g.points.length ? `Set (${g.points.length === 2 ? 'both ends' : 'one end'})` : 'Not set'),
        h('dt', {}, 'PEA / RPA'), h('dd', {}, [l.patrolZone && `PEA ${l.patrolZone}`, l.rpa && `RPA ${l.rpa}`].filter(Boolean).join(' · ') || '—'),
        h('dt', {}, 'Signs'), h('dd', {}, (sum.codes || []).map(controlLabel).join(' · ') || '—'),
        h('dt', {}, 'Payment'), h('dd', {}, [...(sum.payStay || []).map((z) => `PayStay ${z}`), ...(sum.meters || []).map((m) => `Meter ${m}`)].join(' · ') || '—')));
  }
  const fields = ENTRY_FIELDS[type];
  const q = ed.q.trim().toLowerCase();
  const rows = draft.entries.map((e, i) => ({ e, i })).filter(({ e }) => !q || [e.plate, e.permitNo, e.label, e.rpa, e.make, e.colour, e.alertMessage, e.notes].filter(Boolean).join(' ').toLowerCase().includes(q));
  const base = new Map(((l.entries) || []).map((e) => [e.id, JSON.stringify(e)]));
  const status = (e) => (!base.has(e.id) ? pill('active', 'New') : base.get(e.id) !== JSON.stringify(e) ? pill('pending', 'Changed') : null);
  const SHOW = 200;
  const vehicle = (e) => [e.registrationState, e.colour, e.make].filter(Boolean).join(' ') || '—';
  const cols = type === 'allow'
    ? ['Plate', 'Permit', 'Label', 'Valid', 'RPA', 'Vehicle']
    : ['Plate', 'Risk', 'Alert', 'Vehicle', 'Notes'];
  const cells = (e) => (type === 'allow'
    ? [e.permitNo || '—', e.label || '—', e.validFrom || e.validTo ? `${e.validFrom || '…'} – ${e.validTo || '…'}` : '—', e.rpa || '—', vehicle(e)]
    : [RISK_LEVEL[e.riskLevel] || e.riskLevel || '—', e.alertMessage || '—', vehicle(e), e.notes || '—']);
  const set = (k) => (ev) => { draft[k] = ev.target.value; };
  return h('section', { class: 'card', 'data-testid': 'list-editor' }, header,
    can ? h('div', { class: 'formgrid' },
      h('label', { class: 'f' }, 'List name', h('input', { value: draft.name, 'data-testid': 'list-name', oninput: set('name'), onchange: () => draw() })),
      h('label', { class: 'f' }, 'Notes', h('textarea', { rows: 2, 'data-testid': 'list-notes', oninput: set('notes') }, draft.notes)))
      : h('p', { class: 'muted small' }, d.mode === 'enforcementmaps' && d.source === 'officer' ? 'An officer\'s own list: it can only be changed on their handset.' : 'Read only: team supervisors and the compliance lead can edit lists.'),
    twins.length ? h('div', { class: 'notice alert', 'data-testid': 'list-name-twin' },
      `Another ${type === 'hot' ? 'hot' : 'permit'} list has this name: ${twins.map((x) => `${x.name} (${x.entries ?? 0} entries)`).join(', ')}. A list should exist once. `,
      can && isManager() ? (ch.any ? h('span', {}, 'Save or discard your changes, then merge them.') : h('button', { class: 'btn primary', 'data-testid': 'list-merge-twins', onclick: () => { S.listEdit = null; openMerge([d.id, ...twins.map((x) => x.id)]); } }, 'Merge these lists…')) : null) : null,
    repeats.size ? h('div', { class: 'notice alert', 'data-testid': 'list-repeats' },
      h('strong', {}, `${repeats.size === 1 ? '1 plate is' : `${repeats.size} plates are`} on this list more than once: `),
      [...repeats].slice(0, 12).map(([p, ix]) => `${p} ×${ix.length}`).join(', '), repeats.size > 12 ? ' …' : '', '. Each plate should appear once. ',
      can ? h('button', { class: 'btn primary', 'data-testid': 'list-combine', onclick: () => { const before = draft.entries.length; const editing = ed.form && ed.form.id ? draft.entries.find((x) => x.id === ed.form.id) : null; draft.entries = combineRepeats(draft.entries); if (editing && repeats.has(plateKeyOf(editing.plate))) ed.form = null; toast(`${before - draft.entries.length} repeated entr${before - draft.entries.length === 1 ? 'y' : 'ies'} combined. Check the result, then save.`); draw(); } }, 'Keep one entry per plate') : null) : null,
    h('div', { class: 'row filters' },
      h('input', { type: 'search', class: 'grow', placeholder: 'Search plate, permit, label, RPA or vehicle', 'aria-label': 'Search entries', 'data-testid': 'entries-search', value: ed.q, oninput: (ev) => { ed.q = ev.target.value; draw(); document.querySelector('[data-testid="entries-search"]')?.focus(); } }),
      h('span', { class: 'small muted' }, `${rows.length} of ${draft.entries.length} entr${draft.entries.length === 1 ? 'y' : 'ies'}`),
      can ? h('button', { class: 'btn primary', 'data-testid': 'entry-add', onclick: () => { ed.form = { id: null, values: type === 'hot' ? { riskLevel: 'caution', risks: [] } : {} }; draw(); } }, '+ Add entry') : null),
    ed.form ? entryForm(ed, type, fields) : null,
    rows.length ? h('div', { class: 'table-scroll' }, table([...cols, ''], rows.slice(0, SHOW).map(({ e, i }) => [
      h('div', {}, plate(e.plate), ' ', status(e), repeats.has(plateKeyOf(e.plate)) ? h('span', {}, ' ', pill('alert', 'Repeated')) : null),
      ...cells(e),
      can ? h('div', { class: 'row nowrap' },
        h('button', { class: 'btn', 'data-testid': 'entry-edit', onclick: () => { ed.form = { id: e.id, values: { ...e } }; draw(); } }, 'Edit'),
        h('button', { class: 'btn danger', 'data-testid': 'entry-delete', onclick: () => { const [gone] = draft.entries.splice(i, 1); ed.deleted.push(gone); if (ed.form && ed.form.id === gone.id) ed.form = null; draw(); } }, 'Delete')) : '',
    ]))) : h('p', { class: 'muted' }, draft.entries.length ? 'No entries match the search.' : 'This list has no entries yet.'),
    rows.length > SHOW ? h('p', { class: 'muted small' }, `Showing the first ${SHOW}: search to find an entry.`) : null,
    can && ed.deleted.length ? h('div', { class: 'row small' }, h('span', { class: 'muted' }, `Deleted (not saved yet): ${ed.deleted.map((e) => e.plate).slice(0, 10).join(', ')}${ed.deleted.length > 10 ? ' …' : ''}`),
      h('button', { class: 'btn', 'data-testid': 'entry-restore', onclick: () => { draft.entries.push(ed.deleted.pop()); draw(); } }, 'Undo last delete')) : null,
    can ? h('div', { class: 'savebar', 'data-testid': 'list-savebar' },
      h('span', { class: 'small' }, ch.any
        ? `Unsaved: ${[ch.added && `${ch.added} added`, ch.changed && `${ch.changed} changed`, ch.removed && `${ch.removed} deleted`, ch.meta && 'name or notes changed'].filter(Boolean).join(', ')}`
        : 'No unsaved changes'),
      h('button', { class: 'btn', 'data-testid': 'list-discard', disabled: ch.any ? null : true, onclick: () => { if (confirm('Discard your unsaved changes?')) openList(d.id); } }, 'Discard'),
      h('button', { class: 'btn primary', 'data-testid': 'list-save', disabled: ch.any && !repeats.size && !ed.saving ? null : true, title: repeats.size ? 'Keep one entry per plate first' : '', onclick: () => saveList() },
        ed.saving ? 'Saving…' : 'Save and publish to all handsets')) : null);
}

/** Add or edit one entry. A plate already on the list is caught here: edit that entry instead. */
function entryForm(ed, type, fields) {
  // The entry being edited is found by its ID each time, so deleting or adding other rows never
  // points the form at another entry (Codex review, PR #106).
  const f = ed.form; const v = f.values;
  const at = f.id ? ed.draft.entries.findIndex((e) => e.id === f.id) : -1;
  if (f.id && at < 0) { ed.form = null; return null; }
  const others = ed.draft.entries.filter((_, i) => i !== at);
  const key = plateKeyOf(v.plate);
  const clash = key ? others.find((e) => plateKeyOf(e.plate) === key) : null;
  const input = ([k, label, kind]) => {
    if (kind === 'risk') return h('label', { class: 'f' }, label, h('select', { 'data-testid': `entry-${k}`, onchange: (e) => { v[k] = e.target.value; } }, Object.entries(RISK_LEVEL).map(([x, t]) => h('option', { value: x, selected: v[k] === x ? true : null }, t))));
    if (kind === 'textarea') return h('label', { class: 'f' }, label, h('textarea', { rows: 2, 'data-testid': `entry-${k}`, oninput: (e) => { v[k] = e.target.value; } }, v[k] || ''));
    return h('label', { class: 'f' }, label, h('input', { type: kind, value: v[k] || '', 'data-testid': `entry-${k}`, ...(k === 'plate' ? { autocapitalize: 'characters', required: true, onchange: () => draw() } : {}), oninput: (e) => { v[k] = e.target.value; } }));
  };
  const save = () => {
    const p = plateKeyOf(v.plate);
    if (!p || p.length > 10) { toast('Enter a plate of 1 to 10 letters and numbers.'); return; }
    if (v.validFrom && v.validTo && v.validFrom > v.validTo) { toast('Valid from is after valid to.'); return; }
    if (others.some((e) => plateKeyOf(e.plate) === p)) { draw(); return; }
    const clean = { ...v, plate: p, key: p };
    for (const k of Object.keys(clean)) if (typeof clean[k] === 'string') clean[k] = clean[k].trim();
    const i = f.id ? ed.draft.entries.findIndex((e) => e.id === f.id) : -1;
    if (f.id && i < 0) { ed.form = null; draw(); return; }
    if (i < 0) ed.draft.entries.unshift({ ...clean, id: `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, addedAt: Date.now() });
    else ed.draft.entries[i] = { ...clean, id: f.id };
    ed.form = null;
    draw();
  };
  return h('div', { class: 'card inset', 'data-testid': 'entry-form' },
    h('h3', {}, at < 0 ? 'Add entry' : `Edit ${ed.draft.entries[at].plate}`),
    h('div', { class: 'formgrid' }, fields.map(input)),
    type === 'hot' ? h('fieldset', { class: 'risks' }, h('legend', { class: 'small' }, 'Risks'),
      Object.entries(RISK_TAG).map(([k, t]) => h('label', { class: 'small' }, h('input', { type: 'checkbox', checked: (v.risks || []).includes(k) ? true : null,
        onchange: (e) => { v.risks = e.target.checked ? [...new Set([...(v.risks || []), k])] : (v.risks || []).filter((x) => x !== k); } }), ` ${t}`))) : null,
    clash ? h('div', { class: 'notice alert', 'data-testid': 'entry-clash' }, `${key} is already on this list${clash.permitNo ? ` (permit ${clash.permitNo})` : ''}. Each plate appears once: edit that entry instead.`,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => { ed.form = { id: clash.id, values: { ...clash } }; draw(); } }, `Edit ${clash.plate}`))) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', 'data-testid': 'entry-save', disabled: clash ? true : null, onclick: save }, at < 0 ? 'Add to list' : 'Update entry'),
      h('button', { class: 'btn', 'data-testid': 'entry-cancel', onclick: () => { ed.form = null; draw(); } }, 'Cancel')),
    h('p', { class: 'muted small' }, 'Changes are kept here until you save the list.'));
}

async function saveList(dedupe = false) {
  const ed = S.listEdit;
  if (!ed || ed.saving) return;
  const d = ed.data;
  ed.saving = true; ed.error = null; draw();
  try {
    const res = await api('PUT', `/api/console/lists/${encodeURIComponent(d.id)}`, { baseUpdatedAt: d.updatedAt, ...(dedupe ? { dedupe: true } : {}), list: { name: ed.draft.name.trim(), notes: ed.draft.notes, entries: ed.draft.entries } });
    toast(`Saved: ${res.entries} entr${res.entries === 1 ? 'y' : 'ies'}${[res.added && `${res.added} added`, res.changed && `${res.changed} changed`, res.removed && `${res.removed} deleted`, res.merged && `${res.merged} repeats combined`].filter(Boolean).map((x) => `, ${x}`).join('')}. Handsets get it at their next sync.`);
    ed.saving = false;
    await loadList(d.id);
    refresh();
    return;
  } catch (e) {
    ed.saving = false;
    if (e.code === 'duplicate_entries' && !dedupe) {
      if (confirm(`${e.message}\n\nThe entry added last is kept; its blank fields are filled from the other.`)) return saveList(true);
      ed.error = { text: 'Not saved: a plate is on the list more than once.' };
    } else if (e.code === 'changed') ed.error = { text: e.message, reopen: true };
    else if (e.code === 'duplicate_name') ed.error = { text: `Not saved: ${e.message}`, merge: (e.details && e.details.lists) || [] };
    else ed.error = { text: `Not saved: ${e.message}` };
  }
  draw();
}

/** Merge lists with the same name: choose the one to keep, see the result, then merge. */
function openMerge(ids) {
  const summaries = (S.data.lists && S.data.lists.lists) || [];
  const lists = ids.map((id) => summaries.find((l) => l.id === id)).filter(Boolean);
  // Keep the list with most entries (then the latest), so handsets keep the ID that matters most.
  const keep = [...lists].sort((a, b) => (b.entries || 0) - (a.entries || 0) || b.updatedAt - a.updatedAt)[0];
  S.listMerge = { ids: [...ids], keepId: keep ? keep.id : ids[0], preview: null, error: null, busy: false };
  window.scrollTo({ top: 0, behavior: 'smooth' });
  draw();
  loadMergePreview();
}
async function loadMergePreview() {
  const m = S.listMerge;
  if (!m) return;
  m.preview = null; m.error = null; draw();
  try {
    const p = await api('POST', '/api/console/lists/merge', { keepId: m.keepId, ids: m.ids, checkOnly: true });
    if (S.listMerge === m) m.preview = p;
  } catch (e) { if (S.listMerge === m) m.error = e.message; }
  draw();
}
const FIELD_LABEL = { permitNo: 'permit number', label: 'label', validFrom: 'valid from', validTo: 'valid to', rpa: 'RPA', make: 'make', colour: 'colour', riskLevel: 'risk level', alertMessage: 'alert', notes: 'notes' };
function mergeCard() {
  const m = S.listMerge;
  const summaries = (S.data.lists && S.data.lists.lists) || [];
  const p = m.preview;
  const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  return h('div', { class: 'card inset merge', 'data-testid': 'merge-card' },
    h('h3', {}, 'Merge lists with the same name'),
    h('p', { class: 'small' }, 'Choose the list to keep. Every entry of the others is added to it, one entry per plate: where a plate is on both, the entry added last is kept and its blank fields are filled in. The other lists are deleted from every handset.'),
    h('div', { class: 'stack small', role: 'radiogroup', 'aria-label': 'List to keep' }, m.ids.map((id) => {
      const l = summaries.find((x) => x.id === id) || { id, name: id };
      return h('label', { class: 'merge-option' }, h('input', { type: 'radio', name: 'merge-keep', value: id, 'data-testid': 'merge-keep', checked: m.keepId === id ? true : null, onchange: () => { m.keepId = id; loadMergePreview(); } }),
        h('span', {}, h('strong', {}, l.name || id), m.keepId === id ? h('span', {}, ' ', pill('active', 'Keep')) : null,
          h('span', { class: 'muted small block' }, `${l.entries ?? 0} entries · updated ${stamp(l.updatedAt)}`)));
    })),
    m.error ? h('div', { class: 'notice alert' }, m.error) : null,
    !p && !m.error ? h('p', { class: 'muted small' }, 'Checking…') : null,
    p ? h('div', { class: 'stack small', 'data-testid': 'merge-preview' },
      h('div', {}, h('strong', {}, `After merging: ${p.keep.name} with ${p.entries} entr${p.entries === 1 ? 'y' : 'ies'}`),
        ` (${p.keep.entries} + ${p.merging.reduce((n, x) => n + x.entries, 0)}${p.duplicatesRemoved ? `, ${p.duplicatesRemoved} repeated plate${p.duplicatesRemoved === 1 ? '' : 's'} combined` : ''}). Deleted: ${p.merging.map((x) => x.name).join(', ')}.`),
      p.conflicts.length ? h('div', { class: 'notice' }, h('strong', {}, 'Entries that disagree (the entry added last is kept):'),
        h('ul', {}, p.conflicts.slice(0, 12).map((c) => h('li', {}, h('span', { class: 'mono' }, c.plate), ` ${FIELD_LABEL[c.field] || c.field}: kept "${show(c.kept)}", not "${show(c.dropped)}"`))),
        p.conflicts.length > 12 ? h('div', {}, `… and ${p.conflicts.length - 12} more`) : null) : null,
      p.scannedToday ? h('div', { class: 'notice alert' }, `${p.scannedToday === 1 ? 'A list being deleted was' : `${p.scannedToday} lists being deleted were`} scanned today (last ${clock(p.lastScanAt)}).`) : null) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', 'data-testid': 'merge-confirm', disabled: p && !m.busy ? null : true, onclick: () => doMerge() }, m.busy ? 'Merging…' : 'Merge and publish to all handsets'),
      h('button', { class: 'btn', 'data-testid': 'merge-cancel', onclick: () => { S.listMerge = null; draw(); } }, 'Cancel')));
}
async function doMerge() {
  const m = S.listMerge;
  if (!m || m.busy) return;
  m.busy = true; draw();
  try {
    const r = await api('POST', '/api/console/lists/merge', { keepId: m.keepId, ids: m.ids });
    S.listMerge = null;
    toast(`Merged ${r.merged + 1} lists into one with ${r.entries} entries${r.duplicatesRemoved ? ` (${r.duplicatesRemoved} repeated plates combined)` : ''}. Handsets get it at their next sync.`);
    listUi().selected.clear();
  } catch (e) { m.busy = false; m.error = e.message; draw(); return; }
  await refresh();
}

async function decideDevice(keyId, approve) {
  try { await api('POST', `/api/console/devices/${encodeURIComponent(keyId)}/decision`, { approve }); toast(approve ? 'Device approved.' : 'Device revoked.'); } catch (e) { toast(e.message); }
  refresh();
}

async function loadDetail() {
  const sel = S.selected;
  if (!sel) return;
  detailBox.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  try {
    if (sel.kind === 'alert') {
      const d = await api('GET', `/api/console/alerts/${encodeURIComponent(sel.id)}`);
      const a = d.alert;
      const e = a.hit?.entry || d.profile?.entry || {};
      const p = d.profile;
      detailBox.replaceChildren(
        h('h2', {}, a.kind === 'code1' ? 'Code 1' : 'Soft Code 1', ' ', a.hit ? plate(a.hit.plate) : ''),
        h('div', { class: 'row' }, pill(...(ALERT_STATUS[a.status] || ['inactive', a.status])), e.riskLevel ? pill('alert', `Risk ${e.riskLevel}`) : null),
        e.alertMessage ? h('div', { class: 'notice alert', style: 'margin-top:10px;font-weight:700' }, e.alertMessage) : null,
        h('dl', { class: 'kv', style: 'margin-top:10px' },
          h('dt', {}, 'Officer'), h('dd', {}, `${a.officerName || ''} `, h('span', { class: 'mono' }, a.officerNumber), a.team ? ` · team ${a.team}` : '', ` · branch ${a.branch}`),
          h('dt', {}, 'Raised'), h('dd', {}, h('span', { class: 'mono' }, stamp(a.raisedAt)), ` · ${a.cause.replace(/_/g, ' ')} · by ${a.raisedBy}`),
          h('dt', {}, 'Location'), h('dd', {}, where(a.location), ' ', mapLink(a.location), a.location?.at ? ` · ${clock(a.location.at)}` : ''),
          h('dt', {}, 'Recipients'), h('dd', {}, a.kind === 'code1' ? `Whole branch ${a.branch}` : ['Dispatch', ...d.recipients.map((r) => `${r.name} (${ROLE_LABEL[r.role]})`)].join(' · '), a.recipients?.fallback ? ' — own supervisor not on shift' : ''),
          h('dt', {}, 'Vehicle'), h('dd', {}, [e.make, e.type, e.colour].filter(Boolean).join(' · ') || '—'),
          h('dt', {}, 'Registered owner'), h('dd', {}, e.ownerDescription || '—'),
          a.acknowledgedBy ? [h('dt', {}, 'Acknowledged'), h('dd', {}, `${a.acknowledgedBy} · ${stamp(a.acknowledgedAt)}`)] : null,
          a.outcome ? [h('dt', {}, 'Outcome'), h('dd', {}, a.outcome)] : null,
          a.escalatedTo ? [h('dt', {}, 'Escalated to'), h('dd', { class: 'mono' }, a.escalatedTo)] : null,
          d.receipts.length ? [h('dt', {}, 'Alarm received'), h('dd', {}, d.receipts.map((r) => `${r.officerNumber} ${clock(r.at)}`).join(' · '))] : null),
        d.scanId ? h('div', { class: 'thumbs', style: 'margin-top:12px' }, img(`/api/console/evidence/${encodeURIComponent(d.scanId)}`, 'Evidence at the hit')) : null,
        d.trail.length > 1 ? [h('h2', { style: 'margin-top:14px' }, 'Location trail'), h('ul', { class: 'timeline small' }, d.trail.slice(0, 12).map((t) => h('li', {}, h('span', { class: 'mono' }, clock(t.at)), ' · ', where(t), ' ', mapLink(t))))] : null,
        h('h2', { style: 'margin-top:14px' }, 'Life cycle'),
        h('ul', { class: 'timeline' }, d.events.map((x) => h('li', {}, h('strong', {}, x.action.replace(/_/g, ' ')), ` · ${stamp(x.at)} · ${x.actor} (${x.role})${x.note ? ` — ${x.note}` : ''}`))),
        p ? [
          h('h2', { style: 'margin-top:14px' }, `Hot-list match history (${p.history.length})`),
          h('ul', { class: 'timeline small' }, p.history.slice(0, 15).map((x) => h('li', {}, h('span', { class: 'mono' }, stamp(x.at)), ` · officer ${x.officerNumber}${x.where ? ` · ${x.where}` : ''} · ${RESPONSE_LABEL[x.response] || 'no answer'}${x.respondedBy && x.respondedBy !== x.officerNumber ? ` by ${x.respondedBy}` : ''}${x.note ? ` — ${x.note}` : ''}`))),
          h('h2', { style: 'margin-top:14px' }, 'Known locations'),
          h('ul', { class: 'timeline small' }, p.knownLocations.map((x) => h('li', {}, `${x.label} · ${x.count}× · last ${stamp(x.lastAt)}`))),
        ] : null);
    } else {
      const d = await api('GET', `/api/console/infringements/${encodeURIComponent(sel.id)}`);
      const x = d.infringement;
      const sup = isManager();
      const note = h('textarea', { rows: 2 });
      detailBox.replaceChildren(
        h('h2', { class: 'mono' }, fmtIN(x.number)),
        h('div', { class: 'row' }, pill(...(INF_PILL[x.status] || ['inactive', x.status])), x.plate ? plate(x.plate) : null),
        h('dl', { class: 'kv', style: 'margin-top:10px' },
          h('dt', {}, 'Offence'), h('dd', { class: 'mono' }, x.offenceCode || '—'),
          h('dt', {}, 'Internal (analytics only)'), h('dd', {}, x.offenceCode === '702' ? `${VARIANT_LABEL[x.internalVariant || '']} · ${x.variantSource || ''}${x.shortfallMinutes !== null && x.shortfallMinutes !== undefined ? ` · shortfall ${x.shortfallMinutes} min` : ''}` : '—'),
          h('dt', {}, 'Time from'), h('dd', { class: 'mono' }, stamp(x.timeFrom)),
          h('dt', {}, 'Offence time'), h('dd', { class: 'mono' }, x.offenceAt ? stamp(x.offenceAt) : 'not recorded (issued before 15/12/2026)'),
          h('dt', {}, 'Time to'), h('dd', { class: 'mono' }, x.timeTo ? stamp(x.timeTo) : 'not applicable'),
          h('dt', {}, 'Issued'), h('dd', { class: 'mono' }, stamp(x.issuedAt)),
          h('dt', {}, 'Officer'), h('dd', { class: 'mono' }, x.officerNumber),
          h('dt', {}, 'Class'), h('dd', { 'data-testid': 'case-class' }, CASE_CLASS[x.caseClass] || CASE_CLASS.unknown),
          h('dt', {}, 'Location'), h('dd', {}, x.location ? `${x.location.street}, ${x.location.fromStreet} – ${x.location.toStreet} (${x.location.side})${x.location.displayId ? ` · ${x.location.displayId}` : ''}` : '—'),
          h('dt', {}, 'Vehicle'), h('dd', {}, x.vehicle ? [x.vehicle.registrationState, x.vehicle.registrationType, x.vehicle.make, x.vehicle.type, x.vehicle.colour].filter(Boolean).join(' · ') : '—'),
          h('dt', {}, 'Notes'), h('dd', {}, x.notes || '—'),
          h('dt', {}, 'Service'), h('dd', {}, d.service
            ? [SERVICE_LABEL[d.service.method] || d.service.method, ` · ${stamp(d.service.servedAt)}`, d.service.prints ? ` · printed ${d.service.prints}×` : '',
              d.service.plannedMethod ? ` · changed from ${SERVICE_LABEL[d.service.plannedMethod]}: ${d.service.changeReason}` : '',
              d.service.driverDescription ? ` · driver: ${d.service.driverDescription}` : '', d.service.location ? [' · ', mapLink(d.service.location)] : '',
              d.service.method === 'post' ? (d.service.postedAt ? ` · posted ${stamp(d.service.postedAt)} by ${d.service.postedBy}` : ' · not posted yet') : '']
            : 'Not recorded yet'),
          x.evidenceOverride ? [h('dt', {}, 'Evidence override'), h('dd', {}, x.evidenceOverride.reason)] : null,
          x.rejection ? [h('dt', {}, 'Rejected'), h('dd', {}, `${x.rejection.message} (${x.rejection.code}) — the signed statements are kept in the device's chain; the number is not valid.`)] : null,
          x.reissueOf ? [h('dt', {}, 'Reissue of'), h('dd', { class: 'mono' }, fmtIN(x.reissueOf))] : null,
          x.reissuedBy ? [h('dt', {}, 'Replaced by'), h('dd', { class: 'mono' }, fmtIN(x.reissuedBy))] : null,
          x.voidRequest ? [h('dt', {}, 'Void request'), h('dd', {}, `${VOID_LABEL[x.voidRequest.reason] || x.voidRequest.reason}${x.voidRequest.note ? ` — ${x.voidRequest.note}` : ''}${x.voidRequest.decision ? ` · ${x.voidRequest.decision} by ${x.voidRequest.decidedBy}` : ''}`)] : null),
        d.evidence.length ? h('div', { class: 'thumbs', style: 'margin-top:12px' }, d.evidence.map((e) => {
          const hash = `SHA-256 ${e.sha256.slice(0, 12)}…`;
          if (e.role === 'payment_ticket') return h('div', {}, h('strong', {}, 'Ticket photo · held on handset'), h('p', { class: 'mono', title: e.sha256 }, hash));
          const label = e.role === 'first_sighting' ? 'First sighting' : 'This scan';
          return e.uploaded
            ? img(`/api/console/evidence/${encodeURIComponent(e.scanId)}`, `${label} · ${hash}`)
            : h('div', {}, h('strong', {}, `${label} · photo not uploaded`), h('p', { class: 'mono', title: e.sha256 }, hash));
        })) : null,
        d.service?.affixPhoto ? [h('h2', { style: 'margin-top:14px' }, 'Notice on the windscreen'), h('div', { class: 'thumbs', style: 'margin-top:8px' }, d.service.affixPhoto.uploaded
          ? img(`/api/console/infringements/${encodeURIComponent(x.number)}/photos/${encodeURIComponent(d.service.affixPhoto.id)}`, `Affixed · ${stamp(d.service.affixPhoto.capturedAt)}${d.service.affixPhoto.timeSource === 'shutter' ? '' : ' (added)'} · SHA-256 ${d.service.affixPhoto.sha256.slice(0, 12)}…`)
          : h('div', {}, h('strong', {}, 'Photo of the affixed notice · not uploaded yet'), h('p', { class: 'mono' }, `SHA-256 ${d.service.affixPhoto.sha256.slice(0, 12)}…`)))] : null,
        (d.photos || []).length ? [h('h2', { style: 'margin-top:14px' }, 'Photos added at issue'), h('div', { class: 'thumbs', style: 'margin-top:8px' }, d.photos.map((p) => {
          const label = `${PHOTO_ROLE[p.role] || p.role} · ${p.source === 'upload' ? 'uploaded' : 'camera'} · ${stamp(p.capturedAt)}${p.timeSource === 'shutter' ? '' : ' (added)'}`;
          const where = p.location ? ` · ${p.location.lat.toFixed(6)}, ${p.location.lng.toFixed(6)} ±${p.location.accuracyM} m` : '';
          const hash = `SHA-256 ${p.sha256.slice(0, 12)}…`;
          return p.uploaded
            ? img(`/api/console/infringements/${encodeURIComponent(x.number)}/photos/${encodeURIComponent(p.id)}`, `${label}${where} · ${hash}`)
            : h('div', {}, h('strong', {}, `${label} · not uploaded yet`), h('p', { class: 'mono', title: p.sha256 }, hash));
        }))] : null,
        // Review R07: a notice from before case classes is acted on only once a supervisor classes it.
        (x.caseClass === 'legacy' || (x.caseClass === 'unknown' && !S.auth.testIssues)) && sup && ['issued', 'void_requested', 'paid'].includes(x.status) ? h('div', { class: 'card', style: 'margin-top:12px' }, h('h2', {}, 'Class this notice'),
          h('p', { class: 'small' }, x.caseClass === 'legacy'
            ? 'Issued before notice classes were kept. Check it, then class it: operational notices are posted and counted; unknown ones are never acted on.'
            : 'Of unknown class on a live server (e.g. issued by an older server version). Check it, then class it operational if it is a real notice.'),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { class: 'btn', 'data-testid': 'class-operational', onclick: () => classify(x.number, 'operational') }, 'Operational'),
            x.caseClass === 'legacy' ? h('button', { class: 'btn', 'data-testid': 'class-unknown', onclick: () => classify(x.number, 'unknown') }, 'Unknown — never act on it') : null)) : null,
        x.status === 'void_requested' && sup ? h('div', { class: 'card', style: 'margin-top:12px' }, h('h2', {}, 'Void decision'), h('label', { class: 'f' }, 'Note', note),
          h('div', { class: 'row', style: 'margin-top:8px' },
            h('button', { class: 'btn primary', onclick: () => voidDecision(x.number, true, note.value) }, 'Approve void'),
            h('button', { class: 'btn', onclick: () => voidDecision(x.number, false, note.value) }, 'Reject — keep in force'))) : null,
        x.status === 'void_requested' && !sup ? h('div', { class: 'notice', style: 'margin-top:12px' }, 'Awaiting a supervisor’s void decision.') : null,
        // Review R08: a simulated payment, for a test notice on a server in test issue mode only.
        x.status === 'issued' && x.caseClass === 'test' && S.auth.testIssues ? h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', 'data-testid': 'simulate-payment', onclick: () => pay(x.number) }, 'Record payment (simulated, test notice)')) : null,
        x.issuedAt ? h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn primary', 'data-testid': 'evidence-package', onclick: () => downloadPackage(x.number) }, 'Evidence package (A4 PDF)'),
          h('span', { class: 'muted small' }, ' Built now from everything the backend holds, for a review or a court hearing.')) : null,
        (d.reviewRequests || []).length ? [h('h2', { style: 'margin-top:14px' }, 'Review requests (customer)'), h('div', { class: 'stack' }, d.reviewRequests.map(reviewCard))] : null,
        (d.onlinePayments || []).length ? [h('h2', { style: 'margin-top:14px' }, 'Online payments'), table(['Amount', 'Status', 'Started', 'Settled', 'Note'], d.onlinePayments.map((p) => [money(p.amountCents), `${p.status}${p.livemode ? '' : ' (test)'}`, stamp(p.createdAt), stamp(p.settledAt), p.problem || '']))] : null,
        h('h2', { style: 'margin-top:14px' }, 'Life cycle'),
        h('ul', { class: 'timeline' }, d.events.map((e) => h('li', {}, h('strong', {}, e.action.replace(/_/g, ' ')), ` · ${stamp(e.at)} · ${e.actor} (${e.actor_role})${e.reason ? ` — ${VOID_LABEL[e.reason] || e.reason}` : ''}`))),
        h('h2', { style: 'margin-top:14px' }, 'Signed statements'),
        h('ul', { class: 'timeline small' }, d.statements.map((s) => h('li', {}, h('strong', {}, s.type), ' · ', h('span', { class: 'mono' }, `${s.hash.slice(0, 16)}… ← ${s.prevHash.slice(0, 16)}…`), ` · received ${stamp(s.receivedAt)}`))));
    }
  } catch (e) { detailBox.replaceChildren(h('div', { class: 'notice alert' }, e.message)); }
}

async function classify(number, caseClass) {
  const reason = prompt(`Class ${number} as ${CASE_CLASS[caseClass]}. Reason (required):`);
  if (!reason || !reason.trim()) return;
  try { await api('POST', `/api/console/infringements/${encodeURIComponent(number)}/case-class`, { caseClass, reason }); toast(`Classed ${CASE_CLASS[caseClass]}.`); } catch (e) { toast(e.message); }
  await refresh();
  loadDetail();
}
const money = (cents) => (cents === null || cents === undefined ? '—' : `$${(cents / 100).toFixed(2)}`);
const GROUNDS_LABEL = { incorrect_details: 'Details on the notice are wrong', not_an_offence: 'No offence committed', exceptional_circumstances: 'Exceptional circumstances', person_unaware: 'Not aware of the notice', other: 'Other' };
function openNotice(number) { S.tab = 'infringements'; S.selected = { kind: 'inf', id: number }; draw(); refresh(); loadDetail(); }
function reviewCard(r) {
  const outcome = h('textarea', { rows: 2, placeholder: 'Outcome, e.g. Withdrawn: signs obscured / Upheld: notice stands' });
  return h('div', { class: 'card' },
    h('div', { class: 'row' }, h('strong', { class: 'mono' }, r.reference), r.status === 'submitted' ? pill('pending', 'Open') : pill('inactive', 'Closed'),
      h('a', { href: '#', class: 'mono small', onclick: (e) => { e.preventDefault(); openNotice(r.number); } }, fmtIN(r.number))),
    h('dl', { class: 'kv' },
      h('dt', {}, 'Grounds'), h('dd', {}, GROUNDS_LABEL[r.grounds] || r.grounds),
      h('dt', {}, 'Explanation'), h('dd', { style: 'white-space:pre-wrap' }, r.explanation),
      h('dt', {}, 'From'), h('dd', {}, `${r.name} · ${r.email}${r.phone ? ` · ${r.phone}` : ''}`),
      h('dt', {}, 'Received'), h('dd', { class: 'mono' }, stamp(r.createdAt)),
      r.closedAt ? [h('dt', {}, 'Closed'), h('dd', {}, `${stamp(r.closedAt)} · ${r.closedBy} — ${r.outcome}`)] : null),
    r.status === 'submitted' && isManager() ? h('div', { style: 'margin-top:8px' }, h('label', { class: 'f' }, 'Outcome', outcome),
      h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn primary', onclick: () => closeReview(r.id, outcome.value) }, 'Close request'))) : null);
}
async function closeReview(id, outcome) {
  try { await api('POST', `/api/console/review-requests/${encodeURIComponent(id)}/close`, { outcome }); toast('Review request closed.'); } catch (e) { toast(e.message); }
  await refresh();
  if (S.selected && S.selected.kind === 'inf') loadDetail();
}

async function voidDecision(number, approve, note) {
  try { await api('POST', `/api/console/infringements/${encodeURIComponent(number)}/void-decision`, { approve, note }); toast(approve ? 'Void approved.' : 'Void rejected — infringement stays in force.'); } catch (e) { toast(e.message); }
  await refresh();
  loadDetail();
}
/** The A4 evidence package, rebuilt by the backend on each download. */
async function downloadPackage(number) {
  try {
    const res = await fetch(`/api/console/infringements/${encodeURIComponent(number)}/package.pdf`, { headers: { Authorization: `Bearer ${S.auth.token}`, ...(S.auth.staffId ? { 'X-Staff-Id': S.auth.staffId } : {}) } });
    if (!res.ok) throw new Error(((await res.json().catch(() => null)) || {}).message || `HTTP ${res.status}`);
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: `infringement-${number}.pdf` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (e) { toast(`Evidence package not built: ${e.message}`); }
}

async function markPosted(number) {
  try { await api('POST', `/api/console/infringements/${encodeURIComponent(number)}/posted`); toast('Marked posted.'); } catch (e) { toast(e.message); }
  await refresh();
}

async function pay(number) {
  try { await api('POST', `/api/console/infringements/${encodeURIComponent(number)}/payment`); toast('Payment recorded.'); } catch (e) { toast(e.message); }
  await refresh();
  loadDetail();
}

/* ───────────── Start ───────────── */
function start() {
  draw();
  refresh();
  clearInterval(S.timer);
  clearInterval(S.tick);
  S.timer = setInterval(refresh, 4000);
  S.tick = setInterval(() => document.querySelectorAll('.timer[data-since]').forEach((t) => (t.textContent = elapsed(Number(t.dataset.since)))), 1000);
}

try { S.auth = JSON.parse(sessionStorage.getItem('pw-console') || 'null'); } catch { S.auth = null; }
if (S.auth?.role) start(); else fetch('/api/auth/mode').then((res) => res.json()).then(({ mode }) => { S.mode = mode; })
  .then(() => fetch('/api/auth/accounts')).then((res) => { S.accounts = res.ok; })
  .catch(() => {}).finally(() => { if (!S.auth) render(S.accounts ? accountLoginView() : loginView()); });
