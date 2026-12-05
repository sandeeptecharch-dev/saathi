const path = require('path');
const fs = require('fs');

// Load settings such as GEMINI_API_KEY from a .env file next to package.json, if present.
(function loadDotEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
})();

const express = require('express');
const svc = require('./service');
const { geminiTools, callTool } = require('./tools');
const voice = require('./voice');

const app = express();
app.use(express.json({ limit: '15mb' })); // voice clips arrive as base64 audio
app.use(express.static(path.join(__dirname, '..', 'public')));

// Wrap a service function: merge path params, query and body into one args object.
const handle = (fn) => async (req, res) => {
  try {
    const args = { ...req.query, ...(req.body || {}), ...req.params };
    res.json(await fn(args));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: { code: err.code || 'INTERNAL', message: err.message }, ...(err.ui ? { ui: err.ui } : {}), speech: err.message });
  }
};

app.get('/api/health', (req, res) => res.json({ ok: true, service: 'saathi-demo', demoClock: svc.now().toISOString() }));

// Technicians
app.get('/api/technicians', handle(svc.listTechnicians));
app.get('/api/technicians/:technicianId', handle(svc.getTechnician));
app.put('/api/technicians/:technicianId/location', handle(svc.updateTechnicianLocation));
app.get('/api/technicians/:technicianId/requests', handle(svc.listMyRequests));
app.get('/api/technicians/:technicianId/next-request', handle(svc.getNextRequest));
app.get('/api/technicians/:technicianId/summary', handle(svc.getDaySummary));
app.get('/api/technicians/:technicianId/current-visit', handle(svc.getCurrentVisit));
app.get('/api/technicians/:technicianId/pending-visits', handle(svc.getPendingVisits));

// Service requests
app.get('/api/requests/:requestId', handle(svc.getRequestDetails));
app.get('/api/requests/:requestId/location', handle(svc.getCustomerLocation));
app.post('/api/requests/:requestId/accept', handle(svc.acceptRequest));
app.post('/api/requests/:requestId/on-the-way', handle(svc.markOnTheWay));
app.post('/api/requests/:requestId/start', handle(svc.startRequest));
app.post('/api/requests/:requestId/complete', handle(svc.completeRequest));
app.post('/api/requests/:requestId/status', handle(svc.updateRequestStatus));
app.post('/api/requests/:requestId/notes', handle(svc.addRequestNote));
app.post('/api/requests/:requestId/navigate', handle(svc.startNavigation));
app.post('/api/requests/:requestId/call', handle(svc.callCustomer));
app.post('/api/requests/:requestId/abort', handle(svc.abortVisit));
app.post('/api/requests/:requestId/hold', handle(svc.holdVisit));
app.post('/api/requests/:requestId/resume', handle(svc.resumeVisit));
app.post('/api/requests/:requestId/proofs', handle(svc.addProof));
app.post('/api/requests/:requestId/proof-capture', handle(svc.openProofCapture));
app.get('/api/requests/:requestId/demo-otp', handle(svc.getDemoOtp));
app.get('/api/requests/:requestId/proofs/:proofId', (req, res) => {
  try {
    const img = svc.getProofImage(req.params);
    res.type(img.mime).send(img.buffer);
  } catch (err) {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
  }
});
app.get('/api/abort-reasons', (req, res) => res.json({ reasons: svc.ABORT_REASONS }));

// Gemini-ready tool layer
app.get('/api/tools', (req, res) => res.json(geminiTools()));
app.post('/api/tools/call', handle(({ name, args }) => ({ name, response: callTool(name, args) })));

// Voice assistant (mic button). Gemini key stays on this server.
// On a public link, a per-visitor limit keeps strangers from using up the Gemini quota.
const VOICE_LIMIT = Number(process.env.VOICE_RATE_LIMIT) || 20; // turns per minute per visitor
const voiceHits = new Map();
function voiceLimit(req, res, next) {
  const ip = (req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const hits = (voiceHits.get(ip) || []).filter((t) => now - t < 60000);
  if (hits.length >= VOICE_LIMIT) {
    return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many voice requests. Wait a minute.' }, speech: 'Thoda ruk kar dobara boliye.' });
  }
  hits.push(now);
  voiceHits.set(ip, hits);
  if (voiceHits.size > 5000) voiceHits.clear();
  return next();
}
app.get('/api/voice/status', handle(voice.status));
app.post('/api/voice/turn', voiceLimit, handle(voice.turn));
app.post('/api/voice/confirm', handle(voice.confirm));
app.post('/api/voice/reset', handle(voice.resetSession));

// Demo helpers
app.post('/api/reset', handle(svc.reset));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.originalUrl}` } }));

const PORT = Number(process.env.PORT) || 3000;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;

function lanAddresses() {
  return Object.values(require('os').networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}

// Phones only allow the microphone on https (or localhost), so `npm run start:https`
// also serves the app over https with a self-signed certificate for the LAN.
function startHttps() {
  const selfsigned = require('selfsigned');
  const ips = lanAddresses();
  const pems = selfsigned.generate([{ name: 'commonName', value: 'saathi.local' }], {
    days: 365,
    keySize: 2048,
    extensions: [{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }, ...ips.map((ip) => ({ type: 7, ip }))] }],
  });
  require('https').createServer({ key: pems.private, cert: pems.cert }, app).listen(HTTPS_PORT, () => {
    console.log(`HTTPS (for the mic on a phone):`);
    ips.forEach((ip) => console.log(`   https://${ip}:${HTTPS_PORT}   <- open this on your phone, tap Advanced > Proceed`));
  });
}

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Saathi demo running at http://localhost:${PORT}`);
    console.log(`Demo clock: ${svc.now().toISOString()} (set DEMO_CLOCK=live for real time)`);
    const v = voice.status();
    console.log(v.mode === 'gemini' ? `Voice: Gemini (${v.model})` : 'Voice: built-in commands (set GEMINI_API_KEY to use Gemini)');
    if (!process.argv.includes('--https')) console.log('Tip: run "npm run start:https" to use the mic from a phone on the same Wi-Fi.');
  });
  if (process.argv.includes('--https')) startHttps();
}

module.exports = app;
