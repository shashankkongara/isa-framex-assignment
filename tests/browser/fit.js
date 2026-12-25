// Isa's panel always lies inside the visible part of the player, with its header and input box in view.
// Run: node tests/browser/fit.js   (SHOTS=dir keeps a screenshot of each window size)
const path = require('path'), fs = require('fs'), os = require('os'), { chromium } = require('playwright');
const HERE = __dirname, EXT = path.join(HERE, '..', '..', 'extension');
const SIZES = [[1280, 720], [1440, 900], [1512, 982], [1512, 763], [1024, 600]];
const CSS = `body{margin:0;min-height:2600px}#masthead-container{position:fixed;top:0;left:0;right:0;height:56px;background:#222;z-index:2020}
#movie_player{position:absolute!important;margin:0!important;max-width:none!important}#movie_player video{width:100%!important;height:100%!important}
.m-normal #movie_player{top:80px;left:24px;width:min(1280px,calc(100vw - 460px))!important;height:auto!important;aspect-ratio:16/9}
.m-theatre #movie_player{top:56px;left:0;width:100vw!important;height:min(56.25vw,calc(100vh - 169px))!important}
.m-fullscreen #movie_player{top:0;left:0;width:100vw!important;height:100vh!important}`;
(async () => {
  const html = fs.readFileSync(path.join(HERE, 'youtube.html'), 'utf8'), clip = fs.readFileSync(path.join(HERE, 'clip.mp4')); let bad = 0, n = 0;
  await Promise.all(SIZES.map(async ([W, H]) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fit-')), ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, viewport: { width: W, height: H }, args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT, '--no-proxy-server'] });
    await ctx.route('https://www.youtube.com/**', (r) => r.request().url().includes('/clip') ? r.fulfill({ status: 200, body: clip, headers: { 'Content-Type': 'video/mp4' } }) : r.fulfill({ status: 200, body: html, headers: { 'Content-Type': 'text/html' } }));
    const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    await sw.evaluate(() => new Promise((r) => chrome.storage.local.set({ isaSettings: { provider: 'gemini', keys: { gemini: 'k' } } }, r)));
    const p = await ctx.newPage(); await p.goto('https://www.youtube.com/watch?v=p'); await p.waitForSelector('.isa-ask-btn', { state: 'attached', timeout: 15000 }); await p.addStyleTag({ content: CSS });
    await p.evaluate(() => { if (!document.getElementById('masthead-container')) { const m = document.createElement('div'); m.id = 'masthead-container'; document.body.appendChild(m); } document.body.className = 'm-theatre'; });
    await p.evaluate(() => document.querySelector('.isa-ask-btn').click()); await p.waitForTimeout(700);
    const inside = (sel) => p.evaluate((sel) => { const el = document.getElementById('isa-ask-host').shadowRoot; if (sel) { const b = el.querySelector(sel); if (b) b.click(); } }, sel);
    const check = async (name, scrolled) => { await p.evaluate(() => dispatchEvent(new Event('resize'))); await p.waitForTimeout(650); n++;
      const v = await p.evaluate(() => { const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((x) => Math.round(x * 10) / 10); }, root = document.getElementById('isa-ask-host').shadowRoot, pl = box(document.getElementById('movie_player')), fs = !!document.fullscreenElement;
        const see = fs ? [0, 0, innerWidth, innerHeight] : [Math.max(0, pl[0]), Math.max(56, pl[1]), Math.min(innerWidth, pl[2]), Math.min(innerHeight, pl[3])], bar = root.querySelector('.bar'), panel = root.querySelector('.panel');
        return { see, panel: box(panel), head: box(root.querySelector('.head')), bar: bar.offsetParent === null && !bar.offsetHeight ? null : box(bar), cls: panel.className, zoom: devicePixelRatio }; });
      // Almost nothing of the player left in view: the panel stays inside the window instead.
      if (v.see[3] - v.see[1] < 170) v.see = [0, 0, 1e5, H / v.zoom];
      const within = (a, b) => a[0] >= b[0] - 1 && a[1] >= b[1] - 1 && a[2] <= b[2] + 1 && a[3] <= b[3] + 1, ok = within(v.panel, v.see) && within(v.head, v.panel) && (!v.bar || within(v.bar, v.panel));
      if (!ok) { bad++; console.log('NOT ok ', W + 'x' + H, name, JSON.stringify(v)); } return v; };
    for (const zoom of [1, 1.25]) { await sw.evaluate(async (z) => { for (const t of await chrome.tabs.query({ url: 'https://www.youtube.com/*' })) await chrome.tabs.setZoom(t.id, z); }, zoom); await p.waitForTimeout(300);
      for (const mode of ['normal', 'theatre', 'fullscreen']) {
        await p.evaluate(async (m) => { document.body.className = 'm-' + m; scrollTo(0, 0); }, mode);
        if (mode === 'fullscreen') { await p.evaluate(() => { const b = document.createElement('button'); b.id = 'go'; b.style.cssText = 'position:fixed;left:0;top:60px;width:40px;height:40px;z-index:2147483647'; b.onclick = () => document.getElementById('movie_player').requestFullscreen(); document.getElementById('movie_player').appendChild(b); }); await p.locator('#go').click(); await p.waitForFunction(() => document.fullscreenElement); }
        const tag = mode + ' ' + zoom * 100 + '%'; await check(tag + ' first screen');
        if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `fit-${W}x${H}-${mode}-${zoom}.png`) });
        await inside('[aria-label="Settings"]'); await check(tag + ' settings'); await inside('[aria-label="Settings"]');
        await inside('.agent'); await check(tag + ' agent'); await inside('.agent');
        await inside('[aria-label^="Compare"]'); await check(tag + ' compare'); await inside('[aria-label^="Compare"]');
        if (mode !== 'fullscreen') { await p.evaluate(() => scrollTo(0, 90)); await check(tag + ' scrolled'); }
        else { await p.evaluate(() => { document.getElementById('go').remove(); return document.exitFullscreen(); }); await p.waitForTimeout(300); }
      } }
    await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log('done', W + 'x' + H);
  }));
  console.log(bad ? 'FAIL ' + bad + ' of ' + n : 'PASS ' + n + ' placements'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL', e.message); process.exit(1); });
