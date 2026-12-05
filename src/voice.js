// Voice assistant for Saathi.
//
// Two modes, picked automatically:
//  * Gemini mode (GEMINI_API_KEY is set): the phone records audio and sends it here. This
//    server calls Gemini with the technician's context and the Saathi function declarations,
//    runs every function Gemini asks for, and returns Gemini's spoken reply. The API key
//    never leaves this server.
//  * Built-in mode (no key): the browser turns speech into text, and a small keyword parser
//    here (English, Hinglish, Hindi, Marathi) maps it to the same functions.
//
// In both modes, anything that changes a job's status needs a "yes" first.

const crypto = require('crypto');
const svc = require('./service');
const { tools, geminiTools, callTool } = require('./tools');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const GEMINI_BASE_URL = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com';
const THINKING_LEVEL = process.env.GEMINI_THINKING_LEVEL || 'low';

const geminiKey = () => (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();

// Functions that change a job need confirmation. Reads, notes and GPS updates do not.
const NEEDS_CONFIRM = new Set(['accept_request', 'mark_on_the_way', 'start_request', 'complete_request', 'update_request_status', 'abort_visit', 'hold_visit', 'resume_visit']);
const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY = 30;

const sessions = new Map();

function getSession(sessionId, technicianId) {
  const id = sessionId || crypto.randomUUID();
  let s = sessions.get(id);
  const tech = String(technicianId || 'T001').toUpperCase();
  if (!s || s.technicianId !== tech) {
    s = { id, technicianId: tech, history: [], pending: null, turn: 0, notes: [] };
    sessions.set(id, s);
  }
  if (sessions.size > 200) sessions.delete(sessions.keys().next().value);
  return s;
}

function status() {
  const busy = Boolean(geminiKey()) && allBusyUntil > Date.now();
  return {
    mode: geminiKey() ? 'gemini' : 'local',
    model: geminiKey() ? (lastGoodModel || GEMINI_MODEL) : null,
    models: geminiKey() ? MODELS : [],
    busy,
    busySeconds: busy ? Math.ceil((allBusyUntil - Date.now()) / 1000) : 0,
    speech: geminiKey() ? `Voice is using Gemini (${GEMINI_MODEL}).` : 'Voice is using built-in commands. Add a Gemini API key for full conversation.',
  };
}

// ---------- shared helpers ----------

// The job an action is about: the one named, or the current visit when none is named.
function jobFor(args, techId) {
  try { return svc.pick(args.requestId, techId); } catch { return null; }
}

function describeAction(name, args, techId) {
  const job = jobFor(args, techId);
  const who = job ? `job ${Number(job.id.slice(-3))} for ${svc.getRequestDetails({ requestId: job.id }).request.customer.name}` : `job ${args.requestId || '(current)'}`;
  switch (name) {
    case 'accept_request': return `Accept ${who}?`;
    case 'mark_on_the_way': return `Mark you on the way to ${who}?`;
    case 'start_request': return `Start work on ${who}?`;
    case 'complete_request': {
      let s = `Complete ${who}`;
      if (args.resolutionNotes) s += `, with note: ${args.resolutionNotes}`;
      if (args.amountCollected) s += `, collected ${args.amountCollected} rupees`;
      return `${s}?`;
    }
    case 'abort_visit': return `Abort ${who}, reason: ${(svc.ABORT_REASONS[args.reason] || args.reason || '').toLowerCase()}${args.details ? ` (${args.details})` : ''}?`;
    case 'hold_visit': return `Put ${who} on hold, reason: ${args.reason}?`;
    case 'resume_visit': return `Resume ${who}?`;
    case 'update_request_status': return `Mark ${who} as ${String(args.status).replace('_', ' ')}${args.note ? `, reason: ${args.note}` : ''}?`;
    default: return `Run ${name}?`;
  }
}

function canonicalKey(name, args, techId) {
  const job = jobFor(args, techId);
  const id = job ? job.id : String(args.requestId || '');
  return `${name}|${id}|${name === 'update_request_status' ? args.status : ''}`;
}

function pinJob(args, techId) {
  const job = jobFor(args, techId);
  return job ? { ...args, requestId: job.id } : args;
}

const uiOf = (actions) => actions.map((a) => a.response && a.response.ui).filter(Boolean);

function runTool(name, args, techId) {
  const tool = tools.find((t) => t.name === name);
  const a = { ...(args || {}) };
  // The logged-in technician always wins, so the assistant cannot act on someone else's jobs.
  if (tool && tool.parameters.properties.technicianId) a.technicianId = techId;
  try {
    return { ok: true, result: callTool(name, a) };
  } catch (err) {
    return { ok: false, result: { error: { code: err.code || 'ERROR', message: err.message }, ...(err.ui ? { ui: err.ui } : {}), speech: err.message } };
  }
}

function confirm(args) {
  const r = confirmInner(args);
  return { ...r, ui: uiOf(r.actions), speech: r.reply };
}

function confirmInner({ sessionId, confirmed }) {
  const s = sessions.get(sessionId);
  if (!s || !s.pending) {
    return { reply: 'There is nothing waiting for confirmation.', actions: [], pending: null, refresh: false };
  }
  const p = s.pending;
  s.pending = null;
  if (!(confirmed === true || confirmed === 'true')) {
    s.notes.push(`(The technician tapped No, so ${p.name} was cancelled.)`);
    return { reply: 'Okay, cancelled.', actions: [], pending: null, refresh: false };
  }
  const out = runTool(p.name, p.args, s.technicianId);
  s.notes.push(`(The technician tapped Yes. ${p.name} ran. Result: ${out.result.speech})`);
  return {
    reply: out.result.speech,
    actions: [{ name: p.name, args: p.args, ok: out.ok, response: out.result }],
    pending: null,
    refresh: out.ok,
  };
}

// ---------- Gemini mode ----------

function systemPrompt(techId, lang) {
  const t = svc.getTechnician({ technicianId: techId }).technician;
  const jobs = svc.listMyRequests({ technicianId: techId, includeClosed: true }).requests;
  const clock = svc.now().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', weekday: 'long', day: 'numeric', month: 'long' });
  const jobLines = jobs.map((j) => `- ${j.id} (say "job ${Number(j.id.slice(-3))}"): ${j.status}, ${j.priority}, ${j.brand} ${j.appliance}, ${j.customerName}, ${j.area}, slot ${j.slot}`).join('\n');
  return [
    `You are Saathi, a friendly voice co-pilot for ${t.name} (technicianId ${t.id}), an appliance and AC service technician in ${t.city}, India.`,
    `It is ${clock} IST. The technician speaks ${t.languages.join(' and ')} and may mix in English. ${lang ? `The app language is set to ${lang}.` : ''}`,
    'Reply in the same language and script the technician used (Hindi in Devanagari, Marathi in Devanagari, English, or Hinglish in Latin script).',
    'Your reply is read aloud on a phone, often on a two-wheeler: keep it to one or two short spoken sentences. No markdown, no lists, no emojis, no ids longer than "job 3".',
    'Always use the functions to read or change data; never invent jobs, addresses or numbers. Always pass technicianId ' + t.id + '.',
    'A technician may refer to a job by its number ("job 3", "teen number"), by customer name, or as "this job" (the one on the way or in progress) or "next job".',
    'For actions that change a job (accept, on the way, start, complete, status change) the system asks for confirmation: when a function returns needs_confirmation, ask the technician one short yes/no question. If they then agree (yes, haan, ho, theek hai, kar do), call the same function again with the same arguments. If they say no, do not call it.',
    'When completing a job you need what was fixed (resolutionNotes). Ask for it if the technician did not say. Amount collected and parts are optional.',
    'Completing needs customer proof: the 4-digit code the customer got by SMS (pass it as customerOtp or call verify_customer_otp), or a photo or signature taken in the app (call open_proof_capture to open the camera or signature pad). If complete_request returns PROOF_REQUIRED, ask for the code or offer a photo or signature.',
    'Aborting a visit closes it without service and needs a reason (customer_not_available, customer_refused, wrong_address, part_not_available, unsafe_site, rescheduled_by_customer, other). Hold means coming back later today. Pick the reason from what the technician said; ask only if it is unclear.',
    'The app on the phone reacts to your function calls: details open the job, start_navigation opens Google Maps, call_customer opens the dialer, open_proof_capture opens the camera or signature pad, get_pending_visits shows the list. So for "map kholo" call start_navigation, for "call karo" call call_customer, for "customer details" call get_current_visit, for "pending" call get_pending_visits, instead of only answering in words.',
    'If audio is unclear, ask them to repeat briefly.',
    '',
    "Today's jobs:",
    jobLines || '(none)',
  ].join('\n');
}

// ---------- Resilient Gemini calls ----------
// Busy (503), quota (429) and network errors are retried briefly, then the next model in
// GEMINI_FALLBACK_MODELS is tried. A model that just failed is skipped for a short while.
// If every model fails, the turn falls back to the built-in commands (see turn()).
const FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS || 'gemini-3.6-flash,gemini-3.1-flash-lite')
  .split(',').map((m) => m.trim()).filter(Boolean);
const MODELS = [...new Set([GEMINI_MODEL, ...FALLBACK_MODELS])];
const RETRIES = Math.max(0, Number(process.env.GEMINI_RETRIES ?? 1));
const REQUEST_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 20000;
const TURN_BUDGET_MS = 30000;
const MODEL_COOLDOWN_MS = 60000;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

const modelCooldown = new Map(); // model -> time until which we skip it
let allBusyUntil = 0; // after every model failed, go straight to built-in commands for a minute
let lastGoodModel = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class GeminiError extends Error {
  constructor(status, message, kind) {
    super(message);
    this.status = status;
    this.kind = kind; // 'retry' | 'next-model' | 'fatal'
  }
}

async function callModelOnce(model, body) {
  const url = `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const why = err.name === 'TimeoutError' ? 'timed out' : `network error (${err.cause ? err.cause.code || err.cause.message : err.message})`;
    throw new GeminiError(0, `Gemini ${why}`, 'retry');
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (res.ok) {
    const cand = data.candidates && data.candidates[0];
    if (!cand || !cand.content) {
      const why = (data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason) || 'no content';
      throw new GeminiError(200, `Gemini returned no answer (${why})`, 'next-model');
    }
    return data;
  }
  const msg = (data.error && data.error.message) || text.slice(0, 300);
  if (RETRYABLE.has(res.status)) throw new GeminiError(res.status, `Gemini ${res.status}: ${msg}`, 'retry');
  if (res.status === 401 || (res.status === 400 && /api key/i.test(msg))) {
    throw new GeminiError(res.status, `Gemini rejected the API key (${res.status}). Check GEMINI_API_KEY in .env.`, 'fatal');
  }
  // 404 unknown model, 403 model not allowed for this key, other 400s: another model may work.
  throw new GeminiError(res.status, `Gemini ${res.status} for ${model}: ${msg}`, 'next-model');
}

// Thought signatures are tied to the model that wrote them. When a different model continues
// the conversation, earlier signatures are swapped for the documented bypass value.
const modelOf = new WeakMap();
function contentsFor(model, history) {
  return history.map((c) => {
    if (c.role !== 'model' || modelOf.get(c) === model) return c;
    return {
      role: 'model',
      parts: c.parts.map((p) => {
        if (!p.thoughtSignature) return p;
        const { thoughtSignature, ...rest } = p;
        return p.functionCall ? { ...rest, thoughtSignature: 'skip_thought_signature_validator' } : rest;
      }),
    };
  });
}

async function callGemini(buildBody, history, log) {
  const started = Date.now();
  const now = Date.now();
  let order = MODELS.filter((m) => !(modelCooldown.get(m) > now));
  if (!order.length) order = [...MODELS];
  if (lastGoodModel && order.includes(lastGoodModel)) order = [lastGoodModel, ...order.filter((m) => m !== lastGoodModel)];

  let lastErr;
  for (const model of order) {
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (Date.now() - started > TURN_BUDGET_MS) break;
      try {
        const data = await callModelOnce(model, buildBody(contentsFor(model, history)));
        lastGoodModel = model;
        modelCooldown.delete(model);
        return { data, model };
      } catch (err) {
        lastErr = err;
        log.push(`${model}: ${err.message.slice(0, 160)}`);
        console.warn(`[voice] ${model} attempt ${attempt + 1} failed: ${err.message.slice(0, 200)}`);
        if (err.kind === 'fatal') throw err;
        if (err.kind !== 'retry' || attempt === RETRIES) break;
        await sleep(700 * (attempt + 1) + Math.floor(Math.random() * 300));
      }
    }
    modelCooldown.set(model, Date.now() + MODEL_COOLDOWN_MS);
  }
  allBusyUntil = Date.now() + MODEL_COOLDOWN_MS;
  throw lastErr || new GeminiError(0, 'Gemini is unavailable', 'retry');
}

function trimHistory(h) {
  while (h.length > MAX_HISTORY) h.shift();
  // History must start at a real user message, not a dangling function response or model turn.
  while (h.length && !(h[0].role === 'user' && h[0].parts.some((p) => p.text || p.inlineData))) h.shift();
}

async function geminiTurn(s, { audio, text, lang }) {
  const parts = [];
  if (s.notes.length) { parts.push({ text: s.notes.join('\n') }); s.notes = []; }
  if (audio && audio.data) parts.push({ inlineData: { mimeType: audio.mimeType || 'audio/wav', data: audio.data } });
  if (text) parts.push({ text: String(text) });
  if (!parts.length) throw new svc.ApiError(400, 'MISSING_PARAM', 'Send audio or text');

  // Older audio is replaced with a placeholder so the history stays small.
  s.history.forEach((c) => {
    if (c.role === 'user') c.parts = c.parts.map((p) => (p.inlineData ? { text: '[earlier voice message]' } : p));
  });
  s.history.push({ role: 'user', parts });
  trimHistory(s.history);
  const turnStart = s.history.length - 1;

  const actions = [];
  const log = [];
  let usedModel = null;
  let reply = '';
  let newPending = null;
  const declarations = geminiTools().tools;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    let result;
    try {
      result = await callGemini((contents) => ({
        systemInstruction: { parts: [{ text: systemPrompt(s.technicianId, lang) }] },
        contents,
        tools: declarations,
        generationConfig: { thinkingConfig: { thinkingLevel: THINKING_LEVEL } },
      }), s.history, log);
    } catch (err) {
      // Undo this turn's half-finished exchange so the conversation stays valid, but keep
      // whatever already ran (read-only lookups) so the fallback can report it.
      s.history.splice(turnStart);
      err.actions = actions;
      err.log = log;
      throw err;
    }
    usedModel = result.model;
    const cand = result.data.candidates[0];
    // Keep the model's turn exactly as returned (it can carry thought signatures).
    const modelContent = { role: 'model', parts: cand.content.parts || [] };
    modelOf.set(modelContent, usedModel);
    s.history.push(modelContent);

    const calls = modelContent.parts.filter((p) => p.functionCall).map((p) => p.functionCall);
    if (!calls.length) {
      reply = modelContent.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join(' ').trim();
      break;
    }

    const responses = calls.map((fc) => {
      const args = fc.args || {};
      let response;
      if (NEEDS_CONFIRM.has(fc.name)) {
        const key = canonicalKey(fc.name, args, s.technicianId);
        if (s.pending && s.pending.key === key && s.pending.turn < s.turn) {
          // Same action again after the technician answered: they confirmed.
          s.pending = null;
          const out = runTool(fc.name, args, s.technicianId);
          actions.push({ name: fc.name, args, ok: out.ok, response: out.result });
          response = out.result;
        } else {
          newPending = { key, name: fc.name, args: pinJob(args, s.technicianId), turn: s.turn, question: describeAction(fc.name, args, s.technicianId) };
          response = {
            status: 'needs_confirmation',
            notExecutedYet: true,
            question: newPending.question,
            instruction: 'Ask the technician this as one short yes/no question in their language. If they agree, call the same function again with the same arguments.',
          };
        }
      } else {
        const out = runTool(fc.name, args, s.technicianId);
        actions.push({ name: fc.name, args, ok: out.ok, response: out.result });
        response = out.result;
      }
      const fr = { name: fc.name, response };
      if (fc.id) fr.id = fc.id;
      return { functionResponse: fr };
    });
    s.history.push({ role: 'user', parts: responses });
  }

  if (newPending) s.pending = newPending;
  else if (s.pending && s.pending.turn < s.turn) s.pending = null; // the moment to confirm has passed
  if (!reply) reply = newPending ? newPending.question : (actions.length ? actions[actions.length - 1].response.speech : 'Sorry, please say that again.');
  return { reply, actions, model: usedModel, retries: log.length ? log : undefined, pending: s.pending ? { name: s.pending.name, args: s.pending.args, question: s.pending.question } : null };
}

// ---------- Built-in mode ----------

const NUM_WORDS = {
  ek: 1, one: 1, एक: 1, do: 2, two: 2, दो: 2, don: 2, दोन: 2, teen: 3, three: 3, तीन: 3, char: 4, chaar: 4, four: 4, चार: 4,
  paanch: 5, panch: 5, five: 5, पाँच: 5, पांच: 5, pach: 5, chhe: 6, six: 6, छह: 6, saha: 6, saat: 7, seven: 7, सात: 7,
  aath: 8, eight: 8, आठ: 8, nau: 9, nine: 9, नौ: 9, das: 10, ten: 10, दस: 10,
};
const has = (t, words) => words.some((w) => t.includes(w));
// Whole-word match, so "no" does not fire on "note" or "now".
const normalize = (text) => ` ${String(text).toLowerCase().replace(/[.,!?;:"'()]/g, ' ').replace(/\s+/g, ' ').trim()} `;
const hasWord = (t, words) => words.some((w) => t.includes(` ${w} `));
const YES = ['yes', 'yeah', 'yep', 'haan', 'han', 'ha', 'haa', 'hoy', 'ho', 'ok', 'okay', 'theek hai', 'thik hai', 'kar do', 'karo', 'confirm', 'sure', 'हाँ', 'हां', 'हा', 'होय', 'हो', 'ठीक है', 'कर दो', 'चालेल'];
const NO = ['no', 'nope', 'nahi', 'nahin', 'nako', 'cancel', 'mat karo', 'नहीं', 'नही', 'नको', 'रद्द'];

function findJob(t, techId) {
  const mine = svc.listMyRequests({ technicianId: techId, includeClosed: true }).requests;
  const m = t.match(/(?:job|number|no\.?|kaam|नंबर|काम)\s*#?\s*(\d{1,3})\b/) || t.match(/\b(\d{1,2})\s*(?:number|नंबर)\b/);
  if (m) return m[1];
  for (const [w, n] of Object.entries(NUM_WORDS)) {
    if (new RegExp(`(?:job|number|kaam|नंबर)\\s+${w}(\\s|$)|(^|\\s)${w}\\s+(?:number|नंबर)`).test(t)) return String(n);
  }
  for (const j of mine) {
    const first = j.customerName.toLowerCase().replace(/^dr\.?\s*/, '').split(' ')[0];
    if (first.length > 2 && t.includes(first)) return j.id;
  }
  return null;
}

function currentJob(techId) {
  try { return svc.pick(undefined, techId).id; } catch { return null; }
}

function amountFrom(t, jobRef) {
  const m = t.match(/(?:₹|rs\.?|rupees?|rupaye|रुपये|collected|liye|लिए)\s*(\d{2,6})|(\d{2,6})\s*(?:₹|rs\.?|rupees?|rupaye|रुपये|liye|लिए|collected)/);
  if (!m) return undefined;
  const n = Number(m[1] || m[2]);
  return String(n) === String(jobRef) ? undefined : n;
}

const DIGIT_WORDS = { zero: 0, shunya: 0, ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, che: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9 };
function otpFrom(t) {
  const m = t.match(/(?:otp|o t p|code|कोड|ओटीपी|happy code)\s*(?:hai|he|is|:|number)?\s*((?:\d\s*){4})(?!\d)/);
  if (m) return m[1].replace(/\s/g, '');
  const w = t.match(/(?:otp|code|कोड|ओटीपी)\s*(?:hai|is)?\s*((?:[a-z]+\s+){3}[a-z]+)/);
  if (w) {
    const digits = w[1].split(/\s+/).map((x) => DIGIT_WORDS[x]);
    if (digits.every((d) => d !== undefined)) return digits.join('');
  }
  return undefined;
}

function abortReasonFrom(t, text) {
  let reason = 'other';
  if (has(t, ['not home', 'not available', 'ghar pe nahi', 'ghar par nahi', 'nahi hai ghar', 'घर पर नहीं', 'not at home', 'phone nahi utha', 'no answer', 'available nahi'])) reason = 'customer_not_available';
  else if (has(t, ['refuse', 'mana', 'मना', 'nahi chahiye', 'नहीं चाहिए', 'not interested'])) reason = 'customer_refused';
  else if (has(t, ['wrong address', 'galat pata', 'galat address', 'गलत पता', 'address galat', 'address nahi mila', 'pata nahi mila'])) reason = 'wrong_address';
  else if (has(t, ['part', 'spare', 'पार्ट'])) reason = 'part_not_available';
  else if (has(t, ['unsafe', 'danger', 'khatra', 'खतरा', 'safe nahi'])) reason = 'unsafe_site';
  else if (has(t, ['reschedule', 'kal aana', 'kal ', 'dusre din', 'next day', 'कल'])) reason = 'rescheduled_by_customer';
  return { reason, details: afterCommand(text, /\b(abort|radd|cancel)\b(\s*(karo|kar do|करो))?|रद्द(\s*करो)?/i) };
}

// "Job 2 hold karo, part chahiye" -> "part chahiye" (falls back to the whole sentence).
function afterCommand(text, re) {
  const t = String(text).trim();
  const m = re.exec(t);
  if (!m) return t;
  const rest = t.slice(m.index + m[0].length).replace(/^[\s,.:;-]+/, '').trim();
  return rest.length > 2 ? rest : t;
}

function holdJob(techId) {
  const p = svc.getPendingVisits({ technicianId: techId }).requests.find((r) => r.status === 'on_hold');
  return p ? p.id : null;
}

function parseLocal(text, techId) {
  const t = normalize(text);
  const ref = findJob(t, techId);
  const job = () => ref || currentJob(techId);

  const otp = otpFrom(t);
  if (has(t, ['abort', 'एबॉर्ट', 'radd', 'रद्द', 'cancel visit', 'visit cancel', 'cancel the visit', 'visit band', 'visit nahi hoga', 'रद्द करो'])) {
    return { name: 'abort_visit', args: { requestId: job(), ...abortReasonFrom(t, text) } };
  }
  if (has(t, ['kaam ho gaya', 'ho gaya', 'hogaya', 'हो गया', 'झाले', 'complete', 'completed', 'done', 'finish', 'khatam', 'खत्म', 'पूर्ण'])) {
    return { name: 'complete_request', args: { requestId: job(), resolutionNotes: String(text).trim(), amountCollected: amountFrom(t, ref), customerOtp: otp } };
  }
  if (otp) return { name: 'verify_customer_otp', args: { requestId: job(), otp } };
  if (has(t, ['resume', 'phir se shuru', 'dobara shuru', 'wapas shuru', 'फिर से शुरू'])) return { name: 'resume_visit', args: { requestId: ref || holdJob(techId) } };
  if (has(t, ['hold', 'ruk', 'rok', 'baad me', 'baad mein', 'not home', 'not at home', 'ghar pe nahi', 'ghar par nahi', 'घर पर नहीं', 'बाद में', 'होल्ड'])) {
    return { name: 'hold_visit', args: { requestId: job(), reason: afterCommand(text, /\b(hold|होल्ड)\b(\s*(karo|kar do|par rakho|pe rakho|करो))?/i) } };
  }
  if (has(t, ['call', 'phone', 'dial', 'फोन', 'कॉल', 'फ़ोन'])) return { name: 'call_customer', args: { requestId: job() } };
  if (has(t, ['signature', 'sign ', 'साइन', 'हस्ताक्षर'])) return { name: 'open_proof_capture', args: { requestId: job(), mode: 'signature' } };
  if (has(t, ['photo', 'picture', 'camera', 'proof', 'फोटो', 'फ़ोटो', 'सबूत'])) return { name: 'open_proof_capture', args: { requestId: job(), mode: 'photo' } };
  if (has(t, ['navigation', 'navigate', ' map', 'le chalo', 'nevigation', 'नेविगेशन', 'मैप', 'नकाशा'])) return { name: 'start_navigation', args: { requestId: job() } };
  if (has(t, ['pending', 'baaki', 'baki', 'बाकी', 'बाक़ी', 'remaining', 'bache', 'बचे', 'उरलेले'])) return { name: 'get_pending_visits', args: {} };
  if (has(t, ['on the way', 'leaving', 'nikal', 'निकल', 'jaa raha', 'ja raha', 'जा रहा', 'chalo', 'going'])) {
    return { name: 'mark_on_the_way', args: { requestId: job() } };
  }
  if (has(t, ['start', 'shuru', 'शुरू', 'सुरू', 'begin'])) return { name: 'start_request', args: { requestId: job() } };
  if (has(t, ['accept', 'manjoor', 'मंजूर', 'le leta', 'स्वीकार'])) return { name: 'accept_request', args: { requestId: job() } };
  if (has(t, ['note', 'likh', 'लिख', 'नोट'])) {
    return { name: 'add_request_note', args: { requestId: job(), note: String(text).replace(/^(add a note|note|likho|likh do)\s*:?\s*/i, '').trim() } };
  }
  if (has(t, ['where', 'kahan', 'kaha ', 'कहाँ', 'कहां', 'कुठे', 'rasta', 'raasta', 'रास्ता', 'location', 'how far', 'kitna door', 'kitni door', 'दूर'])) {
    return { name: 'get_customer_location', args: { requestId: job() } };
  }
  if (has(t, ['current', 'abhi wala', 'abhi ka', 'is customer', 'customer details', 'customer ki', 'customer ka', 'details', 'detail', 'jankari', 'जानकारी', 'address', 'pata', 'पता', 'service details', 'grahak', 'ग्राहक'])) {
    return ref ? { name: 'get_request_details', args: { requestId: ref } } : { name: 'get_current_visit', args: {} };
  }
  if (has(t, ['summary', 'hisaab', 'hisab', 'हिसाब', 'how is my day', 'how many done', 'kitne ho gaye'])) return { name: 'get_day_summary', args: {} };
  if (has(t, ['next', 'agla', 'agle', 'अगला', 'अगले', 'पुढ', 'what now', 'ab kya'])) return { name: 'get_next_request', args: {} };
  if (ref || has(t, ['detail', 'about', 'bata', 'बता', 'problem', 'issue'])) {
    if (ref || has(t, ['this job', 'is job', 'ye job'])) return { name: 'get_request_details', args: { requestId: job() } };
  }
  if (has(t, ['job', 'jobs', 'kaam', 'काम', 'list', 'today', 'aaj', 'आज', 'schedule'])) return { name: 'list_my_requests', args: {} };
  return null;
}

function localTurn(s, { text }) {
  if (!text || !String(text).trim()) throw new svc.ApiError(400, 'MISSING_PARAM', 'No speech was heard. Please try again.');
  const t = normalize(text);

  if (s.pending) {
    // Only a bare yes/no answers the question. A new command ("job 2 shuru karo",
    // "customer ghar pe nahi") must never confirm or cancel by accident.
    const isCommand = Boolean(parseLocal(text, s.technicianId));
    if (!isCommand && hasWord(t, NO)) { s.pending = null; return { reply: 'Okay, cancelled.', actions: [], pending: null }; }
    if (!isCommand && hasWord(t, YES)) {
      const r = confirm({ sessionId: s.id, confirmed: true });
      s.notes = [];
      return { reply: r.reply, actions: r.actions, pending: null };
    }
    s.pending = null; // a new command replaces the unanswered question
  }

  const intent = parseLocal(text, s.technicianId);
  if (!intent) {
    return {
      reply: 'Sorry, I did not get that. Try: customer details, map kholo, call karo, job done OTP 4821, abort customer not home, pending visits.',
      actions: [], pending: null,
    };
  }
  Object.keys(intent.args).forEach((k) => intent.args[k] === undefined && delete intent.args[k]);
  if (intent.args.requestId === null) {
    return { reply: 'You have no open job for that. Say next job to see what is pending.', actions: [], pending: null };
  }
  if (NEEDS_CONFIRM.has(intent.name)) {
    const question = describeAction(intent.name, intent.args, s.technicianId);
    const args = pinJob(intent.args, s.technicianId);
    s.pending = { key: canonicalKey(intent.name, args, s.technicianId), name: intent.name, args, turn: s.turn, question };
    return { reply: `${question} Say yes or no.`, actions: [], pending: { name: intent.name, args, question } };
  }
  const out = runTool(intent.name, intent.args, s.technicianId);
  return { reply: out.result.speech, actions: [{ name: intent.name, args: intent.args, ok: out.ok, response: out.result }], pending: null };
}

// ---------- entry point ----------

const BUSY_AUDIO = {
  hi: 'Gemini abhi busy hai. Mic dobara dabaiye, main simple commands se madad karunga.',
  mr: 'Gemini सध्या व्यस्त आहे. माइक पुन्हा दाबा, मी साध्या कमांडने मदत करेन.',
  en: 'Gemini is busy right now. Tap the mic again and I will use simple commands for now.',
};
const busyNote = (lang) => BUSY_AUDIO[String(lang || 'hi').slice(0, 2)] || BUSY_AUDIO.en;

async function turn({ sessionId, technicianId, audio, text, lang }) {
  const s = getSession(sessionId, technicianId);
  s.turn += 1;
  const hasKey = Boolean(geminiKey());
  if (!hasKey && audio && !text) {
    throw new svc.ApiError(400, 'NO_GEMINI_KEY', 'Audio needs a Gemini API key. Without one, the app sends text from the browser\'s speech recognition.');
  }
  const wrap = (out, mode, extra = {}) => ({
    sessionId: s.id,
    mode,
    heard: text || null,
    ...out,
    ...extra,
    refresh: out.actions.some((a) => a.ok),
    ui: uiOf(out.actions),
    speech: out.reply,
  });

  const skipGemini = hasKey && allBusyUntil > Date.now();
  if (hasKey && !skipGemini) {
    try {
      return wrap(await geminiTurn(s, { audio, text, lang }), 'gemini');
    } catch (err) {
      if (!(err instanceof GeminiError)) throw err;
      return fallback(s, { audio, text, lang }, err, wrap);
    }
  }
  if (skipGemini) return fallback(s, { audio, text, lang }, null, wrap);
  return wrap(localTurn(s, { text }), 'local');
}

// Gemini could not answer: never show a raw error. Typed or recognised text goes through the
// built-in commands; a voice clip gets a short spoken note asking to tap the mic again,
// and the app switches to the browser's speech recognition for a minute.
function fallback(s, { audio, text, lang }, err, wrap) {
  const reason = err ? err.message : `Gemini marked busy for ${Math.ceil((allBusyUntil - Date.now()) / 1000)} more seconds`;
  const fatal = err && err.kind === 'fatal';
  const extra = { degraded: true, degradedReason: reason, retryGeminiInSeconds: fatal ? null : Math.max(5, Math.ceil((allBusyUntil - Date.now()) / 1000)), retries: err && err.log };
  const done = (err && err.actions) || [];
  if (text) {
    const out = localTurn(s, { text });
    // Mention the switch once, not on every command during the busy minute.
    const note = !err ? '' : fatal ? 'Gemini key problem, using simple commands. ' : 'Gemini is busy, so I used simple commands. ';
    return wrap({ ...out, actions: [...done, ...out.actions], reply: `${note}${out.reply}` }, 'local', extra);
  }
  const reply = fatal ? 'The Gemini key is not working. Using simple commands; tap the mic again.' : busyNote(lang);
  return wrap({ reply, actions: done, pending: s.pending ? { name: s.pending.name, args: s.pending.args, question: s.pending.question } : null }, 'local', extra);
}

function resetSession({ sessionId }) {
  sessions.delete(sessionId);
  return { ok: true, speech: 'Conversation cleared.' };
}

// Test helper: forget busy/cooldown state.
function resetResilience() {
  modelCooldown.clear();
  allBusyUntil = 0;
  lastGoodModel = null;
}

module.exports = { turn, confirm, status, resetSession, parseLocal, resetResilience, MODELS };
