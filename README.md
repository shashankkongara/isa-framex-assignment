<p align="center">
  <img src="docs/images/banner.png" alt="ISA FrameX" width="100%">
</p>

# ISA FrameX

A Chrome extension for YouTube and Netflix. It removes black bars, locks the best quality, and adds **Isa**, an AI agent
that works on the video you are watching. Made by Shashank Kongara. Session 3 assignment of EAG V4 (The School of AI).

This repository is the assignment version. It builds on [isa-frameX](https://github.com/shashankkongara/isa-frameX), the extension's main repository.

**Demo video:** _YouTube link goes here_

## What the agent does
Turn on **Agent** in Isa's panel and give it a task, for example:

> Make well formatted notes from this video and save them to my Notion

Isa reads the captions, watches the video, checks comments, web pages, Reddit and Wikipedia, asks where to save, writes the
notes, saves them and gives you a button to open the page. One model call can't do this: it can't open pages, count reliably, ask you or save.

## The loop
1. Isa sends your request to the model.
2. The model picks **one** tool and its arguments, as JSON.
3. The extension checks the step, runs the tool and adds the result to the conversation.
4. The **whole conversation so far** goes back to the model: the request, every tool call and every result.
5. This repeats until the model gives the final answer, or stops after 24 calls.

The panel shows every step: why, which tool with which arguments, and what came back. **Copy log** copies the full
conversation. When a tool fails, the error says what to do instead. Some rules are in the code and not left to the model:
full notes are not saved before you were asked where, or before every available source was tried.

## Recorded examples
Both runs are in the demo video, recorded live with Gemini Helium on
[Mission Overview: NASA's Perseverance Mars Rover](https://www.youtube.com/watch?v=5qqsMjy8Rx0). Names of private Notion
pages are removed from the logs, and long article texts are shortened. Each log says what was changed.

| Example | Tools the agent used | Model calls | Log |
|---|---|---|---|
| "Make well formatted notes from this video and save them to my Notion" | `video_details` → `find_in_notion` → `ask_person` → `read_captions` → `watch_video` → `read_comments` → `search_web` → `search_web` → `search_web` → `look_up_wikipedia` → `save_to_notion` → `read_page` → `save_to_notion` | 14 | [notes-to-notion](logs/notes-to-notion.md) |
| "How many times is the word Perseverance said in this video, and how many times a minute is that?" | `search_captions` → `calculate` | 3 | [count-perseverance](logs/count-perseverance.md) |

In the notes run, the first `save_to_notion` is refused by the code because one source had not been read yet. The agent reads it and saves again.

## The 15 tools
| Tool | What it does |
|---|---|
| `search_captions` | Finds and counts every place a word or phrase is said |
| `read_captions` | Reads exactly what is said in a part of the video |
| `look_at_frame` | Takes the picture at one moment, then goes back to where you were |
| `watch_video` | Has Gemini watch and listen to a part of a YouTube video |
| `video_details` | Finds out what is playing and which sources it can have |
| `read_comments` | Reads the top YouTube comments |
| `search_web` | Searches the web, only Reddit, or only X |
| `read_page` | Reads a page that was found in this run |
| `look_up_wikipedia` | Looks up a topic or checks a claim |
| `calculate` | Does exact arithmetic |
| `remind_at` | Shows you a note when the video reaches a moment |
| `ask_person` | Asks you a question and waits |
| `find_in_notion` | Finds places in your Notion for the notes |
| `save_to_notion` | Saves the notes, with a list of the sources really used, and ends with an **Open in Notion** button |
| `send_to_telegram` | Sends a message to your own Telegram chat |

Code: the loop is in [`extension/isa/agent.js`](extension/isa/agent.js), the tools are there and in
[`extension/isa/sources.js`](extension/isa/sources.js).

## Install
1. Download this repository (Code > Download ZIP) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the `extension` folder.
3. Reload the YouTube or Netflix page and click the sparkle button in the player.

Isa also works in Edge, Brave, Arc and Safari (in Safari: Developer > **Add Temporary Extension…**, or `build.command` with Xcode).

## Add your key
Click Isa's button in the player, open her settings (the sliders icon) and paste your **Gemini key**. To save notes, also paste
a **Notion token**, and a **Telegram bot token** if you want messages. The keys stay in this browser, and the page only ever sees
the last four characters. Claude and OpenAI keys work too, and Ollama needs none.

For Telegram, make a bot with @BotFather, send it a message, then click **Find my chat** in the settings.

### Optional: keep the keys in KeyDeck
Only for Chrome on a Mac with the [KeyDeck](https://github.com/shashankkongara/keydeck) app and Node 18 or newer. It is off until
you switch it on.
1. Run `bash tools/keydeck/install.sh` once and reload the extension.
2. Switch on **Use KeyDeck** at the bottom of Isa's settings.

You approve with Touch ID. A small helper on the Mac makes the calls, so no key enters the browser. Switch it off to use your
pasted keys again.

## Known limits
- The search on X usually finds nothing.
- Times in the notes can be some seconds off, and a source can be off topic. Check important facts.
- `watch_video` and `read_comments` work only on YouTube.

## The rest of the extension
<img src="docs/images/before-after.png" alt="Before and after: black bars removed with one click" width="100%">

- **Fill the frame:** click the FrameX button in the player, scroll on it or press `+` / `−` to zoom, `⌥⇧B` for on and off.
- **Popup:** quality lock, aspect ratios, zoom and live playback details.
- **Isa without Agent:** answers questions with one model call, sees the frame, controls the player, listens and speaks.
- **Compare:** two models answer the same question side by side with time, tokens and cost.

All features in detail: [docs/FEATURES.md](docs/FEATURES.md).

## Tests
`bash tests/run.sh` runs the unit tests. Browser tests and developer notes: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
Notes on the course assignments: [ASSIGNMENT.md](ASSIGNMENT.md).

Not affiliated with Netflix, YouTube, Google or NASA. Changing how a site's player behaves may be against its terms of use.
