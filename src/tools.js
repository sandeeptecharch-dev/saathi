// Gemini function declarations for every Saathi action, plus the HTTP endpoint each one
// maps to. This is the single source of truth: `npm run tools` writes it to
// gemini-tools.json, the server serves it at GET /api/tools, and POST /api/tools/call
// executes a { name, args } call exactly like Gemini's functionCall part.

const svc = require('./service');

const technicianId = {
  type: 'string',
  description: 'Technician id, for example T001. Use the logged-in technician from the conversation context.',
};
const requestId = {
  type: 'string',
  description: 'The service request. Accepts the full id (SR-261204-001), just the last digits the technician says ("1", "007"), or part of the customer name ("Meena").',
};
const lat = { type: 'number', description: 'Optional current latitude of the technician. Omit to use the last known location.' };
const lng = { type: 'number', description: 'Optional current longitude of the technician. Omit to use the last known location.' };
const note = { type: 'string', description: 'Optional short note in the technician\'s own words.' };

const tools = [
  {
    name: 'list_my_requests',
    description: 'List today\'s service requests (jobs) assigned to the technician, in slot order, with priority, SLA, area and distance. Use for "what are my jobs today", "kitne kaam hain aaj".',
    http: { method: 'GET', path: '/api/technicians/{technicianId}/requests', query: ['status', 'includeClosed', 'lat', 'lng'] },
    fn: svc.listMyRequests,
    parameters: {
      type: 'object',
      properties: {
        technicianId,
        status: { type: 'string', description: 'Optional filter, one status or comma separated.' },
        includeClosed: { type: 'boolean', description: 'Also include completed and cancelled jobs. Default false.' },
        lat, lng,
      },
      required: ['technicianId'],
    },
  },
  {
    name: 'get_next_request',
    description: 'Pick the single best job to do next, ranked by priority, SLA urgency and distance from the technician. If a job is already in progress or on the way, returns that one. Use for "what next", "agla kaam kya hai".',
    http: { method: 'GET', path: '/api/technicians/{technicianId}/next-request', query: ['lat', 'lng'] },
    fn: svc.getNextRequest,
    parameters: { type: 'object', properties: { technicianId, lat, lng }, required: ['technicianId'] },
  },
  {
    name: 'get_request_details',
    description: 'Full details of one job: appliance, issue, customer, address, landmark, dispatcher notes, history, allowed next statuses.',
    http: { method: 'GET', path: '/api/requests/{requestId}', query: ['technicianId'] },
    fn: svc.getRequestDetails,
    parameters: { type: 'object', properties: { requestId, technicianId }, required: ['requestId'] },
  },
  {
    name: 'get_customer_location',
    description: 'Customer address, landmark, phone, distance and travel time from the technician, and a Google Maps navigation link. Use for "where is the customer", "rasta batao", "how far".',
    http: { method: 'GET', path: '/api/requests/{requestId}/location', query: ['technicianId', 'lat', 'lng'] },
    fn: svc.getCustomerLocation,
    parameters: { type: 'object', properties: { requestId, technicianId, lat, lng }, required: ['requestId'] },
  },
  {
    name: 'accept_request',
    description: 'Technician accepts an assigned job.',
    http: { method: 'POST', path: '/api/requests/{requestId}/accept', body: ['technicianId', 'note'] },
    fn: svc.acceptRequest,
    parameters: { type: 'object', properties: { requestId, technicianId, note }, required: ['requestId'] },
  },
  {
    name: 'mark_on_the_way',
    description: 'Mark that the technician has left for the customer. Accepts the job if needed and returns a message for the customer with the ETA.',
    http: { method: 'POST', path: '/api/requests/{requestId}/on-the-way', body: ['technicianId', 'note'] },
    fn: svc.markOnTheWay,
    parameters: { type: 'object', properties: { requestId, technicianId, note }, required: ['requestId'] },
  },
  {
    name: 'start_request',
    description: 'Start work on site. Only one job can be in progress at a time.',
    http: { method: 'POST', path: '/api/requests/{requestId}/start', body: ['technicianId', 'note'] },
    fn: svc.startRequest,
    parameters: { type: 'object', properties: { requestId, technicianId, note }, required: ['requestId'] },
  },
  {
    name: 'complete_request',
    description: 'Close a job with what was done. Use for "kaam ho gaya", "job done, replaced capacitor, collected 850".',
    http: { method: 'POST', path: '/api/requests/{requestId}/complete', body: ['technicianId', 'resolutionNotes', 'partsUsed', 'amountCollected', 'customerOtp'] },
    fn: svc.completeRequest,
    parameters: {
      type: 'object',
      properties: {
        requestId,
        technicianId,
        resolutionNotes: { type: 'string', description: 'What was found and fixed, in a sentence.' },
        partsUsed: { type: 'array', items: { type: 'string' }, description: 'Optional parts replaced, for example ["capacitor 45uF", "gas top-up"].' },
        amountCollected: { type: 'number', description: 'Optional amount collected from the customer in rupees.' },
        customerOtp: { type: 'string', description: 'Optional 4-digit happy code from the customer.' },
      },
      required: ['requestId', 'resolutionNotes'],
    },
  },
  {
    name: 'update_request_status',
    description: 'Set any other status, for example put a job on hold (needs a reason in note) or resume it. Statuses: assigned, accepted, en_route, in_progress, on_hold, completed, cancelled.',
    http: { method: 'POST', path: '/api/requests/{requestId}/status', body: ['technicianId', 'status', 'note'] },
    fn: svc.updateRequestStatus,
    parameters: {
      type: 'object',
      properties: {
        requestId,
        technicianId,
        status: { type: 'string', enum: svc.STATUSES, description: 'New status.' },
        note: { type: 'string', description: 'Reason or remark. Required for on_hold, for example "customer not home" or "waiting for part".' },
      },
      required: ['requestId', 'status'],
    },
  },
  {
    name: 'add_request_note',
    description: 'Save a voice note against a job without changing its status.',
    http: { method: 'POST', path: '/api/requests/{requestId}/notes', body: ['technicianId', 'note'] },
    fn: svc.addRequestNote,
    parameters: {
      type: 'object',
      properties: { requestId, technicianId, note: { type: 'string', description: 'The note text.' } },
      required: ['requestId', 'note'],
    },
  },
  {
    name: 'get_day_summary',
    description: 'Summary of the technician\'s day: jobs done, open, past SLA, amount collected. Use for "how is my day", "aaj ka hisaab".',
    http: { method: 'GET', path: '/api/technicians/{technicianId}/summary' },
    fn: svc.getDaySummary,
    parameters: { type: 'object', properties: { technicianId }, required: ['technicianId'] },
  },
  {
    name: 'update_my_location',
    description: 'Update the technician\'s current GPS location, used for distance and next-job ranking.',
    http: { method: 'PUT', path: '/api/technicians/{technicianId}/location', body: ['lat', 'lng', 'label'] },
    fn: svc.updateTechnicianLocation,
    parameters: {
      type: 'object',
      properties: { technicianId, lat: { type: 'number', description: 'Latitude.' }, lng: { type: 'number', description: 'Longitude.' }, label: { type: 'string', description: 'Optional place name.' } },
      required: ['technicianId', 'lat', 'lng'],
    },
  },
];

// Remove undefined keys so the JSON is clean.
function clean(obj) {
  return JSON.parse(JSON.stringify(obj));
}

// Shape accepted by the Gemini API `tools` field: [{ functionDeclarations: [...] }]
function geminiTools() {
  return clean({
    tools: [{ functionDeclarations: tools.map(({ name, description, parameters }) => ({ name, description, parameters })) }],
    endpoints: Object.fromEntries(tools.map((t) => [t.name, t.http])),
  });
}

function callTool(name, args = {}) {
  const tool = tools.find((t) => t.name === name);
  if (!tool) throw new svc.ApiError(404, 'UNKNOWN_TOOL', `No tool named ${name}. Available: ${tools.map((t) => t.name).join(', ')}`);
  return tool.fn(args || {});
}

module.exports = { tools, geminiTools, callTool };

if (require.main === module) {
  const out = require('path').join(__dirname, '..', 'gemini-tools.json');
  require('fs').writeFileSync(out, JSON.stringify(geminiTools(), null, 2) + '\n');
  console.log(`Wrote ${out}`);
}
