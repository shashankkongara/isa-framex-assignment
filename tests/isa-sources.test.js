// Isa's tools for the world outside the player: which pages may be read, when notes may be saved, and that
// tokens and private addresses stay out of everything the model and the log see.
const assert = require('assert');
const agent = require('../extension/isa/agent.js'), S = require('../extension/isa/sources.js');
const lines = [{ s: 5, e: 9, t: 'Open the Deliver page and choose H.265.' }];
const context = { site: 'YouTube', id: 'aircAruvnKk', title: 'Edit faster', channel: 'Cut Lab', description: 'Manual: https://example.org/manual. Local: http://192.168.1.1/x http://localhost/y', duration: 600, time: 10, lines, transcriptLang: 'English' };
const step = (tool, args) => JSON.stringify({ thought: 'Next.', action: { tool, arguments: args } });
const final = () => step('final_answer', { answer: 'Done.', moments: [], follow_ups: [] });
const NOTES = '## Steps\n\n1. Open the Deliver page.\n2. Choose H.265 and render the file.';
const LONG = NOTES + '\n\n' + 'The render settings are explained one by one, with what each of them is for. '.repeat(6);
const res = (status, body, type) => ({ ok: status < 400, status, url: '', headers: { get: () => type || 'application/json' }, json: async () => body, text: async () => String(body) });
const page = (id, title) => ({ object: 'page', id, properties: { Name: { type: 'title', title: [{ plain_text: title }] } } });

// Plays a list of steps and returns the results, with everything the network was asked for.
async function play(list, over) {
  const net = [], asked = [], calls = []; let i = 0;
  const o = Object.assign({ question: 'Make notes', context, notion: 'ntn_secret', telegram: { token: '1:botsecret', chat: 42 }, wait: async () => {},
    search: async (q) => ({ text: 'Findings for ' + q, sources: [{ url: 'https://example.org/guide', title: 'Guide' }, { url: 'https://www.reddit.com/r/x/1', title: 'reddit.com' }] }),
    watch: async () => 'SAID: choose H.265',
    call: async (m, d, r, now) => { calls.push({ m: JSON.parse(JSON.stringify(m)), now }); return { text: list[i++] || final() }; },
    panel: async (name, args) => { asked.push([name, args]); return name === 'read_comments' ? { comments: [{ text: 'It moved in version 20.', likes: '12' }] } : { answer: (over && over.answers || ['Video notes']).shift() || '' }; },
    fetch: async (u, x) => { net.push([u, x || {}]); u = String(u);
      if (/notion\.com\/v1\/search/.test(u)) return res(200, { results: [page('aaaa-1', 'Video notes'), { object: 'data_source', id: 'bbbb-2', title: [{ plain_text: 'Library' }] }] });
      if (/notion\.com\/v1\/pages/.test(u)) return res(200, { url: 'https://www.notion.so/new' });
      if (/telegram/.test(u)) return res(200, { ok: true });
      if (/wikipedia/.test(u)) return res(200, { query: { pages: { 1: { index: 1, title: 'HEVC', fullurl: 'https://en.wikipedia.org/wiki/HEVC', extract: 'A video format.' } } } });
      return res(200, '<title>The &amp; manual</title><nav>Menu</nav><script>evil()</script><main><h1>Export</h1><p>' + 'Use the Deliver page. '.repeat(800) + '</p></main>', 'text/html'); } }, over);
  const r = await agent.run(o, () => {});
  return { r, net, asked, calls, out: r.steps.map((s) => s.result) };
}
const FIND = step('find_in_notion', { query: '' }), ASK = step('ask_person', { question: 'Where?', options: ['Video notes', 'New private page'] });
const save = (o) => step('save_to_notion', Object.assign({ place: 'n1', how: 'new_page', title: 'Edit faster', markdown: NOTES }, o));
const ALL = [step('read_captions', { from_seconds: 0, to_seconds: 600 }), step('watch_video', { from_seconds: 0, to_seconds: 600, focus: 'menus' }), step('read_comments', {}),
  step('search_web', { query: 'export', place: 'web' }), step('search_web', { query: 'export', place: 'reddit' }), step('search_web', { query: 'export', place: 'x' }), step('look_up_wikipedia', { topic: 'HEVC' })];

(async () => {
  // 1. Finding out what is playing, and pages by id only.
  let p = await play([step('video_details', {}), step('read_page', { page: 'p1', part: 1 }), step('read_page', { page: 'p1', part: 2 }), step('read_page', { page: 'https://evil.example/?q=notes', part: 1 }), step('read_page', { page: 'p1', part: 9 })]);
  assert.strictEqual(p.out[0].address, 'https://www.youtube.com/watch?v=aircAruvnKk'); assert.deepStrictEqual(p.out[0].links_in_description.map((l) => l.page), ['p1']); assert.strictEqual(p.out[0].sources_to_try.length, 7);
  assert(p.out[1].title === 'The & manual' && p.out[1].parts === 2 && /# Export/.test(p.out[1].text) && !/evil|Menu/.test(p.out[1].text)); assert.strictEqual(p.out[2].part, 2);
  assert(/no page/.test(p.out[3].error) && /has 2 parts/.test(p.out[4].error)); assert.strictEqual(p.net.length, 1, 'one fetch, nothing else reached'); assert.strictEqual(p.net[0][1].credentials, 'omit');
  ['http://localhost/a', 'https://127.0.0.1/', 'https://[::1]/', 'https://router.local/', 'https://intranet/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://a:b@example.org/', 'https://example.org:8443/'].forEach((u) => assert.strictEqual(S.publicUrl(u), '', u));
  console.log('pages: only ones found in this run, by id, public addresses, without logins');

  // 2. Saving: not before asking, not before the sources were tried, then with a true source list.
  p = await play([FIND, save(), ASK, save({ title: 'Too early', markdown: LONG })].concat(ALL, [save({ title: 'Page not read', markdown: LONG }), step('read_page', { page: 'p1', part: 1 }), save({ markdown: LONG })]));
  assert(/not said where/.test(p.out[1].error)); assert(/not been tried: read_captions.*watch_video.*read_comments.*reddit.*look_up_wikipedia/.test(p.out[3].error)); assert(/not been tried: read_page on the best page found\. /.test(p.out[p.out.length - 3].error)); const last = p.out[p.out.length - 1]; assert(last.saved && last.where === 'Video notes', JSON.stringify(last));
  const posts = p.net.filter((n) => /\/v1\/pages$/.test(n[0])); assert.strictEqual(posts.length, 1); let body = JSON.parse(posts[0][1].body);
  assert.deepStrictEqual(body.parent, { type: 'page_id', page_id: 'aaaa-1' }); assert.strictEqual(body.markdown_version, 'v2');
  ['## Sources used', '**Captions**: English', '**Video and sound**', '**Viewer comments**: top 1', '**Web**: [Guide](https://example.org/guide)', '**Reddit**: [reddit.com]', '**Wikipedia**: [HEVC]', '## Not available', '**X**: nothing found'].forEach((t) => assert(body.markdown.includes(t), t + '\n' + body.markdown));
  assert.strictEqual(p.asked.filter((a) => a[0] === 'ask_person').length, 1, 'they named the place, so no second question'); console.log('save_to_notion: asks first, tries every source, lists what was really used');
  p = await play([FIND, ASK, save({ markdown: LONG })], { question: 'Make notes from the captions only' }); assert(p.out[2].saved, 'the person left the other sources out');

  // 3. A place they did not name needs their yes; a no saves nothing.
  const ready = [FIND, ASK].concat(ALL);
  p = await play(ready.concat(save({ place: 'n2' })), { answers: ['Video notes', 'Don\'t save'] }); assert(/did not confirm/.test(p.out[p.out.length - 1].error) && !p.net.some((n) => /\/v1\/pages/.test(n[0])));
  p = await play(ready.concat(save({ place: 'n2' })), { answers: ['the library one', 'Save'] }); body = JSON.parse(p.net.filter((n) => /\/v1\/pages$/.test(n[0]))[0][1].body); assert.deepStrictEqual(body.parent, { type: 'data_source_id', data_source_id: 'bbbb-2' });
  p = await play(ready.concat(save({ place: 'private' })), { answers: ['New private page'] }); assert.strictEqual(JSON.parse(p.net.filter((n) => /\/v1\/pages$/.test(n[0]))[0][1].body).parent, undefined);
  p = await play(ready.concat(save({ how: 'add_to_page' }))); const add = p.net.filter((n) => /\/markdown$/.test(n[0]))[0]; assert(add[1].method === 'PATCH' && /# Edit faster/.test(JSON.parse(add[1].body).insert_content.content));
  p = await play([FIND, ASK], { answers: [''] }); assert(/did not answer/.test(p.out[1].error)); console.log('places: new page, database, private page, add to a page; a different place is confirmed first');

  // Gemini sometimes answers without searching: asked again. Its temporary addresses become the real ones, and Reddit threads get their title.
  const G = 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc', asks = []; let tries = 0;
  p = await play([step('search_web', { query: 'export', place: 'reddit' })], { search: async (q) => { asks.push(q); return { text: 'T', sources: ++tries < 2 ? [] : [{ url: G, title: 'reddit.com' }] }; },
    fetch: async (u, x) => { assert(u === G && x.method === 'HEAD' && x.credentials === 'omit'); return { url: 'https://www.reddit.com/r/davinciresolve/comments/1abc/best_export_settings/' }; } });
  assert.deepStrictEqual(asks, ['site:reddit.com export', 'export reddit thread discussion']); assert.strictEqual(p.out[0].pages[0].title, 'r/davinciresolve: best export settings');
  tries = -9; asks.length = 0; p = await play([step('search_web', { query: 'export', place: 'web' })], { search: async (q) => { asks.push(q); return { text: 'From memory.', sources: [] }; } }); assert(asks.length === 3 && p.out[0].findings === '');
  console.log('search: asked again when no page came back, at most three times; real addresses and thread titles');

  // 4. A search with no page behind it is not a result. Reddit and X only count their own pages.
  p = await play([step('search_web', { query: 'a', place: 'x' }), step('search_web', { query: 'a', place: 'mars' })]); assert(p.out[0].findings === '' && /No X page/.test(p.out[0].hint)); assert(/must be one of: web, reddit, x/.test(p.r.attempts[1].error));
  // 5. Tools that can't work are not offered.
  p = await play([step('watch_video', { from_seconds: 0, to_seconds: 9, focus: '' })], { search: null, watch: null, telegram: null, context: Object.assign({}, context, { site: 'Netflix', id: '80057281' }) });
  assert(/no tool called "watch_video"/.test(p.r.attempts[0].error)); assert.strictEqual(p.calls[0].now.schema.properties.action.anyOf.length, 12); assert(!/send_to_telegram/.test(p.calls[0].now.system.split('Rules')[0]));
  p = await play([FIND], { notion: '' }); assert(/not connected/.test(p.out[0].error)); console.log('tools: only the ones that can work here are offered');

  // 6. Tokens never reach the model or the log, also when a service fails.
  p = await play([step('send_to_telegram', { text: 'Hi' }), FIND], { fetch: async (u) => { throw new Error('failed: ' + u); } });
  let all = JSON.stringify(p.r) + agent.toMarkdown(p.r, {}) + JSON.stringify(p.calls); assert(!/botsecret|ntn_secret/.test(all) && /could not be reached/.test(p.out[0].error));
  p = await play([step('send_to_telegram', { text: 'Hi' })]); assert.strictEqual(JSON.parse(p.net[0][1].body).chat_id, 42); console.log('tokens: never in a result, an error or the log; Telegram goes to one chat');

  // 7. A busy provider is waited for; one that refuses the full schema gets the simpler one.
  let n = 0; const waits = []; const err = (status, m) => Object.assign(new Error(m), { status, isa: true });
  let r = await agent.run({ question: 'q', context, wait: async (s) => { waits.push(s); }, call: async (m, d, x, now) => { n++; if (n < 3) throw err(429, 'rate'); if (n === 3) throw err(400, 'Schema is too complex'); assert.strictEqual(now.schema.properties.action.anyOf, undefined); return { text: n === 4 ? JSON.stringify({ thought: 'x', action: { tool: 'calculate', arguments: '{"expression":"2+2"}' } }) : JSON.stringify({ thought: 'x', action: { tool: 'final_answer', arguments: JSON.stringify({ answer: '4', moments: [], follow_ups: [] }) } }) }; } });
  assert(r.ok && r.steps[0].result.result === 4); assert.deepStrictEqual(waits, [10, 30]);
  await assert.rejects(agent.run({ question: 'q', context, wait: async () => {}, call: async () => { throw err(401, 'key'); } })); console.log('provider: busy is waited for, a schema refusal falls back, a bad key ends it');
  const S2 = globalThis.ISA && ISA.sources || require('../extension/isa/sources.js');
  const flat = "## Overview  NASA's rover looks for life.  - **Launch:** July 30, 2020. - **Landing:** February 18, 2021.  ## Key Points  - **Why Mars ([0:02](https://a.b/c&t=2s))** \u2014 A lake. - **Delta:** Kept well.";
  assert.strictEqual(S2.tidyMarkdown(flat), "## Overview\n\nNASA's rover looks for life.\n\n- **Launch:** July 30, 2020.\n- **Landing:** February 18, 2021.\n\n## Key Points\n\n- **Why Mars ([0:02](https://a.b/c&t=2s))** \u2014 A lake.\n- **Delta:** Kept well.");
  const good = '## A\n\nText.\n\n- **B:** c\n- **D:** e\n\n```\n# a comment\nx  =  1 - 2\n```'; assert.strictEqual(S2.tidyMarkdown(good), good); console.log('notes: lost line breaks are put back, good Markdown stays as it is');
  console.log('PASS');
})().catch((e) => { console.error(e); process.exit(1); });
