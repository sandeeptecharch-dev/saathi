// End-to-end smoke test: starts the server on a free port and exercises every endpoint.
// Run with: npm test
const assert = require('assert');
const app = require('../src/server');

const server = app.listen(0, async () => {
  const base = `http://localhost:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  let passed = 0;
  const check = (name, cond) => { assert.ok(cond, name); passed += 1; console.log(`  ok  ${name}`); };

  try {
    await call('POST', '/api/reset');
    let r = await call('GET', '/api/health');
    check('health', r.status === 200 && r.body.ok);

    r = await call('GET', '/api/technicians');
    check('list technicians', r.body.technicians.length === 3);

    r = await call('GET', '/api/technicians/T001/requests');
    check('list today\'s requests', r.body.count === 6 && r.body.requests[0].distanceKm > 0);

    r = await call('GET', '/api/technicians/T001/next-request');
    check('next request is the critical one', r.body.request.priority === 'critical' && r.body.navigationUrl.startsWith('https://www.google.com/maps/dir/'));
    const firstId = r.body.request.id;

    r = await call('GET', '/api/requests/meena');
    check('details by customer name', r.body.request.id === firstId && r.body.request.allowedNextStatuses.includes('accepted'));

    r = await call('GET', '/api/requests/1/location?lat=19.07&lng=72.88');
    check('customer location from given point', r.body.distanceKm > 4 && r.body.origin.label === 'Given location');

    r = await call('POST', '/api/requests/1/accept');
    check('accept', r.body.request.status === 'accepted');

    r = await call('POST', '/api/requests/1/on-the-way');
    check('on the way', r.body.request.status === 'en_route' && r.body.customerNotification.includes('Meena'));

    r = await call('GET', '/api/technicians/T001/next-request');
    check('next returns active job', r.body.isActiveJob === true && r.body.request.id === firstId);

    r = await call('POST', '/api/requests/1/start');
    check('start', r.body.request.status === 'in_progress');

    r = await call('POST', '/api/requests/2/start');
    check('second start blocked', r.status === 409 && r.body.error.code === 'ANOTHER_JOB_IN_PROGRESS');

    r = await call('GET', '/api/requests/2');
    check('blocked job left unchanged', r.body.request.status === 'assigned');

    r = await call('POST', '/api/requests/1/notes', { note: 'MCB rating too low, advised 20A' });
    check('add note', r.body.totalNotes === 1);

    r = await call('POST', '/api/requests/1/complete', {});
    check('complete needs notes', r.status === 400);

    r = await call('POST', '/api/requests/1/complete', { resolutionNotes: 'Replaced capacitor', partsUsed: ['capacitor 45uF'], amountCollected: 850, customerOtp: '4821' });
    check('complete', r.body.request.status === 'completed' && r.body.completion.amountCollected === 850);

    r = await call('POST', '/api/requests/1/start');
    check('cannot restart completed job', r.status === 409 && r.body.error.code === 'INVALID_TRANSITION');

    r = await call('POST', '/api/requests/3/status', { status: 'on_hold' });
    check('hold needs reason', r.status === 400);

    r = await call('POST', '/api/requests/3/status', { status: 'on_hold', note: 'Customer not at home' });
    check('put on hold', r.body.request.status === 'on_hold');

    r = await call('PUT', '/api/technicians/T001/location', { lat: 19.1009, lng: 72.8494, label: 'Vile Parle' });
    check('update location', r.body.currentLocation.label === 'Vile Parle');

    r = await call('GET', '/api/technicians/T001/next-request');
    check('next re-ranked by new location', r.body.request.customerName === 'Priya Nair');

    r = await call('GET', '/api/technicians/T001/summary');
    check('day summary', r.body.byStatus.completed === 1 && r.body.byStatus.on_hold === 1 && r.body.amountCollected === 850);

    r = await call('GET', '/api/tools');
    check('tool declarations', r.body.tools[0].functionDeclarations.length === 12);

    r = await call('POST', '/api/tools/call', { name: 'complete_request', args: { requestId: 'priya', resolutionNotes: 'Cleared drain pump' } });
    check('tool call complete via name', r.body.response.request.status === 'completed');

    r = await call('POST', '/api/tools/call', { name: 'list_my_requests', args: { technicianId: 'T002' } });
    check('tool call list for Pune tech', r.body.response.count === 4);

    r = await call('POST', '/api/tools/call', { name: 'fly_drone', args: {} });
    check('unknown tool rejected', r.status === 404);

    r = await call('GET', '/api/requests/SR-000000-999');
    check('unknown request 404', r.status === 404);

    console.log(`\n${passed} checks passed`);
    server.close();
  } catch (e) {
    console.error('FAILED:', e.message);
    server.close();
    process.exit(1);
  }
});
