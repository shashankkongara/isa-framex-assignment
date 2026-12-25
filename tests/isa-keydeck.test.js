// Isa and KeyDeck: the extension's side and the helper together, with a stand-in for KeyDeck and for the internet.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const K = require('../extension/isa/keydeck.js'), H = require('../tools/keydeck/helper.js');
const all = []; process.on('exit', () => all.forEach((p) => p.kill()));
function setup(answer, idle) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isa-deck-')); fs.writeFileSync(path.join(dir, 'answer'), answer);
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n'); } catch (e) { return []; } };
  const seen = [], runtime = { connectNative() {
    const p = spawn(process.execPath, [path.join(__dirname, 'keydeck-fake', 'host.js')], { env: Object.assign({}, process.env, { FAKE_DIR: dir, FAKE_IDLE: idle || '' }), stdio: ['pipe', 'pipe', 'inherit'] }); all.push(p);
    const on = [], off = []; let buf = Buffer.alloc(0);
    p.stdout.on('data', (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) { const n = buf.readUInt32LE(0), t = buf.subarray(4, 4 + n).toString(); assert(n < 1024 * 1024); buf = buf.subarray(4 + n); seen.push(t); on.forEach((f) => f(JSON.parse(t))); } });
    p.on('close', () => off.forEach((f) => f()));
    return { onMessage: { addListener: (f) => on.push(f) }, onDisconnect: { addListener: (f) => off.push(f) }, disconnect: () => p.stdin.end(),
      postMessage: (m) => { const b = Buffer.from(JSON.stringify(m)), n = Buffer.alloc(4); n.writeUInt32LE(b.length); p.stdin.write(Buffer.concat([n, b])); } };
  } };
  const plain = []; const deck = K.create(runtime, async (u) => { plain.push(u); return new Response('plain'); });
  return { deck, seen, plain, read, dir };
}
const G = 'https://generativelanguage.googleapis.com/v1beta/models', N = 'https://api.notion.com/v1';
(async () => {
  let t = setup('yes');
  assert.deepStrictEqual((await t.deck.status()).names, { gemini: 'GEMINI_API_KEY', notion: 'NOTION_API_KEY' }); assert.deepStrictEqual(t.read('asked'), []);
  console.log('names: listed without a prompt, and a Telegram app id is not taken for a bot token');

  const auth = { authorization: 'Bearer ' + t.deck.mark, 'notion-version': '1', cookie: 'no' }, f = t.deck.fetcher(['gemini', 'notion', 'telegram']);
  const [a, b] = await Promise.all([f(N + '/search', { method: 'POST', headers: auth, body: '{}' }), f(G + '?pageSize=5', { headers: { 'x-goog-api-key': t.deck.mark } })]);
  assert.strictEqual(a.status, 201); assert.strictEqual((await a.json()).echo, 'Bearer [key hidden]'); assert.strictEqual((await b.text()).length, 250000);
  assert.deepStrictEqual(t.read('asked'), ['NOTION_API_KEY,GEMINI_API_KEY']);
  const sent = t.read('calls').map(JSON.parse).find((c) => /notion/.test(c.url)); assert.deepStrictEqual(sent.headers, { 'notion-version': '1', authorization: 'Bearer secret-notion-1234' });
  assert(!/secret-/.test(t.seen.join())); console.log('one prompt for both keys, the helper adds them, and no key comes back');

  await f('https://example.com/x'); await f('https://api.telegram.org/botkeydeck/getUpdates'); await f(N + '/search', { headers: {} });
  assert.strictEqual(t.plain.length, 3); assert.strictEqual(t.read('calls').length, 2);
  for (const [u, m] of [[N + '/users', 'POST'], [N + '/pages/../users', 'POST'], [N + '/search', 'DELETE'], [N + '/blocks/x', 'PATCH']]) await assert.rejects(f(u, { method: m, headers: auth }), /does not allow/);
  await assert.rejects(f('https://api.telegram.org/bot' + t.deck.mark + '/getUpdates'), /no key for this/);
  assert.strictEqual(t.read('calls').length, 2); console.log('other addresses, and links without the mark, never get a key');

  const ctl = new AbortController(), r = await f(G + '/slow:generateContent', { method: 'POST', headers: { 'x-goog-api-key': t.deck.mark }, body: '{}', signal: ctl.signal }), rd = r.body.getReader();
  await rd.read(); ctl.abort(); await assert.rejects(rd.read(), { name: 'AbortError' }); await new Promise((x) => setTimeout(x, 200)); assert.deepStrictEqual(t.read('aborted'), ['1']);
  assert.strictEqual(t.read('asked').length, 1); console.log('stop: ends the call in the helper too');

  t = setup('110'); const g = t.deck.fetcher(['gemini', 'notion']), h = { method: 'POST', headers: { authorization: 'Bearer ' + t.deck.mark } };
  const two = await Promise.allSettled([g(N + '/search', h), g(N + '/search', h)]); two.forEach((x) => { assert(/not approved/.test(x.reason.message)); assert(x.reason.isa); });
  await assert.rejects(g(N + '/search', h), /not approved/); assert.strictEqual(t.read('asked').length, 1);
  for (const c of [111, 112, 117]) { const x = setup(String(c)); await assert.rejects(x.deck.fetcher([])(N + '/search', { method: 'POST', headers: { authorization: 'Bearer ' + x.deck.mark } }), (e) => e.isa && !/\(\d/.test(e.message)); }
  console.log('refused, unanswered, locked, too often: says so, and does not ask again by itself');

  t = setup('yes', 300); await (await t.deck.fetcher([])(N + '/search', { method: 'POST', headers: { authorization: 'Bearer ' + t.deck.mark } })).text(); assert(t.deck.isOpen());
  await new Promise((x) => setTimeout(x, 700)); assert(!t.deck.isOpen());
  await (await t.deck.fetcher([])(N + '/search', { method: 'POST', headers: { authorization: 'Bearer ' + t.deck.mark } })).text(); assert.strictEqual(t.read('asked').length, 2);
  console.log('after a time without calls the keys are gone, and the next call asks again');

  const none = K.create({ lastError: { message: 'Specified native messaging host not found.' }, connectNative() { const off = []; setTimeout(() => off.forEach((x) => x())); return { onMessage: { addListener() {} }, onDisconnect: { addListener: (x) => off.push(x) }, postMessage() {}, disconnect() {} }; } }, fetch);
  assert(/not installed/.test((await none.status()).error)); console.log('no helper: says it is not installed');
  assert(!/console|appendFile|writeFile/.test(fs.readFileSync(path.join(__dirname, '../tools/keydeck/helper.js'), 'utf8')) && H.SERVICES);
  console.log('PASS'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
