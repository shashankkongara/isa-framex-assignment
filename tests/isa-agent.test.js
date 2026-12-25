// Isa's agent: the loop, the tools, and what happens when a step goes wrong.
const assert = require('assert');
const agent = require('../extension/isa/agent.js');
const lines = [[48, 'Tide pools form where rock traps the falling'], [52, 'tide. Limpets graze at high tide.'], [752, 'A limpet always comes home.'], [900, 'The anemone is waiting.']].map(([s, t]) => ({ s, e: s + 4, t }));
const context = { site: 'YouTube', title: 'Between the Tides', duration: 1450, time: 758, lines };
const step = (tool, args, thought) => JSON.stringify({ thought: thought || 'Next.', action: { tool, arguments: args } });
const final = (answer, moments) => step('final_answer', { answer, moments: moments || [], follow_ups: [] });
function model(replies) {
  const calls = [];
  return { calls, call: async (messages, onDelta) => { calls.push(JSON.parse(JSON.stringify(messages))); const r = typeof replies === 'function' ? replies(calls.length) : replies[calls.length - 1]; for (let i = 0; i < r.length; i += 9) onDelta(r.slice(i, i + 9)); return { text: r, usage: { input: 100, output: 10 } }; } };
}
const wiki = async () => ({ ok: true, json: async () => ({ query: { pages: { 7: { index: 2, title: 'Patella', fullurl: 'https://en.wikipedia.org/wiki/Patella', extract: 'A genus.' }, 9: { index: 1, title: 'Limpet', fullurl: 'https://en.wikipedia.org/wiki/Limpet', extract: 'Limpets return to a home scar.' } } } }) });
(async () => {
  // 1. The loop: several calls, one tool each, everything so far sent every time.
  let m = model([step('search_captions', { query: 'limpet' }), step('look_up_wikipedia', { topic: 'Limpet' }), step('calculate', { expression: '2 / (1450 / 60)' }), final('True.', [{ seconds: 752, label: 'The claim' }])]), seen = [];
  let r = await agent.run({ question: 'Check the limpet claim', context, call: m.call, fetch: wiki }, (t, d) => seen.push(t));
  assert(r.ok && r.calls === 4 && r.steps.length === 3 && r.reply.answer === 'True.');
  assert.deepStrictEqual(m.calls.map((c) => c.length), [1, 3, 5, 7]);
  m.calls.forEach((c, i) => { if (i) assert.deepStrictEqual(c.slice(0, m.calls[i - 1].length), m.calls[i - 1], 'call ' + (i + 1) + ' starts with all of the one before'); });
  assert(!/comes home/.test(m.calls[0][0].content) && /Captions: yes/.test(m.calls[0][0].content), 'the transcript is not given away: it has to be looked up');
  assert(/^TOOL RESULT search_captions\n/.test(m.calls[1][2].content) && /"times_said":2/.test(m.calls[1][2].content));
  assert.deepStrictEqual(seen.filter((t) => t !== 'delta'), ['step', 'stepResult', 'step', 'stepResult', 'step', 'stepResult']); assert(seen.includes('delta'));
  assert.strictEqual(r.sources[0].url, 'https://en.wikipedia.org/wiki/Limpet'); assert.deepStrictEqual(r.usage, { input: 400, output: 40 });
  console.log('loop: 4 model calls, 3 tools, each call carries everything before it');
  const log = agent.toMarkdown(r, { question: 'Check the limpet claim', title: 'Between the Tides', model: 'test', date: 'now' });
  assert.strictEqual((log.match(/^## Query /gm) || []).length, 4); assert.strictEqual((log.match(/^\*\*Tool result\*\*/gm) || []).length, 3);
  assert(/Tools used: search_captions → look_up_wikipedia → calculate/.test(log)); console.log('log: every query, response, tool call and result');

  // 2. Tool errors go back to the model with the way out, and it carries on.
  const run1 = async (tool, args, over) => { const x = model([step(tool, args), final('ok')]); const y = await agent.run(Object.assign({ question: 'q', context, call: x.call, fetch: wiki }, over), () => {}); return Object.assign({ ok: y.steps[0].ok }, y.steps[0].result); };
  assert(/at most|At most/.test((await run1('read_captions', { from_seconds: 0, to_seconds: 3000 }, { context: Object.assign({}, context, { duration: 4000 }) })).error));
  assert(/must be after/.test((await run1('read_captions', { from_seconds: 90, to_seconds: 20 })).error));
  assert(/runs from 0 to 1450/.test((await run1('look_at_frame', { seconds: 5000 })).error));
  assert(/already played/.test((await run1('remind_at', { seconds: 100, note: 'x' })).error));
  assert(/no captions/.test((await run1('search_captions', { query: 'x' }, { context: { duration: 100, lines: [] } })).error));
  assert(/could not be reached/.test((await run1('look_up_wikipedia', { topic: 'x' }, { fetch: async () => { throw new Error('offline'); } })).error));
  assert(/divides by zero/.test((await run1('calculate', { expression: '1/0' })).error));
  assert((await run1('search_captions', { query: 'whale' })).times_said === 0);
  assert.strictEqual((await run1('read_captions', { from_seconds: 0, to_seconds: 100 })).words, 14);
  console.log('tools: each failure says what is wrong and what to do instead');

  // 3. Replies that don't follow the format: sent back with the reason; two in a row end it.
  m = model([step('web_browse', { url: 'x' }), step('calculate', { expression: '2+2' }), final('4')]);
  r = await agent.run({ question: 'q', context, call: m.call });
  assert(r.ok && r.calls === 3 && r.steps.length === 1 && /no tool called "web_browse". The tools are: search_captions/.test(m.calls[1][2].content));
  m = model([step('calculate', { expr: '2+2' }), step('calculate', { expression: 4 })]);
  r = await agent.run({ question: 'q', context, call: m.call });
  assert(!r.ok && r.calls === 2 && /needs "expression"/.test(r.attempts[0].error) && /must be a string, but it is number/.test(r.attempts[1].error));
  m = model([final('x', [{ seconds: 9999, label: 'late' }]), final('x')]);
  r = await agent.run({ question: 'q', context, call: m.call }); assert(r.ok && /past the end/.test(r.attempts[0].error));
  console.log('format: unknown tool, wrong arguments and a bad final answer are sent back with the reason');

  // 4. No endless loop: a repeated call is refused, and the calls run out.
  m = model(() => step('search_captions', { query: 'limpet' }));
  r = await agent.run({ question: 'q', context, call: m.call });
  assert(!r.ok && r.calls === agent.MAX_CALLS && r.steps[0].ok && !r.steps[1].ok && /already made in step 1/.test(r.steps[1].result.error) && /ran out of steps/.test(r.error));
  assert(/use final_answer now/.test(m.calls[agent.MAX_CALLS - 1].slice(-1)[0].content)); console.log('no endless loop: repeats refused, stops at ' + agent.MAX_CALLS + ' calls');

  // 5. A picture is attached to its result and stays in later calls.
  m = model([step('look_at_frame', { seconds: 900 }), step('calculate', { expression: '1+1' }), final('Seen.')]);
  r = await agent.run({ question: 'q', context, call: m.call, panel: async () => ({ image: { mime: 'image/jpeg', data: 'AAAA' } }) });
  assert(r.ok && m.calls[1][2].image.data === 'AAAA' && m.calls[2][2].image.data === 'AAAA' && !/AAAA/.test(JSON.stringify(r.steps) + JSON.stringify(r.attempts))); console.log('look_at_frame: picture sent to the model, never written to steps or log');

  // 6. Phrase search and the calculator.
  const n = (q) => agent.findPhrase(lines, q).length;
  assert.deepStrictEqual([n('limpet'), n('Falling tide'), n('tide'), n('imp'), n('anemone')], [2, 1, 3, 0, 1]);
  const fib = 'exp(0)+exp(1)+exp(1)+exp(2)+exp(3)+exp(5)';
  assert(Math.abs(agent.calculate(fib) - 182.32) < 0.01, String(agent.calculate(fib)));
  assert.deepStrictEqual(['2^3^2', '-2^2', '2*-3', 'sum(1,2,3)/3', '10%4', '1.5e3+1', '2**10+sqrt(144)'].map(agent.calculate), [512, -4, -6, 2, 2, 1501, 1036]);
  ['2+', '(2', 'alert(1)', '2 $ 3', 'constructor(1)', '2 3'].forEach((x) => assert.throws(() => agent.calculate(x), (e) => e.tool === true, x)); console.log('phrases across lines, whole words; calculator without eval');

  // 7. The schema: strict everywhere, one branch per tool.
  (function walk(s) { if (s.type === 'object') { assert.strictEqual(s.additionalProperties, false); assert.deepStrictEqual(Object.keys(s.properties).sort(), s.required.slice().sort()); Object.values(s.properties).forEach(walk); } (s.anyOf || []).forEach(walk); if (s.items) walk(s.items); })(agent.STEP_SCHEMA);
  (function walk(s) { if (s.type === 'object') { assert.strictEqual(s.additionalProperties, false); Object.values(s.properties).forEach(walk); } })(agent.looseSchema(agent.TOOLS));
  assert.strictEqual(agent.TOOLS.length, 15); assert(agent.TOOLS.every((t) => t.description.length > 60 && Object.values(t.args).every((a) => a.description)));
  console.log('PASS');
})().catch((e) => { console.error(e); process.exit(1); });
