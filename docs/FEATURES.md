# Everything ISA FrameX does

The agent has its own summary in the [README](../README.md).

## Fill the frame
<img src="images/player-button.png" alt="The ISA FrameX button in the player" width="420">

| Do | Result |
|---|---|
| Click the FrameX button in the player | Zoom from the centre until the picture covers the player (or the screen in full screen), including black bars baked into the film |
| Scroll on the button, or `+` / `−` | Zoom 5% per step |
| `⌥ Option` `⇧ Shift` `B` | Fill on / off |

## The popup
<img src="images/popup.png" alt="The ISA FrameX popup" width="620">

Quality lock (Netflix keeps only the top-bitrate streams, YouTube always asks for the top resolution), fill,
eight aspect ratios, a 100–200% zoom slider and live stats (resolution, bitrate, VMAF, fps, codec, HDR / Dolby
Vision, buffer, dropped frames, audio). The bar at the top asks Isa; "In player" shows or hides Isa's button.

## Isa, the assistant
Click the sparkle button next to the FrameX button (or `⌥ Option` `⇧ Shift` `I`). In Isa's settings (sliders
icon) pick a provider and paste your key: **Gemini**, **Claude**, **OpenAI**, or **Ollama** (free, on your
computer; start it with `OLLAMA_ORIGINS="chrome-extension://*" ollama serve`). Keys stay in this browser.

**Optional: KeyDeck** (Chrome on a Mac). If you have the KeyDeck app, run `bash tools/keydeck/install.sh` once, reload the
extension and switch on **Use KeyDeck** at the bottom of Isa's settings. You approve with Touch ID, a small helper on the Mac
makes the calls, and no key enters the browser. It asks again after an hour without use, or when Chrome or the extension
restarts. Switch it off to use your pasted keys again.

<img src="images/isa-chat.png" alt="Isa answering in the player" width="380">

- **Ask anything about the video.** She reads the captions, answers as the text streams in, and gives moments you
  can click to jump to.
- **She sees the frame.** "Who is on screen?", "What does that sign say?" (protected video is read from the tab).
- **She controls the player.** "Go to the part about limpets", "2x", "English subtitles", "fill", "pause".
  Short commands run instantly without a model.
- **Voice.** Tap the orb to talk: she listens, answers aloud, and listens again. The mic only dictates.
- **Web search** with sources (Gemini, Claude, OpenAI). **Option-click a subtitle word** to have it explained.
- **History** of chats by day, with search, delete and Clear all. Each new video starts a fresh chat.

### Agent
Switch on **Agent** in the bar and give Isa a task instead of a question. She works in a loop: pick a tool, run it,
read the result, decide again, until she can answer. Every step is shown: why, which tool with which arguments, and
what came back. Click a step for the full arguments and result, or **Copy log** for the whole conversation.

She is not given the transcript, so what she says about the video has to come from a tool:

| Tool | What it does |
|---|---|
| `search_captions(query)` | Finds every place a word or phrase is said, with a count and the times |
| `read_captions(from_seconds, to_seconds)` | Reads exactly what is said in a part, with its number of words |
| `look_at_frame(seconds)` | Jumps there, takes the picture, and returns to where you were |
| `look_up_wikipedia(topic)` | Checks a claim outside the video, with sources |
| `calculate(expression)` | Exact arithmetic (a small parser, no `eval`) |
| `remind_at(seconds, note)` | Watches the playback and shows a note when it reaches that moment |
| `video_details()` | Finds out what is playing, its links, and which sources this kind of video can have |
| `watch_video(from_seconds, to_seconds, focus)` | Gemini listens to and watches the YouTube video itself, without the captions |
| `read_comments()` | The top viewer comments, for corrections and tips |
| `search_web(query, place)` | Searches the web, only Reddit or only X, and returns the pages found |
| `read_page(page, part)` | Opens a page that was found and reads its text, in parts |
| `ask_person(question, options)` | Asks you something and waits for the answer |
| `find_in_notion(query)` | Finds pages and databases in your Notion to offer as places |
| `save_to_notion(place, how, title, markdown)` | Saves notes as a new page or at the end of one |
| `send_to_telegram(text)` | Sends a message to your own Telegram chat |

**Notes to Notion.** "Make notes and save them to Notion" works out what kind of video it is, asks where to save, reads the
captions, checks them against the video itself, comments, the web, Reddit, X and Wikipedia, and writes notes to fit
(steps for a tutorial, concepts for a lesson, claims for a podcast, plot for a film). The code, not the model, makes
sure that you were asked, that no available source was skipped without a try, and that the list of sources at the end
is what was really used. Set up Notion and Telegram in Isa's settings.

Each model call carries everything so far. A failed tool tells the model what went wrong and what to do instead, a
repeated call is refused, and the loop stops after 24 calls. Tools that can't work here (no Gemini key, not YouTube) are not offered. Pages are
opened without your logins, and only ones that turned up in the run.

### Compare two models
The two-column button widens the panel. Pick model A and B, ask once (the frame on screen goes too), and see
both answers side by side with time to first text, total time, tokens, cost and the JSON check. Dictate with the
mic, hear an answer aloud, copy it, or click "Use in chat" to make that model Isa's own.

<img src="images/isa-compare.png" alt="Two models answering the same question side by side" width="760">

### Structured replies
Every reply is JSON that follows a schema (`answer`, `moments`, `actions`, `follow_ups`). It is validated; a reply
that fails is sent back once with the exact error, never a third time. With **Reply inspector** on (settings),
each answer has a tag (`JSON ✓ valid`, `valid after 1 retry`, `✗ rejected twice`) that opens the full request
(system prompt and every earlier message) and the reply, each with Copy. The `{ }` view lists recent replies and
can break the next one on purpose to show the retry.

## How it works
| Part | Job |
|---|---|
| `extension/fill.js` | Finds the main video, adds the FrameX button, resizes the video around its centre with plain layout (no CSS transforms, which Safari mis-places for protected video), and measures bars inside the picture. |
| `extension/page.js` | Runs in the page: the quality lock and the site's playback details. |
| `extension/popup.*` | The toolbar popup. |
| `extension/isa/panel.js` | Isa's panel (sealed in a shadow root): chat, Compare, History, settings, voice, frame capture. |
| `extension/isa/worker.js` | Background worker: settings and keys (the page only ever sees the last 4 characters), model calls, the `isa` and `compare` ports. |
| `extension/isa/brain.js`, `schema.js` | System prompt and video context, schema check and the single retry. |
| `extension/isa/agent.js` | Agent mode: the loop, the tools for the video with their schemas and errors, the step check, the log. |
| `extension/isa/sources.js` | The agent's tools outside the player: web, comments, asking you, Notion, Telegram. |
| `extension/isa/providers.js`, `stream.js` | Gemini, Claude, OpenAI and Ollama over streaming `fetch`, structured output, token usage. |
| `extension/isa/page-isa.js`, `captions.js` | Player control and captions for YouTube and Netflix. |
| `extension/isa/speech.js`, `orb.js` | Listening, Gemini voice (Mac voice as fallback), the WebGL orb. |
| `tools/baseline.js` | Terminal: runs a fixed 12-task set on two models and prints a results table. |
