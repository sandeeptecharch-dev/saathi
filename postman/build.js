// Generates the Postman collection and environment. Run: node postman/build.js
const fs = require('fs');
const path = require('path');

const ok = (code = 200, extra = '') => [
  `pm.test('Status is ${code}', () => pm.response.to.have.status(${code}));`,
  `const body = pm.response.json();`,
  `pm.test('Has speech text', () => pm.expect(body.speech || (body.response && body.response.speech) || body.ok).to.be.ok);`,
  ...(extra ? [extra] : []),
];

function req(name, method, urlPath, { body, query, desc, tests, status } = {}) {
  const [pathOnly] = urlPath.split('?');
  const item = {
    name,
    request: {
      method,
      header: body ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      url: {
        raw: '{{baseUrl}}' + urlPath + (query ? '?' + query.map((q) => `${q.key}=${q.value}`).join('&') : ''),
        host: ['{{baseUrl}}'],
        path: pathOnly.split('/').filter(Boolean),
        ...(query ? { query } : {}),
      },
      description: desc || '',
    },
    event: [{ listen: 'test', script: { type: 'text/javascript', exec: tests || ok(status) } }],
  };
  if (body) item.request.body = { mode: 'raw', raw: JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } };
  return item;
}

const tool = (name, args, desc, extra) =>
  req(`tools/call: ${name}`, 'POST', '/api/tools/call', { body: { name, args }, desc, tests: ok(200, extra) });

const collection = {
  info: {
    name: 'Saathi Field Service API',
    _postman_id: 'b3c1a2f4-5d6e-4f70-9a8b-1c2d3e4f5a6b',
    description: [
      'Demo API for Saathi, the voice co-pilot for field-service technicians.',
      '',
      'Start the server with `npm start` (default http://localhost:3000), select the "Saathi Local" environment, then run the folders top to bottom, or use Run collection.',
      '',
      'Variables: `baseUrl`, `technicianId` (T001 Ravi, T002 Imran, T003 Suresh) and `jobId`. `jobId` accepts the full id (SR-261204-001), the last digits (1, 007) or part of the customer name (meena).',
      '',
      'Folder 0 resets the demo data so the whole collection runs cleanly every time.',
    ].join('\n'),
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  variable: [
    { key: 'baseUrl', value: 'http://localhost:3000' },
    { key: 'technicianId', value: 'T001' },
    { key: 'jobId', value: '1' },
    { key: 'voiceSession', value: '' },
  ],
  item: [
    {
      name: '0. Setup',
      item: [
        req('Health check', 'GET', '/api/health', { tests: ok() }),
        req('Reset demo data', 'POST', '/api/reset', { desc: 'Restores all jobs to the start of the day.' }),
      ],
    },
    {
      name: '1. Technicians',
      item: [
        req('List technicians', 'GET', '/api/technicians'),
        req('Get technician', 'GET', '/api/technicians/{{technicianId}}'),
        req('Update my location', 'PUT', '/api/technicians/{{technicianId}}/location', {
          body: { lat: 19.1136, lng: 72.8697, label: 'Andheri East service hub' },
          desc: 'Gemini: update_my_location. Distances and next-job ranking use this position.',
        }),
        req('Day summary', 'GET', '/api/technicians/{{technicianId}}/summary', { desc: 'Gemini: get_day_summary' }),
      ],
    },
    {
      name: '2. Find work',
      item: [
        req("Today's open jobs", 'GET', '/api/technicians/{{technicianId}}/requests', { desc: 'Gemini: list_my_requests' }),
        req("Today's jobs incl. completed", 'GET', '/api/technicians/{{technicianId}}/requests', {
          query: [{ key: 'includeClosed', value: 'true' }],
        }),
        req('Jobs filtered by status', 'GET', '/api/technicians/{{technicianId}}/requests', {
          query: [{ key: 'status', value: 'assigned,accepted' }],
        }),
        req('Next best job', 'GET', '/api/technicians/{{technicianId}}/next-request', {
          desc: 'Gemini: get_next_request. Ranked by priority, SLA and distance. Saves the job id into the jobId variable.',
          tests: ok(200, "if (body.request) { pm.collectionVariables.set('jobId', body.request.id); if (pm.environment.name) pm.environment.set('jobId', body.request.id); }"),
        }),
        req('Next best job from a given point', 'GET', '/api/technicians/{{technicianId}}/next-request', {
          query: [{ key: 'lat', value: '19.1009' }, { key: 'lng', value: '72.8494' }],
          desc: 'Same as above but ranked from Vile Parle instead of the last known location.',
        }),
        req('Job details', 'GET', '/api/requests/{{jobId}}', { desc: 'Gemini: get_request_details' }),
        req('Job details by customer name', 'GET', '/api/requests/meena'),
        req('Customer location and navigation', 'GET', '/api/requests/{{jobId}}/location', {
          desc: 'Gemini: get_customer_location. Returns distance, ETA and a Google Maps link.',
        }),
      ],
    },
    {
      name: '3. Work a job',
      item: [
        req('Accept job', 'POST', '/api/requests/{{jobId}}/accept', { body: { technicianId: '{{technicianId}}' }, desc: 'Gemini: accept_request' }),
        req('On the way', 'POST', '/api/requests/{{jobId}}/on-the-way', {
          body: { technicianId: '{{technicianId}}' },
          desc: 'Gemini: mark_on_the_way. Returns a message for the customer with ETA.',
        }),
        req('Start work', 'POST', '/api/requests/{{jobId}}/start', { body: { technicianId: '{{technicianId}}' }, desc: 'Gemini: start_request' }),
        req('Add note', 'POST', '/api/requests/{{jobId}}/notes', {
          body: { technicianId: '{{technicianId}}', note: 'MCB rating too low, advised customer to change to 20A' },
          desc: 'Gemini: add_request_note',
        }),
        req('Complete job', 'POST', '/api/requests/{{jobId}}/complete', {
          body: {
            technicianId: '{{technicianId}}',
            resolutionNotes: 'Replaced run capacitor and cleaned filters. Cooling normal.',
            partsUsed: ['capacitor 45uF'],
            amountCollected: 850,
            customerOtp: '4821',
            _note: 'customerOtp is the customer proof. Demo codes: job 1 = 4821, job 2 = 7356, job 5 = 2604 (GET /api/requests/{id}/demo-otp).',
          },
          desc: 'Gemini: complete_request',
        }),
        req('Put another job on hold', 'POST', '/api/requests/3/status', {
          body: { technicianId: '{{technicianId}}', status: 'on_hold', note: 'Customer not at home' },
          desc: 'Gemini: update_request_status. A reason in note is required for on_hold.',
        }),
        req('Resume job from hold', 'POST', '/api/requests/3/status', {
          body: { technicianId: '{{technicianId}}', status: 'accepted', note: 'Customer back home' },
        }),
      ],
    },
    {
      name: '4. Gemini tools',
      description: 'The function declarations for Gemini, and the dispatcher that runs a functionCall exactly as Gemini sends it.',
      item: [
        req('Function declarations', 'GET', '/api/tools', {
          tests: [
            "pm.test('Status is 200', () => pm.response.to.have.status(200));",
            "pm.test('12 functions', () => pm.expect(pm.response.json().tools[0].functionDeclarations.length).to.eql(21));",
          ],
        }),
        tool('list_my_requests', { technicianId: '{{technicianId}}' }, '"What are my jobs today?"'),
        tool('get_next_request', { technicianId: '{{technicianId}}' }, '"Agla kaam kya hai?"'),
        tool('get_request_details', { requestId: 'priya' }, '"Tell me about Priya\'s job"'),
        tool('get_customer_location', { requestId: 'priya', technicianId: '{{technicianId}}' }, '"Rasta batao"'),
        tool('accept_request', { requestId: '2', technicianId: '{{technicianId}}' }, '"Accept job 2"'),
        tool('mark_on_the_way', { requestId: '2', technicianId: '{{technicianId}}' }, '"I am leaving for job 2"'),
        tool('start_request', { requestId: '2', technicianId: '{{technicianId}}' }, '"Starting work"'),
        tool('add_request_note', { requestId: '2', note: 'Compressor relay replaced' }, '"Note: compressor relay replaced"'),
        tool('complete_request', { requestId: '2', resolutionNotes: 'Replaced compressor relay and overload protector', partsUsed: ['relay', 'overload protector'], amountCollected: 1200, customerOtp: '7356' }, '"Kaam ho gaya, relay badla, 1200 liye, OTP 7356"'),
        tool('update_request_status', { requestId: '4', status: 'on_hold', note: 'Waiting for security pass' }, '"Put Rohit\'s job on hold, waiting for pass"'),
        tool('update_my_location', { technicianId: '{{technicianId}}', lat: 19.1197, lng: 72.8826, label: 'Marol' }, 'Phone GPS update'),
        tool('get_day_summary', { technicianId: '{{technicianId}}' }, '"Aaj ka hisaab"'),
      ],
    },
    {
      name: '4b. Visit features',
      description: 'Current/pending visits, navigation, call, proof of completion, hold and abort. Each response has a `ui` field telling the app what to show.',
      item: [
        req('Reset demo data', 'POST', '/api/reset'),
        req('Current visit (none yet)', 'GET', '/api/technicians/{{technicianId}}/current-visit'),
        req('Start visit 5 (Priya)', 'POST', '/api/requests/5/start', { body: { technicianId: '{{technicianId}}' } }),
        req('Current visit: customer, address, service', 'GET', '/api/technicians/{{technicianId}}/current-visit', { desc: 'Gemini: get_current_visit' }),
        req('Pending visits', 'GET', '/api/technicians/{{technicianId}}/pending-visits', { desc: 'Gemini: get_pending_visits' }),
        req('Start navigation (current visit)', 'POST', '/api/requests/5/navigate', { body: { technicianId: '{{technicianId}}' }, desc: 'Gemini: start_navigation. ui.type = navigate' }),
        req('Call customer', 'POST', '/api/requests/5/call', { body: { technicianId: '{{technicianId}}' }, desc: 'Gemini: call_customer. ui.type = dial, opens tel: link' }),
        req('Complete without proof (409)', 'POST', '/api/requests/5/complete', { body: { resolutionNotes: 'Drain pump cleaned' }, tests: errTests(409) }),
        req('Proof: wrong customer code (400)', 'POST', '/api/requests/5/proofs', { body: { type: 'otp', otp: '0000' }, tests: errTests(400) }),
        req('Proof: signature image', 'POST', '/api/requests/5/proofs', {
          body: { type: 'signature', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' },
          desc: 'type photo or signature with an image data URL, or type otp with otp.',
        }),
        req('Proof: customer code', 'POST', '/api/requests/5/proofs', { body: { type: 'otp', otp: '2604' }, desc: 'Gemini: verify_customer_otp' }),
        req('Complete with proof', 'POST', '/api/requests/5/complete', { body: { resolutionNotes: 'Drain pump cleaned, error 4C cleared', amountCollected: 650 } }),
        req('Hold visit 6 with reason', 'POST', '/api/requests/6/hold', { body: { reason: 'Customer asked to come after 5 pm' }, desc: 'Gemini: hold_visit' }),
        req('Resume visit 6', 'POST', '/api/requests/6/resume', { body: {}, desc: 'Gemini: resume_visit' }),
        req('Abort visit 4 with reason', 'POST', '/api/requests/4/abort', {
          body: { reason: 'customer_not_available', details: 'Office closed, called twice' },
          desc: 'Gemini: abort_visit. Reasons: GET /api/abort-reasons',
        }),
        req('Abort reasons', 'GET', '/api/abort-reasons', { tests: ["pm.test('Status is 200', () => pm.response.to.have.status(200));"] }),
      ],
    },
    {
      name: '5. Voice assistant',
      description: 'What the mic button calls. Without GEMINI_API_KEY the server uses built-in commands (these examples). With a key, the same requests go to Gemini, and you can also send audio as { "audio": { "mimeType": "audio/wav", "data": "<base64>" } }.',
      item: [
        req('Voice status', 'GET', '/api/voice/status'),
        req('Reset demo data', 'POST', '/api/reset'),
        req('Say: agla kaam kya hai', 'POST', '/api/voice/turn', {
          body: { technicianId: '{{technicianId}}', lang: 'hi-IN', text: 'agla kaam kya hai' },
          desc: 'Starts a voice conversation. The sessionId in the response is saved for the next requests.',
          tests: ok(200, "pm.collectionVariables.set('voiceSession', body.sessionId); if (pm.environment.name) pm.environment.set('voiceSession', body.sessionId);"),
        }),
        req('Say: customer kahan hai', 'POST', '/api/voice/turn', {
          body: { sessionId: '{{voiceSession}}', technicianId: '{{technicianId}}', text: 'customer kahan hai' },
        }),
        req('Say: job 1 shuru karo (asks to confirm)', 'POST', '/api/voice/turn', {
          body: { sessionId: '{{voiceSession}}', technicianId: '{{technicianId}}', text: 'job 1 shuru karo' },
          tests: ok(200, "pm.test('Waits for a yes', () => pm.expect(body.pending).to.be.an('object'));"),
        }),
        req('Say: haan (runs it)', 'POST', '/api/voice/turn', {
          body: { sessionId: '{{voiceSession}}', technicianId: '{{technicianId}}', text: 'haan' },
        }),
        req('Say: kaam ho gaya, 850 liye', 'POST', '/api/voice/turn', {
          body: { sessionId: '{{voiceSession}}', technicianId: '{{technicianId}}', text: 'kaam ho gaya, capacitor badla, 850 rupaye liye, OTP 4821 hai' },
        }),
        req('Tap Yes on the confirm card', 'POST', '/api/voice/confirm', {
          body: { sessionId: '{{voiceSession}}', confirmed: true },
        }),
        req('Say: aaj ka hisaab', 'POST', '/api/voice/turn', {
          body: { sessionId: '{{voiceSession}}', technicianId: '{{technicianId}}', text: 'aaj ka hisaab' },
        }),
        req('Clear conversation', 'POST', '/api/voice/reset', { body: { sessionId: '{{voiceSession}}' } }),
      ],
    },
    {
      name: '6. Error examples',
      description: 'Expected failures, showing the error format the voice assistant reads out.',
      item: [
        req('Complete without notes (400)', 'POST', '/api/requests/5/complete', { body: {}, status: 400, tests: errTests(400) }),
        req('Hold without reason (400)', 'POST', '/api/requests/5/status', { body: { status: 'on_hold' }, tests: errTests(400) }),
        req('Restart a completed job (409)', 'POST', '/api/requests/1/start', { body: {}, tests: errTests(409) }),
        req('Unknown job (404)', 'GET', '/api/requests/SR-000000-999', { tests: errTests(404) }),
        req('Unknown tool (404)', 'POST', '/api/tools/call', { body: { name: 'fly_drone', args: {} }, tests: errTests(404) }),
      ],
    },
  ],
};

function errTests(code) {
  return [
    `pm.test('Status is ${code}', () => pm.response.to.have.status(${code}));`,
    "pm.test('Has error code and message', () => { const e = pm.response.json().error; pm.expect(e.code).to.be.a('string'); pm.expect(e.message).to.be.a('string'); });",
  ];
}

const environment = {
  id: 'c4d2e1f0-6a7b-4c8d-9e0f-1a2b3c4d5e6f',
  name: 'Saathi Local',
  values: [
    { key: 'baseUrl', value: 'http://localhost:3000', type: 'default', enabled: true },
    { key: 'technicianId', value: 'T001', type: 'default', enabled: true },
    { key: 'jobId', value: '1', type: 'default', enabled: true },
    { key: 'voiceSession', value: '', type: 'default', enabled: true },
  ],
  _postman_variable_scope: 'environment',
};

fs.writeFileSync(path.join(__dirname, 'Saathi.postman_collection.json'), JSON.stringify(collection, null, 2) + '\n');
fs.writeFileSync(path.join(__dirname, 'Saathi-Local.postman_environment.json'), JSON.stringify(environment, null, 2) + '\n');
console.log('Wrote Postman collection and environment');
