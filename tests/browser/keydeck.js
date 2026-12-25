// Browser test for keys from KeyDeck: the real extension and Chrome's real native messaging, with a stand-in KeyDeck.
// The helper is registered only in the test's own profile. Run: node tests/browser/keydeck.js (SHOTS=dir keeps screenshots)
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const { chromium } = require('playwright');
const EXT = path.join(__dirname, '..', '..', 'extension'), ID = /^ID=(\w{32})$/m.exec(fs.readFileSync(path.join(__dirname, '../../tools/keydeck/install.sh'), 'utf8'))[1];
const PLAYER = `<script>(function(){const v=document.querySelector('video'),p=document.getElementById('movie_player');Object.assign(p,{getCurrentTime:()=>5,getDuration:()=>1450,getVideoData:()=>({video_id:'test',title:'Between the Tides',author:'Low Water Films'}),getPlayerState:()=>2,getPlaybackRate:()=>1,getVolume:()=>50,isMuted:()=>false,getAvailableQualityLevels:()=>[],getPlaybackQuality:()=>'',getPlayerResponse:()=>({videoDetails:{title:'Between the Tides',author:'Low Water Films',shortDescription:''}}),getOption:()=>({}),setOption(){},loadModule(){}})})()</script>`;
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isa-test-')), fake = path.join(dir, 'fake'), hosts = path.join(dir, 'NativeMessagingHosts'); fs.mkdirSync(fake); fs.mkdirSync(hosts);
  const answer = (a) => fs.writeFileSync(path.join(fake, 'answer'), a), asked = () => { try { return fs.readFileSync(path.join(fake, 'asked'), 'utf8').trim().split('\n'); } catch (e) { return []; } };
  const sh = path.join(dir, 'host.sh'), reg = path.join(hosts, 'com.isa.framex.json');
  fs.writeFileSync(sh, `#!/bin/bash\nexport FAKE_DIR='${fake}' PATH='${path.dirname(process.execPath)}':"$PATH"\nexec '${process.execPath}' '${path.join(__dirname, '../keydeck-fake/host.js')}'\n`, { mode: 0o755 });
  const html = fs.readFileSync(path.join(__dirname, 'youtube.html'), 'utf8').replace('</body>', PLAYER + '</body>');
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT] });
  let bad = false; const step = (n) => console.log('ok  ' + n);
  try {
    await ctx.route('https://www.youtube.com/**', (r) => r.request().url().includes('/watch') ? r.fulfill({ status: 200, body: html, headers: { 'Content-Type': 'text/html' } }) : r.fulfill({ status: 404, body: '' }));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    assert.strictEqual(new URL(sw.url()).host, ID); step('the extension has the fixed ID the installer allows');
    const native = () => sw.evaluate(() => self.__native || 0); await sw.evaluate(() => { const c = chrome.runtime.connectNative.bind(chrome.runtime); chrome.runtime.connectNative = (n) => { self.__native = (self.__native || 0) + 1; return c(n); }; });
    const PASTED = () => sw.evaluate(() => new Promise((r) => chrome.storage.local.set({ isaSettings: { provider: 'gemini', keys: { gemini: 'pasted-key-9876' }, links: { notion: 'pasted-notion-5432' }, voice: false, inspector: false } }, r)));
    const pg = await ctx.newPage(), errors = []; pg.on('pageerror', (e) => errors.push(String(e)));
    await pg.goto('https://www.youtube.com/watch?v=test'); await pg.waitForSelector('.isa-ask-btn', { state: 'attached', timeout: 15000 });
    const shot = (n) => process.env.SHOTS ? pg.locator('#isa-ask-host .panel').screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null;
    const tab = (v) => sw.evaluate(async (x) => { const [t] = await chrome.tabs.query({ url: 'https://www.youtube.com/*' }); chrome.tabs.sendMessage(t.id, { isaPanel: x }, { frameId: 0 }, () => void chrome.runtime.lastError); }, v);
    const text = () => pg.evaluate(() => document.getElementById('isa-ask-host').shadowRoot.querySelector('.view.on').innerText);
    const until = async (re) => { for (let i = 0; i < 80; i++) { if (re.test(await text())) return; await pg.waitForTimeout(100); } throw new Error('never showed ' + re + ', but: ' + await text()); };
    const deck = () => pg.locator('#isa-ask-host .view.on').getByRole('switch', { name: 'Use KeyDeck' });
    const pick = (n) => pg.locator('#isa-ask-host .view.on').getByRole('button', { name: n, exact: true }).click();
    const stored = () => sw.evaluate(() => new Promise((r) => chrome.storage.local.get('isaSettings', (o) => r(o.isaSettings))));

    const ask = async (q) => { const i = pg.locator('#isa-q'); await i.fill(q, { timeout: 5000 }); await pg.keyboard.press('Enter'); };
    // A fresh profile: nothing stored at all.
    await tab('settings'); await until(/Use KeyDeck/); await pg.waitForTimeout(500);
    const order = await pg.evaluate(() => { const v = document.getElementById('isa-ask-host').shadowRoot.querySelector('.view.on'), y = (e) => e.getBoundingClientRect().top; return [v.querySelector('#isa-key'), v.querySelector('#isa-notion'), v.querySelector('#isa-telegram'), v.querySelector('[aria-label="Use KeyDeck"]')].map((e) => e ? y(e) : null); });
    assert(order.every((y) => y !== null) && order.every((y, i) => !i || y > order[i - 1]), 'key, Notion, Telegram, then KeyDeck: ' + order);
    assert.deepStrictEqual([await pg.locator('#isa-ask-host #isa-key').getAttribute('placeholder'), await pg.locator('#isa-ask-host #isa-notion').getAttribute('placeholder'), await pg.locator('#isa-ask-host #isa-telegram').getAttribute('placeholder'), await deck().getAttribute('aria-checked')], ['Paste key', 'Paste token', 'Paste bot token', 'false']); await shot('keydeck-0-fresh');
    for (const p of ['Claude', 'OpenAI']) { await pick(p); await pg.waitForFunction((n) => (document.getElementById('isa-ask-host').shadowRoot.querySelector('#isa-key') || {}).ariaLabel === n + ' key', p); } await pick('Gemini'); await pg.waitForFunction(() => document.getElementById('isa-ask-host').shadowRoot.querySelector('#isa-key').ariaLabel === 'Gemini key');
    await pg.locator('#isa-ask-host').getByRole('button', { name: 'Settings', exact: true }).click(); await ask('Who is this'); await tab('open'); await pg.waitForFunction(() => /Add your Gemini key in Settings\./.test(document.getElementById('isa-ask-host').shadowRoot.textContent), null, { timeout: 8000 });
    assert.strictEqual(await native(), 0); assert.deepStrictEqual(asked(), []); step('a fresh profile: the key fields come first, KeyDeck is off and never contacted, and a missing key says where to add it');
    await PASTED(); await pg.reload(); await pg.waitForSelector('.isa-ask-btn', { state: 'attached', timeout: 15000 });
    await tab('settings'); await until(/Use KeyDeck/); await pg.waitForTimeout(500);
    assert.strictEqual(await pg.locator('#isa-ask-host #isa-key').getAttribute('placeholder'), '\u2022'.repeat(8) + '9876'); assert.strictEqual(await native(), 0); await shot('keydeck-1-paste'); step('a pasted key is used and shown by its last four characters');
    await deck().click(); await until(/not installed/); await deck().scrollIntoViewIfNeeded(); await shot('keydeck-2-no-helper'); step('without the helper: says so');
    fs.writeFileSync(reg, JSON.stringify({ name: 'com.isa.framex', description: 'x', path: sh, type: 'stdio', allowed_origins: ['chrome-extension://' + ID + '/'] }));
    await deck().click(); await pg.waitForSelector('#isa-ask-host #isa-key'); await deck().click(); await until(/GEMINI_API_KEY[\s\S]*NOTION_API_KEY[\s\S]*Not in KeyDeck/); await shot('keydeck-3-on');
    await pg.reload(); await pg.waitForSelector('.isa-ask-btn', { state: 'attached', timeout: 15000 }); await tab('settings'); await until(/GEMINI_API_KEY/); assert.strictEqual(await deck().getAttribute('aria-checked'), 'true'); step('the choice of KeyDeck survives a reload');
    assert.deepStrictEqual(asked(), []); step('KeyDeck chosen: shows the names of the keys, no Touch ID for that');

    answer('110'); await pg.locator('#isa-ask-host').getByRole('button', { name: 'Settings', exact: true }).click(); await pg.waitForTimeout(400);
    await ask('Who is this'); await until(/not approved/); await shot('keydeck-4-refused'); assert.strictEqual(asked().length, 1); step('refused: says so, one prompt only');
    await pg.waitForTimeout(5200); answer('yes'); await ask('Who is this now'); await until(/Answered with a key from KeyDeck \u2713/); await shot('keydeck-5-answer');
    await ask('And again'); await pg.waitForTimeout(1500); assert.strictEqual(asked().length, 2); step('approved: answers, and the next question needs no new prompt');
    const calls = fs.readFileSync(path.join(fake, 'calls'), 'utf8'); assert(/secret-gemini-1234/.test(calls) && !/pasted-key/.test(calls)); assert(!/secret-/.test(JSON.stringify(await stored()))); step('the helper used KeyDeck\'s key, and the browser never stored it');

    assert.strictEqual((await stored()).keys.gemini, 'pasted-key-9876');
    await tab('settings'); await until(/Pasted keys/); await deck().click(); await pg.waitForSelector('#isa-ask-host #isa-key'); assert.strictEqual(await pg.locator('#isa-ask-host #isa-key').getAttribute('placeholder'), '\u2022'.repeat(8) + '9876'); step('KeyDeck off again: the pasted key is still there');
    await deck().click(); await until(/Pasted keys/); await pick('Remove'); await pg.waitForFunction(() => !/Pasted keys/.test(document.getElementById('isa-ask-host').shadowRoot.querySelector('.view.on').innerText)); const s = await stored(); assert.deepStrictEqual([s.keys, s.links.notion, s.source], [{}, undefined, 'keydeck']); step('Remove takes the pasted keys out of the browser');
    assert.deepStrictEqual(errors, []); console.log('PASS');
  } catch (e) { bad = true; console.error(e); } finally { await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(bad ? 1 : 0);
})();
