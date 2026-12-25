// The real helper with the stand-in KeyDeck, and with a stand-in for the internet that writes down what it was sent.
const path = require('path'), fs = require('fs'), { front, worker } = require('../../tools/keydeck/helper.js');
if (process.argv[2] === 'worker') {
  const enc = new TextEncoder(), sse = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
  const fetchFn = async (url, init) => {
    fs.appendFileSync(path.join(process.env.FAKE_DIR, 'calls'), JSON.stringify({ url, headers: init.headers, method: init.method }) + '\n');
    if (/slow/.test(url)) return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('first')); init.signal.addEventListener('abort', () => { fs.writeFileSync(path.join(process.env.FAKE_DIR, 'aborted'), '1'); c.error(new Error('x')); }); } }));
    if (/pageSize/.test(url)) return new Response('x'.repeat(250000));
    if (/generativelanguage/.test(url)) return new Response(sse({ candidates: [{ content: { parts: [{ text: JSON.stringify({ answer: 'Answered with a key from KeyDeck \u2713', moments: [], actions: [], follow_ups: [] }) }] } }] }), { headers: { 'content-type': 'text/event-stream' } });
    return new Response(JSON.stringify({ echo: init.headers.authorization || url }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  worker({ env: process.env, input: process.stdin, output: process.stdout, fetchFn, exit: (c) => process.exit(c) });
} else front({ keydeck: path.join(__dirname, 'keydeck'), workerCommand: [process.execPath, __filename, 'worker'], input: process.stdin, output: process.stdout, exit: (c) => process.exit(c), idle: +process.env.FAKE_IDLE || 0 });
