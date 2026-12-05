// Saathi demo web app. Uses only the public REST API, the same endpoints Gemini will call.
const $ = (s) => document.querySelector(s);
const state = { tech: localStorage.getItem('saathi.tech') || 'T001', filter: 'open', tools: [] };

const STATUS_LABEL = {
  assigned: 'Assigned', accepted: 'Accepted', en_route: 'On the way', in_progress: 'In progress',
  on_hold: 'On hold', completed: 'Completed', aborted: 'Aborted', cancelled: 'Cancelled',
};

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error ? data.error.message : res.statusText);
    err.data = data;
    throw err;
  }
  return data;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

function say(text) {
  if (!$('#speak').checked || !('speechSynthesis' in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-IN';
  speechSynthesis.speak(u);
}

function chips(r) {
  const sla = r.slaState === 'breached' ? 'SLA breached' : `SLA ${r.slaDueLabel}`;
  return `<div class="chips">
    <span class="chip p-${r.priority}">${esc(r.priority)}</span>
    <span class="chip s-${r.status}">${STATUS_LABEL[r.status]}</span>
    <span class="chip sla-${r.slaState}">${esc(sla)}</span>
    ${r.distanceKm !== undefined ? `<span class="chip">${r.distanceKm} km · ${r.etaMinutes} min</span>` : ''}
  </div>`;
}

async function loadTechs() {
  const { technicians } = await api('GET', '/api/technicians');
  $('#tech').innerHTML = technicians.map((t) => `<option value="${t.id}">${esc(t.name)} · ${esc(t.city)}</option>`).join('');
  $('#tech').value = state.tech;
}

async function loadSummary() {
  const s = await api('GET', `/api/technicians/${state.tech}/summary`);
  $('#summary').innerHTML = [
    ['Open', s.openJobs], ['Done', s.byStatus.completed], ['Past SLA', s.slaBreachedOpen], ['₹ Collected', s.amountCollected],
  ].map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join('');
}

async function loadNext() {
  const n = await api('GET', `/api/technicians/${state.tech}/next-request`);
  if (!n.request) {
    $('#nextLabel').textContent = 'Next best visit';
    $('#next').innerHTML = `<p>${esc(n.speech)}</p>`;
    return;
  }
  const r = n.request;
  $('#nextLabel').textContent = n.isActiveJob ? 'Current visit' : 'Next best visit';
  const action = n.isActiveJob
    ? (r.status === 'en_route' ? ['start', 'Start work'] : ['complete', 'Complete'])
    : ['on-the-way', 'Go now'];
  $('#next').innerHTML = `
    <h3>${esc(r.customerName)}</h3>
    <div class="muted small">${esc(r.brand)} ${esc(r.appliance)} · ${esc(r.area)}</div>
    <div>${esc(r.issue)}</div>
    ${chips(r)}
    <ul class="reasons">${n.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="row gap">
      <a class="btn ghost wide" href="${n.navigationUrl}" target="_blank" rel="noopener">🧭 Navigate</a>
      <button class="btn wide" data-act="${action[0]}" data-id="${r.id}">${action[1]}</button>
      <button class="btn ghost wide" data-open="${r.id}">Details</button>
      <button class="btn ghost wide" data-call-next="${r.id}">📞 Call</button>
      <button class="btn ghost wide" data-say="${esc(n.speech)}">🔊 Hear it</button>
    </div>`;
}

async function loadJobs() {
  const q = state.filter === 'all' ? '?includeClosed=true' : state.filter === 'pending' ? '?status=assigned,accepted,on_hold' : '';
  const d = await api('GET', `/api/technicians/${state.tech}/requests${q}`);
  $('#jobs').innerHTML = d.requests.length
    ? d.requests.map((r) => `
      <li class="job" data-open="${r.id}">
        <div class="row between"><span class="t">${esc(r.customerName)}</span><span class="muted small">${esc(r.slot)}</span></div>
        <div class="muted small">${esc(r.id)} · ${esc(r.brand)} ${esc(r.appliance)} · ${esc(r.area)}</div>
        <div class="small">${esc(r.issue)}</div>
        ${chips(r)}
      </li>`).join('')
    : '<li class="muted">No jobs here.</li>';
}

async function loadLocation() {
  const { technician } = await api('GET', `/api/technicians/${state.tech}`);
  const l = technician.currentLocation;
  $('#locLabel').textContent = `${l.label} (${l.lat.toFixed(4)}, ${l.lng.toFixed(4)})`;
  state.base = technician.base;
}

async function refresh() {
  try {
    await Promise.all([loadSummary(), loadNext(), loadJobs(), loadLocation()]);
  } catch (e) { toast(e.message, true); }
}

// ---------- Job detail sheet ----------
function openSheet(html) {
  $('#sheet').innerHTML = html;
  $('#sheet').hidden = false;
  $('#sheetBg').hidden = false;
}
function closeSheet() {
  $('#sheet').hidden = true;
  $('#sheetBg').hidden = true;
}

const ABORT_REASONS = {
  customer_not_available: 'Customer not available',
  customer_refused: 'Customer refused service',
  wrong_address: 'Wrong or incomplete address',
  part_not_available: 'Spare part not available',
  unsafe_site: 'Site unsafe to work',
  rescheduled_by_customer: 'Customer asked to reschedule',
  other: 'Other',
};
const CLOSED = ['completed', 'aborted', 'cancelled'];

// opts.focus: 'map' | 'proof' | 'abort' | 'hold'; opts.mode: 'photo' | 'signature' | 'otp'
async function openJob(id, opts = {}) {
  try {
    const d = await api('GET', `/api/requests/${encodeURIComponent(id)}`);
    const r = d.request;
    const c = r.customer;
    const next = r.allowedNextStatuses;
    const open = !CLOSED.includes(r.status);
    let demoOtp = '';
    if (open) {
      try { demoOtp = (await api('GET', `/api/requests/${encodeURIComponent(r.id)}/demo-otp`)).customerOtp; } catch { /* optional */ }
    }
    const buttons = [];
    if (r.status === 'assigned') buttons.push(['accept', 'Accept', '']);
    if (next.includes('en_route')) buttons.push(['on-the-way', 'On the way', '']);
    if (next.includes('in_progress')) buttons.push(['start', 'Start work', '']);
    if (r.status === 'on_hold') buttons.push(['resume', 'Resume', '']);
    if (next.includes('on_hold')) buttons.push(['show-hold', 'Hold', 'warn']);
    if (next.includes('aborted')) buttons.push(['show-abort', 'Abort visit', 'warn']);
    const mapSrc = `https://maps.google.com/maps?q=${c.lat},${c.lng}&z=15&output=embed`;
    const proofs = r.proofs || [];

    openSheet(`
      <button class="close" data-close aria-label="Close">×</button>
      <h3>${esc(c.name)}</h3>
      <div class="muted small">${esc(r.id)} · ${STATUS_LABEL[r.status]}</div>
      ${chips({ ...r, distanceKm: r.distanceKm, etaMinutes: r.etaMinutes })}
      <div class="row gap">
        <a class="btn wide" href="${d.navigationUrl}" target="_blank" rel="noopener" data-track="navigate">🧭 Navigate</a>
        <a class="btn ghost wide" href="${esc(r.dialUrl)}" data-call="${r.id}">📞 Call</a>
        <button class="btn ghost wide" data-say="${esc(d.speech)}">🔊 Hear it</button>
      </div>

      <h4 class="sec">Customer</h4>
      <dl class="kv">
        <dt>Name</dt><dd>${esc(c.name)} · ${esc(c.language)}</dd>
        <dt>Phone</dt><dd><a href="${esc(r.dialUrl)}" data-call="${r.id}">${esc(c.phone)}</a></dd>
        <dt>Address</dt><dd>${esc(c.address)}</dd>
        <dt>Landmark</dt><dd>${esc(c.landmark)}</dd>
      </dl>
      <div class="map" id="mapSec">
        ${window.SAATHI_PROTOTYPE ? miniMap(r, c) : `<iframe title="Map to ${esc(c.name)}" src="${mapSrc}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe>`}
        <div class="small muted">${r.distanceKm} km · about ${r.etaMinutes} min from you</div>
      </div>

      <h4 class="sec">Service</h4>
      <dl class="kv">
        <dt>Appliance</dt><dd>${esc(r.brand)} ${esc(r.appliance)}, ${esc(r.model)}</dd>
        <dt>Issue</dt><dd>${esc(r.issue)}</dd>
        <dt>Type</dt><dd>${esc(r.category)} · ${esc(r.warranty)}</dd>
        <dt>Slot</dt><dd>${esc(r.slotStartLabel)} to ${esc(r.slotEndLabel)} · SLA ${esc(r.slaDueLabel)}</dd>
        ${r.dispatcherNotes ? `<dt>Dispatcher</dt><dd>${esc(r.dispatcherNotes)}</dd>` : ''}
        ${r.technicianNotes.length ? `<dt>My notes</dt><dd>${r.technicianNotes.map((n) => esc(n.text)).join('<br>')}</dd>` : ''}
        ${r.abort ? `<dt>Aborted</dt><dd>${esc(r.abort.label)}${r.abort.details ? ` · ${esc(r.abort.details)}` : ''}</dd>` : ''}
        ${r.completion ? `<dt>Resolution</dt><dd>${esc(r.completion.resolutionNotes)}${r.completion.partsUsed.length ? `<br>Parts: ${esc(r.completion.partsUsed.join(', '))}` : ''}<br>₹${r.completion.amountCollected}${r.completion.withinSla ? ' · within SLA' : ' · after SLA'}</dd>` : ''}
      </dl>

      ${buttons.length ? `<div class="row gap">${buttons.map(([a, l, cls]) => `<button class="btn ${cls} wide" data-act="${a}" data-id="${r.id}">${l}</button>`).join('')}</div>` : ''}

      <div class="subform" id="holdForm" hidden>
        <label>Why on hold? <input type="text" id="holdReason" placeholder="Waiting for part, customer back at 4 pm" /></label>
        <button class="btn warn" data-act="hold" data-id="${r.id}">Put on hold</button>
      </div>
      <div class="subform" id="abortForm" hidden>
        <label>Reason for abort
          <select id="abortReason">${Object.entries(ABORT_REASONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        </label>
        <label>Details (optional) <input type="text" id="abortDetails" placeholder="Called twice, no answer" /></label>
        <button class="btn warn" data-act="abort" data-id="${r.id}">Abort this visit</button>
      </div>

      ${open || proofs.length ? `
      <h4 class="sec" id="proofSec">Customer proof ${proofs.length ? `<span class="chip s-completed">${proofs.length} added</span>` : '<span class="chip p-high">needed to complete</span>'}</h4>
      ${proofs.length ? `<div class="proofs">${proofs.map((p) => (p.url ? `<a href="${p.url}" target="_blank"><img src="${p.url}" alt="${p.type}" /><span>${p.type}</span></a>` : `<div class="otpok">✓ Code<br>verified</div>`)).join('')}</div>` : ''}
      ${open ? `
      <div class="proof-tabs row gap">
        <button class="btn ghost wide ${opts.mode === 'otp' ? 'sel' : ''}" data-ptab="otp">🔢 Code</button>
        <button class="btn ghost wide ${!opts.mode || opts.mode === 'photo' ? 'sel' : ''}" data-ptab="photo">📷 Photo</button>
        <button class="btn ghost wide ${opts.mode === 'signature' ? 'sel' : ''}" data-ptab="signature">✍️ Signature</button>
      </div>
      <div class="ptab" data-pane="otp" ${opts.mode === 'otp' ? '' : 'hidden'}>
        <div class="row" style="gap:6px"><input type="text" id="otpIn" maxlength="4" inputmode="numeric" placeholder="4-digit code" />
        <button class="btn" data-act="otp" data-id="${r.id}">Verify</button></div>
        ${demoOtp ? `<p class="muted small">Demo: the customer's SMS code is <b>${demoOtp}</b>.</p>` : ''}
      </div>
      <div class="ptab" data-pane="photo" ${!opts.mode || opts.mode === 'photo' ? '' : 'hidden'}>
        <label class="btn" style="display:block">Take photo of finished work
          <input type="file" id="photoIn" accept="image/*" capture="environment" hidden data-id="${r.id}" />
        </label>
      </div>
      <div class="ptab" data-pane="signature" ${opts.mode === 'signature' ? '' : 'hidden'}>
        <canvas id="sigPad" class="sig" width="600" height="220" aria-label="Customer signature pad"></canvas>
        <div class="row gap"><button class="btn ghost wide" id="sigClear">Clear</button><button class="btn wide" data-act="signature" data-id="${r.id}">Save signature</button></div>
      </div>` : ''}` : ''}

      ${open ? `
      <h4 class="sec">Complete visit</h4>
      <label>What did you fix? <textarea id="cNotes" rows="2" placeholder="Replaced capacitor, cleaned filters"></textarea></label>
      <label>Parts used (comma separated) <input type="text" id="cParts" placeholder="capacitor 45uF, gas top-up" /></label>
      <label>Amount ₹ <input type="number" id="cAmt" min="0" inputmode="numeric" /></label>
      <button class="btn" style="width:100%" data-act="complete-form" data-id="${r.id}">Mark completed</button>
      <label>Add a note <input type="text" id="nText" placeholder="Customer wants AMC renewal quote" /></label>
      <button class="btn ghost" data-act="note" data-id="${r.id}">Save note</button>` : ''}
      <h4 class="sec">History</h4>
      <ul class="history">${r.history.map((h) => `<li>${new Date(h.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} · ${STATUS_LABEL[h.status]}${h.note ? ` · ${esc(h.note)}` : ''}</li>`).join('')}</ul>
    `);
    setupSignature();
    const photo = $('#photoIn');
    if (photo) photo.addEventListener('change', () => uploadPhoto(photo));
    const target = { map: '#mapSec', proof: '#proofSec', abort: '#abortForm', hold: '#holdForm' }[opts.focus];
    if (opts.focus === 'abort') $('#abortForm').hidden = false;
    if (opts.focus === 'hold') $('#holdForm').hidden = false;
    if (target && $(target)) {
      $(target).scrollIntoView({ block: 'start', behavior: 'smooth' });
      $(target).classList.add('flash');
    }
  } catch (e) { toast(e.message, true); }
}

// Prototype pages cannot embed Google Maps, so they draw a simple route card instead.
function miniMap(r, c) {
  return `<a class="minimap" href="${d_nav(r, c)}" target="_blank" rel="noopener" aria-label="Open in Google Maps">
    <svg viewBox="0 0 320 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="320" height="150" fill="var(--map-bg)"/>
      <path d="M0 40 H320 M0 105 H320 M70 0 V150 M200 0 V150 M260 0 V150" stroke="var(--map-road)" stroke-width="9" fill="none"/>
      <path d="M0 72 C80 60 140 92 320 80" stroke="var(--map-road)" stroke-width="5" fill="none"/>
      <path d="M48 118 C90 118 120 105 140 72 S210 40 246 36" stroke="var(--brand)" stroke-width="5" stroke-dasharray="2 9" stroke-linecap="round" fill="none"/>
      <circle cx="48" cy="118" r="8" fill="#2563eb" stroke="#fff" stroke-width="3"/>
      <path d="M246 46 c-10-14-14-18-14-24 a14 14 0 0 1 28 0 c0 6-4 10-14 24z" fill="var(--critical)"/><circle cx="246" cy="22" r="5" fill="#fff"/>
    </svg>
    <span>${esc(c.landmark)} · tap to open Google Maps</span>
  </a>`;
}
function d_nav(r, c) {
  return `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}&travelmode=driving`;
}

// ---------- Proof capture ----------
function setupSignature() {
  const cv = $('#sigPad');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  cv.dataset.empty = '1';
  let drawing = false;
  const pos = (e) => {
    const b = cv.getBoundingClientRect();
    return [(e.clientX - b.left) * (cv.width / b.width), (e.clientY - b.top) * (cv.height / b.height)];
  };
  cv.addEventListener('pointerdown', (e) => { drawing = true; cv.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); });
  cv.addEventListener('pointermove', (e) => { if (!drawing) return; ctx.lineTo(...pos(e)); ctx.stroke(); cv.dataset.empty = ''; });
  const end = () => { drawing = false; };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  $('#sigClear').addEventListener('click', () => { ctx.fillRect(0, 0, cv.width, cv.height); cv.dataset.empty = '1'; });
}

function compressImage(file, maxSide = 1280) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src);
      resolve(cv.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => reject(new Error('Could not read the photo'));
    img.src = URL.createObjectURL(file);
  });
}

async function uploadPhoto(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  try {
    const data = await compressImage(file);
    const res = await api('POST', `/api/requests/${encodeURIComponent(input.dataset.id)}/proofs`, { technicianId: state.tech, type: 'photo', data });
    toast(res.speech); say(res.speech);
    await openJob(input.dataset.id, { focus: 'proof' });
  } catch (e) { toast(e.message, true); }
}

async function act(action, id) {
  const p = `/api/requests/${encodeURIComponent(id)}`;
  const body = { technicianId: state.tech };
  let res;
  let focus;
  try {
    if (action === 'accept') res = await api('POST', `${p}/accept`, body);
    else if (action === 'on-the-way') {
      res = await api('POST', `${p}/on-the-way`, body);
      if (res.customerNotification) toast(`SMS to customer: ${res.customerNotification}`);
    } else if (action === 'start') res = await api('POST', `${p}/start`, body);
    else if (action === 'resume') res = await api('POST', `${p}/resume`, body);
    else if (action === 'show-hold' || action === 'show-abort') {
      const f = action === 'show-hold' ? '#holdForm' : '#abortForm';
      $(f).hidden = !$(f).hidden;
      if (!$(f).hidden) $(f).scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    } else if (action === 'hold') {
      res = await api('POST', `${p}/hold`, { ...body, reason: $('#holdReason').value });
    } else if (action === 'abort') {
      res = await api('POST', `${p}/abort`, { ...body, reason: $('#abortReason').value, details: $('#abortDetails').value });
    } else if (action === 'otp') {
      res = await api('POST', `${p}/proofs`, { ...body, type: 'otp', otp: $('#otpIn').value });
      focus = 'proof';
    } else if (action === 'signature') {
      const cv = $('#sigPad');
      if (cv.dataset.empty) { toast('Ask the customer to sign first', true); return; }
      res = await api('POST', `${p}/proofs`, { ...body, type: 'signature', data: cv.toDataURL('image/png') });
      focus = 'proof';
    } else if (action === 'complete') {
      await openJob(id);
      $('#cNotes')?.focus();
      return;
    } else if (action === 'complete-form') {
      res = await api('POST', `${p}/complete`, {
        ...body,
        resolutionNotes: $('#cNotes').value,
        partsUsed: $('#cParts').value,
        amountCollected: $('#cAmt').value,
      });
    } else if (action === 'note') {
      res = await api('POST', `${p}/notes`, { ...body, note: $('#nText').value });
    }
    if (res) {
      if (!res.customerNotification) toast(res.speech);
      say(res.speech);
    }
    await refresh();
    if (!$('#sheet').hidden) await openJob(id, { focus });
  } catch (e) {
    toast(e.message, true);
    say(e.message);
    if (e.data && e.data.ui && e.data.ui.type === 'open_proof') openJob(id, { focus: 'proof' });
  }
}

// ---------- Tool console ----------
async function loadTools() {
  const d = await api('GET', '/api/tools');
  state.tools = d.tools[0].functionDeclarations;
  $('#toolName').innerHTML = state.tools.map((t) => `<option>${t.name}</option>`).join('');
  fillArgs();
}
function fillArgs() {
  const t = state.tools.find((x) => x.name === $('#toolName').value);
  const args = {};
  for (const k of t.parameters.required || []) {
    if (k === 'technicianId') args.technicianId = state.tech;
    else if (k === 'requestId') args.requestId = '1';
    else if (k === 'resolutionNotes') args.resolutionNotes = 'Replaced capacitor and cleaned filters';
    else if (k === 'status') args.status = 'on_hold';
    else if (k === 'note') args.note = 'Customer not at home';
    else if (k === 'lat') args.lat = 19.1197;
    else if (k === 'lng') args.lng = 72.8826;
  }
  if (t.parameters.properties.technicianId) args.technicianId = state.tech;
  $('#toolArgs').value = JSON.stringify(args, null, 2);
}
async function runTool() {
  let args;
  try { args = JSON.parse($('#toolArgs').value || '{}'); } catch { return toast('Arguments are not valid JSON', true); }
  const call = { name: $('#toolName').value, args };
  try {
    const res = await api('POST', '/api/tools/call', call);
    $('#toolOut').textContent = `functionCall: ${JSON.stringify(call)}\n\nspeech: ${res.response.speech}\n\nfunctionResponse:\n${JSON.stringify(res.response, null, 2)}`;
    say(res.response.speech);
    refresh();
  } catch (e) {
    $('#toolOut').textContent = `functionCall: ${JSON.stringify(call)}\n\nerror: ${e.message}`;
    say(e.message);
  }
}

// ---------- Events ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act],[data-open],[data-say],[data-close]');
  if (!el) return;
  if (el.dataset.close !== undefined) return closeSheet();
  if (el.dataset.say) return say(el.dataset.say);
  if (el.dataset.act) return act(el.dataset.act, el.dataset.id);
  if (el.dataset.open) return openJob(el.dataset.open);
});
$('#sheetBg').addEventListener('click', closeSheet);
$('#tech').addEventListener('change', (e) => {
  state.tech = e.target.value;
  try { localStorage.setItem('saathi.tech', state.tech); } catch { /* private mode */ }
  fillArgs();
  refresh();
});
function setFilter(filter) {
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x.dataset.filter === filter));
  state.filter = filter;
  return loadJobs();
}
document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => setFilter(b.dataset.filter)));

// Calls are logged on the server; the tel: link then opens the phone's dialer.
document.addEventListener('click', (e) => {
  const callNext = e.target.closest('[data-call-next]');
  if (callNext) {
    api('POST', `/api/requests/${encodeURIComponent(callNext.dataset.callNext)}/call`, { technicianId: state.tech })
      .then((r) => {
        if (window.SAATHI_PROTOTYPE) toast(`Calling ${r.customerName}: ${r.phone}`);
        else window.location.href = r.dialUrl;
      }).catch((err) => toast(err.message, true));
    return;
  }
  const t = e.target.closest('[data-call]');
  if (t) api('POST', `/api/requests/${encodeURIComponent(t.dataset.call)}/call`, { technicianId: state.tech }).catch(() => {});
  const tab = e.target.closest('[data-ptab]');
  if (tab) {
    document.querySelectorAll('[data-ptab]').forEach((x) => x.classList.toggle('sel', x === tab));
    document.querySelectorAll('[data-pane]').forEach((x) => { x.hidden = x.dataset.pane !== tab.dataset.ptab; });
  }
});
$('#gps').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('GPS not available', true);
  navigator.geolocation.getCurrentPosition(async (pos) => {
    await api('PUT', `/api/technicians/${state.tech}/location`, { lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Phone GPS' });
    toast('Location updated from GPS');
    refresh();
  }, (err) => toast(`GPS error: ${err.message}`, true));
});
$('#hub').addEventListener('click', async () => {
  await api('PUT', `/api/technicians/${state.tech}/location`, { lat: state.base.lat, lng: state.base.lng, label: state.base.label });
  refresh();
});
$('#reset').addEventListener('click', async () => {
  await api('POST', '/api/reset');
  toast('Demo data reset');
  refresh();
});
$('#toolName').addEventListener('change', fillArgs);
$('#runTool').addEventListener('click', runTool);

window.saathi = { state, api, refresh, openJob, toast, say, esc, setFilter, closeSheet };

(async function init() {
  try {
    await loadTechs();
    const h = await api('GET', '/api/health');
    $('#clock').textContent = `Demo time ${new Date(h.demoClock).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST`;
    await Promise.all([refresh(), loadTools()]);
  } catch (e) { toast(e.message, true); }
})();
