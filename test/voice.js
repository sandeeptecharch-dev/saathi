process.env.VOICE_RATE_LIMIT = '100000';
// Tests the mic/voice endpoints in both modes:
//  1. Built-in mode (no Gemini key): typed/recognised text -> keyword parser -> tools, with confirmation.
//  2. Gemini mode against a mock Gemini server that behaves like generateContent with function calling.
// Run with: npm run test:voice
const assert = require('assert');
const express = require('express');

let passed = 0;
const check = (name, cond, info) => { assert.ok(cond, `${name} ${info ? JSON.stringify(info).slice(0, 400) : ''}`); passed += 1; console.log(`  ok  ${name}`); };

// ---- mock Gemini ----
const seen = [];
// plan[model] = list of HTTP statuses to return before behaving normally ('*' applies to every model).
let plan = {};
const mock = express();
mock.use(express.json({ limit: '20mb' }));
mock.post('/v1beta/models/:model\\:generateContent', (req, res) => {
  seen.push({ model: req.params.model, key: req.get('x-goog-api-key'), body: req.body });
  const queue = plan[req.params.model] || plan['*'];
  if (queue && queue.length) {
    const code = queue.shift();
    const msg = code === 400 ? 'API key not valid. Please pass a valid API key.' : code === 404 ? 'models/x is not found' : 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.';
    return res.status(code).json({ error: { code, message: msg } });
  }
  const contents = req.body.contents;
  const last = contents[contents.length - 1];
  const fr = last.parts.find((p) => p.functionResponse);
  const textOf = (c) => c.parts.map((p) => p.text || (p.inlineData ? '[audio]' : '')).join(' ').toLowerCase();
  const reply = (parts) => res.json({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] });
  const call = (name, args) => reply([{ functionCall: { id: `call_${seen.length}`, name, args }, thoughtSignature: 'sig-abc' }]);

  if (fr) {
    const r = fr.functionResponse.response;
    if (r.status === 'needs_confirmation') return reply([{ text: `${r.question} हाँ या ना?` }]);
    return reply([{ text: `Done: ${r.speech}` }]);
  }
  const t = textOf(last);
  if (t.includes('[audio]')) return call('get_next_request', { technicianId: 'T001' });
  if (t.includes('agla')) return call('get_next_request', { technicianId: 'T001' });
  if (t.includes('job 1 complete')) return call('complete_request', { technicianId: 'T001', requestId: '1', resolutionNotes: 'Capacitor replaced', amountCollected: 850, customerOtp: '4821' });
  if (t.includes('haan')) {
    // Gemini repeats the function the technician just agreed to.
    return call('complete_request', { technicianId: 'T001', requestId: '1', resolutionNotes: 'Capacitor replaced', amountCollected: 850, customerOtp: '4821' });
  }
  if (t.includes('map kholo')) return call('start_navigation', { technicianId: 'T001' });
  if (t.includes('call karo')) return call('call_customer', { technicianId: 'T001' });
  if (t.includes('signature lo')) return call('open_proof_capture', { technicianId: 'T001', mode: 'signature' });
  if (t.includes('visit abort')) return call('abort_visit', { technicianId: 'T001', reason: 'customer_not_available', details: 'Ghar pe koi nahi' });
  if (t.includes('start job 2')) return call('start_request', { technicianId: 'T999', requestId: '2' });
  if (t.includes('quota')) return res.status(429).json({ error: { message: 'Resource exhausted' } });
  return reply([{ text: 'Kripya dobara boliye.' }]);
});

const mockServer = mock.listen(0, async () => {
  process.env.GEMINI_BASE_URL = `http://localhost:${mockServer.address().port}`;
  delete process.env.GEMINI_API_KEY;
  const app = require('../src/server');
  const server = app.listen(0, async () => {
    const base = `http://localhost:${server.address().port}`;
    const call = async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json() };
    };
    try {
      await call('POST', '/api/reset');
      console.log('Built-in mode');
      let r = await call('GET', '/api/voice/status');
      check('status says local', r.body.mode === 'local');

      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam kya hai' });
      const sid = r.body.sessionId;
      check('"agla kaam" -> get_next_request', r.body.actions[0].name === 'get_next_request' && r.body.reply.includes('Meena'), r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'customer kahan hai' });
      check('"kahan hai" -> get_customer_location', r.body.actions[0].name === 'get_customer_location' && r.body.actions[0].response.navigationUrl, r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'job 1 shuru karo' });
      check('"job 1 shuru" asks to confirm, nothing changed yet', r.body.pending && r.body.pending.name === 'start_request' && r.body.actions.length === 0, r.body);
      r = await call('GET', '/api/requests/1');
      check('job 1 still assigned before yes', r.body.request.status === 'assigned');

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'haan' });
      check('"haan" runs it', r.body.actions[0].name === 'start_request' && r.body.actions[0].ok && r.body.refresh, r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'kaam ho gaya, capacitor badla, 850 rupaye liye, OTP 4821 hai' });
      check('"kaam ho gaya" -> complete current job with amount', r.body.pending.name === 'complete_request' && r.body.pending.args.amountCollected === 850 && r.body.pending.args.customerOtp === '4821' && r.body.pending.args.requestId.endsWith('001'), r.body);
      r = await call('POST', '/api/voice/confirm', { sessionId: sid, confirmed: true });
      check('Yes button completes it', r.body.actions[0].ok && r.body.actions[0].response.request.status === 'completed', r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'Priya ka kaam hold karo, customer ghar pe nahi' });
      check('hold for named customer asks first', r.body.pending.name === 'hold_visit', r.body);
      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'nahi' });
      check('"nahi" cancels', r.body.reply.includes('cancel') && !r.body.pending);
      r = await call('GET', '/api/requests/priya');
      check('Priya job unchanged', r.body.request.status === 'assigned');

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'aaj ka hisaab' });
      check('"aaj ka hisaab" -> summary', r.body.actions[0].name === 'get_day_summary' && r.body.reply.includes('850'), r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'note likho customer wants AMC quote' });
      check('note saved without confirmation', r.body.actions[0].name === 'add_request_note' && r.body.actions[0].ok, r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'अगला काम बताओ' });
      check('Devanagari "अगला काम" -> next job', r.body.actions[0].name === 'get_next_request', r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: sid, technicianId: 'T001', text: 'blah blah' });
      check('unknown phrase gives help', r.body.actions.length === 0 && r.body.reply.includes('Try'));

      console.log('Built-in mode: visit features');
      await call('POST', '/api/reset');
      const say = async (text) => (await call('POST', '/api/voice/turn', { sessionId: fsid, technicianId: 'T001', text })).body;
      let fsid = (await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam' })).body.sessionId;
      let b = await say('job 1 shuru karo'); b = await say('haan');
      b = await say('customer details batao');
      check('1. "customer details" -> current visit opens on screen', b.actions[0].name === 'get_current_visit' && b.ui[0].type === 'open_job' && b.reply.includes('Meena') && b.reply.includes('Gundavali'), b);
      b = await say('address kya hai');
      check('1. "address" -> current visit', b.actions[0].name === 'get_current_visit', b);
      b = await say('map kholo');
      check('2. "map kholo" -> navigation opens Google Maps', b.actions[0].name === 'start_navigation' && b.ui[0].type === 'navigate', b);
      b = await say('customer kahan hai');
      check('2. "kahan hai" -> in-app map', b.ui[0].type === 'show_map', b);
      b = await say('customer ko call karo');
      check('5. "call karo" -> dialer', b.actions[0].name === 'call_customer' && b.ui[0].type === 'dial' && b.ui[0].tel.startsWith('tel:'), b);
      b = await say('kaam ho gaya, gas bhari');
      b = await say('haan');
      check('6. complete without proof -> asks for proof, opens proof screen', b.actions[0].ok === false && b.ui[0].type === 'open_proof', b);
      b = await say('signature lo');
      check('6. "signature lo" -> signature pad', b.ui[0].type === 'open_proof' && b.ui[0].mode === 'signature', b);
      b = await say('OTP 1 2 3 4');
      check('6. wrong spoken code is rejected', b.actions[0].name === 'verify_customer_otp' && !b.actions[0].ok && b.reply.includes('does not match'), b);
      b = await say('otp char aath do ek');
      check('6. code in words "char aath do ek" verified', b.actions[0].ok && b.actions[0].response.verified, b);
      b = await say('kaam ho gaya, gas bhari, 1200 liye'); b = await say('haan');
      check('4/6. then complete works', b.actions[0].ok && b.actions[0].response.request.status === 'completed', b);
      b = await say('job 2 hold karo, part chahiye');
      check('4. hold asks first with reason', b.pending.name === 'hold_visit', b);
      b = await say('haan');
      check('4. hold done', b.actions[0].response.request.status === 'on_hold', b);
      b = await say('Fatima ka visit abort karo, customer ghar pe nahi hai');
      check('3. abort with reason understood', b.pending.name === 'abort_visit' && b.pending.args.reason === 'customer_not_available' && b.pending.args.requestId.endsWith('003'), b);
      b = await say('job 4 shuru karo');
      check('a new command does not confirm the pending abort', b.pending && b.pending.name === 'start_request' && !b.actions.length, b);
      b = await say('Fatima ka visit abort karo, customer ghar pe nahi hai');
      b = await say('haan');
      check('3. abort done', b.actions[0].response.request.status === 'aborted', b);
      b = await say('baaki kaam kitne hain');
      check('7. "baaki" -> pending visits list', b.actions[0].name === 'get_pending_visits' && b.ui[0].type === 'show_list' && b.actions[0].response.onHold === 1, b);
      b = await say('job 2 phir se shuru karo'); b = await say('haan');
      check('resume from hold', b.actions[0].response.request.status === 'accepted', b);
      b = await say('abhi wala kaam');
      check('7. current visit = resumed job 2', b.actions[0].response.request.id.endsWith('002'), b);
      b = await say('agla kaam');
      check('7. next visit', b.actions[0].name === 'get_next_request', b);

      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', audio: { mimeType: 'audio/wav', data: 'AAAA' } });
      check('audio without key explains', r.status === 400 && r.body.error.code === 'NO_GEMINI_KEY');

      console.log('Gemini mode (mock)');
      await call('POST', '/api/reset');
      process.env.GEMINI_API_KEY = 'test-key-123';
      r = await call('GET', '/api/voice/status');
      check('status says gemini', r.body.mode === 'gemini' && r.body.model);

      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?', lang: 'hi-IN' });
      const gsid = r.body.sessionId;
      check('Gemini function call executed and answered', r.body.mode === 'gemini' && r.body.actions[0].name === 'get_next_request' && r.body.reply.startsWith('Done: Next job'), r.body);
      const first = seen[0];
      check('key sent in header, not URL', first.key === 'test-key-123');
      check('system prompt has technician + jobs', first.body.systemInstruction.parts[0].text.includes('Ravi Patil') && first.body.systemInstruction.parts[0].text.includes('Meena'));
      check('21 function declarations sent', first.body.tools[0].functionDeclarations.length === 21);
      const second = seen[1].body.contents;
      const frPart = second[second.length - 1].parts[0].functionResponse;
      check('functionResponse carries id and name', frPart.id === 'call_1' && frPart.name === 'get_next_request');
      check('model turn returned unchanged (thought signature kept)', second[second.length - 2].parts[0].thoughtSignature === 'sig-abc');

      r = await call('POST', '/api/voice/turn', { sessionId: gsid, technicianId: 'T001', text: 'job 1 complete kar do' });
      check('Gemini mutating call held for confirmation', r.body.pending && r.body.pending.name === 'complete_request' && r.body.actions.length === 0 && r.body.reply.includes('Complete job 1 for Meena'), r.body);
      r = await call('GET', '/api/requests/1');
      check('job not completed before yes', r.body.request.status === 'assigned');

      r = await call('POST', '/api/voice/turn', { sessionId: gsid, technicianId: 'T001', text: 'haan' });
      check('spoken yes -> Gemini repeats call -> executed', r.body.actions[0] && r.body.actions[0].ok && r.body.actions[0].response.request.status === 'completed', r.body);

      r = await call('POST', '/api/voice/turn', { sessionId: gsid, technicianId: 'T001', text: 'start job 2' });
      check('start job 2 pending', r.body.pending && r.body.pending.name === 'start_request');
      r = await call('POST', '/api/voice/confirm', { sessionId: gsid, confirmed: true });
      check('Yes button executes, technician forced to session (T999 ignored)', r.body.actions[0].ok && r.body.actions[0].args.technicianId === 'T999' && r.body.actions[0].response.request.status === 'in_progress', r.body);

      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', audio: { mimeType: 'audio/wav', data: 'UklGRiQAAABXQVZF' } });
      const lastReq = seen[seen.length - 2].body.contents;
      check('audio forwarded as inlineData', lastReq[lastReq.length - 1].parts.some((p) => p.inlineData && p.inlineData.mimeType === 'audio/wav'));

      console.log('Gemini mode: app actions');
      await call('POST', '/api/reset');
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'map kholo' });
      const g2 = r.body.sessionId;
      check('Gemini start_navigation -> app opens maps', r.body.ui[0].type === 'navigate', r.body);
      r = await call('POST', '/api/voice/turn', { sessionId: g2, technicianId: 'T001', text: 'call karo' });
      check('Gemini call_customer -> dialer', r.body.ui[0].type === 'dial', r.body);
      r = await call('POST', '/api/voice/turn', { sessionId: g2, technicianId: 'T001', text: 'signature lo' });
      check('Gemini open_proof_capture -> signature pad', r.body.ui[0].mode === 'signature', r.body);
      r = await call('POST', '/api/voice/turn', { sessionId: g2, technicianId: 'T001', text: 'visit abort karo' });
      check('Gemini abort_visit waits for yes', r.body.pending && r.body.pending.name === 'abort_visit' && r.body.pending.args.requestId, r.body);
      r = await call('POST', '/api/voice/confirm', { sessionId: g2, confirmed: true });
      check('Yes -> visit aborted', r.body.actions[0].response.request.status === 'aborted' && r.body.ui[0].type === 'open_job', r.body);

      console.log('Gemini busy / errors');
      const voice = require('../src/voice');
      const [primary, backup, last] = voice.MODELS;
      const fresh = () => { voice.resetResilience(); plan = {}; };
      const always = (code) => Array(50).fill(code);

      fresh(); plan[primary] = [503];
      let n = seen.length;
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?' });
      check('one 503 is retried on the same model', r.status === 200 && r.body.mode === 'gemini' && r.body.model === primary && seen.slice(n).filter((x) => x.model === primary).length >= 2, r.body);

      fresh(); plan[primary] = always(503);
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?' });
      check('busy primary model -> backup model answers', r.status === 200 && r.body.mode === 'gemini' && r.body.model === backup && r.body.actions[0].name === 'get_next_request', r.body);
      r = await call('GET', '/api/voice/status');
      check('status shows the model that works now', r.body.model === backup && !r.body.busy);

      fresh(); plan[primary] = always(404);
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?' });
      check('unknown model (404) -> backup model, no retry wait', r.body.model === backup, r.body);

      fresh(); plan['*'] = always(503);
      const t0 = Date.now();
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam kya hai' });
      check('all models busy + text -> built-in commands still answer', r.status === 200 && r.body.degraded && r.body.mode === 'local' && r.body.actions[0].name === 'get_next_request' && r.body.reply.startsWith('Gemini is busy'), r.body);
      check(`gives up quickly (${Date.now() - t0} ms)`, Date.now() - t0 < 10000);
      r = await call('GET', '/api/voice/status');
      check('status reports busy', r.body.busy && r.body.busySeconds > 0);

      n = seen.length;
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', audio: { mimeType: 'audio/wav', data: 'UklGRiQAAABXQVZF' }, lang: 'hi-IN' });
      check('audio while busy -> friendly Hindi message, no error', r.status === 200 && r.body.degraded && r.body.reply.includes('busy') && r.body.retryGeminiInSeconds > 0, r.body);
      check('busy window skips Gemini (no wasted calls)', seen.length === n);

      fresh();
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?' });
      check('after the busy window Gemini is used again', r.body.mode === 'gemini' && !r.body.degraded, r.body);

      fresh(); plan[primary] = [400];
      n = seen.length;
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'aaj ka hisaab' });
      check('bad API key -> no retries, built-in answer, clear reason', r.body.degraded && r.body.actions[0].name === 'get_day_summary' && r.body.degradedReason.includes('API key') && seen.length - n === 1, r.body);

      // A conversation that started on one model can continue on another.
      fresh();
      r = await call('POST', '/api/voice/turn', { technicianId: 'T001', text: 'agla kaam?' });
      const csid = r.body.sessionId;
      plan[primary] = always(503);
      r = await call('POST', '/api/voice/turn', { sessionId: csid, technicianId: 'T001', text: 'agla kaam?' });
      const sent = seen[seen.length - 2].body.contents.filter((c) => c.role === 'model').flatMap((c) => c.parts).filter((p) => p.thoughtSignature);
      check('switching model mid-conversation replaces old thought signatures', r.body.model === backup && sent.length > 0 && seen[seen.length - 2].model === backup && sent.every((p) => p.thoughtSignature === 'skip_thought_signature_validator'), sent);
      fresh();

      console.log(`\n${passed} voice checks passed`);
      server.close(); mockServer.close();
    } catch (e) {
      console.error('FAILED:', e.message);
      server.close(); mockServer.close();
      process.exit(1);
    }
  });
});
