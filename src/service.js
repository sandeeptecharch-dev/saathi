// Business logic for Saathi. Every exported function takes ONE plain object of simple
// arguments and returns a plain JSON object, so the same functions serve the REST API,
// the web app, and (later) Gemini function calls. Each result carries a short `speech`
// line a voice assistant can read out as is.

const { buildData, todayIST } = require('./seed');

// ---------------- Demo clock ----------------
// By default the demo clock starts at 09:30 IST today and moves forward in real time,
// so SLA and "next job" logic looks the same whenever you demo it.
// Set DEMO_CLOCK=live to use the real time, or DEMO_CLOCK=HH:MM to start at another time.
const clockSetting = (process.env.DEMO_CLOCK || '09:30').trim();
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
  constructor(status, code, message, ui) {
    super(message);
    this.status = status;
    this.code = code;
    if (ui) this.ui = ui; // what the app should show, e.g. the proof screen
  }
}

const PRIORITY_WEIGHT = { critical: 1000, high: 600, medium: 300, low: 100 };
const OPEN_STATUSES = ['assigned', 'accepted', 'en_route', 'in_progress', 'on_hold'];
const ALL_STATUSES = [...OPEN_STATUSES, 'completed', 'aborted', 'cancelled'];
const TRANSITIONS = {
  assigned: ['accepted', 'on_hold', 'aborted', 'cancelled'],
  accepted: ['en_route', 'in_progress', 'on_hold', 'aborted', 'cancelled'],
  en_route: ['in_progress', 'on_hold', 'aborted'],
  in_progress: ['completed', 'on_hold', 'aborted'],
  on_hold: ['accepted', 'en_route', 'in_progress', 'aborted', 'cancelled'],
  completed: [],
  aborted: [],
  cancelled: [],
};
const STATUS_WORDS = {
  assigned: 'assigned', accepted: 'accepted', en_route: 'on the way', in_progress: 'in progress',
  on_hold: 'on hold', completed: 'completed', aborted: 'aborted', cancelled: 'cancelled',
};
const PENDING_STATUSES = ['assigned', 'accepted', 'on_hold'];
const ABORT_REASONS = {
  customer_not_available: 'Customer not available',
  customer_refused: 'Customer refused service',
  wrong_address: 'Wrong or incomplete address',
  part_not_available: 'Spare part not available',
  unsafe_site: 'Site unsafe to work',
  rescheduled_by_customer: 'Customer asked to reschedule',
  other: 'Other',
};
const REQUIRE_PROOF = !/^(false|0|no)$/i.test(process.env.REQUIRE_PROOF || 'true');
const MAX_PROOF_BYTES = 4 * 1024 * 1024;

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

// The visit the technician is on right now: in progress, then on the way, then accepted.
function currentVisitOf(techId) {
  const mine = db.requests.filter((r) => r.technicianId === techId && r.scheduledDate === todayIST(now()))
    .sort((a, b) => new Date(a.slotStart) - new Date(b.slotStart));
  return mine.find((r) => r.status === 'in_progress') || mine.find((r) => r.status === 'en_route')
    || mine.find((r) => r.status === 'accepted') || null;
}

// Like resolveRequest, but "no requestId" means the current visit (or else the next one), so voice can say "this job".
function pick(requestId, technicianId) {
  if (requestId !== undefined && requestId !== null && String(requestId).trim() !== '') return resolveRequest(requestId, technicianId);
  const tech = getTech(technicianId);
  const r = currentVisitOf(tech.id);
  if (r) return r;
  // Nothing started yet: "this job" means the next best visit.
  const next = getNextRequest({ technicianId: tech.id });
  if (next.request) return resolveRequest(next.request.id);
  throw new ApiError(404, 'NO_CURRENT_VISIT', 'You have no open visit right now. Say pending visits to check.');
}

// The browser-only prototype has no server to serve images, so it inlines them.
function proofUrl(r, p) {
  return process.env.INLINE_PROOFS ? `data:${p.mime};base64,${p.data}` : `/api/requests/${r.id}/proofs/${p.id}`;
}

function proofList(r) {
  return r.proofs.map((p) => ({
    id: p.id, type: p.type, at: p.at,
    ...(p.data ? { url: proofUrl(r, p) } : {}),
  }));
}

function telFor(phone) {
  const n = (process.env.DEMO_DIAL_NUMBER || phone).replace(/[^\d+]/g, '');
  return `tel:${n}`;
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
  const r = pick(requestId, technicianId);
  const t = getTech(r.technicianId);
  const c = customerOf(r);
  const origin = t.currentLocation;
  const { customerOtp, proofs, ...pub } = r; // the customer's code is never sent to the app or Gemini
  return {
    ui: { type: 'open_job', requestId: r.id },
    request: {
      ...pub,
      proofs: proofList(r),
      dialUrl: telFor(c.phone),
      ...slaInfo(r),
      slotStartLabel: fmtTime(r.slotStart),
      slotEndLabel: fmtTime(r.slotEnd),
      customer: c,
      technician: { id: t.id, name: t.name },
      ...travel(origin, c),
      allowedNextStatuses: TRANSITIONS[r.status],
    },
    ...mapsLinks(origin, c),
    speech: `Job ${Number(r.id.slice(-3))}: ${r.brand} ${r.appliance} ${r.model}, ${r.issue}. ${r.category}, ${r.warranty}. Customer ${c.name}, ${c.address}. Landmark: ${c.landmark}. Status ${STATUS_WORDS[r.status]}.${r.dispatcherNotes ? ` Note: ${r.dispatcherNotes}` : ''}`,
  };
}

function getCustomerLocation({ requestId, technicianId, lat, lng }) {
  const r = pick(requestId, technicianId);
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
    ui: { type: 'show_map', requestId: r.id },
    speech: `${c.name} is at ${c.address}. Landmark: ${c.landmark}. About ${tr.distanceKm} kilometres, ${tr.etaMinutes} minutes away.`,
  };
}

function acceptRequest({ requestId, technicianId, note }) {
  const r = pick(requestId, technicianId);
  transition(r, 'accepted', note || 'Accepted by technician');
  return { request: summary(r, getTech(r.technicianId).currentLocation), speech: `Job ${r.id.slice(-3)} for ${customerOf(r).name} accepted.` };
}

function markOnTheWay({ requestId, technicianId, note }) {
  const r = pick(requestId, technicianId);
  if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted when leaving');
  transition(r, 'en_route', note || 'Technician on the way');
  const t = getTech(r.technicianId);
  const c = customerOf(r);
  const tr = travel(t.currentLocation, c);
  return {
    request: summary(r, t.currentLocation),
    ...mapsLinks(t.currentLocation, c),
    ui: { type: 'navigate', url: mapsLinks(t.currentLocation, c).navigationUrl },
    customerNotification: `Namaste ${c.name}, your technician ${t.name} is on the way and should reach in about ${tr.etaMinutes} minutes.`,
    speech: `Marked on the way to ${c.name}. About ${tr.etaMinutes} minutes. Customer has been informed.`,
  };
}

function startRequest({ requestId, technicianId, note }) {
  const r = pick(requestId, technicianId);
  if (r.status !== 'in_progress') assertNotBusy(r);
  if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted on start');
  transition(r, 'in_progress', note || 'Work started on site');
  return { request: summary(r), speech: `Started job ${r.id.slice(-3)}. ${r.dispatcherNotes ? `Reminder: ${r.dispatcherNotes}` : 'Good luck.'}` };
}

function updateRequestStatus({ requestId, technicianId, status, note }) {
  if (!status) throw new ApiError(400, 'MISSING_PARAM', 'status is required');
  const r = resolveRequest(requestId, technicianId);
  if (status === 'completed') return completeRequest({ requestId: r.id, resolutionNotes: note });
  if (status === 'aborted') return abortVisit({ requestId: r.id, reason: note || '' });
  if (status === 'on_hold' && !note) throw new ApiError(400, 'MISSING_PARAM', 'note is required when putting a job on hold (reason)');
  transition(r, status, note);
  return { request: summary(r), speech: `Job ${r.id.slice(-3)} is now ${STATUS_WORDS[status]}.` };
}

function addRequestNote({ requestId, technicianId, note }) {
  if (!note) throw new ApiError(400, 'MISSING_PARAM', 'note is required');
  const r = pick(requestId, technicianId);
  const entry = { at: now().toISOString(), text: String(note) };
  r.technicianNotes.push(entry);
  record(r, r.status, `Note: ${note}`);
  return { requestId: r.id, note: entry, totalNotes: r.technicianNotes.length, speech: 'Note saved.' };
}

function completeRequest({ requestId, technicianId, resolutionNotes, partsUsed, amountCollected, customerOtp }) {
  const r = pick(requestId, technicianId);
  if (!resolutionNotes || !String(resolutionNotes).trim()) {
    throw new ApiError(400, 'MISSING_PARAM', 'resolutionNotes is required: say what was fixed');
  }
  if (!['completed', 'aborted', 'cancelled'].includes(r.status)) {
    if (customerOtp !== undefined && customerOtp !== null && String(customerOtp).trim() !== '') {
      checkOtp(r, customerOtp); // throws on a wrong code
    }
    if (REQUIRE_PROOF && !r.proofs.length) {
      throw new ApiError(409, 'PROOF_REQUIRED',
        `Customer proof is needed to close job ${Number(r.id.slice(-3))}. Say the customer's 4-digit code, or take a photo or signature.`,
        { type: 'open_proof', requestId: r.id });
    }
  }
  if (['assigned', 'accepted', 'en_route', 'on_hold'].includes(r.status)) {
    assertNotBusy(r);
    // Allow a one-step "done" from the field: walk the job through in_progress first.
    if (r.status === 'assigned') transition(r, 'accepted', 'Auto-accepted on completion');
    transition(r, 'in_progress', 'Auto-started on completion');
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
    customerOtpVerified: r.proofs.some((p) => p.type === 'otp'),
    proof: proofList(r),
    withinSla: sla.minutesToSla >= 0,
  };
  const remaining = db.requests.filter((x) => x.technicianId === r.technicianId && OPEN_STATUSES.includes(x.status)).length;
  return {
    ui: { type: 'open_job', requestId: r.id },
    request: summary(r),
    completion: r.completion,
    remainingOpenJobs: remaining,
    speech: `Job ${r.id.slice(-3)} for ${customerOf(r).name} completed${r.completion.withinSla ? ' within SLA' : ''}. ${remaining} job${remaining === 1 ? '' : 's'} left today.`,
  };
}

function checkOtp(r, otp) {
  const code = String(otp).replace(/\D/g, '');
  if (!/^\d{4}$/.test(code)) throw new ApiError(400, 'BAD_PARAM', 'The customer code must be 4 digits.');
  if (code !== r.customerOtp) {
    throw new ApiError(400, 'OTP_MISMATCH', `Code ${code.split('').join(' ')} does not match. Please ask the customer to check the SMS and say it again.`);
  }
  if (!r.proofs.some((p) => p.type === 'otp')) {
    r.proofs.push({ id: `P${r.proofs.length + 1}`, type: 'otp', at: now().toISOString() });
    record(r, r.status, 'Customer code verified');
  }
}

// ---------- Visits (current, pending), calls, navigation, abort, hold, proof ----------

function getCurrentVisit({ technicianId }) {
  const t = getTech(technicianId);
  const r = currentVisitOf(t.id);
  if (!r) {
    const next = getNextRequest({ technicianId: t.id });
    return {
      technicianId: t.id, request: null, nextRequestId: next.request ? next.request.id : null,
      ui: { type: 'show_next' },
      speech: `No visit is in progress. ${next.request ? `Your next visit is ${next.request.customerName} in ${next.request.area}.` : 'No pending visits.'}`,
    };
  }
  const d = getRequestDetails({ requestId: r.id });
  const c = d.request.customer;
  return {
    technicianId: t.id,
    ...d,
    speech: `Current visit, ${STATUS_WORDS[r.status]}: ${c.name}, ${c.address}, near ${c.landmark}. ${r.brand} ${r.appliance}: ${r.issue}. ${r.warranty}.`,
  };
}

function getPendingVisits({ technicianId, lat, lng }) {
  const t = getTech(technicianId);
  const origin = originFor(t, lat, lng);
  const mine = db.requests.filter((r) => r.technicianId === t.id && r.scheduledDate === todayIST(now()));
  const pending = mine.filter((r) => PENDING_STATUSES.includes(r.status))
    .sort((a, b) => new Date(a.slotStart) - new Date(b.slotStart));
  const current = currentVisitOf(t.id);
  const items = pending.map((r) => summary(r, origin));
  const onHold = items.filter((i) => i.status === 'on_hold').length;
  const names = items.slice(0, 3).map((i) => `${i.customerName.split(' ')[0]} at ${i.slot.split(' ')[0]}`).join(', ');
  return {
    technicianId: t.id,
    count: items.length,
    onHold,
    currentRequestId: current ? current.id : null,
    requests: items,
    ui: { type: 'show_list', filter: 'pending' },
    speech: items.length
      ? `${items.length} pending visit${items.length === 1 ? '' : 's'}${onHold ? `, ${onHold} on hold` : ''}: ${names}${items.length > 3 ? ', and more' : ''}.`
      : 'No pending visits. Well done.',
  };
}

function callCustomer({ requestId, technicianId }) {
  const r = pick(requestId, technicianId);
  const c = customerOf(r);
  const tel = telFor(c.phone);
  record(r, r.status, `Called customer ${c.phone}`);
  return {
    requestId: r.id, customerName: c.name, phone: c.phone, dialUrl: tel,
    ui: { type: 'dial', tel, name: c.name },
    speech: `Calling ${c.name}.`,
  };
}

function startNavigation({ requestId, technicianId, lat, lng }) {
  const loc = getCustomerLocation({ requestId, technicianId, lat, lng });
  return {
    ...loc,
    ui: { type: 'navigate', url: loc.navigationUrl, requestId: loc.requestId },
    speech: `Opening Google Maps to ${loc.customerName}, ${loc.distanceKm} kilometres, about ${loc.etaMinutes} minutes.`,
  };
}

function abortReasonOf(reason) {
  const key = String(reason || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ABORT_REASONS[key] ? key : 'other';
}

function abortVisit({ requestId, technicianId, reason, details }) {
  if (!reason || !String(reason).trim()) {
    throw new ApiError(400, 'MISSING_PARAM', `A reason is needed to abort a visit: ${Object.values(ABORT_REASONS).join(', ')}.`);
  }
  const r = pick(requestId, technicianId);
  const code = abortReasonOf(reason);
  const text = code === 'other' && !details ? String(reason) : (details || '');
  transition(r, 'aborted', `${ABORT_REASONS[code]}${text ? `: ${text}` : ''}`);
  r.abort = { reason: code, label: ABORT_REASONS[code], details: text, at: now().toISOString() };
  const remaining = db.requests.filter((x) => x.technicianId === r.technicianId && OPEN_STATUSES.includes(x.status)).length;
  return {
    request: summary(r), abort: r.abort, remainingOpenJobs: remaining,
    ui: { type: 'open_job', requestId: r.id },
    speech: `Visit ${Number(r.id.slice(-3))} for ${customerOf(r).name} aborted: ${r.abort.label.toLowerCase()}. Dispatcher informed. ${remaining} job${remaining === 1 ? '' : 's'} left.`,
  };
}

function holdVisit({ requestId, technicianId, reason }) {
  if (!reason || !String(reason).trim()) throw new ApiError(400, 'MISSING_PARAM', 'A reason is needed to put a visit on hold, for example waiting for a part.');
  const r = pick(requestId, technicianId);
  transition(r, 'on_hold', String(reason));
  return {
    request: summary(r),
    ui: { type: 'open_job', requestId: r.id },
    speech: `Visit ${Number(r.id.slice(-3))} for ${customerOf(r).name} is on hold: ${reason}.`,
  };
}

function resumeVisit({ requestId, technicianId, note }) {
  const r = resolveRequest(requestId, technicianId);
  if (r.status !== 'on_hold') throw new ApiError(409, 'INVALID_TRANSITION', `Visit ${Number(r.id.slice(-3))} is not on hold.`);
  transition(r, 'accepted', note || 'Resumed');
  return { request: summary(r), ui: { type: 'open_job', requestId: r.id }, speech: `Visit ${Number(r.id.slice(-3))} resumed.` };
}

function verifyCustomerOtp({ requestId, technicianId, otp }) {
  if (!otp) throw new ApiError(400, 'MISSING_PARAM', 'otp is required: the 4-digit code the customer received');
  const r = pick(requestId, technicianId);
  checkOtp(r, otp);
  return {
    requestId: r.id, verified: true, proofs: proofList(r),
    ui: { type: 'open_job', requestId: r.id },
    speech: `Customer code verified for ${customerOf(r).name}. You can complete the job now.`,
  };
}

function openProofCapture({ requestId, technicianId, mode }) {
  const r = pick(requestId, technicianId);
  const m = ['photo', 'signature', 'otp'].includes(mode) ? mode : 'photo';
  return {
    requestId: r.id, mode: m,
    ui: { type: 'open_proof', requestId: r.id, mode: m },
    speech: m === 'signature' ? 'Opening the signature pad. Ask the customer to sign.' : m === 'otp' ? 'Please say the customer\'s 4-digit code.' : 'Opening the camera. Take a photo of the finished work.',
  };
}

function addProof({ requestId, technicianId, type, data, otp }) {
  const r = pick(requestId, technicianId);
  if (type === 'otp') return verifyCustomerOtp({ requestId: r.id, otp: otp || data });
  if (!['photo', 'signature'].includes(type)) throw new ApiError(400, 'BAD_PARAM', 'type must be photo, signature or otp');
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) throw new ApiError(400, 'BAD_PARAM', 'data must be an image data URL (data:image/jpeg;base64,...)');
  const bytes = Math.floor(m[2].length * 0.75);
  if (bytes > MAX_PROOF_BYTES) throw new ApiError(413, 'TOO_LARGE', 'The image is too large (max 4 MB).');
  if (['completed', 'aborted', 'cancelled'].includes(r.status)) throw new ApiError(409, 'INVALID_TRANSITION', 'This visit is already closed.');
  const proof = { id: `P${r.proofs.length + 1}`, type, at: now().toISOString(), mime: m[1], data: m[2], bytes };
  r.proofs.push(proof);
  record(r, r.status, `Customer ${type} added`);
  return {
    requestId: r.id, proof: { id: proof.id, type, at: proof.at, url: proofUrl(r, proof) }, proofs: proofList(r),
    speech: `${type === 'photo' ? 'Photo' : 'Signature'} saved as customer proof.`,
  };
}

function getProofImage({ requestId, proofId }) {
  const r = resolveRequest(requestId);
  const p = r.proofs.find((x) => x.id === proofId && x.data);
  if (!p) throw new ApiError(404, 'NOT_FOUND', 'No such proof image');
  return { mime: p.mime, buffer: Buffer.from(p.data, 'base64') };
}

// For the demo only: the app shows the code the customer would have received by SMS.
function getDemoOtp({ requestId }) {
  const r = resolveRequest(requestId);
  return { requestId: r.id, customerOtp: r.customerOtp, speech: 'Demo only: the code the customer received.' };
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
    speech: `Today: ${byStatus.completed} of ${mine.length} jobs completed, ${open} open${byStatus.aborted ? `, ${byStatus.aborted} aborted` : ''}${breached ? `, ${breached} past SLA` : ''}. Collected ${collected} rupees.`,
  };
}

module.exports = {
  ApiError, reset, now, resolveRequest, pick,
  listTechnicians, getTechnician, updateTechnicianLocation,
  listMyRequests, getNextRequest, getRequestDetails, getCustomerLocation,
  acceptRequest, markOnTheWay, startRequest, updateRequestStatus, addRequestNote, completeRequest,
  getDaySummary, getCurrentVisit, getPendingVisits, callCustomer, startNavigation, abortVisit, holdVisit, resumeVisit,
  verifyCustomerOtp, openProofCapture, addProof, getProofImage, getDemoOtp,
  ABORT_REASONS,
  STATUSES: ALL_STATUSES,
};
