# Course assignment notes

## Session 3: an agent

1. **The model is called in a loop, each query with all past interaction**: `run()` in `extension/isa/agent.js`.
2. **The reasoning chain is shown**: each step in the chat has its thought, tool call and result (`addStep`, `stepResult` in
   `extension/isa/panel.js`).
3. **Custom tools** (fifteen): `TOOLS` in `extension/isa/agent.js` and `extension/isa/sources.js`, each with a name, a described schema and errors that say
   what to do instead (`toolError`).
4. **Something a model can't do alone**: count what is said in this video, see a frame of it, check a claim against
   Wikipedia, calculate exactly, watch the playback for a moment, and turn a video into checked notes in Notion from several sources.
5. **The logs**: complete conversations of recorded runs with Gemini Helium are in [`logs/`](logs/). The README lists the tools each one used.

Tests: `tests/isa-agent.test.js`, `tests/isa-sources.test.js`, `node tests/browser/agent.js`, `node tests/browser/notes.js`.

## Session 2: structured replies

1. **Streaming**: the reply appears while it arrives (`extension/isa/providers.js` reads the provider's stream,
   `extension/isa/stream.js` pulls the answer out of the unfinished JSON, the panel shows it).
2. **JSON that follows a schema, validated, one retry with the error**: `extension/isa/schema.js`
   (`REPLY_SCHEMA`, sent to the model as its output format, and `validate()`, which checks every reply),
   `extension/isa/brain.js` (`ask()`: on a failed check it sends the exact error back once, never a third time).
   In the chat, with Reply inspector on, each answer has a "JSON ✓ valid" / "valid after 1 retry" /
   "✗ rejected twice" tag that opens the raw JSON. The inspector's "Break the next reply" damages a reply on
   purpose to show the rejected case.
3. **Two models compared**: the Compare button in Isa's panel sends one question (with the frame on screen) to
   two models at once and shows each answer with its time to first text, total time, tokens, cost and JSON
   check. For a fixed task set there is also `tools/baseline.js` in the terminal (`extension/isa/baseline.js`:
   12 tasks with checks, and the price table used for cost).

Tests: `bash tests/run.sh` (includes `tests/isa-baseline.test.js`), `node tests/browser/isa.js` and
`node tests/browser/compare.js`.
