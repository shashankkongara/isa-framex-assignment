// A stand-in for the model providers, so Isa can be tested without a key. It speaks enough of the Gemini,
// Ollama, Claude and OpenAI streaming formats to answer, and keeps a log of what it was sent.
// Run alone: node tests/isa-stub.js [port]   (then point a provider at http://127.0.0.1:8765)
// Its answers start with "[Test server]" so they can never be mistaken for a real one.
const http = require('http');

// The baseline task set (extension/isa/baseline.js). The "lite" stand-in gets two of them wrong: the first
// mute reply is wrapped in prose (fixed by the retry) and the Spanish question is answered in English.
function baselineReply(q, lite, rejectedBefore) {
  const r = (answer, o) => JSON.stringify(Object.assign({ answer: '[Test server] ' + answer, moments: [], actions: [], follow_ups: [] }, o || {}));
  const a = (type, value, text) => ({ actions: [{ type, value: value || 0, text: text || '' }] });
  if (/^catch me up on what i missed/.test(q)) return r('Tide pools form as the tide goes out; barnacles, mussels and limpets hold on, and hermit crabs trade shells.', { moments: [{ seconds: 48, label: 'Tide pools form' }, { seconds: 540, label: 'Hermit crabs' }] });
  if (/narrator just say about limpets/.test(q)) return r('"Limpets clamp down so hard that a person cannot pull them off the rock."', { moments: [{ seconds: 365, label: 'Limpets' }] });
  if (/^pause the video\.$/.test(q)) return r('Paused.', a('pause'));
  if (/part about sea stars/.test(q)) return r('Here are the sea stars.', a('seek', 812));
  if (/one and a half times speed/.test(q)) return r('Playing at 1.5x.', a('set_speed', 1.5));
  if (/spanish subtitles/.test(q)) return r('Spanish subtitles on.', a('set_captions', 0, 'Spanish'));
  if (/talk about the octopus/.test(q)) return r('The octopus comes up later.', { moments: [{ seconds: 1050, label: 'The octopus hunts' }] });
  if (/^what did he just say\?$/.test(q)) return r('This video has no captions I can read, so I can\'t tell what was said.');
  if (/skip ahead 30 seconds/.test(q)) return r('Skipped 30 seconds.', a('skip', 30));
  if (/de qu. trata este video/.test(q)) return lite ? r('It is about life in tide pools.') : r('Trata de la vida en las charcas de marea y de los animales que viven entre las mareas.');
  if (/^mute it\.$/.test(q)) return lite && !rejectedBefore ? 'Here you go: ' + r('Muted.', a('mute')) : r('Muted.', a('mute'));
  if (/what exactly is a tide pool/.test(q)) return r('A pool of sea water left in the rock when the tide goes out.', { follow_ups: ['Why do limpets clamp down?', 'What lives in a tide pool?'] });
  return null;
}

function replyFor(question, rejectedBefore, picture, anyPicture, lite) {
  const q = String(question).toLowerCase();
  const b = baselineReply(q.trim().split('\n')[0].trim(), lite, rejectedBefore);
  if (b) return b;
  const say = (a) => JSON.stringify({ answer: '[Test server] ' + a, moments: [], actions: [], follow_ups: [] });
  // Questions about the picture: ask to look when none came, describe it when one did.
  if (/anything odd|who is this|what colou?r/.test(q)) {
    if (/no picture can be taken/.test(q)) return say('This video\'s picture can\'t be read.');
    return picture ? say('I can see colour bars.') : JSON.stringify({ answer: '', moments: [], actions: [{ type: 'look', value: 0, text: '' }], follow_ups: [] });
  }
  if (/and the first one/.test(q)) return say(anyPicture ? 'Still the colour bars.' : 'I have no picture.');
  const base = { answer: '[Test server] You are 12 minutes in. Tide pools form where rock traps the tide.', moments: [{ seconds: 48, label: 'Tide pools form' }, { seconds: 375, label: 'Limpets return home' }], actions: [], follow_ups: ['What did she just say?'] };
  if (/^pause the video/.test(q)) return JSON.stringify({ answer: '[Test server] Paused.', moments: [], actions: [{ type: 'pause', value: 0, text: '' }], follow_ups: [] });
  if (/go to the part/.test(q)) return JSON.stringify({ answer: '[Test server] Jumped to the limpets.', moments: [], actions: [{ type: 'seek', value: 375, text: '' }], follow_ups: [] });
  // A model that gets the format wrong on its own the first time, and right after being told.
  if (/get it wrong/.test(q) && !rejectedBefore) return 'Sure! ' + JSON.stringify(base);
  return JSON.stringify(base);
}
// The agent: a scripted worker that takes its next step from the tool results it has been sent so far, so it
// also shows that every call carries the whole conversation.
function agentReply(msgs) {
  const at = msgs.map((m) => /REQUEST\n/.test(m.text)).lastIndexOf(true), q = msgs[at].text.split('REQUEST\n').pop().toLowerCase();
  const got = msgs.slice(at + 1).filter((m) => /^TOOL RESULT /.test(m.text)), n = got.length;
  const data = (i) => JSON.parse(got[i].text.split('\n')[1]);
  const step = (thought, tool, args) => JSON.stringify({ thought, action: { tool, arguments: args } });
  const end = (answer, moments) => step('I have what I need.', 'final_answer', { answer: '[Test server] ' + answer, moments: moments || [], follow_ups: [] });
  if (/make notes/.test(q)) {
    // The whole way: identify, ask where, collect from every source, try to save too early once, save, send.
    const names = got.map((g) => g.text.split('\n')[0].replace('TOOL RESULT ', '')), has = (t) => names.includes(t), res = (t) => data(names.lastIndexOf(t));
    const NOTES = '## Main idea\n\nRock traps the falling tide and makes a pool.\n\n## Steps\n\n1. Walk out at low tide.\n2. Look, and leave the limpets where they are.\n\n## To check\n\n- How far a limpet travels.';
    const save = { place: 'n1', how: 'new_page', title: 'Between the Tides', markdown: NOTES };
    if (!has('video_details')) return step('Find out what is playing and which sources it could have.', 'video_details', {});
    if (!has('find_in_notion')) return step('Look for places in Notion to offer.', 'find_in_notion', { query: '' });
    if (!has('ask_person')) return step('Ask where the notes should go before starting the long part.', 'ask_person', { question: 'Where should I save the notes?', options: res('find_in_notion').places.map((p) => p.title).concat('New private page') });
    if (!has('read_captions')) return step('Read everything that is said.', 'read_captions', { from_seconds: 0, to_seconds: 1450 });
    if (!has('save_to_notion')) return step('Save what I have.', 'save_to_notion', Object.assign({}, save, { markdown: NOTES + '\n\n' + 'Limpets graze at high tide and come home before the water leaves. '.repeat(6) }));
    if (!has('watch_video')) return step('Check the captions against the video itself.', 'watch_video', { from_seconds: 0, to_seconds: 1450, focus: 'names of animals' });
    if (!has('read_comments')) return step('See what viewers corrected.', 'read_comments', {});
    const places = msgs.slice(at + 1).filter((m) => /"search_web"/.test(m.text)).map((m) => JSON.parse(m.text).action.arguments.place);
    for (const p of ['web', 'reddit', 'x']) if (!places.includes(p)) return step('Look on ' + p + '.', 'search_web', { query: 'Between the Tides limpets', place: p });
    if (!has('read_page')) return step('Read the best page in full.', 'read_page', { page: 'p2', part: 1 });
    if (!has('look_up_wikipedia')) return step('Check the homing claim.', 'look_up_wikipedia', { topic: 'Limpet' });
    if (names.filter((t) => t === 'save_to_notion').length < 2) return step('Every source is in. Save the finished notes.', 'save_to_notion', Object.assign({}, save, { markdown: NOTES + '\n\n- A viewer says the scar is called a home scar.' }));
    if (/telegram/.test(q) && !has('send_to_telegram')) return step('Tell their phone.', 'send_to_telegram', { text: 'Your notes on Between the Tides are in Notion.' });
    return end(res('save_to_notion').saved ? 'Your notes are in Notion, in ' + res('save_to_notion').where + ': https://www.notion.so/made-up-by-the-model' : 'Not saved.');
  }
  if (/look and remind/.test(q)) {
    if (n === 0) return step('First find where the anemone comes up.', 'search_captions', { query: 'anemone' });
    if (n === 1) return step('See what is on screen there.', 'look_at_frame', { seconds: data(0).matches[0].seconds });
    if (n === 2) return step('Set the reminder just before it.', 'remind_at', { seconds: data(0).matches[0].seconds - 10, note: 'The anemone is coming up' });
    return end(got[1].picture ? 'I saw the picture and set a reminder.' : 'No picture came.', [{ seconds: 900, label: 'The anemone' }]);
  }
  if (/loop forever/.test(q)) return step('Again.', 'search_captions', { query: 'limpet' });
  if (/get it wrong/.test(q) && !msgs.some((m) => /Your reply was rejected/.test(m.text))) return step('Guessing.', 'web_browse', { url: 'x' });
  if (n === 0) return step('First find what the video says about limpets.', 'search_captions', { query: 'limpet' });
  if (n === 1) return step('Read around the second mention to get the exact claim.', 'read_captions', { from_seconds: 700, to_seconds: 900 });
  if (n === 2) return step('Check the homing claim outside the video.', 'look_up_wikipedia', { topic: 'Limpet homing' });
  if (n === 3) return step('Work out how often limpets are mentioned.', 'calculate', { expression: data(0).times_said + ' / (1450 / 60)' });
  return end('The claim holds up: limpets do return home. They are mentioned ' + data(0).times_said + ' times, ' + data(3).result.toFixed(2) + ' a minute.', [{ seconds: 752, label: 'The claim' }]);
}
function chunks(s, n) { const out = []; for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n)); return out; }

function start(port) {
  const log = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
      if (req.url === '/_log') { res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors)); return res.end(JSON.stringify(log)); }
      if (req.url === '/_reset') { log.length = 0; res.writeHead(200, cors); return res.end('ok'); }
      if (req.method === 'GET' && /^\/v1beta\/models/.test(req.url)) { res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors)); return res.end(JSON.stringify({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-test-stub', supportedGenerationMethods: ['generateContent'] }] })); }
      if (req.method === 'GET' && req.url === '/api/tags') { res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors)); return res.end(JSON.stringify({ models: [{ name: 'llama-test:latest' }] })); }
      let j = {}; try { j = JSON.parse(body || '{}'); } catch (e) { /* logged as text */ }
      log.push({ url: req.url, headers: req.headers, body: j });
      if (/:generateContent$/.test(req.url) && /"audio\/wav"/.test(body)) {
        // Writing out a recording: the stand-in always hears the same sentence.
        res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors));
        return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'What did Dr. Okonkwo-Reyes just say?' }] } }] }));
      }
      if (/:generateContent$/.test(req.url) && /"fileData"/.test(body)) {
        res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors));
        return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'SAID: Tide pools form where rock traps the falling tide.\nON SCREEN: Patella vulgata' }] } }] }));
      }
      if (/:generateContent$/.test(req.url)) {
        // The voice model: half a second of a soft tone as 16-bit PCM.
        const pcm = Buffer.alloc(24000); for (let i = 0; i < 12000; i++) pcm.writeInt16LE(Math.round(9000 * Math.sin(i / 8)), i * 2);
        res.writeHead(200, Object.assign({ 'content-type': 'application/json' }, cors));
        return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.toString('base64') } }] } }] }));
      }
      const key = req.headers['x-goog-api-key'] || req.headers['x-api-key'] || req.headers.authorization || '';
      if (/bad/.test(key)) { res.writeHead(401, Object.assign({ 'content-type': 'application/json' }, cors)); return res.end(JSON.stringify({ error: { message: 'API key not valid.' } })); }
      // Each message as { text, picture } whatever the provider's shape.
      const flat = (m) => {
        if (m.parts) return { text: m.parts.map((p) => p.text || '').join(''), picture: m.parts.some((p) => p.inlineData && /^image\//.test(p.inlineData.mimeType)), audio: m.parts.some((p) => p.inlineData && /^audio\//.test(p.inlineData.mimeType)) };
        if (Array.isArray(m.content)) return { text: m.content.map((p) => p.text || '').join(''), picture: m.content.some((p) => p.type === 'image' || p.type === 'input_image') };
        return { text: String(m.content || ''), picture: !!(m.images && m.images.length) };
      };
      const msgs = (j.contents || j.messages || j.input || []).map(flat);
      const all = msgs.map((m) => m.text).join('\n'), last = msgs.filter((m) => /QUESTION\n/.test(m.text)).pop() || { text: '' };
      const lite = /lite/.test(req.url + ' ' + (j.model || ''));
      let text = replyFor(last.audio ? 'Catch me up' : last.text.split('QUESTION\n').pop(), /Your reply was rejected/.test(all), last.picture, msgs.some((m) => m.picture), lite);
      if (msgs.some((m) => /REQUEST\n/.test(m.text))) text = agentReply(msgs);
      // Token counts as the real services report them: about four characters a token.
      const tin = Math.ceil(JSON.stringify(j).length / 4), tout = Math.ceil(text.length / 4);
      // A spoken question: the reply also says what was heard (a name the browser would get wrong).
      if (last.audio) { try { text = JSON.stringify(Object.assign({ heard: 'What did Dr. Okonkwo-Reyes just say?' }, JSON.parse(text))); } catch (e) { /* left as it is */ } }
      if (/streamGenerateContent/.test(req.url) && j.generationConfig && (j.generationConfig.responseModalities || []).indexOf('AUDIO') !== -1) {
        // The voice model, streamed: three pieces of a soft tone, the first two cut at an odd byte on purpose.
        const pcm = Buffer.alloc(36000); for (let i = 0; i < 18000; i++) pcm.writeInt16LE(Math.round(9000 * Math.sin(i / 8)), i * 2);
        res.writeHead(200, Object.assign({ 'content-type': 'text/event-stream' }, cors));
        for (const [a, b] of [[0, 11999], [11999, 24001], [24001, 36000]]) { res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: pcm.slice(a, b).toString('base64') } }] } }] }) + '\r\n\r\n'); await new Promise((r) => setTimeout(r, 40)); }
        return res.end();
      }
      if (msgs.some((m) => /^Search for: /.test(m.text))) text = JSON.stringify({ findings: '- Limpets return to a home scar (example.org)' });
      const parts = chunks(text, text.length > 1500 ? 200 : 9);
      const write = (s) => new Promise((r) => { res.write(s); setTimeout(r, 12); });
      if (/streamGenerateContent/.test(req.url)) {
        res.writeHead(200, Object.assign({ 'content-type': 'text/event-stream' }, cors));
        for (const p of parts) await write('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: p }] } }] }) + '\r\n\r\n');
        await write('data: ' + JSON.stringify({ usageMetadata: { promptTokenCount: tin, candidatesTokenCount: tout, thoughtsTokenCount: 10 }, candidates: [{ finishReason: 'STOP', groundingMetadata: j.tools ? { groundingChunks: [{ web: { uri: 'https://example.org/tide-pools', title: 'Tide pools' } }] } : undefined }] }) + '\r\n\r\n');
      } else if (req.url === '/api/chat') {
        res.writeHead(200, Object.assign({ 'content-type': 'application/x-ndjson' }, cors));
        for (const p of parts) await write(JSON.stringify({ message: { role: 'assistant', content: p }, done: false }) + '\n');
        await write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: tin, eval_count: tout }) + '\n');
      } else if (req.url === '/v1/messages') {
        res.writeHead(200, Object.assign({ 'content-type': 'text/event-stream' }, cors));
        await write('event: message_start\ndata: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: tin, output_tokens: 1 } } }) + '\n\n');
        if (j.tools) {
          // What a web search looks like: a line of talk, the search, its results, then the reply.
          await write('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me check.' } }) + '\n\n');
          await write('event: content_block_start\ndata: ' + JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'server_tool_use', id: 's1', name: 'web_search' } }) + '\n\n');
          await write('event: content_block_start\ndata: ' + JSON.stringify({ type: 'content_block_start', index: 2, content_block: { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://example.org/tide-pools', title: 'Tide pools' }] } }) + '\n\n');
        }
        for (const p of parts) await write('event: content_block_delta\ndata: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: p } }) + '\n\n');
        await write('event: message_delta\ndata: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: tout } }) + '\n\n');
      } else if (req.url === '/v1/responses') {
        res.writeHead(200, Object.assign({ 'content-type': 'text/event-stream' }, cors));
        for (const p of parts) await write('event: response.output_text.delta\ndata: ' + JSON.stringify({ type: 'response.output_text.delta', delta: p }) + '\n\n');
        await write('event: response.completed\ndata: ' + JSON.stringify({ type: 'response.completed', response: { usage: { input_tokens: tin, output_tokens: tout }, output: j.tools ? [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', annotations: [{ type: 'url_citation', url: 'https://example.org/tide-pools', title: 'Tide pools' }] }] }] : [] } }) + '\n\n');
      } else { res.writeHead(404, cors); }
      res.end();
    });
  });
  return new Promise((resolve) => server.listen(port || 0, '127.0.0.1', () => resolve({ server, log, port: server.address().port, url: 'http://127.0.0.1:' + server.address().port })));
}
module.exports = { start, replyFor };
if (require.main === module) start(Number(process.argv[2]) || 8765).then((s) => console.log('Isa test server on ' + s.url));
