// The link between Isa and KeyDeck. Chrome starts this file (through host.sh) when Isa needs a key that lives in KeyDeck.
//   front:  talks to the extension. Holds no keys. Starts the worker with `keydeck run`, which asks for Touch ID.
//   worker: gets the keys from KeyDeck, makes the calls and passes back only the replies. A key never reaches Chrome.
// Only the addresses in SERVICES can be called. install.sh puts a copy of this file in ~/Library/Application Support/ISA FrameX.
'use strict';
const { spawn, execFile } = require('child_process');

const SERVICES = {
  gemini: { names: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], base: 'https://generativelanguage.googleapis.com', methods: ['GET', 'POST'],
    path: /^\/v1beta\/models(\/[\w.-]+:(streamGenerateContent\?alt=sse|generateContent)|\?pageSize=\d+)?$/, auth: (k) => ({ 'x-goog-api-key': k }) },
  anthropic: { names: ['ANTHROPIC_API_KEY'], base: 'https://api.anthropic.com', methods: ['POST'], path: /^\/v1\/messages$/, auth: (k) => ({ 'x-api-key': k }) },
  openai: { names: ['OPENAI_API_KEY'], base: 'https://api.openai.com', methods: ['POST'], path: /^\/v1\/responses$/, auth: (k) => ({ authorization: 'Bearer ' + k }) },
  notion: { names: ['NOTION_API_KEY', 'NOTION_TOKEN'], base: 'https://api.notion.com', methods: ['POST', 'PATCH'],
    path: /^\/v1\/(search|pages|pages\/[0-9a-f-]{32,36}\/markdown)$/, auth: (k) => ({ authorization: 'Bearer ' + k }) },
  // The token is part of Telegram's address. The extension sends "/bot/<method>" and the worker fills it in.
  telegram: { names: ['TELEGRAM_BOT_TOKEN'], base: 'https://api.telegram.org', methods: ['GET', 'POST'], path: /^\/bot\/(getUpdates|sendMessage)$/,
    auth: () => ({}), fill: (path, k) => path.replace('/bot/', '/bot' + k + '/') }
};
const PASS_ON = ['content-type', 'anthropic-version', 'notion-version'];
const PIECE = 100000;                 // characters in one message. Chrome takes at most 1 MB
const IDLE = 60 * 60000;              // the worker, and with it the keys, is gone after an hour without a call

function lines(stream, onLine) {
  let rest = ''; stream.setEncoding('utf8');
  stream.on('data', (d) => { const all = (rest + d).split('\n'); rest = all.pop(); all.forEach((l) => { let m; try { m = JSON.parse(l); } catch (e) { return; } onLine(m); }); });
}

// ---------- worker ----------
function worker({ env, input, output, fetchFn, exit }) {
  const keys = {}, running = new Map();
  for (const s of Object.keys(SERVICES)) { const n = SERVICES[s].names.find((x) => env[x]); if (n) keys[s] = env[n].trim(); }
  const secrets = Object.values(keys), clean = (t) => secrets.reduce((a, k) => a.split(k).join('[key hidden]'), t);
  const send = (m) => output.write(JSON.stringify(m) + '\n');
  async function call(m) {
    const S = Object.prototype.hasOwnProperty.call(SERVICES, m.service) ? SERVICES[m.service] : null, key = S && keys[m.service], id = m.id;
    if (!key) return send({ t: 'error', id, message: 'KeyDeck gave no key for this.' });
    if (!S.methods.includes(m.method) || typeof m.path !== 'string' || !S.path.test(m.path)) return send({ t: 'error', id, message: 'The KeyDeck helper does not allow this address.' });
    const ctl = new AbortController(); running.set(id, ctl);
    try {
      const headers = {}; for (const h of PASS_ON) if (m.headers && typeof m.headers[h] === 'string') headers[h] = m.headers[h];
      const r = await fetchFn(S.base + (S.fill ? S.fill(m.path, key) : m.path), { method: m.method, headers: Object.assign(headers, S.auth(key)), body: m.method === 'GET' ? undefined : m.body, redirect: 'error', signal: ctl.signal });
      send({ t: 'head', id, status: r.status, type: r.headers.get('content-type') || '' });
      const dec = new TextDecoder(), pass = (t) => { t = clean(t); for (let i = 0; i < t.length; i += PIECE) send({ t: 'data', id, text: t.slice(i, i + PIECE) }); };
      if (r.body) for await (const c of r.body) pass(dec.decode(c, { stream: true }));
      pass(dec.decode()); send({ t: 'end', id });
    } catch (e) {
      // No details: an address or header in an error could hold a key.
      if (!ctl.signal.aborted) send({ t: 'error', id, network: true, message: 'The service could not be reached.' });
    } finally { running.delete(id); }
  }
  lines(input, (m) => { if (m.t === 'fetch') call(m); else if (m.t === 'abort' && running.has(m.id)) running.get(m.id).abort(); });
  input.on('end', () => exit(0));
  send({ t: 'ready' });
}

// ---------- front ----------
const WHY = { 110: 'KeyDeck was not approved. Ask again to get a new Touch ID prompt.', 111: 'Nobody answered the KeyDeck prompt. Ask again when you are at your Mac.',
  112: 'KeyDeck can\'t ask for Touch ID right now. Unlock your Mac and try again.', 113: 'That key is no longer in KeyDeck.', 114: 'KeyDeck can\'t open its vault. Open KeyDeck to see why.',
  115: 'KeyDeck has no keys yet.', 117: 'KeyDeck asked too often. Wait 30 seconds and try again.' };

function front({ keydeck, workerCommand, input, output, exit, idle }) {
  const children = [], owner = new Map();
  let stopped = null, timer = null;
  const send = (m) => { const b = Buffer.from(JSON.stringify(m)), n = Buffer.alloc(4); n.writeUInt32LE(b.length); output.write(Buffer.concat([n, b])); };
  const list = () => new Promise((done) => execFile(keydeck, ['list'], { timeout: 10000 }, (e, out) => {
    if (e && e.code === 'ENOENT') return done(null);
    const have = String(out || '').split('\n').map((x) => x.trim()), names = {};
    for (const s of Object.keys(SERVICES)) { const n = SERVICES[s].names.find((x) => have.includes(x)); if (n) names[s] = n; }
    done(names);
  }));
  const stir = () => { clearTimeout(timer); timer = setTimeout(() => { if (owner.size) return stir(); children.slice().forEach(end); send({ t: 'locked' }); }, idle || IDLE); };
  const end = (c) => { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); try { c.p.stdin.end(); c.p.kill('SIGTERM'); } catch (e) { /* gone */ } };

  // Starts a worker for these services. KeyDeck shows one prompt that names the keys.
  function open(services, names) {
    const p = spawn(keydeck, ['run', '--keys', services.map((s) => names[s]).join(','), '--', ...workerCommand], { stdio: ['pipe', 'pipe', 'ignore'], cwd: __dirname });
    const c = { p, services, ready: false, wait: [] }; children.push(c);
    p.stdin.on('error', () => {});
    lines(p.stdout, (m) => {
      if (m.t === 'ready') { c.ready = true; c.wait.splice(0).forEach((x) => p.stdin.write(x)); send({ t: 'unlocked' }); return stir(); }
      if (!owner.has(m.id)) return;
      send(m); if (m.t === 'end' || m.t === 'error') { owner.delete(m.id); stir(); }
    });
    let over = false;
    const gone = (code) => {
      if (over) return; over = true;
      const i = children.indexOf(c); if (i >= 0) children.splice(i, 1);
      const message = c.ready ? 'The KeyDeck helper stopped. Try again.' : WHY[code] || 'KeyDeck could not start the helper (' + code + ').';
      // One refusal answers everything that was waiting, and what follows right behind it: no second prompt by itself.
      if (!c.ready) stopped = { message, until: Date.now() + 5000 };
      for (const [id, o] of [...owner]) if (o === c) { owner.delete(id); send({ t: 'error', id, message, refused: !c.ready }); }
      if (!children.length) send({ t: 'locked' });
    };
    p.on('error', () => gone('not found')); p.on('close', (code) => gone(code));
    return c;
  }

  let turn = Promise.resolve();
  async function ask(m) {
    const has = () => children.find((c) => c.services.includes(m.service));
    let c = has();
    if (!c) {
      if (stopped && Date.now() < stopped.until) return send({ t: 'error', id: m.id, message: stopped.message, refused: true });
      const names = await list();
      if (!names) return send({ t: 'error', id: m.id, message: 'KeyDeck was not found on this Mac.' });
      if (!names[m.service]) return send({ t: 'error', id: m.id, message: 'There is no key for this in KeyDeck.' });
      const want = [m.service].concat(Array.isArray(m.want) ? m.want : []).filter((s, i, a) => names[s] && a.indexOf(s) === i && !children.some((x) => x.services.includes(s)));
      c = open(want, names);
    }
    if (dropped.delete(m.id)) return;
    owner.set(m.id, c);
    const line = JSON.stringify({ t: 'fetch', id: m.id, service: m.service, path: m.path, method: m.method, headers: m.headers, body: m.body }) + '\n';
    if (c.ready) c.p.stdin.write(line); else c.wait.push(line);
  }
  const dropped = new Set(), queued = new Set();
  function take(m) {
    if (m.t === 'status') return list().then((names) => send({ t: 'status', id: m.id, keydeck: !!names, names: names || {} }));
    if (m.t === 'fetch') { queued.add(m.id); turn = turn.then(() => { queued.delete(m.id); return ask(m); }).catch(() => send({ t: 'error', id: m.id, message: 'The KeyDeck helper had a problem. Try again.' })); return; }
    if (m.t === 'abort') {
      const c = owner.get(m.id); if (!c) { if (queued.has(m.id)) dropped.add(m.id); return; }
      owner.delete(m.id); const line = JSON.stringify({ t: 'abort', id: m.id }) + '\n';
      if (c.ready) c.p.stdin.write(line); else c.wait = c.wait.filter((x) => JSON.parse(x).id !== m.id);
    }
  }
  let buf = Buffer.alloc(0);
  input.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 4) {
      const n = buf.readUInt32LE(0); if (n > 64 * 1024 * 1024) return exit(1); if (buf.length < 4 + n) return;
      let m = null; try { m = JSON.parse(buf.subarray(4, 4 + n).toString('utf8')); } catch (e) { /* skipped */ }
      buf = buf.subarray(4 + n); if (m) take(m);
    }
  });
  input.on('end', () => { children.slice().forEach(end); exit(0); });
}

module.exports = { SERVICES, worker, front };
if (require.main === module) {
  if (process.argv[2] === 'worker') worker({ env: process.env, input: process.stdin, output: process.stdout, fetchFn: fetch, exit: (c) => process.exit(c) });
  else front({ keydeck: '/Applications/KeyDeck.app/Contents/Helpers/keydeck', workerCommand: [process.execPath, __filename, 'worker'], input: process.stdin, output: process.stdout, exit: (c) => process.exit(c) });
}
