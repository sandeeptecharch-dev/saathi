// Builds the browser-only Saathi prototype: the whole app (data, business logic, voice
// commands and UI) in one HTML file, with no server, no npm and no API key.
//   node prototype/build.js
// Outputs:
//   prototype/saathi-prototype.html  full page, host it anywhere (GitHub Pages, Netlify, Firebase)
//   prototype/artifact-body.html     the same page body, for publishing as a claude.ai artifact
// The /api/* calls the app makes are answered in the browser by the same route table as
// src/server.js, using the same src/*.js modules.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const noScriptEnd = (s) => s.replace(/<\/script/gi, '<\\/script');

const modules = ['seed', 'service', 'tools', 'voice'];
const moduleCode = modules.map((m) => `__def(${JSON.stringify('./' + m)}, function (module, exports, require) {\n${read(`src/${m}.js`)}\n});`).join('\n');

const runtime = `
(function () {
  var defs = {}, cache = {};
  window.process = { env: { DEMO_CLOCK: '09:30', INLINE_PROOFS: '1' } };
  function req(name) {
    if (name === 'crypto') return { randomUUID: function () { return (self.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2) + Date.now(); } };
    if (cache[name]) return cache[name].exports;
    if (!defs[name]) throw new Error('Module not bundled: ' + name);
    var module = { exports: {} };
    cache[name] = module;
    defs[name](module, module.exports, req);
    return module.exports;
  }
  window.__def = function (n, f) { defs[n] = f; };
  window.__req = req;
})();
${moduleCode}
(function () {
  var svc = __req('./service');
  var tools = __req('./tools');
  var voice = __req('./voice');
  // Same routes as src/server.js.
  var routes = [
    ['GET', '/api/health', function () { return { ok: true, service: 'saathi-prototype', demoClock: svc.now().toISOString() }; }],
    ['GET', '/api/technicians', svc.listTechnicians],
    ['GET', '/api/technicians/:technicianId', svc.getTechnician],
    ['PUT', '/api/technicians/:technicianId/location', svc.updateTechnicianLocation],
    ['GET', '/api/technicians/:technicianId/requests', svc.listMyRequests],
    ['GET', '/api/technicians/:technicianId/next-request', svc.getNextRequest],
    ['GET', '/api/technicians/:technicianId/summary', svc.getDaySummary],
    ['GET', '/api/technicians/:technicianId/current-visit', svc.getCurrentVisit],
    ['GET', '/api/technicians/:technicianId/pending-visits', svc.getPendingVisits],
    ['GET', '/api/requests/:requestId', svc.getRequestDetails],
    ['GET', '/api/requests/:requestId/location', svc.getCustomerLocation],
    ['POST', '/api/requests/:requestId/accept', svc.acceptRequest],
    ['POST', '/api/requests/:requestId/on-the-way', svc.markOnTheWay],
    ['POST', '/api/requests/:requestId/start', svc.startRequest],
    ['POST', '/api/requests/:requestId/complete', svc.completeRequest],
    ['POST', '/api/requests/:requestId/status', svc.updateRequestStatus],
    ['POST', '/api/requests/:requestId/notes', svc.addRequestNote],
    ['POST', '/api/requests/:requestId/navigate', svc.startNavigation],
    ['POST', '/api/requests/:requestId/call', svc.callCustomer],
    ['POST', '/api/requests/:requestId/abort', svc.abortVisit],
    ['POST', '/api/requests/:requestId/hold', svc.holdVisit],
    ['POST', '/api/requests/:requestId/resume', svc.resumeVisit],
    ['POST', '/api/requests/:requestId/proofs', svc.addProof],
    ['POST', '/api/requests/:requestId/proof-capture', svc.openProofCapture],
    ['GET', '/api/requests/:requestId/demo-otp', svc.getDemoOtp],
    ['GET', '/api/abort-reasons', function () { return { reasons: svc.ABORT_REASONS }; }],
    ['GET', '/api/tools', function () { return tools.geminiTools(); }],
    ['POST', '/api/tools/call', function (a) { return { name: a.name, response: tools.callTool(a.name, a.args) }; }],
    ['GET', '/api/voice/status', function () { var s = voice.status(); s.speech = 'Prototype voice: built-in commands in your browser.'; return s; }],
    ['POST', '/api/voice/turn', voice.turn],
    ['POST', '/api/voice/confirm', voice.confirm],
    ['POST', '/api/voice/reset', voice.resetSession],
    ['POST', '/api/reset', svc.reset],
  ].map(function (r) {
    var keys = [];
    var re = new RegExp('^' + r[1].replace(/:(\\w+)/g, function (_, k) { keys.push(k); return '([^/]+)'; }) + '$');
    return { method: r[0], re: re, keys: keys, fn: r[2] };
  });
  function json(status, body) {
    return new Response(JSON.stringify(body), { status: status, headers: { 'Content-Type': 'application/json' } });
  }
  var realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = async function (input, init) {
    var url = new URL(typeof input === 'string' ? input : input.url, 'https://saathi.local/');
    if (url.pathname.indexOf('/api/') !== 0) return realFetch(input, init);
    var method = ((init && init.method) || 'GET').toUpperCase();
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      var m = r.method === method && r.re.exec(url.pathname);
      if (!m) continue;
      var params = {};
      r.keys.forEach(function (k, j) { params[k] = decodeURIComponent(m[j + 1]); });
      var query = {};
      url.searchParams.forEach(function (v, k) { query[k] = v; });
      var body = init && init.body ? JSON.parse(init.body) : {};
      try {
        return json(200, await r.fn(Object.assign({}, query, body, params)));
      } catch (err) {
        var out = { error: { code: err.code || 'INTERNAL', message: err.message }, speech: err.message };
        if (err.ui) out.ui = err.ui;
        if (!err.status) console.error(err);
        return json(err.status || 500, out);
      }
    }
    return json(404, { error: { code: 'NOT_FOUND', message: 'No route ' + method + ' ' + url.pathname } });
  };
})();
`;

const html = read('public/index.html');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'))
  .replace(/<script src="[^"]+"><\/script>\s*/g, '')
  .replace('<a href="/api/tools" target="_blank">Function declarations JSON</a>', '<a href="#tools">Gemini function declarations</a>');
const note = `<p class="proto-note"><b>Prototype.</b> Runs entirely in your browser with sample Mumbai, Pune and Thane jobs, so nothing you do is saved. Tap the mic and speak, or tap a phrase. The full app sends your voice to Gemini, which calls these same 21 functions.</p>`;
const page = (inArtifact) => `
<title>Saathi Prototype</title>
<style>
${read('public/style.css')}
.top { padding-top: calc(10px + env(safe-area-inset-top, 0px)); }
</style>
${body.replace('<section class="summary" id="summary"></section>', note + '\n    <section class="summary" id="summary"></section>')}
<script>window.SAATHI_PROTOTYPE = true; window.SAATHI_IN_ARTIFACT = ${inArtifact};</script>
<script>${noScriptEnd(runtime)}</script>
<script>${noScriptEnd(read('public/app.js'))}</script>
<script>${noScriptEnd(read('public/voice.js'))}</script>
<script>
// "Gemini function declarations" link: show them in the tool console instead of a new tab.
document.addEventListener('click', function (e) {
  var a = e.target.closest('a[href="#tools"]');
  if (!a) return;
  e.preventDefault();
  fetch('/api/tools').then(function (r) { return r.json(); }).then(function (d) {
    var c = document.querySelector('details.console'); c.open = true;
    document.querySelector('#toolOut').textContent = JSON.stringify(d.tools, null, 2);
    c.scrollIntoView({ behavior: 'smooth' });
  });
});
</script>
`;

const full = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#0f766e" />
${page(false)}`.replace('</style>', '</style>\n</head>\n<body>') + '\n</body>\n</html>\n';

fs.writeFileSync(path.join(__dirname, 'saathi-prototype.html'), full);
fs.writeFileSync(path.join(__dirname, 'artifact-body.html'), page(true));
console.log('Wrote prototype/saathi-prototype.html and prototype/artifact-body.html');
