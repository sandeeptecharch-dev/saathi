// Saathi demo web app. Uses only the public REST API, the same endpoints Gemini will call.
const $ = (s) => document.querySelector(s);
const state = { tech: localStorage.getItem('saathi.tech') || 'T001', filter: 'open', tools: [] };

const STATUS_LABEL = {
  assigned: 'Assigned', accepted: 'Accepted', en_route: 'On the way', in_progress: 'In progress',
  on_hold: 'On hold', completed: 'Completed', cancelled: 'Cancelled',
};

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ? data.error.message : res.statusText);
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
    $('#next').innerHTML = `<p>${esc(n.speech)}</p>`;
    return;
  }
  const r = n.request;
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
      <a class="btn ghost wide" href="${n.navigationUrl}" target="_blank" rel="noopener">Navigate</a>
      <button class="btn wide" data-act="${action[0]}" data-id="${r.id}">${action[1]}</button>
      <button class="btn ghost wide" data-open="${r.id}">Details</button>
      <button class="btn ghost wide" data-say="${esc(n.speech)}">🔊 Hear it</button>
    </div>`;
}

async function loadJobs() {
  const q = state.filter === 'all' ? '?includeClosed=true' : '';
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

async function openJob(id) {
  try {
    const d = await api('GET', `/api/requests/${encodeURIComponent(id)}`);
    const r = d.request;
    const c = r.customer;
    const next = r.allowedNextStatuses;
    const buttons = [];
    if (next.includes('accepted') && r.status === 'assigned') buttons.push(['accept', 'Accept', '']);
    if (next.includes('en_route')) buttons.push(['on-the-way', 'On the way', '']);
    if (next.includes('in_progress')) buttons.push(['start', 'Start work', '']);
    if (next.includes('accepted') && r.status === 'on_hold') buttons.push(['resume', 'Resume', 'ghost']);
    if (next.includes('on_hold')) buttons.push(['hold', 'Put on hold', 'warn']);

    openSheet(`
      <button class="close" data-close aria-label="Close">×</button>
      <h3>${esc(c.name)}</h3>
      <div class="muted small">${esc(r.id)} · ${STATUS_LABEL[r.status]}</div>
      ${chips({ ...r, distanceKm: r.distanceKm, etaMinutes: r.etaMinutes })}
      <dl class="kv">
        <dt>Appliance</dt><dd>${esc(r.brand)} ${esc(r.appliance)}, ${esc(r.model)}</dd>
        <dt>Issue</dt><dd>${esc(r.issue)}</dd>
        <dt>Type</dt><dd>${esc(r.category)} · ${esc(r.warranty)}</dd>
        <dt>Slot</dt><dd>${esc(r.slotStartLabel)} to ${esc(r.slotEndLabel)}</dd>
        <dt>Address</dt><dd>${esc(c.address)}</dd>
        <dt>Landmark</dt><dd>${esc(c.landmark)}</dd>
        <dt>Phone</dt><dd><a href="tel:${esc(c.phone.replace(/\s/g, ''))}">${esc(c.phone)}</a> · ${esc(c.language)}</dd>
        ${r.dispatcherNotes ? `<dt>Dispatcher</dt><dd>${esc(r.dispatcherNotes)}</dd>` : ''}
        ${r.technicianNotes.length ? `<dt>My notes</dt><dd>${r.technicianNotes.map((n) => esc(n.text)).join('<br>')}</dd>` : ''}
        ${r.completion ? `<dt>Resolution</dt><dd>${esc(r.completion.resolutionNotes)}${r.completion.partsUsed.length ? `<br>Parts: ${esc(r.completion.partsUsed.join(', '))}` : ''}<br>₹${r.completion.amountCollected}${r.completion.withinSla ? ' · within SLA' : ' · after SLA'}</dd>` : ''}
      </dl>
      <div class="row gap">
        <a class="btn ghost wide" href="${d.navigationUrl}" target="_blank" rel="noopener">Navigate (${r.distanceKm} km)</a>
        ${buttons.map(([a, l, cls]) => `<button class="btn ${cls} wide" data-act="${a}" data-id="${r.id}">${l}</button>`).join('')}
        <button class="btn ghost wide" data-say="${esc(d.speech)}">🔊 Hear it</button>
      </div>
      ${r.status !== 'completed' && r.status !== 'cancelled' ? `
      <h3 style="margin-top:18px">Complete job</h3>
      <label>What did you fix? <textarea id="cNotes" rows="2" placeholder="Replaced capacitor, cleaned filters"></textarea></label>
      <label>Parts used (comma separated) <input type="text" id="cParts" placeholder="capacitor 45uF, gas top-up" /></label>
      <div class="row gap">
        <label style="flex:1">Amount ₹ <input type="number" id="cAmt" min="0" inputmode="numeric" /></label>
        <label style="flex:1">Customer OTP <input type="text" id="cOtp" maxlength="4" inputmode="numeric" placeholder="4 digits" /></label>
      </div>
      <button class="btn" style="width:100%" data-act="complete-form" data-id="${r.id}">Mark completed</button>
      <label>Add a note <input type="text" id="nText" placeholder="Customer wants AMC renewal quote" /></label>
      <button class="btn ghost" data-act="note" data-id="${r.id}">Save note</button>` : ''}
      <h3 style="margin-top:18px">History</h3>
      <ul class="history">${r.history.map((h) => `<li>${new Date(h.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} · ${STATUS_LABEL[h.status]}${h.note ? ` · ${esc(h.note)}` : ''}</li>`).join('')}</ul>
    `);
  } catch (e) { toast(e.message, true); }
}

async function act(action, id) {
  const p = `/api/requests/${encodeURIComponent(id)}`;
  const body = { technicianId: state.tech };
  let res;
  try {
    if (action === 'accept') res = await api('POST', `${p}/accept`, body);
    else if (action === 'on-the-way') {
      res = await api('POST', `${p}/on-the-way`, body);
      if (res.customerNotification) toast(`SMS to customer: ${res.customerNotification}`);
    } else if (action === 'start') res = await api('POST', `${p}/start`, body);
    else if (action === 'resume') res = await api('POST', `${p}/status`, { ...body, status: 'accepted', note: 'Resumed' });
    else if (action === 'hold') {
      const reason = prompt('Reason for hold? (e.g. customer not home, waiting for part)');
      if (!reason) return;
      res = await api('POST', `${p}/status`, { ...body, status: 'on_hold', note: reason });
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
        customerOtp: $('#cOtp').value,
      });
    } else if (action === 'note') {
      res = await api('POST', `${p}/notes`, { ...body, note: $('#nText').value });
    }
    if (res) {
      if (!res.customerNotification) toast(res.speech);
      say(res.speech);
    }
    await refresh();
    if (!$('#sheet').hidden) await openJob(id);
  } catch (e) {
    toast(e.message, true);
    say(e.message);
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
document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
  state.filter = b.dataset.filter;
  loadJobs();
}));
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

(async function init() {
  try {
    await loadTechs();
    const h = await api('GET', '/api/health');
    $('#clock').textContent = `Demo time ${new Date(h.demoClock).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST`;
    await Promise.all([refresh(), loadTools()]);
  } catch (e) { toast(e.message, true); }
})();
