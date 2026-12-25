// Browser test for Isa's notes: from a video to a page in Notion, with the real extension in Chrome on the
// YouTube-style test page. The model, Notion, Telegram and every website are stand-ins. Needs Playwright for Node and clip.mp4 (see docs/DEVELOPMENT.md).
// Run: node tests/browser/notes.js   (set SHOTS=dir to keep screenshots)
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const { chromium } = require('playwright');
const { start } = require('../isa-stub.js');
const HERE = __dirname, EXT = path.join(HERE, '..', '..', 'extension');

// What YouTube's player offers that Isa uses, on top of the existing test page.
const PLAYER = `<script>
(function(){const v=document.querySelector('video'),p=document.getElementById('movie_player');
 window.__calls=[];window.ytcfg={get:()=>({client:{clientName:'WEB',clientVersion:'2.1',hl:'en'}})};window.__siteKeys=[];window.__siteClicks=0;
 const cap={on:null};
 Object.assign(p,{getCurrentTime:()=>v.currentTime,getDuration:()=>1450,getVideoData:()=>({video_id:'aircAruvnKk',title:'Between the Tides',author:'Low Water Films'}),
  getPlayerState:()=>v.paused?2:1,getPlaybackRate:()=>v.playbackRate,setPlaybackRate:(r)=>{window.__calls.push('rate '+r);v.playbackRate=r},
  getVolume:()=>Math.round(v.volume*100),setVolume:(x)=>{window.__calls.push('vol '+x);v.volume=x/100},isMuted:()=>v.muted,mute:()=>{v.muted=true},unMute:()=>{v.muted=false},
  seekTo:(s)=>{window.__calls.push('seek '+s);window.__pos=s},playVideo:()=>{window.__calls.push('play');v.play()},pauseVideo:()=>{window.__calls.push('pause');v.pause()},
  getAvailableQualityLevels:()=>['hd720'],getPlaybackQuality:()=>'hd720',
  getPlayerResponse:()=>({videoDetails:{title:'Between the Tides',author:'Low Water Films',shortDescription:'A film about tide pools. Guide: https://example.org/guide'},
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
      if (u.includes('/youtubei/v1/next')) {
        const j = JSON.parse(route.request().postData());
        return route.fulfill({ status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(j.continuation === 'tok' ? { frameworkUpdates: { entityBatchUpdate: { mutations: [{ payload: { commentEntityPayload: { properties: { content: { content: 'The scar is called a home scar.' } }, toolbar: { likeCountNotliked: '212' } } } }] } } }
          : { contents: [{ itemSectionRenderer: { sectionIdentifier: 'comment-item-section', contents: [{ continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'tok' } } } }] } }] }) });
      }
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

    // Everything outside the model server is answered here, and what was sent is kept.
    await sw.evaluate(() => {
      const f = self.fetch, J = (x, t) => Promise.resolve(new Response(typeof x === 'string' ? x : JSON.stringify(x), { headers: { 'content-type': t || 'application/json' } })); self.__net = [];
      self.fetch = (u, o) => { u = String(u); if (/127\.0\.0\.1/.test(u)) return f(u, o); self.__net.push({ u, body: o && o.body ? JSON.parse(o.body) : null, auth: o && o.headers && o.headers.authorization || '' });
        if (/wikipedia/.test(u)) return J({ query: { pages: { 1: { index: 1, title: 'Limpet', fullurl: 'https://en.wikipedia.org/wiki/Limpet', extract: 'Limpets return to a home scar.' } } } });
        if (/v1\/search/.test(u)) return J({ results: [{ object: 'page', id: 'aaaa', properties: { T: { type: 'title', title: [{ plain_text: 'Course notes' }] } } }, { object: 'data_source', id: 'bbbb', title: [{ plain_text: 'Video library' }] }] });
        if (/v1\/pages/.test(u)) return J({ url: 'https://www.notion.so/Between-the-Tides-1' });
        if (/getUpdates/.test(u)) return J({ ok: true, result: [{ message: { chat: { id: 42, type: 'private', first_name: 'Sam' } } }] });
        if (/telegram/.test(u)) return J({ ok: true });
        return J('<title>Tide pool guide</title><main><p>' + 'Limpets live here. '.repeat(40) + '</p></main>', 'text/html'); };
    });
    const shot = (n) => process.env.SHOTS ? pg.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }) : null;
    const P = (s) => pg.locator('#isa-ask-host ' + s), text = (s) => P(s).allTextContents();
    await pg.click('.isa-ask-btn'); await pg.waitForSelector('#isa-ask-host .panel.open'); await pg.waitForTimeout(600);

    // --- settings: the tokens are pasted once, shown as dots, and never come back to the page
    await P('button[aria-label="Settings"]').click(); await P('#isa-notion').fill('ntn_test_secret_1234'); await P('#isa-notion').press('Tab');
    await pg.waitForFunction(() => document.getElementById('isa-ask-host').shadowRoot.querySelector('#isa-notion').placeholder.endsWith('1234'));
    await P('#isa-telegram').fill('nonsense'); await P('#isa-telegram').press('Tab'); await P('.view.on .note').waitFor(); assert(/not a bot token/.test((await text('.view.on .note')).join()));
    await P('#isa-telegram').fill('123456:' + 'A'.repeat(30)); await P('#isa-telegram').press('Tab');
    await P('button.chip:has-text("Find my chat")').click(); await P('button.chip:has-text("Sam")').waitFor(); await pg.waitForTimeout(300); await shot('notes-0-settings');
    const seen = await pg.evaluate(() => document.getElementById('isa-ask-host').shadowRoot.innerHTML); assert(!/ntn_test_secret|AAAAAAAAAA/.test(seen)); step('settings: Notion and Telegram connected, tokens hidden');
    await P('button[aria-label="Settings"]').click();

    // --- the run: it asks where, waits, collects, and saves
    if (await P('.agent').getAttribute('aria-pressed') !== 'true') await P('.agent').click();
    await P('#isa-q').fill('Make notes, save them to Notion and tell me on Telegram'); await pg.keyboard.press('Enter');
    await P('.askp').waitFor({ timeout: 15000 }); await pg.waitForTimeout(500); await shot('notes-1-ask');
    assert.deepStrictEqual(await text('.askp .chip'), ['Course notes', 'Video library', 'New private page']);
    assert.strictEqual(await P('#isa-q').getAttribute('placeholder'), 'Answer Isa');
    const wait = Number(process.env.WAIT || 0); if (wait) { console.log('    waiting ' + wait + ' s before answering'); await pg.waitForTimeout(wait * 1000); }
    const waiting = stub.log.length; await pg.waitForTimeout(600); assert.strictEqual(stub.log.length, waiting, 'nothing runs while it waits');
    await P('#isa-q').fill('Course notes'); await pg.keyboard.press('Enter');
    await P('.ssum').waitFor({ timeout: 60000 }); await pg.waitForTimeout(500);
    const calls = await text('.scall'), outs = await text('.sout'); console.log(calls.map((c, i) => '    ' + c + '  ->  ' + outs[i]).join('\n'));
    assert.deepStrictEqual(calls.map((c) => c.split('(')[0]), ['video_details', 'find_in_notion', 'ask_person', 'read_captions', 'save_to_notion', 'watch_video', 'read_comments', 'search_web', 'search_web', 'search_web', 'read_page', 'look_up_wikipedia', 'save_to_notion', 'send_to_telegram']);
    assert.strictEqual(await P('.step.bad').count(), 1, 'only the early save was refused'); assert(/not been tried/.test(outs[4]));
    assert.strictEqual(await P('.askp').count(), 0); await shot('notes-2-done'); step('the run: 14 tool calls, asked once, early save refused, then saved');

    const net = await sw.evaluate(() => self.__net), saved = net.filter((n) => /v1\/pages$/.test(n.u)); assert.strictEqual(saved.length, 1);
    assert.deepStrictEqual(saved[0].body.parent, { type: 'page_id', page_id: 'aaaa' }); assert.strictEqual(saved[0].auth, 'Bearer ntn_test_secret_1234');
    ['## Sources used', 'Captions', 'Video and sound', 'top 1', 'Tide pool', 'Limpet', '## Not available', 'Reddit', 'X'].forEach((t) => assert(saved[0].body.markdown.includes(t), t)); if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, 'notes.md'), saved[0].body.markdown);
    assert.strictEqual(net.filter((n) => /sendMessage/.test(n.u))[0].body.chat_id, 42);
    const watch = stub.log.filter((l) => /"fileData"/.test(JSON.stringify(l.body)))[0]; assert.strictEqual(watch.body.contents[0].parts[0].fileData.fileUri, 'https://www.youtube.com/watch?v=aircAruvnKk');
    assert(!/ntn_test_secret|AAAAAAAAAA/.test(JSON.stringify(stub.log.map((l) => l.body)))); step('Notion got the notes with a list of real sources; Telegram got the message; the model never saw a token');

    // --- the end: one short sentence and a button with the saved page's own address, which opens it
    const last = await pg.evaluate(() => { const r = document.getElementById('isa-ask-host').shadowRoot, l = r.querySelectorAll('.openit'), a = l[0].closest('.a').textContent; return { n: l.length, href: l[0].href, text: a, twice: [...r.querySelectorAll('.sources a')].filter((x) => x.href === l[0].href).length, moments: r.querySelectorAll('.moment').length }; });
    assert.strictEqual(last.n, 1); assert.strictEqual(last.twice, 0); assert.strictEqual(last.moments, 0); assert(/^(\[Test server\] )?Your notes are in Notion, in Course notes\s*Open in Notion/.test(last.text) && last.text.length < 120, last.text); assert(!/made-up/.test(last.text + last.href));
    await ctx.route(/notion\.(so|com)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>page</title>' }));
    const [opened] = await Promise.all([ctx.waitForEvent('page'), P('.openit').click()]); await opened.waitForLoadState(); assert.strictEqual(opened.url(), last.href); await opened.close(); await pg.bringToFront(); step('it ends with one short sentence and "Open in Notion", which opens the saved page');

    // --- stopping while it waits
    await P('#isa-q').fill('Make notes'); await pg.keyboard.press('Enter'); await P('.askp').waitFor({ timeout: 15000 }); await P('#isa-q').press('Escape');
    await pg.waitForFunction(() => /Stopped\./.test(document.getElementById('isa-ask-host').shadowRoot.querySelector('.view.on').textContent)); assert.strictEqual(await P('.askp').count(), 0); step('Escape while it waits stops the run');
    assert.deepStrictEqual(errors, []);
    console.log('PASS');
  } catch (e) { failed = true; console.error(e); } finally { await ctx.close(); stub.server.close(); process.exit(failed ? 1 : 0); }
})();
