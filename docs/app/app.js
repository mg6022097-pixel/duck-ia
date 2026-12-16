/* Duck IA — chat con una IA local (Ollama).
 * Dentro del APK usa un puente nativo (window.Android) para evitar problemas de CORS.
 * En el navegador usa fetch directo (Ollama debe iniciarse con OLLAMA_ORIGINS=*). */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const els = {
    model: $('#model'), messages: $('#messages'), status: $('#status'),
    form: $('#composer'), input: $('#input'), send: $('#btn-send'), stop: $('#btn-stop'),
    btnNew: $('#btn-new'), btnSettings: $('#btn-settings'),
    dlgSettings: $('#dlg-settings'), dlgGuide: $('#dlg-guide'),
    setServer: $('#set-server'), setSystem: $('#set-system'),
    btnTest: $('#btn-test'), btnGuide: $('#btn-guide'), testResult: $('#test-result'),
  };

  const DEFAULTS = { server: 'http://localhost:11434', model: '', system: '' };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* sin almacenamiento */ } },
  };

  let settings = Object.assign({}, DEFAULTS, store.get('duck.settings', {}));
  let messages = store.get('duck.chat', []);
  let busy = false;
  let controller = null;

  /* ---------- Capa HTTP: nativa (APK) o fetch (navegador) ---------- */
  const hasNative = typeof window.Android !== 'undefined' && window.Android &&
    typeof window.Android.request === 'function';
  const pending = new Map();
  let seq = 0;

  window.__duck = {
    chunk(id, line) { const p = pending.get(id); if (p) p.onLine(line); },
    done(id) { const p = pending.get(id); if (p) { pending.delete(id); p.resolve(); } },
    error(id, msg) { const p = pending.get(id); if (p) { pending.delete(id); p.reject(new Error(msg)); } },
    abort(id) {
      const p = pending.get(id);
      if (p) { pending.delete(id); const e = new Error('abort'); e.name = 'AbortError'; p.reject(e); }
    },
  };

  function http(method, path, body, onLine, signal) {
    const url = settings.server.replace(/\/+$/, '') + path;
    const payload = body ? JSON.stringify(body) : '';

    if (hasNative) {
      return new Promise((resolve, reject) => {
        const id = 'r' + (++seq);
        pending.set(id, { onLine, resolve, reject });
        if (signal) {
          if (signal.aborted) { pending.delete(id); const e = new Error('abort'); e.name = 'AbortError'; reject(e); return; }
          signal.addEventListener('abort', () => window.Android.cancel(id), { once: true });
        }
        window.Android.request(id, method, url, payload);
      });
    }

    return (async () => {
      const res = await fetch(url, {
        method, signal,
        body: payload || undefined,
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 300));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (line.trim()) onLine(line);
        }
      }
      buf += dec.decode();
      if (buf.trim()) onLine(buf);
    })();
  }

  async function listModels(signal) {
    let text = '';
    await http('GET', '/api/tags', null, (l) => { text += l + '\n'; }, signal);
    const data = JSON.parse(text);
    return (data.models || []).map((m) => m.name);
  }

  /* ---------- Utilidades de interfaz ---------- */
  function esc(s) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function md(src) {
    return src.split('```').map((part, i) => {
      if (i % 2 === 1) {
        const nl = part.indexOf('\n');
        const code = nl >= 0 ? part.slice(nl + 1) : part;
        return '<pre><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>';
      }
      return esc(part)
        .replace(/`([^`\n]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
    }).join('');
  }

  function scrollDown(force) {
    const m = els.messages;
    if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 140) m.scrollTop = m.scrollHeight;
  }

  function setStatus(text, kind, actions) {
    if (!text) { els.status.hidden = true; return; }
    els.status.hidden = false;
    els.status.className = 'status' + (kind ? ' ' + kind : '');
    els.status.textContent = text + ' ';
    (actions || []).forEach(([label, fn]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.addEventListener('click', fn);
      els.status.appendChild(b);
    });
  }

  function setBusy(on) {
    busy = on;
    els.send.hidden = on;
    els.stop.hidden = !on;
    els.input.disabled = false;
  }

  function addBubble(m) {
    const row = document.createElement('div');
    row.className = 'msg ' + (m.error ? 'error' : m.role);
    const b = document.createElement('div');
    b.className = 'bubble';
    if (m.role === 'user') b.textContent = m.content; else b.innerHTML = md(m.content);
    row.appendChild(b);
    els.messages.appendChild(row);
    return b;
  }

  const SUGGESTIONS = [
    'Explícame qué es una IA local',
    'Dame 3 ideas para la cena de hoy',
    'Escribe un poema corto sobre un pato',
  ];

  function renderAll() {
    els.messages.innerHTML = '';
    if (!messages.length) {
      const box = document.createElement('div');
      box.className = 'empty';
      box.innerHTML = '<div class="big">🦆</div><h1>Hola, soy Duck IA</h1>' +
        '<div>Tu IA local. Escribe abajo para empezar.</div><div class="chips"></div>';
      const chips = box.querySelector('.chips');
      SUGGESTIONS.forEach((s) => {
        const c = document.createElement('button');
        c.type = 'button'; c.className = 'chip'; c.textContent = s;
        c.addEventListener('click', () => send(s));
        chips.appendChild(c);
      });
      els.messages.appendChild(box);
      return;
    }
    messages.forEach(addBubble);
    scrollDown(true);
  }

  /* ---------- Conexión y modelos ---------- */
  async function refresh() {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 9000);
    try {
      const names = await listModels(c.signal);
      clearTimeout(t);
      els.model.innerHTML = '';
      if (!names.length) {
        const o = document.createElement('option');
        o.textContent = 'Sin modelos'; els.model.appendChild(o); els.model.disabled = true;
        settings.model = '';
        setStatus('Conectado, pero no hay modelos instalados. En el servidor ejecuta: ollama pull llama3.2:1b', '',
          [['Cómo conectar', () => els.dlgGuide.showModal()]]);
        return false;
      }
      els.model.disabled = false;
      names.forEach((n) => {
        const o = document.createElement('option');
        o.value = n; o.textContent = n; els.model.appendChild(o);
      });
      settings.model = names.includes(settings.model) ? settings.model : names[0];
      els.model.value = settings.model;
      store.set('duck.settings', settings);
      setStatus('');
      return true;
    } catch (e) {
      clearTimeout(t);
      els.model.innerHTML = '<option>Sin conexión</option>';
      els.model.disabled = true;
      settings.model = settings.model || '';
      setStatus('No hay conexión con la IA en ' + settings.server + '.', '', [
        ['Reintentar', () => refresh()],
        ['Ajustes', openSettings],
        ['Cómo conectar', () => els.dlgGuide.showModal()],
      ]);
      return false;
    }
  }

  /* ---------- Chat ---------- */
  async function send(text) {
    text = (text || '').trim();
    if (!text || busy) return;
    if (!settings.model && !(await refresh())) return;

    messages.push({ role: 'user', content: text });
    const reply = { role: 'assistant', content: '' };
    messages.push(reply);
    renderAll();
    const bubble = els.messages.lastElementChild.firstChild;
    bubble.classList.add('typing');
    els.input.value = ''; autosize();
    setBusy(true);
    controller = new AbortController();

    const history = messages.slice(0, -1)
      .filter((m) => !m.error)
      .map((m) => ({ role: m.role, content: m.content }));
    if (settings.system.trim()) history.unshift({ role: 'system', content: settings.system.trim() });

    let queued = false;
    const paint = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; bubble.innerHTML = md(reply.content); scrollDown(); });
    };

    let streamError = null;
    try {
      await http('POST', '/api/chat', { model: settings.model, messages: history, stream: true }, (line) => {
        let j;
        try { j = JSON.parse(line); } catch (_) { return; }
        if (j.error) { streamError = j.error; return; }
        if (j.message && j.message.content) { reply.content += j.message.content; paint(); }
      }, controller.signal);
      if (streamError) throw new Error(streamError);
      if (!reply.content) reply.content = '(sin respuesta)';
    } catch (e) {
      if (e.name !== 'AbortError') {
        if (!reply.content) messages.pop();
        messages.push({ role: 'assistant', error: true, content: 'No pude hablar con la IA: ' + e.message });
      } else if (!reply.content) {
        messages.pop();
      }
    } finally {
      controller = null;
      setBusy(false);
      store.set('duck.chat', messages);
      renderAll();
      scrollDown(true);
    }
  }

  function autosize() {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(els.input.scrollHeight, 160) + 'px';
  }

  /* ---------- Ajustes ---------- */
  function openSettings() {
    els.setServer.value = settings.server;
    els.setSystem.value = settings.system;
    els.testResult.textContent = ''; els.testResult.className = 'hint';
    els.dlgSettings.returnValue = '';
    els.dlgSettings.showModal();
  }

  async function testConnection() {
    const prev = settings.server;
    settings.server = (els.setServer.value || DEFAULTS.server).trim();
    els.testResult.className = 'hint'; els.testResult.textContent = 'Probando…';
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 9000);
    try {
      const names = await listModels(c.signal);
      els.testResult.className = 'hint ok';
      els.testResult.textContent = 'Conectado. Modelos: ' + (names.join(', ') || 'ninguno instalado');
    } catch (e) {
      els.testResult.className = 'hint err';
      els.testResult.textContent = 'No se pudo conectar (' + (e.message || e.name) + ')';
    } finally {
      clearTimeout(t);
      settings.server = prev;
    }
  }

  /* ---------- Eventos ---------- */
  els.form.addEventListener('submit', (e) => { e.preventDefault(); send(els.input.value); });
  els.stop.addEventListener('click', () => { if (controller) controller.abort(); });
  els.input.addEventListener('input', autosize);
  els.input.addEventListener('keydown', (e) => {
    const coarse = window.matchMedia && matchMedia('(pointer: coarse)').matches;
    if (e.key === 'Enter' && !e.shiftKey && !coarse) { e.preventDefault(); send(els.input.value); }
  });
  els.model.addEventListener('change', () => { settings.model = els.model.value; store.set('duck.settings', settings); });
  els.btnNew.addEventListener('click', () => {
    if (controller) controller.abort();
    messages = []; store.set('duck.chat', messages); renderAll();
  });
  els.btnSettings.addEventListener('click', openSettings);
  els.btnTest.addEventListener('click', testConnection);
  els.btnGuide.addEventListener('click', () => els.dlgGuide.showModal());
  els.dlgSettings.addEventListener('close', () => {
    if (els.dlgSettings.returnValue !== 'ok') return;
    settings.server = (els.setServer.value || DEFAULTS.server).trim().replace(/\/+$/, '');
    settings.system = els.setSystem.value;
    store.set('duck.settings', settings);
    refresh();
  });

  /* ---------- Inicio ---------- */
  renderAll();
  refresh();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
