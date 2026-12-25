// Browser test for Isa's agent mode: the real extension in Chrome on the YouTube-style test page, against the
// stand-in model server. Needs Playwright for Node and clip.mp4 (see docs/DEVELOPMENT.md).
// Run: node tests/browser/agent.js   (set SHOTS=dir to keep screenshots)
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const { chromium } = require('playwright');
const { start } = require('../isa-stub.js');
const HERE = __dirname, EXT = path.join(HERE, '..', '..', 'extension');

// What YouTube's player offers that Isa uses, on top of the existing test page.
const PLAYER = `<script>
(function(){const v=document.querySelector('video'),p=document.getElementById('movie_player');
 window.__calls=[];window.__siteKeys=[];window.__siteClicks=0;
 const cap={on:null};
 Object.assign(p,{getCurrentTime:()=>v.currentTime,getDuration:()=>1450,getVideoData:()=>({video_id:window.__vid||'test',title:'Between the Tides',author:'Low Water Films'}),
  getPlayerState:()=>v.paused?2:1,getPlaybackRate:()=>v.playbackRate,setPlaybackRate:(r)=>{window.__calls.push('rate '+r);v.playbackRate=r},
  getVolume:()=>Math.round(v.volume*100),setVolume:(x)=>{window.__calls.push('vol '+x);v.volume=x/100},isMuted:()=>v.muted,mute:()=>{v.muted=true},unMute:()=>{v.muted=false},
  seekTo:(s)=>{window.__calls.push('seek '+s);window.__pos=s},playVideo:()=>{window.__calls.push('play');v.play()},pauseVideo:()=>{window.__calls.push('pause');v.pause()},
  getAvailableQualityLevels:()=>['hd720'],getPlaybackQuality:()=>'hd720',
  getPlayerResponse:()=>({videoDetails:{title:'Between the Tides',author:'Low Water Films',shortDescription:'A film about tide pools.'},
   captions:{playerCaptionsTracklistRenderer:{captionTracks:[{baseUrl:'/api/timedtext?v=test&lang=en',languageCode:'en',name:{simpleText:'English'}},{baseUrl:'/api/timedtext?v=test&lang=ja',languageCode:'ja',name:{simpleText:'Japanese'}}]}}}),
  getOption:()=>cap.on||{},setOption:(m,k,val)=>{window.__calls.push('captions '+(val.languageCode||'off'));cap.on=val.languageCode?val:null},loadModule(){} });
 p.getCurrentTime=()=>window.__pos!=null?window.__pos:758;
 // The site's own shortcuts and click-to-pause: the panel must keep its typing and clicks away from these.
 document.addEventListener('keydown',(e)=>window.__siteKeys.push(e.key));
 window.addEventListener('keydown',(e)=>window.__siteKeys.push('w:'+e.key),true);
 p.addEventListener('click',()=>{window.__siteClicks++});
})();
</script>`;
const CAPTIONS = JSON.stringify({ events: [
  { tStartMs: 48000, dDurationMs: 4000, segs: [{ utf8: 'Tide pools form where rock traps the falling tide.' }] },
  { tStartMs: 375000, dDurationMs: 4000, segs: [{ utf8: 'Limpets graze at high tide.' }] },
  { tStartMs: 752000, dDurationMs: 4000, segs: [{ utf8: 'A limpet always comes home.' }] },
  { tStartMs: 900000, dDurationMs: 4000, segs: [{ utf8: 'The anemone is waiting.' }] }] });

(async () => {
  const stub = await start(0);
  const html = fs.readFileSync(path.join(HERE, 'youtube.html'), 'utf8').replace('</body>', PLAYER + '</body>');
  const clip = fs.readFileSync(path.join(HERE, 'clip.mp4'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'isa-test-'));
  const ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
    args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--autoplay-policy=no-user-gesture-required', '--proxy-bypass-list=<-loopback>', '--no-proxy-server', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  let failed = false;
  const step = (name) => console.log('ok  ' + name);
  try {
    await ctx.route('https://www.youtube.com/**', (route) => {
      const u = route.request().url();
      if (u.includes('/clip')) return route.fulfill({ status: 200, body: clip, headers: { 'Content-Type': 'video/mp4' } });
      if (u.includes('/api/timedtext')) return route.fulfill({ status: 200, body: CAPTIONS, headers: { 'Content-Type': 'application/json' } });
      return route.fulfill({ status: 200, body: html, headers: { 'Content-Type': 'text/html' } });
    });
    let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    const setup = (s) => sw.evaluate((x) => new Promise((r) => chrome.storage.local.set({ isaSettings: x }, r)), s);
    await setup({ provider: 'gemini', keys: { gemini: 'k-test' }, bases: { gemini: stub.url }, models: { gemini: 'gemini-3.8-flash' }, inspector: true, search: true });
    const pg = await ctx.newPage();
    const errors = []; pg.on('pageerror', (e) => errors.push(String(e)));
    await pg.goto('https://www.youtube.com/watch?v=test');
    await pg.waitForFunction("document.querySelector('video').readyState>=2");
    await pg.waitForSelector('.isa-framex-btn'); await pg.waitForSelector('.isa-ask-btn');

    // Wikipedia is answered here, so the test needs no network.
    await sw.evaluate(() => { const f = self.fetch; self.fetch = (u, o) => /wikipedia\.org/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ query: { pages: { 1: { index: 1, title: 'Limpet', fullurl: 'https://en.wikipedia.org/wiki/Limpet', extract: 'Limpets return to a home scar.' } } } }))) : f(u, o); });
    // The page's stand-in player only pretends to seek; here the picture has to be the one asked for.
    await pg.evaluate(() => { const p = document.getElementById('movie_player'), s = p.seekTo; p.seekTo = (t) => { s(t); document.querySelector('video').currentTime = t % 19; }; });
    const shot = (n) => process.env.SHOTS ? pg.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null;
    const inPanel = (fn, a) => pg.evaluate(([f, x]) => (0, eval)('(' + f + ')')(document.getElementById('isa-ask-host').shadowRoot, x), [fn.toString(), a]);
    const ended = (n) => pg.waitForFunction((k) => document.getElementById('isa-ask-host').shadowRoot.querySelectorAll('.ssum').length >= k, n, { timeout: 30000 });
    await pg.click('.isa-ask-btn'); await pg.waitForSelector('#isa-ask-host .panel.open'); await pg.waitForTimeout(700);
    await shot('agent-0-off');
    await pg.locator('#isa-ask-host .agent').click();
    await pg.waitForFunction(() => document.getElementById('isa-ask-host').shadowRoot.querySelector('.chip').textContent.startsWith('Make notes'));
    assert.strictEqual(await pg.locator('#isa-ask-host .agent').getAttribute('aria-pressed'), 'true');
    assert.strictEqual(await pg.locator('#isa-q').getAttribute('placeholder'), 'Give Isa a task');
    await shot('agent-1-empty'); step('Agent switch: on, with tasks that need tools as suggestions');

    const input = pg.locator('#isa-q');
    await input.fill('Is the claim about limpets true?'); await pg.keyboard.press('Enter');
    await pg.waitForFunction(() => document.getElementById('isa-ask-host').shadowRoot.querySelectorAll('.step').length === 2); await shot('agent-2-working');
    await ended(1);
    const rows = await inPanel((s) => [...s.querySelectorAll('.step')].map((r) => [r.querySelector('.scall').textContent, r.querySelector('.sout').textContent]));
    console.log(rows.map((r) => '    ' + r.join('  ->  ')).join('\n'));
    assert.deepStrictEqual(rows.map((r) => r[0].split('(')[0]), ['search_captions', 'read_captions', 'look_up_wikipedia', 'calculate']);
    assert.deepStrictEqual(stub.log.map((l) => l.body.contents.length), [1, 3, 5, 7, 9], 'five calls, each with everything so far');
    assert(stub.log[0].body.generationConfig.responseJsonSchema.properties.action.anyOf.length === 14 && !stub.log[0].body.tools);
    assert(!/comes home/.test(stub.log[0].body.contents[0].parts[0].text));
    assert(/5 model calls . 4 tool calls/.test(await pg.locator('#isa-ask-host .ssum').textContent()));
    await pg.waitForTimeout(500); await shot('agent-3-done'); step('a task: 4 tools and 5 model calls, every step shown with its result');

    await pg.locator('#isa-ask-host .stop').first().click();
    assert(/times_said/.test(await pg.locator('#isa-ask-host .smore').first().textContent())); await inPanel((s) => { s.querySelector('.view.on').scrollTop = 0; }); await shot('agent-4-open'); step('a step opens to its full arguments and result');
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.youtube.com' });
    await pg.locator('#isa-ask-host .ssum .ccopy').click(); await pg.waitForTimeout(200);
    const log = await pg.evaluate(() => navigator.clipboard.readText());
    assert(/## Query 5/.test(log) && /look_up_wikipedia/.test(log) && !/k-test/.test(log)); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'log.md'), log);
    step('Copy log: the whole conversation as Markdown, without the key');

    // --- the picture and the reminder: the player goes there, comes back, and the note shows when it is time
    const from = await pg.evaluate('window.__pos != null ? window.__pos : 758'), n0 = stub.log.length;
    await pg.evaluate('window.__calls.length = 0');
    await input.fill('Look and remind me before the anemone'); await pg.keyboard.press('Enter'); await ended(2);
    const calls = await pg.evaluate('window.__calls'); console.log('    player: ' + calls.join(', '));
    assert.deepStrictEqual(calls, ['pause', 'seek 900', 'seek ' + from, 'play']);
    const third = stub.log[n0 + 2].body.contents; assert(third[third.length - 1].parts.some((p) => p.inlineData && p.inlineData.data.length > 1000), 'the picture went with the result');
    assert.strictEqual(await pg.locator('#isa-ask-host .toast').count(), 0);
    await pg.locator('#isa-ask-host button[aria-label="Close"]').click();
    await pg.evaluate('window.__pos = 891'); await pg.waitForSelector('#isa-ask-host .toast', { timeout: 4000 });
    assert.strictEqual(await pg.locator('#isa-ask-host .toast').textContent(), 'The anemone is coming up'); await pg.waitForTimeout(500); await shot('agent-5-reminder');
    step('look_at_frame returns to where the person was; the reminder shows over the video with the panel closed');

    // --- a wrong tool name is sent back; a loop is stopped; Stop works
    await pg.click('.isa-ask-btn'); await pg.waitForTimeout(500);
    await input.fill('Get it wrong first'); await pg.keyboard.press('Enter'); await ended(3);
    assert(stub.log.some((l) => /There is no tool called \\"web_browse/.test(JSON.stringify(l.body))) || stub.log.some((l) => JSON.stringify(l.body).includes('no tool called')));
    const n1 = stub.log.length; await input.fill('Loop forever'); await pg.keyboard.press('Enter'); await ended(4);
    assert.strictEqual(stub.log.length - n1, 24); assert(/ran out of steps/.test(await inPanel((s) => s.querySelector('.view.on').textContent))); await pg.waitForTimeout(300); await shot('agent-6-errors');
    step('unknown tool sent back with the list; an endless loop stops at 24 calls');
    await input.fill('Loop forever'); await pg.keyboard.press('Enter'); await pg.waitForTimeout(500); await pg.locator('#isa-ask-host .send').click();
    await pg.waitForFunction(() => /Stopped\./.test(document.getElementById('isa-ask-host').shadowRoot.querySelector('.view.on').textContent)); step('Stop ends the loop');

    // --- History keeps the steps; plain chat still works as before
    await pg.locator('#isa-ask-host button[aria-label="History"]').click(); await pg.locator('#isa-ask-host .chat').first().click(); await pg.waitForTimeout(300);
    assert(await pg.locator('#isa-ask-host .step').count() >= 8); step('History shows the steps again');
    await pg.locator('#isa-ask-host .agent').click(); const n2 = stub.log.length; await input.fill('Catch me up'); await pg.keyboard.press('Enter'); await pg.waitForFunction(() => { const f = [...document.getElementById('isa-ask-host').shadowRoot.querySelectorAll('.view.on .jtag')].pop(); return f && f.textContent === 'JSON \u2713 valid'; });
    assert.strictEqual(stub.log.length - n2, 1); step('Agent off: one question, one request, as before');
    assert.deepStrictEqual(errors, []);
    console.log('PASS');
  } catch (e) { failed = true; console.error(e); } finally { await ctx.close(); stub.server.close(); process.exit(failed ? 1 : 0); }
})();
