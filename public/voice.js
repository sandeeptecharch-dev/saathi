// Mic button for Saathi.
// Gemini mode: records a short WAV clip and sends it to /api/voice/turn (the server holds the key).
// Built-in mode: the browser's speech recognition turns speech into text, sent to the same endpoint.
(function () {
  const { state, api, refresh, openJob, toast, esc, setFilter, closeSheet } = window.saathi;
  const $ = (s) => document.querySelector(s);
  const MAX_SECONDS = 20;

  const v = {
    mode: 'local',
    sessionId: null,
    lang: 'hi-IN',
    listening: false,
    busy: false,
    recorder: null,
    recognition: null,
  };
  try {
    v.lang = localStorage.getItem('saathi.lang') || 'hi-IN';
    v.sessionId = sessionStorage.getItem('saathi.voiceSession');
  } catch { /* storage unavailable */ }
  $('#voiceLang').value = v.lang;

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  // Inside a claude.ai artifact the browser mic is blocked; its dictation capability stands in.
  let dictation = null;
  if (window.claude && typeof window.claude.use === 'function') {
    window.claude.use('dictation').then((d) => { dictation = d; }).catch(() => {});
  }

  // ---------- UI helpers ----------
  function setState(text) { $('#voiceState').textContent = text; }
  function openPanel() { $('#voicePanel').hidden = false; }
  function addMsg(kind, text, ran) {
    const el = document.createElement('div');
    el.className = `msg ${kind}`;
    el.innerHTML = esc(text) + (ran ? `<span class="ran">${esc(ran)}</span>` : '');
    const log = $('#voiceLog');
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }
  function showConfirm(pending) {
    $('#voiceConfirm').hidden = !pending;
    if (pending) $('#voiceQuestion').textContent = pending.question;
  }
  function setMic(mode) {
    const m = $('#mic');
    m.classList.toggle('listening', mode === 'listening');
    m.classList.toggle('busy', mode === 'busy');
    m.setAttribute('aria-label', mode === 'listening' ? 'Stop and send' : 'Talk to Saathi');
  }

  function speak(text) {
    if (!text || !('speechSynthesis' in window)) return;
    const box = $('#speak');
    if (box && !box.checked) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const devanagari = /[ऀ-ॿ]/.test(text);
    u.lang = devanagari ? (v.lang === 'en-IN' ? 'hi-IN' : v.lang) : 'en-IN';
    const voice = speechSynthesis.getVoices().find((x) => x.lang.replace('_', '-') === u.lang);
    if (voice) u.voice = voice;
    u.rate = 1.02;
    speechSynthesis.speak(u);
  }

  // ---------- Talking to the server ----------
  async function send(payload, heardLabel) {
    v.busy = true;
    setMic('busy');
    setState('Thinking…');
    if (heardLabel) addMsg('me', heardLabel);
    try {
      const res = await api('POST', '/api/voice/turn', {
        sessionId: v.sessionId,
        technicianId: state.tech,
        lang: v.lang,
        ...payload,
      });
      v.sessionId = res.sessionId;
      try { sessionStorage.setItem('saathi.voiceSession', v.sessionId); } catch { /* ignore */ }
      handleResult(res);
    } catch (e) {
      addMsg('err', e.message);
      speak(e.message);
      setState('Something went wrong. Tap to try again.');
    } finally {
      v.busy = false;
      setMic('idle');
    }
  }

  // Gemini busy: use the browser's speech recognition for a while, then go back to Gemini.
  function enterFallback(res) {
    if (v.geminiAvailable === false || !res.degraded) return;
    const badge = $('#voiceMode');
    if (!SpeechRec) { badge.textContent = 'Gemini busy · retrying'; return; }
    v.mode = 'local';
    badge.textContent = 'Gemini busy · simple commands';
    badge.classList.remove('gemini');
    clearTimeout(v.fallbackTimer);
    if (res.retryGeminiInSeconds) {
      v.fallbackTimer = setTimeout(loadStatus, res.retryGeminiInSeconds * 1000 + 500);
    }
  }

  async function handleResult(res) {
    if (res.degraded) enterFallback(res);
    else if (res.model) $('#voiceMode').textContent = `Gemini · ${res.model}`;
    const ran = (res.actions || []).map((a) => `${a.ok ? '✓' : '✗'} ${a.name}(${Object.entries(a.args || {}).filter(([k]) => k !== 'technicianId').map(([k, val]) => `${k}: ${JSON.stringify(val)}`).join(', ')})`).join('\n');
    addMsg('bot', res.reply, ran);
    showConfirm(res.pending);
    setState(res.pending ? 'Say yes or no, or tap a button' : res.reply);
    speak(res.reply);
    if (res.refresh) await refresh();
    await runUi(res);
  }

  // Gemini (or the built-in commands) drive the app: each function result can carry a
  // `ui` instruction, and the app carries it out as if the technician had tapped it.
  async function runUi(res) {
    const uis = (res.actions || []).map((a) => a.response && a.response.ui).filter(Boolean);
    const touched = (res.actions || []).find((a) => a.ok && a.response && a.response.request && a.response.request.id);
    let sheetShown = false;
    for (const ui of uis) {
      if (ui.type === 'open_job') { await openJob(ui.requestId); sheetShown = true; }
      else if (ui.type === 'show_map') { await openJob(ui.requestId, { focus: 'map' }); sheetShown = true; }
      else if (ui.type === 'open_proof') { await openJob(ui.requestId, { focus: 'proof', mode: ui.mode }); sheetShown = true; }
      else if (ui.type === 'navigate') {
        addLink(ui.url, '🧭 Open Google Maps navigation');
        let w = null;
        if (!window.SAATHI_PROTOTYPE) { try { w = window.open(ui.url, '_blank', 'noopener'); } catch { /* blocked */ } }
        if (!w) setState('Tap "Open Google Maps navigation" to start');
      } else if (ui.type === 'dial') {
        addLink(ui.tel, `📞 Call ${ui.name || 'customer'} (${ui.tel.replace('tel:', '')})`, true);
        if (!window.SAATHI_PROTOTYPE) { try { window.location.href = ui.tel; } catch { /* the link stays */ } }
      } else if (ui.type === 'show_list') {
        sheetShown = true;
        closeSheet();
        await setFilter(ui.filter || 'pending');
        document.querySelector('#jobs').scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (ui.type === 'show_next') {
        sheetShown = true;
        closeSheet();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
    if (!sheetShown && touched && !$('#sheet').hidden) await openJob(touched.response.request.id);
    // sheetShown also covers the list views: either way, the screen changed.
    // Let the technician see the screen Saathi opened, unless a yes/no is waiting.
    if (sheetShown && !res.pending) $('#voicePanel').hidden = true;
  }

  function addLink(url, label, sameTab) {
    const a = document.createElement('a');
    a.href = url;
    if (!sameTab) { a.target = '_blank'; a.rel = 'noopener'; }
    a.className = 'btn ghost';
    a.style.margin = '4px 0';
    a.textContent = label;
    $('#voiceLog').appendChild(a);
    $('#voiceLog').scrollTop = $('#voiceLog').scrollHeight;
  }

  async function confirmPending(yes) {
    showConfirm(null);
    addMsg('me', yes ? 'Yes' : 'No');
    try {
      const res = await api('POST', '/api/voice/confirm', { sessionId: v.sessionId, confirmed: yes });
      handleResult(res);
    } catch (e) { addMsg('err', e.message); }
  }

  // ---------- Gemini mode: record WAV ----------
  async function startRecording() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('The microphone needs https. On a phone, start the server with "npm run start:https" and open the https address.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const source = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    proc.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(proc);
    proc.connect(ctx.destination);
    const timer = setTimeout(() => stopAndSend(), MAX_SECONDS * 1000);
    v.recorder = { stream, ctx, source, proc, chunks, timer, startedAt: Date.now() };
  }

  async function stopRecording() {
    const r = v.recorder;
    v.recorder = null;
    clearTimeout(r.timer);
    r.proc.disconnect();
    r.source.disconnect();
    r.stream.getTracks().forEach((t) => t.stop());
    const rate = r.ctx.sampleRate;
    await r.ctx.close();
    const length = r.chunks.reduce((n, c) => n + c.length, 0);
    const samples = new Float32Array(length);
    let off = 0;
    r.chunks.forEach((c) => { samples.set(c, off); off += c.length; });
    return { samples, rate, seconds: (Date.now() - r.startedAt) / 1000 };
  }

  // 16 kHz mono 16-bit WAV keeps clips small (about 32 KB per second).
  function toWavBase64(samples, rate) {
    const target = 16000;
    const ratio = rate / target;
    const n = Math.floor(samples.length / ratio);
    const pcm = new Int16Array(n);
    for (let i = 0; i < n; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = start; j < end; j += 1) sum += samples[j];
      const s = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const view = new DataView(buf);
    const str = (o, t) => { for (let i = 0; i < t.length; i += 1) view.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); view.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
    str(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, target, true); view.setUint32(28, target * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    str(36, 'data'); view.setUint32(40, pcm.length * 2, true);
    new Int16Array(buf, 44).set(pcm);
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  async function stopAndSend() {
    if (!v.recorder) return;
    v.listening = false;
    const { samples, rate, seconds } = await stopRecording();
    if (seconds < 0.5 || samples.length < rate * 0.4) {
      setMic('idle');
      setState('That was too short. Tap, speak, then tap again.');
      return;
    }
    send({ audio: { mimeType: 'audio/wav', data: toWavBase64(samples, rate) } }, `🎤 Voice message (${seconds.toFixed(1)}s)`);
  }

  // ---------- Built-in mode: browser speech recognition ----------
  function startRecognition() {
    const rec = new SpeechRec();
    rec.lang = v.lang;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      setState(`“${finalText || interim}”`);
    };
    rec.onerror = (e) => {
      v.listening = false;
      setMic('idle');
      const msg = e.error === 'not-allowed' ? 'Microphone permission was blocked. Allow it in the browser settings.'
        : e.error === 'no-speech' ? 'I did not hear anything. Tap and try again.'
          : `Speech recognition error: ${e.error}`;
      setState(msg);
      if (e.error !== 'no-speech' && e.error !== 'aborted') addMsg('err', msg);
    };
    rec.onend = () => {
      const wasListening = v.listening;
      v.listening = false;
      v.recognition = null;
      setMic('idle');
      if (finalText.trim()) send({ text: finalText.trim() }, finalText.trim());
      else if (wasListening) setState('I did not hear anything. Tap and try again.');
    };
    rec.start();
    v.recognition = rec;
  }

  function startDictation() {
    let finalText = '';
    const offs = [];
    const done = () => { offs.forEach((f) => { try { f(); } catch { /* ignore */ } }); };
    offs.push(dictation.onPartial(({ text }) => setState(`“${finalText}${text}”`)));
    offs.push(dictation.onFinal(({ text }) => { finalText += `${text} `; setState(`“${finalText}”`); }));
    offs.push(dictation.onState(({ state: st }) => {
      if (st !== 'idle') return;
      done();
      v.listening = false;
      v.stopDictation = null;
      setMic('idle');
      if (finalText.trim()) send({ text: finalText.trim() }, finalText.trim());
      else setState('I did not hear anything. Tap and try again, or tap a phrase below.');
    }));
    dictation.start().catch((e) => {
      done();
      v.listening = false;
      setMic('idle');
      setState(e && e.code === 'not_granted' ? 'Microphone not allowed. Tap a phrase below or type.' : 'Voice is not available here. Tap a phrase below or type.');
    });
    v.stopDictation = () => dictation.stop().catch(() => {});
  }

  // ---------- Mic button ----------
  async function onMic() {
    if (v.busy) return;
    openPanel();
    if ('speechSynthesis' in window) speechSynthesis.cancel();

    if (v.listening) {
      if (v.mode === 'gemini') stopAndSend();
      else if (v.stopDictation) { setState('Processing…'); v.stopDictation(); }
      else if (v.recognition) { v.listening = false; v.recognition.stop(); setState('Processing…'); }
      return;
    }
    try {
      if (v.mode === 'gemini') {
        await startRecording();
        setState('Listening… tap again when done');
      } else if (dictation) {
        startDictation();
      } else {
        if (!SpeechRec || window.SAATHI_IN_ARTIFACT) {
          setState(window.SAATHI_IN_ARTIFACT ? 'Voice input is not available in this view. Tap a phrase below or type.' : 'This browser has no speech recognition. Use Chrome, tap a phrase below, or type.');
          $('#voiceText').focus();
          return;
        }
        startRecognition();
        setState('Listening…');
      }
      v.listening = true;
      setMic('listening');
    } catch (e) {
      const msg = e.name === 'NotAllowedError' ? 'Microphone permission was blocked. Allow it in the browser settings.' : e.message;
      addMsg('err', msg);
      setState(msg);
      v.listening = false;
      setMic('idle');
    }
  }

  $('#mic').addEventListener('click', onMic);
  $('#voiceClose').addEventListener('click', () => { $('#voicePanel').hidden = true; });
  $('#voiceYes').addEventListener('click', () => confirmPending(true));
  $('#voiceNo').addEventListener('click', () => confirmPending(false));
  $('#voiceLang').addEventListener('change', (e) => {
    v.lang = e.target.value;
    try { localStorage.setItem('saathi.lang', v.lang); } catch { /* ignore */ }
  });
  // "Try saying" chips send a phrase exactly as if it had been spoken.
  document.querySelectorAll('#tryPhrases button').forEach((b) => b.addEventListener('click', () => {
    if (v.busy) return;
    const text = b.textContent.trim();
    send({ text }, `🎤 ${text}`);
  }));
  $('#voiceForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#voiceText').value.trim();
    if (!text || v.busy) return;
    $('#voiceText').value = '';
    send({ text }, text);
  });
  $('#tech').addEventListener('change', () => {
    v.sessionId = null;
    $('#voiceLog').innerHTML = '';
    showConfirm(null);
  });
  if ('speechSynthesis' in window) speechSynthesis.getVoices();

  function loadStatus() {
    return api('GET', '/api/voice/status').then((s) => {
      v.geminiAvailable = s.mode === 'gemini';
      v.mode = s.mode;
      const badge = $('#voiceMode');
      badge.textContent = s.mode === 'gemini' ? `Gemini · ${s.model}` : 'Built-in voice (no Gemini key)';
      badge.classList.toggle('gemini', s.mode === 'gemini');
      if (s.busy) enterFallback({ degraded: true, retryGeminiInSeconds: s.busySeconds });
    }).catch((e) => toast(e.message, true));
  }
  loadStatus();
}());
