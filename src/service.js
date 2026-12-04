// Business logic for Saathi. Every exported function takes ONE plain object of simple
// arguments and returns a plain JSON object, so the same functions serve the REST API,
// the web app, and (later) Gemini function calls. Each result carries a short `speech`
// line a voice assistant can read out as is.

const { buildData, todayIST } = require('./seed');

// ---------------- Demo clock ----------------
// By default the demo clock starts at 09:30 IST today and moves forward in real time,
// so SLA and "next job" logic looks the same whenever you demo it.
// Set DEMO_CLOCK=live to use the real time, or DEMO_CLOCK=HH:MM to start at another time.
const clockSetting = process.env.DEMO_CLOCK || '09:30';
let clockStartReal = Date.now();
let clockStartDemo = computeDemoStart();

function computeDemoStart() {
  if (clockSetting === 'live') return Date.now();
  const date = todayIST(new Date());
  const t = new Date(`${date}T${clockSetting}:00+05:30`).getTime();
  return Number.isNaN(t) ? Date.now() : t;
}
function now() {
  return new Date(clockStartDemo + (Date.now() - clockStartReal));
}

let db = buildData(now());

function reset() {
  clockStartReal = Date.now();
  clockStartDemo = computeDemoStart();
  db = buildData(now());
  return { ok: true, clock: now().toISOString(), speech: 'Demo data has been reset for today.' };
}

// ---------------- Helpers ----------------
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PRIORITY_WEIGHT = { critical: 1000, high: 600, medium: 300, low: 100 };
const OPEN_STATUSES = ['assigned', 'accepted', 'en_route', 'in_progress', 'on_hold'];
const ALL_STATUSES = [...OPEN_STATUSES, 'completed', 'cancelled'];
const TRANSITIONS = {
  assigned: ['accepted', 'on_hold', 'cancelled'],
  accepted: ['en_route', 'in_progress', 'on_hold', 'cancelled'],
  en_route: ['in_progress', 'on_hold'],
  in_progress: ['completed', 'on_hold'],
  on_hold: ['accepted', 'en_route', 'in_progress', 'cancelled'],
  completed: [],
  cancelled: [],
};
const STATUS_WORDS = {
  assigned: 'assigned', accepted: 'accepted', en_route: 'on the way', in_progress: 'in progress',
  on_hold: 'on hold', completed: 'completed', cancelled: 'cancelled',
};

function toNum(v, name) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (Number.isNaN(n)) throw new ApiError(400, 'BAD_PARAM', `${name} must be a number`);
  return n;
}

function haversineKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Straight-line distance x 1.35 approximates city road distance; 18 km/h is a
// realistic average two-wheeler speed in Mumbai/Pune traffic.
function travel(from, to) {
  const straight = haversineKm(from, to);
  const roadKm = Math.round(straight * 1.35 * 10) / 10;
  const etaMinutes = Math.max(3, Math.round((roadKm / 18) * 60));
  return { distanceKm: roadKm, straightLineKm: Math.round(straight * 10) / 10, etaMinutes };
}

function mapsLinks(from, to) {
  return {
    navigationUrl: `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=driving`,
    placeUrl: `https://www.google.com/maps/search/?api=1&query=${to.lat},${to.lng}`,
  };
}

function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
}

function getTech(technicianId) {
  const id = String(technicianId || 'T001').toUpperCase();
  const t = db.technicians.find((x) => x.id === id);
  if (!t) throw new ApiError(404, 'TECHNICIAN_NOT_FOUND', `No technician with id ${technicianId}`);
  return t;
}

function customerOf(r) {
  return db.customers.find((c) => c.id === r.customerId);
}

// Voice users rarely say "SR-261204-007". Accept the full id, the last digits ("7", "007"),
// or part of the customer's name ("Meena"), optionally limited to one technician.
function resolveRequest(ref, technicianId) {
  if (ref === undefined || ref === null || String(ref).trim() === '') {
    throw new ApiError(400, 'MISSING_PARAM', 'requestId is required');
  }
  const q = String(ref).trim();
  let pool = db.requests;
  if (technicianId) pool = pool.filter((r) => r.technicianId === String(technicianId).toUpperCase());

  const exact = db.requests.find((r) => r.id.toLowerCase() === q.toLowerCase());
  if (exact) return exact;

  if (/^\d{1,3}$/.test(q)) {
    const suffix = q.padStart(3, '0');
    const hits = pool.filter((r) => r.id.endsWith(`-${suffix}`));
    if (hits.length === 1) return hits[0];
  }
  const byName = pool.filter((r) => customerOf(r).name.toLowerCase().includes(q.toLowerCase()));
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new ApiError(409, 'AMBIGUOUS_REQUEST', `More than one job matches "${q}": ${byName.map((r) => r.id).join(', ')}`);
  }
  throw new ApiError(404, 'REQUEST_NOT_FOUND', `No service request matches "${q}"`);
}

function originFor(tech, lat, lng) {
  const la = toNum(lat, 'lat');
  const ln = toNum(lng, 'lng');
  if (la !== undefined && ln !== undefined) return { lat: la, lng: ln, label: 'Given location' };
  return tech.currentLocation;
}

function slaInfo(r) {
  const mins = Math.round((new Date(r.slaDueAt) - now()) / 60000);
  let state = 'on_track';
  if (mins < 0) state = 'breached';
  else if (mins <= 60) state = 'due_soon';
  return { slaDueAt: r.slaDueAt, slaDueLabel: fmtTime(r.slaDueAt), minutesToSla: mins, slaState: state };
}

function summary(r, origin) {
  const c = customerOf(r);
  const base = {
    id: r.id,
    status: r.status,
    priority: r.priority,
    appliance: r.appliance,
    brand: r.brand,
    issue: r.issue,
    category: r.category,
    slot: r.slotLabel,
    ...slaInfo(r),
    customerName: c.name,
    area: c.address.split(',').slice(-2, -1)[0].trim(),
    landmark: c.landmark,
  };
  if (origin) Object.assign(base, travel(origin, c));
  return base;
}

function scoreRequest(r, origin) {
  const c = customerOf(r);
  const t = travel(origin, c);
  const sla = slaInfo(r);
  let score = PRIORITY_WEIGHT[r.priority];
  const reasons = [`${r.priority} priority`];
  if (sla.slaState === 'breached') { score += 400; reasons.push(`SLA already breached by ${-sla.minutesToSla} min`); }
  else if (sla.slaState === 'due_soon') { score += 250; reasons.push(`SLA due in ${sla.minutesToSla} min`); }
  else if (sla.minutesToSla <= 180) { score += 100; reasons.push(`SLA due at ${sla.slaDueLabel}`); }
  if (r.status === 'accepted') { score += 50; reasons.push('already accepted'); }
  score -= Math.round(t.distanceKm * 15);
  reasons.push(`${t.distanceKm} km away (about ${t.etaMinutes} min)`);
  return { score, reasons };
}

function record(r, status, note, by = 'technician') {
  r.history.push({ at: now().toISOString(), status, by, note: note || '' });
}

function assertNotBusy(r) {
  const busy = db.requests.find((x) => x.technicianId === r.technicianId && x.status === 'in_progress' && x.id !== r.id);
  if (busy) {
    throw new ApiError(409, 'ANOTHER_JOB_IN_PROGRESS',
      `Job ${busy.id} for ${customerOf(busy).name} is still in progress. Complete it or put it on hold first.`);
  }
}

function transition(r, to, note) {
  if (!ALL_STATUSES.includes(to)) {
    throw new ApiError(400, 'BAD_STATUS', `Unknown status "${to}". Use one of: ${ALL_STATUSES.join(', ')}`);
  }
  if (r.status === to) return; // idempotent: repeating a voice command is harmless
  if (!TRANSITIONS[r.status].includes(to)) {
    throw new ApiError(409, 'INVALID_TRANSITION',
      `Job ${r.id} is ${STATUS_WORDS[r.status]} and cannot move to ${STATUS_WORDS[to]}. Allowed next: ${TRANSITIONS[r.status].map((s) => STATUS_WORDS[s]).join(', ') || 'none'}.`);
  }
  if (to === 'in_progress') assertNotBusy(r);
  r.status = to;
  record(r, to, note);
}

// ---------------- Tool functions ----------------

function listTechnicians() {
  return {
    technicians: db.technicians.map((t) => ({ id: t.id, name: t.name, city: t.city, skills: t.skills, preferredLanguage: t.preferredLanguage })),
    speech: `${db.technicians.length} technicians are on duty today.`,
  };
}

function getTechnician({ technicianId }) {
  const t = getTech(technicianId);
  return { technician: t, speech: `${t.name}, based at ${t.base.label}.` };
}

function updateTechnicianLocation({ technicianId, lat, lng, label }) {
  const t = getTech(technicianId);
  const la = toNum(lat, 'lat');
  const ln = toNum(lng, 'lng');
  if (la === undefined || ln === undefined) throw new ApiError(400, 'MISSING_PARAM', 'lat and lng are required');
  if (la < -90 || la > 90 || ln < -180 || ln > 180) throw new ApiError(400, 'BAD_PARAM', 'lat/lng out of range');
  t.currentLocation = { lat: la, lng: ln, label: label || 'Live GPS', updatedAt: now().toISOString() };
  return { technicianId: t.id, currentLocation: t.currentLocation, speech: 'Location updated.' };
}

function listMyRequests({ technicianId, status, includeClosed, lat, lng }) {
  const t = getTech(technicianId);
  const origin = originFor(t, lat, lng);
  const today = todayIST(now());
  let list = db.requests.filter((r) => r.technicianId === t.id && r.scheduledDate === today);
  if (status) {
    const wanted = String(status).split(',').map((s) => s.trim());
    list = list.filter((r) => wanted.includes(r.status));
  } else if (!(includeClosed === true || includeClosed === 'true')) {
    list = list.filter((r) => OPEN_STATUSES.includes(r.status));
  }
  list.sort((a, b) => new Date(a.slotStart) - new Date(b.slotStart));
  const items = list.map((r) => summary(r, origin));
  const all = db.requests.filter((r) => r.technicianId === t.id && r.scheduledDate === today);
  const done = all.filter((r) => r.status === 'completed').length;
  const urgent = items.filter((i) => i.priority === 'critical' || i.slaState !== 'on_track').length;
  let speech = `${t.name.split(' ')[0]}, you have ${items.length} job${items.length === 1 ? '' : 's'}${status ? ` with status ${status}` : ' open'} today`;
  speech += done ? `, and ${done} completed.` : '.';
  if (urgent) speech += ` ${urgent} need${urgent === 1 ? 's' : ''} attention first.`;
  return { technicianId: t.id, date: today, count: items.length, completedToday: done, requests: items, speech };
}

function getNextRequest({ technicianId, lat, lng }) {
  const t = getTech(technicianId);
  const origin = originFor(t, lat, lng);
  const mine = db.requests.filter((r) => r.technicianId === t.id && r.scheduledDate === todayIST(now()));

  const active = mine.find((r) => r.status === 'in_progress') || mine.find((r) => r.status === 'en_route');
  if (active) {
    const s = summary(active, origin);
    return {
      technicianId: t.id, isActiveJob: true, request: s, reasons: [`this job is ${STATUS_WORDS[active.status]}`],
      ...mapsLinks(origin, customerOf(active)),
      speech: `You are already ${active.status === 'en_route' ? 'on the way to' : 'working on'} job ${active.id.slice(-3)} for ${s.customerName}, ${s.appliance}. Finish it first.`,
    };
  }

  const candidates = mine.filter((r) => ['assigned', 'accepted'].includes(r.status));
  if (!candidates.length) {
    return { technicianId: t.id, request: null, speech: 'No pending jobs. All of today\'s work is done or on hold.' };
  }
  const ranked = candidates
    .map((r) => ({ r, ...scoreRequest(r, origin) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const s = summary(best.r, origin);
  return {
    technicianId: t.id,
    isActiveJob: false,
    request: s,
    score: best.score,
    reasons: best.reasons,
    alternatives: ranked.slice(1, 3).map((x) => ({ id: x.r.id, customerName: customerOf(x.r).name, priority: x.r.priority, score: x.score })),
    ...mapsLinks(origin, customerOf(best.r)),
    speech: `Next job: ${s.priority} priority, ${s.brand} ${s.appliance} for ${s.customerName} in ${s.area}. ${s.issue}. ${s.distanceKm} kilometres, about ${s.etaMinutes} minutes. SLA by ${s.slaDueLabel}.`,
  };
}

function getRequestDetails({ requestId, technicianId }) {
  const r = resolveRequest(requestId, technicianId);
  const t = getTech(r.technicianId);
  const c = customerOf(r);
  const origin = t.currentLocation;
  return {
    request: {
      ...r,
      ...slaInfo(r),
      slotStartLabel: fmtTime(r.slotStart),
      slotEndLabel: fmtTime(r.slotEnd),
      customer: c,
      technician: { id: t.id, name: t.name },
      ...travel(origin, c),
      allowedNextStatuses: TRANSITIONS[r.status],
    },
    ...mapsLinks(origin, c),
    speech: `Job ${r.id.slice(-3)}: ${r.brand} ${r.appliance}, ${r.issue}. Customer ${c.name}, ${c.address}. Landmark: ${c.landmark}. Status ${STATUS_WORDS[r.status]}.${r.dispatcherNotes ? ` Note: ${r.dispatcherNotes}` : ''}`,
  };
}

function getCustomerLocation({ requestId, technicianId, lat, lng }) {
  const r = resolveRequest(requestId, technicianId);
  const t = getTech(r.technicianId);
  const c = customerOf(r);
  const origin = originFor(t, lat, lng);
  const tr = travel(origin, c);
  return {
    requestId: r.id,
    customerName: c.name,
    phone: c.phone,
    address: c.address,
    landmark: c.landmark,
    destination: { lat: c.lat, lng: c.lng },
    origin: { lat: origin.lat, lng: origin.lng, label: origin.label },
    ...tr,
    ...mapsLinks(origin, c),
    speech: `${c.name} is at ${c.address}. Landmark: ${c.landmark}. About ${tr.distanceKm} kilometres, ${tr.etaMinutes} minutes away.`,
  };
}

function acceptRequest({ requestId, technicianId, note }) {
  const r = resolveRequest(requestId, technicianId);
  transition(r, 'accepted', note || 'Accepted by technician');
  return { request: summary(r, getTech(r.technicianId).currentLocation), speech: `Job ${r.id.slice(-3)} for ${customerOf(r).name} accepted.` };
}

function markOnTheWay({ requestId, technicianId, note }) {
  const r = resolveRequest(requestId, technicianId);
  if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted when leaving');
  transition(r, 'en_route', note || 'Technician on the way');
  const t = getTech(r.technicianId);
  const c = customerOf(r);
  const tr = travel(t.currentLocation, c);
  return {
    request: summary(r, t.currentLocation),
    ...mapsLinks(t.currentLocation, c),
    customerNotification: `Namaste ${c.name}, your technician ${t.name} is on the way and should reach in about ${tr.etaMinutes} minutes.`,
    speech: `Marked on the way to ${c.name}. About ${tr.etaMinutes} minutes. Customer has been informed.`,
  };
}

function startRequest({ requestId, technicianId, note }) {
  const r = resolveRequest(requestId, technicianId);
  if (r.status !== 'in_progress') assertNotBusy(r);
  if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted on start');
  transition(r, 'in_progress', note || 'Work started on site');
  return { request: summary(r), speech: `Started job ${r.id.slice(-3)}. ${r.dispatcherNotes ? `Reminder: ${r.dispatcherNotes}` : 'Good luck.'}` };
}

function updateRequestStatus({ requestId, technicianId, status, note }) {
  if (!status) throw new ApiError(400, 'MISSING_PARAM', 'status is required');
  const r = resolveRequest(requestId, technicianId);
  if (status === 'completed') return completeRequest({ requestId: r.id, resolutionNotes: note });
  if (status === 'on_hold' && !note) throw new ApiError(400, 'MISSING_PARAM', 'note is required when putting a job on hold (reason)');
  transition(r, status, note);
  return { request: summary(r), speech: `Job ${r.id.slice(-3)} is now ${STATUS_WORDS[status]}.` };
}

function addRequestNote({ requestId, technicianId, note }) {
  if (!note) throw new ApiError(400, 'MISSING_PARAM', 'note is required');
  const r = resolveRequest(requestId, technicianId);
  const entry = { at: now().toISOString(), text: String(note) };
  r.technicianNotes.push(entry);
  record(r, r.status, `Note: ${note}`);
  return { requestId: r.id, note: entry, totalNotes: r.technicianNotes.length, speech: 'Note saved.' };
}

function completeRequest({ requestId, technicianId, resolutionNotes, partsUsed, amountCollected, customerOtp }) {
  const r = resolveRequest(requestId, technicianId);
  if (!resolutionNotes || !String(resolutionNotes).trim()) {
    throw new ApiError(400, 'MISSING_PARAM', 'resolutionNotes is required: say what was fixed');
  }
  if (['assigned', 'accepted', 'en_route', 'on_hold'].includes(r.status)) {
    assertNotBusy(r);
    // Allow a one-step "done" from the field: walk the job through in_progress first.
    if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted on completion');
    transition(r, 'in_progress', 'Auto-started on completion');
  }
  if (customerOtp !== undefined && customerOtp !== '' && !/^\d{4}$/.test(String(customerOtp))) {
    throw new ApiError(400, 'BAD_PARAM', 'customerOtp must be 4 digits');
  }
  const parts = Array.isArray(partsUsed)
    ? partsUsed
    : partsUsed ? String(partsUsed).split(',').map((p) => p.trim()).filter(Boolean) : [];
  transition(r, 'completed', resolutionNotes);
  const sla = slaInfo(r);
  r.completion = {
    completedAt: now().toISOString(),
    resolutionNotes: String(resolutionNotes),
    partsUsed: parts,
    amountCollected: toNum(amountCollected, 'amountCollected') || 0,
    customerOtpVerified: Boolean(customerOtp),
    withinSla: sla.minutesToSla >= 0,
  };
  const remaining = db.requests.filter((x) => x.technicianId === r.technicianId && OPEN_STATUSES.includes(x.status)).length;
  return {
    request: summary(r),
    completion: r.completion,
    remainingOpenJobs: remaining,
    speech: `Job ${r.id.slice(-3)} for ${customerOf(r).name} completed${r.completion.withinSla ? ' within SLA' : ''}. ${remaining} job${remaining === 1 ? '' : 's'} left today.`,
  };
}

function getDaySummary({ technicianId }) {
  const t = getTech(technicianId);
  const mine = db.requests.filter((r) => r.technicianId === t.id && r.scheduledDate === todayIST(now()));
  const byStatus = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0]));
  mine.forEach((r) => { byStatus[r.status] += 1; });
  const collected = mine.reduce((sum, r) => sum + (r.completion ? r.completion.amountCollected : 0), 0);
  const breached = mine.filter((r) => OPEN_STATUSES.includes(r.status) && slaInfo(r).slaState === 'breached').length;
  const open = mine.filter((r) => OPEN_STATUSES.includes(r.status)).length;
  return {
    technicianId: t.id,
    name: t.name,
    date: todayIST(now()),
    total: mine.length,
    byStatus,
    openJobs: open,
    slaBreachedOpen: breached,
    amountCollected: collected,
    speech: `Today: ${byStatus.completed} of ${mine.length} jobs completed, ${open} open${breached ? `, ${breached} past SLA` : ''}. Collected ${collected} rupees.`,
  };
}

module.exports = {
  ApiError, reset, now,
  listTechnicians, getTechnician, updateTechnicianLocation,
  listMyRequests, getNextRequest, getRequestDetails, getCustomerLocation,
  acceptRequest, markOnTheWay, startRequest, updateRequestStatus, addRequestNote, completeRequest,
  getDaySummary,
  STATUSES: ALL_STATUSES,
};
