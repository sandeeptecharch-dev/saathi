const path = require('path');
const express = require('express');
const svc = require('./service');
const { geminiTools, callTool } = require('./tools');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

// Wrap a service function: merge path params, query and body into one args object.
const handle = (fn) => (req, res) => {
  try {
    const args = { ...req.query, ...(req.body || {}), ...req.params };
    res.json(fn(args));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: { code: err.code || 'INTERNAL', message: err.message }, speech: err.message });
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

// Service requests
app.get('/api/requests/:requestId', handle(svc.getRequestDetails));
app.get('/api/requests/:requestId/location', handle(svc.getCustomerLocation));
app.post('/api/requests/:requestId/accept', handle(svc.acceptRequest));
app.post('/api/requests/:requestId/on-the-way', handle(svc.markOnTheWay));
app.post('/api/requests/:requestId/start', handle(svc.startRequest));
app.post('/api/requests/:requestId/complete', handle(svc.completeRequest));
app.post('/api/requests/:requestId/status', handle(svc.updateRequestStatus));
app.post('/api/requests/:requestId/notes', handle(svc.addRequestNote));

// Gemini-ready tool layer
app.get('/api/tools', (req, res) => res.json(geminiTools()));
app.post('/api/tools/call', handle(({ name, args }) => ({ name, response: callTool(name, args) })));

// Demo helpers
app.post('/api/reset', handle(svc.reset));

app.use('/api', (req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.originalUrl}` } }));

const PORT = Number(process.env.PORT) || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Saathi demo running at http://localhost:${PORT}`);
    console.log(`Demo clock: ${svc.now().toISOString()} (set DEMO_CLOCK=live for real time)`);
  });
}

module.exports = app;
