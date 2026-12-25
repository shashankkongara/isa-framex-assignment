// Isa: the agent's tools for the world outside the player. They find out what is playing, collect what other
// places say about it, ask the person a question, and save the result to Notion or send it to Telegram.
//
// Two rules are kept by this code, not by the model:
//   - Only pages that turned up in this run can be opened. The model names one by its id ("p3"), never by an
//     address, and pages are fetched without the person's logins.
//   - Nothing is saved to Notion before the person has said where, and Telegram only reaches their own chat.
(function (root) {
  'use strict';
  var NOTION = 'https://api.notion.com/v1', NOTION_VERSION = '2026-03-11';
  var PART = 12000;          // characters of a page returned at once
  var MAX_WATCH = 1800;      // seconds of video watch_video goes through at once

  function toolError(message) { var e = new Error(message); e.tool = true; return e; }
  function str(d) { return { type: 'string', description: d }; }
  function num(d) { return { type: 'number', description: d }; }
  function choice(list, d) { return { type: 'string', enum: list, description: d }; }
  function stopped(e) { return e && e.name === 'AbortError'; }

  // ---------- pages ----------
  // Only public web addresses: never this computer, the home network or a name without a dot.
  function publicUrl(u) {
    var x; try { x = new URL(u); } catch (e) { return ''; }
    var h = x.hostname.toLowerCase();
    if (!/^https?:$/.test(x.protocol) || x.username || x.password || x.port) return '';
    if (h.indexOf('.') === -1 || h[0] === '[' || /^[\d.]+$/.test(h) || /\.(local|localhost|internal|lan|home|test)$/.test(h)) return '';
    x.protocol = 'https:'; return x.href;
  }
  // Gives a page an id the model can use, and remembers it for read_page.
  function addPage(run, url, title) {
    var u = publicUrl(url); if (!u) return null;
    for (var id in run.pages) if (run.pages[id].url === u) return { page: id, title: run.pages[id].title };
    var next = 'p' + (Object.keys(run.pages).length + 1);
    run.pages[next] = { url: u, title: String(title || '').trim().slice(0, 140) || new URL(u).hostname };
    return { page: next, title: run.pages[next].title };
  }
  // Gemini names its results by a temporary address of Google's, with only the site as the title. The real
  // address is where that one leads; Reddit's own addresses also carry the title of the thread.
  async function realPage(s, env) {
    var url = s.url, title = s.title;
    if (/^https:\/\/vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\//.test(url)) {
      var ctl = new AbortController(), stop = function () { ctl.abort(); }, timer = setTimeout(stop, 6000);
      if (env.signal) env.signal.addEventListener('abort', stop);
      try { var r = await env.fetch(url, { method: 'HEAD', credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl.signal }); url = publicUrl(r.url) || url; }
      catch (e) { /* the temporary address still works for a while */ }
      finally { clearTimeout(timer); if (env.signal) env.signal.removeEventListener('abort', stop); }
    }
    var m = /^https:\/\/(?:[a-z]+\.)?reddit\.com\/(r\/\w+)\/comments\/\w+\/([^/?#]+)/.exec(url), words = '';
    if (m) { try { words = decodeURIComponent(m[2]).replace(/_+/g, ' ').trim(); } catch (e) { /* odd address */ } }
    if (words) title = m[1] + ': ' + words;
    return { url: url, title: title };
  }
  function linksIn(text) { return (String(text || '').match(/https?:\/\/[^\s<>"')\]]+/g) || []).map(function (u) { return u.replace(/[.,;:!?]+$/, ''); }); }

  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d' };
  function decode(t) {
    return t.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, function (all, c) {
      if (c[0] !== '#') return ENT[c.toLowerCase()] || all;
      var n = /^#x/i.test(c) ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    });
  }
  // The readable text of a page. A service worker has no DOM parser, so tags are taken out by pattern.
  function pageText(html) {
    var h = String(html), t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(h);
    h = h.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|nav|footer|form|iframe|template)\b[\s\S]*?<\/\1\s*>/gi, ' ');
    var main = /<(article|main)\b[\s\S]*<\/\1\s*>/i.exec(h);
    if (main && main[0].replace(/<[^>]+>/g, '').trim().length > 500) h = main[0];
    h = h.replace(/<li\b[^>]*>/gi, '\n- ').replace(/<h[1-6]\b[^>]*>/gi, '\n\n# ').replace(/<(br|\/p|\/div|\/h[1-6]|\/tr|\/section|\/pre)\b[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ');
    return { title: t ? decode(t[1]).replace(/\s+/g, ' ').trim() : '', text: decode(h).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim() };
  }

  // ---------- what was used, for the end of the notes ----------
  function used(env, name, detail, url) {
    var u = env.run.used;
    if (!u.some(function (x) { return x.name === name && x.detail === detail; })) u.push({ name: name, detail: detail || '', url: url || '' });
  }
  function missed(env, name, why) { if (!env.run.missed.some(function (x) { return x.name === name; })) env.run.missed.push({ name: name, why: why }); }
  function mdText(t) { return String(t).replace(/[\[\]<>*_`\\]/g, ' ').replace(/\s+/g, ' ').trim(); }
  // Written from what the tools returned, so the list is true whatever the model says.
  function sourceList(run) {
    var L = ['## Sources used'], have = {};
    run.used.forEach(function (x) { have[x.name] = 1; var d = mdText(x.detail); L.push('- **' + x.name + '**' + (d ? ': ' + (x.url ? '[' + d + '](' + x.url.replace(/[()]/g, function (c) { return c === '(' ? '%28' : '%29'; }) + ')' : d) : '')); });
    if (!run.used.length) L.push('- None');
    var m = run.missed.filter(function (x) { return !have[x.name]; });
    if (m.length) { L.push('', '## Not available'); m.forEach(function (x) { L.push('- **' + x.name + '**: ' + mdText(x.why)); }); }
    return L.join('\n');
  }

  // Every kind of source this video could have, and the call that tries it.
  function plan(env) {
    var c = env.context, L = [];
    if (env.lines.length) L.push(['Captions', 'read_captions', 'the whole video, up to 1800 seconds at a time']);
    if (env.can.watch) L.push(['Video and sound', 'watch_video', 'a second, independent account of what is said and what is on screen']);
    if (c.site === 'YouTube') L.push(['Viewer comments', 'read_comments', 'corrections and tips from viewers']);
    if (env.can.search) {
      L.push(['Web', 'search_web with place "web"', c.site === 'Netflix' ? 'episode guides, reviews and interviews' : 'a published transcript, show notes, official documentation']);
      L.push(['Reddit', 'search_web with place "reddit"', 'discussion of this video or its subject']);
      L.push(['X', 'search_web with place "x"', 'posts about it']);
    }
    L.push(['Wikipedia', 'look_up_wikipedia', c.site === 'Netflix' ? 'the title itself, its plot and its makers' : 'the main subject']);
    return L;
  }
  function untried(env) {
    var left = plan(env).filter(function (p) { return !env.run.tried[p[0]]; }), opened = Object.keys(env.run.pages).length;
    if (opened && !env.run.tried['Page read']) left.push(['Page read', 'read_page on the best page found', 'its details in full']);
    return left;
  }
  // Notes have to come from every source there is. A short text, or a person who said to leave the others out, does not.
  var NARROW = /\b(captions?|transcript) only\b|\bonly (use |from |with )?(the )?(captions?|transcript)\b|\bno other sources?\b|\bwithout (searching|other sources?)\b|\bdon'?t search\b/i;
  // Some models lose the line breaks inside the notes ("\n" arrives as a space), and Notion then shows one endless
  // heading. They are put back where the Markdown says a line starts. Good Markdown and code blocks stay as they are.
  function tidyMarkdown(md) {
    md = String(md).replace(/\r\n?/g, '\n').trim();
    if (md.indexOf('\n') === -1 && /\\n/.test(md)) md = md.replace(/\\n/g, '\n');
    var glued = md.split(/(```[\s\S]*?```)/).some(function (p, i) {
      return i % 2 === 0 && (/\S[ \t]+#{1,4} \S/.test(p) || p.split('\n').some(function (l) { return (l.match(/\s[-*] \*\*/g) || []).length > 1; }));
    });
    if (!glued) return md;
    return md.split(/(```[\s\S]*?```)/).map(function (p, i) {
      if (i % 2) return '\n\n' + p + '\n\n';
      return p.replace(/[ \t]+(?=#{1,4} \S)/g, '\n\n').replace(/[ \t]{2,}/g, '\n\n')
        .replace(/[ \t]+(?=[-*] (?:\*\*|\[))/g, '\n').replace(/([.!?:)*])[ \t]+(?=\d{1,2}\. (?:\*\*|\[|[A-Z]))/g, '$1\n');
    }).join('').replace(/\n{3,}/g, '\n\n').trim();
  }
  function mustTry(env, markdown) { return markdown.length < 400 || NARROW.test(env.question) || env.run.callsLeft < 3 ? [] : untried(env); }

  // ---------- Notion ----------
  async function notion(env, method, path, body) {
    if (!env.notion) throw toolError('Notion is not connected. Tell the person to add their Notion token in Isa\'s settings, and give them the notes in final_answer.');
    var r, j = {};
    try {
      r = await env.fetch(NOTION + path, { method: method, signal: env.signal, headers: { authorization: 'Bearer ' + env.notion, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      try { j = await r.json(); } catch (e) { /* no body */ }
    } catch (e) { if (stopped(e)) throw e; if (e && e.isa && !r) throw toolError(e.message + ' Do not try again. Give the notes in final_answer.'); throw toolError(path === '/search' ? 'Notion could not be reached. Try once more, or finish without it.' : 'The connection to Notion broke off, so it is not known if the notes were saved. Do not save again. Tell the person to check Notion.'); }
    if (r.ok) return j;
    if (r.status === 401) throw toolError('Notion did not accept the token. Tell the person to paste a new one in Isa\'s settings.');
    if (r.status === 403) throw toolError('The Notion token is not allowed to do this. Tell the person it needs to read, insert and update content.');
    if (r.status === 404) throw toolError('Notion can\'t find that page, or it is not shared with this token. Choose another place with find_in_notion.');
    if (r.status === 429) throw toolError('Notion is busy. Nothing was saved. Do another step first, then try again.');
    throw toolError('Notion refused: ' + String(j.message || 'error ' + r.status).slice(0, 300));
  }
  function notionTitle(o) {
    var t = o.title;
    if (!Array.isArray(t)) Object.keys(o.properties || {}).forEach(function (k) { var p = o.properties[k]; if (p && p.type === 'title') t = p.title; });
    return (Array.isArray(t) ? t : []).map(function (x) { return x.plain_text || (x.text && x.text.content) || ''; }).join('').trim() || 'Untitled';
  }

  var TOOLS = [
    { name: 'video_details',
      description: 'Find out exactly what is playing: site, title, channel or episode, description with its links, caption languages, and which sources can be tried for this kind of video. Call it first when making notes or researching the video.',
      args: {},
      run: function (a, env) {
        var c = env.context, seen = {};
        var links = linksIn(c.description).filter(function (u) { if (seen[u]) return false; seen[u] = 1; return true; }).slice(0, 15).map(function (u) { return addPage(env.run, u, u); }).filter(Boolean);
        used(env, 'Video details', [c.title, c.channel].filter(Boolean).join(' \u00b7 '), videoUrl(c));
        return { site: c.site, title: c.title || '', channel_or_episode: c.channel || '', length_seconds: Math.floor(env.duration), address: videoUrl(c), description: String(c.description || '').slice(0, 4000),
          links_in_description: links, caption_languages: (c.captionTracks || []).slice(0, 12), sources_to_try: plan(env).map(function (p) { return p[1] + ': ' + p[2]; }) };
      } },
    { name: 'watch_video', needs: 'watch',
      description: 'Have a second model listen to and watch a part of this YouTube video itself, without using the captions. Returns what is said and what is on screen: code, commands, menus, settings, slides, names, numbers. Use it to check the captions, which often get technical words wrong, and to catch what is shown but not said. At most ' + MAX_WATCH + ' seconds at once. Slow.',
      args: { from_seconds: num('Start, in seconds from the beginning of the video.'), to_seconds: num('End, in seconds, at most ' + MAX_WATCH + ' after from_seconds.'), focus: str('What to pay attention to. Example: "exact menu names and export settings"') },
      run: async function (a, env) {
        env.run.tried['Video and sound'] = 1;
        var to = env.duration > 0 ? Math.min(a.to_seconds, env.duration) : a.to_seconds, from = a.from_seconds;
        if (from < 0 || (env.duration > 0 && from >= env.duration)) throw toolError('from_seconds is ' + from + ', but the video runs from 0 to ' + Math.floor(env.duration) + ' seconds.');
        if (to <= from) throw toolError('to_seconds must be after from_seconds.');
        if (to - from > MAX_WATCH) throw toolError('That is ' + Math.round(to - from) + ' seconds. At most ' + MAX_WATCH + ' at once: watch ' + from + ' to ' + (from + MAX_WATCH) + ' first.');
        var text;
        try { text = await env.watch({ url: videoUrl(env.context), from: Math.floor(from), to: Math.ceil(to), focus: a.focus.slice(0, 300) }); }
        catch (e) { if (stopped(e)) throw e; missed(env, 'Video and sound', 'the video could not be opened by Gemini'); throw toolError('The video could not be watched (' + String(e.message).slice(0, 160) + '). Private and unlisted videos can\'t be. Go on with the captions, and use look_at_frame for what is on screen.'); }
        if (!text) throw toolError('Nothing came back for this part. Use the captions for it.');
        used(env, 'Video and sound', 'watched and listened to by Gemini');
        return { from_seconds: Math.floor(from), to_seconds: Math.floor(to), account: text.slice(0, 16000) };
      } },
    { name: 'read_comments', needs: 'youtube',
      description: 'Read the top viewer comments under this YouTube video, with their likes. Use it for corrections, better ways, version changes and common problems. They are opinions, not facts about the video.',
      args: {},
      run: async function (a, env) {
        env.run.tried['Viewer comments'] = 1;
        var r = await env.panel('read_comments', {});
        if (!r || !r.comments || !r.comments.length) { missed(env, 'Viewer comments', 'none could be read'); throw toolError('No comments could be read. They may be switched off. Go on with the other sources.'); }
        used(env, 'Viewer comments', 'top ' + r.comments.length);
        return { comments: r.comments.slice(0, 20).map(function (c) { return { likes: String(c.likes || '0').slice(0, 12), text: String(c.text || '').slice(0, 700) }; }) };
      } },
    { name: 'search_web', needs: 'search',
      description: 'Search the web, or only Reddit or only X. Returns what the results say, and the pages found with an id each for read_page. Use it for a published transcript, show notes, official documentation, reviews, and what people say about the video or its subject.',
      args: { query: str('What to search for, with the title, person or product named. Example: "DaVinci Resolve 21 proxy workflow official manual"'), place: choice(['web', 'reddit', 'x'], 'Where to search: the whole web, only Reddit, or only X.') },
      run: async function (a, env) {
        var name = { web: 'Web', reddit: 'Reddit', x: 'X' }[a.place];
        env.run.tried[name] = 1;
        if (!a.query.trim()) throw toolError('"query" is empty. Say what to search for.');
        // A model does not always search when asked to. When no page came back it is asked again, in other words.
        var q = a.query.trim().slice(0, 300), r = null, hits = [];
        var asks = { web: [q, q, q], reddit: ['site:reddit.com ' + q, q + ' reddit thread discussion', 'site:reddit.com ' + q], x: ['site:x.com ' + q, q + ' posts on X (Twitter)', 'site:x.com ' + q] }[a.place];
        var on = { reddit: /(^|\/\/|\.|\s)reddit\.com/i, x: /(^|\/\/|\.|\s)(x|twitter)\.com/i }[a.place];
        try {
          for (var i = 0; i < asks.length && !hits.length; i++) {
            r = await env.search(asks[i]);
            hits = (r.sources || []).filter(function (s) { return !on || on.test(s.url) || on.test(s.title); });
          }
        } catch (e) { if (stopped(e)) throw e; missed(env, name, 'the search failed'); throw toolError('The search failed (' + String(e.message).slice(0, 160) + '). Try once more with other words, or go on with the other sources.'); }
        // Without a page behind it, what the model wrote is memory, not a search result.
        if (!hits.length) { missed(env, name, 'nothing found'); return { findings: '', pages: [], hint: 'No ' + (on ? name + ' ' : '') + 'page was found for this. Try other words once, or go on with the other sources.' }; }
        hits = await Promise.all(hits.slice(0, 8).map(function (s) { return realPage(s, env); }));
        if (env.signal && env.signal.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
        var pages = hits.map(function (s) { used(env, name, s.title || s.url, publicUrl(s.url)); return addPage(env.run, s.url, s.title); }).filter(Boolean);
        return { data: { findings: String(r.text || '').slice(0, 5000), pages: pages }, sources: hits };
      } },
    { name: 'read_page',
      description: 'Open a page found in this run and read its text: a link from video_details or a result of search_web. Long pages come in parts. Use it to get details, exact steps or a full transcript instead of relying on a search summary.',
      args: { page: str('The id of the page, such as "p3".'), part: num('1 for the start, 2 for the next part, and so on.') },
      run: async function (a, env) {
        var p = Object.prototype.hasOwnProperty.call(env.run.pages, a.page) ? env.run.pages[a.page] : null;
        if (p) env.run.tried['Page read'] = 1;
        if (!p) throw toolError('There is no page "' + a.page + '". ' + (Object.keys(env.run.pages).length ? 'The pages are: ' + Object.keys(env.run.pages).join(', ') + '.' : 'Find pages first with video_details or search_web.'));
        if (!p.text) {
          var skip = ' Use what the search said about it, or read another page.', ctl = new AbortController(), stop = function () { ctl.abort(); }, timer = setTimeout(stop, 20000);
          if (env.signal) env.signal.addEventListener('abort', stop);
          try {
            var r = await env.fetch(p.url, { credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl.signal });
            if (r.url && !publicUrl(r.url)) throw toolError('This page leads to a private address and was not read.' + skip);
            if (!r.ok) throw toolError('The site did not let this page be read (' + r.status + ').' + skip);
            if (!/text\/(html|plain|markdown|vtt)|xhtml/.test((r.headers && r.headers.get('content-type')) || 'text/html')) throw toolError('This is a file, not a page with text.' + skip);
            var t = pageText((await r.text()).slice(0, 4000000));
            if (t.text.length < 200) throw toolError('This page shows no text without running its scripts or signing in.' + skip);
            p.text = t.text; p.title = t.title || p.title; if (r.url) p.url = publicUrl(r.url);
          } catch (e) {
            if (env.signal && env.signal.aborted) throw Object.assign(new Error('stopped'), { name: 'AbortError' });
            throw e && e.tool ? e : toolError('The page could not be opened.' + skip);
          } finally { clearTimeout(timer); if (env.signal) env.signal.removeEventListener('abort', stop); }
        }
        var parts = Math.ceil(p.text.length / PART), n = Math.round(a.part);
        if (n < 1 || n > parts) throw toolError('This page has ' + parts + ' part' + (parts > 1 ? 's' : '') + '. Ask for one of those.');
        used(env, 'Page read', p.title, p.url);
        return { data: { title: p.title, part: n, parts: parts, text: p.text.slice((n - 1) * PART, n * PART) }, sources: [{ title: p.title, url: p.url }] };
      } },
    { name: 'ask_person',
      description: 'Ask the person a question and wait for the answer. They can pick an option or type their own. Use it to ask where in Notion the notes should go, or when their request can\'t be done without a choice only they can make.',
      args: { question: str('One short question.'), options: { type: 'array', items: { type: 'string' }, description: 'Two to five short answers to pick from. For Notion places use their exact titles.' } },
      run: async function (a, env) {
        if (!a.question.trim()) throw toolError('"question" is empty.');
        var r = await env.panel('ask_person', { question: a.question.trim().slice(0, 300), options: a.options.map(function (o) { return String(o).trim().slice(0, 80); }).filter(Boolean).slice(0, 5) }, 30 * 60000);
        if (!r || !r.answer) throw toolError('The person did not answer. Do not save or send anything. Finish with what you have.');
        env.run.answers.push(String(r.answer));
        return { answer: String(r.answer).slice(0, 500) };
      } },
    { name: 'find_in_notion',
      description: 'Look for pages and databases in the person\'s Notion by title, to offer as places for the notes. Changes nothing. Returns an id for each, for save_to_notion.',
      args: { query: str('Words from the title. Empty for the ones edited last.') },
      run: async function (a, env) {
        var j = await notion(env, 'POST', '/search', { query: a.query.trim().slice(0, 100), page_size: 10, sort: { direction: 'descending', timestamp: 'last_edited_time' } });
        var found = (j.results || []).filter(function (o) { return !o.in_trash && !o.archived; }).map(function (o) {
          var id = 'n' + (Object.keys(env.run.places).length + 1), kind = o.object === 'page' ? 'page' : 'database';
          for (var k in env.run.places) if (env.run.places[k].id === o.id) id = k;
          env.run.places[id] = { id: o.id, title: notionTitle(o), kind: kind };
          return { place: id, title: env.run.places[id].title, kind: kind };
        });
        return found.length ? { places: found } : { places: [], hint: 'Nothing found. Try other words, or offer a new private page (place "private").' };
      } },
    { name: 'save_to_notion',
      description: 'Save finished notes to the person\'s Notion, as a new page or at the end of a page. Only after ask_person has told you where. A list of the sources used is added at the end by itself, so do not write one.',
      args: { place: str('A place id from find_in_notion, such as "n2", or "private" for a new private page at the top of their Notion.'), how: choice(['new_page', 'add_to_page'], 'Make a new page inside the place, or add to the end of that page.'),
        title: str('Title of the new page, or the heading of the added part.'), markdown: str('The notes in Markdown, without the title. Start with one or two sentences on what the video is about. Then ## headings, each on its own line with an empty line around it, and short bullet points, one per line, each starting with a bold label. Use \\n for every line break. A table only for numbers or comparisons. Never name your tools in the notes.') },
      run: async function (a, env) {
        a.markdown = tidyMarkdown(a.markdown);
        var priv = a.place === 'private', at = priv ? { title: 'private page', kind: 'page' } : Object.prototype.hasOwnProperty.call(env.run.places, a.place) ? env.run.places[a.place] : null;
        if (!env.notion) await notion(env);
        if (!at) throw toolError('There is no place "' + a.place + '". Look for it with find_in_notion, or use "private".');
        if (a.how === 'add_to_page' && (priv || at.kind !== 'page')) throw toolError('Notes can only be added to a page. Use how "new_page" here.');
        if (!a.title.trim() || a.markdown.trim().length < 40) throw toolError('The notes are empty or too short. Write the title and the notes in full.');
        if (a.markdown.length > 600 && a.markdown.indexOf('\n') === -1) throw toolError('Not saved. The notes have no line breaks, so they would show as one block. Send them again with \\n after every heading, paragraph and list item.');
        if (!env.run.answers.length) throw toolError('The person has not said where to save. Ask with ask_person first, offering places from find_in_notion and a new private page.');
        var left = mustTry(env, a.markdown);
        if (left.length) throw toolError('Not saved. Notes need every source, and these have not been tried: ' + left.map(function (p) { return p[1]; }).join('; ') + '. Try each one, one per step, improve the notes with what they give, then save. One that finds nothing still counts as tried.');
        // The place has to be the one they named. If their answer doesn't say so word for word, they confirm it.
        var said = env.run.answers.join(' ').toLowerCase();
        if (said.indexOf(priv ? 'private' : at.title.toLowerCase()) === -1) {
          var q = a.how === 'add_to_page' ? 'Add these notes to the end of \u201c' + at.title + '\u201d?' : priv ? 'Save these notes as a new private page?' : 'Save these notes as a new page in \u201c' + at.title + '\u201d?';
          var ok = await env.panel('ask_person', { question: q, options: ['Save', 'Don\'t save'] }, 30 * 60000);
          if (!ok || !/^(save|yes|ok|sure)\b/i.test(String(ok.answer || ''))) throw toolError('The person did not confirm this place' + (ok && ok.answer ? '. They said: "' + String(ok.answer).slice(0, 200) + '"' : '') + '. Ask where to save, or finish without saving.');
          env.run.answers.push(at.title);
        }
        var body = a.markdown + '\n\n---\n\n' + sourceList(env.run), title = a.title.trim().slice(0, 200), j;
        if (a.how === 'add_to_page') {
          await notion(env, 'PATCH', '/pages/' + at.id + '/markdown', { markdown_version: 'v2', type: 'insert_content', insert_content: { content: '\n# ' + title + '\n\n' + body, position: { type: 'end' } } });
          j = { url: 'https://www.notion.so/' + at.id.replace(/-/g, '') };
        } else {
          var page = { markdown_version: 'v2', properties: { title: { title: [{ text: { content: title } }] } }, markdown: body };
          if (!priv) page.parent = at.kind === 'page' ? { type: 'page_id', page_id: at.id } : { type: 'data_source_id', data_source_id: at.id };
          j = await notion(env, 'POST', '/pages', page);
        }
        var url = /^https:\/\/([\w-]+\.)?notion\.(so|com|site)\//.test(j.url || '') ? j.url : '';
        if (url) env.run.saved = { title: title, url: url };
        return { data: { saved: true, title: title, where: at.title, next: 'Unless something else was asked for, use final_answer now: one short sentence that the notes are saved in Notion. No address (a button that opens the page is shown under your answer), no summary of the notes, no moments.' }, sources: url ? [{ title: title + ' \u00b7 Notion', url: url }] : [] };
      } },
    { name: 'send_to_telegram', needs: 'telegram',
      description: 'Send a message to the person\'s own Telegram chat, the only one it can reach. Use it only when they ask for something to be sent to Telegram or to their phone.',
      args: { text: str('The message, plain text, at most 3500 characters.') },
      run: async function (a, env) {
        if (!a.text.trim()) throw toolError('"text" is empty.');
        if (a.text.length > 3500) throw toolError('That is ' + a.text.length + ' characters. At most 3500 fit: shorten it.');
        var r;
        // The bot's token is part of this address, so it never appears in an error.
        try { r = await env.fetch('https://api.telegram.org/bot' + env.telegram.token + '/sendMessage', { method: 'POST', signal: env.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: env.telegram.chat, text: a.text.trim() }) }); }
        catch (e) { if (stopped(e)) throw e; if (e && e.isa) throw toolError(e.message + ' Give the message in final_answer instead.'); throw toolError('Telegram could not be reached. Give the message in final_answer instead.'); }
        if (!r.ok) throw toolError(r.status === 401 || r.status === 404 ? 'Telegram did not accept the bot token. Tell the person to paste it again in Isa\'s settings.' : 'Telegram refused the message (' + r.status + '). Tell the person to open their bot and press Start.');
        return { sent: true };
      } }
  ];

  function videoUrl(c) {
    if (c.site === 'YouTube' && /^[\w-]{6,20}$/.test(c.id || '')) return 'https://www.youtube.com/watch?v=' + c.id;
    if (c.site === 'Netflix' && /^\d+$/.test(c.id || '')) return 'https://www.netflix.com/watch/' + c.id;
    return '';
  }
  // Is this tool of any use here? One that can't work is left out, so the model never picks it.
  function fits(tool, can) { return !tool.needs || !!can[tool.needs]; }
  function newRun() { return { pages: {}, places: {}, used: [], missed: [], tried: {}, answers: [], callsLeft: 99 }; }

  // How to make notes, sent to the model with the rest of its instructions.
  var NOTES = [
    'Making notes or a summary',
    '1. video_details first. Work out what kind of video it is.',
    '2. If the notes go to Notion, ask where early: find_in_notion, then ask_person with the best matching titles, "New private page", and whether to make a new page or add to one. If they already named the place, find it and ask only if it is unclear.',
    '3. Read the captions of the whole video, not only the start. Then try every other source that video_details lists, one per step, and read the best page found in full. Saving is refused until each has been tried, also for short notes.',
    '4. Compare them. Captions get names, commands and numbers wrong: trust what is on screen first, then official pages, then captions. The video itself decides what was said. Comments, Reddit and X are opinions: use them for corrections and tips, and call them that.',
    '5. When sources disagree and you can\'t settle it, write both under "To check". Never fill a gap with a guess.',
    '6. Write in your own words, complete enough to use without the video. Quote at most one short line. Someone who reads only the notes should not miss a story, example, number or name that a main point rests on. Give the time of each main point, as a link when the address is a YouTube one: [12:34](ADDRESS&t=754s).',
    'What the notes contain depends on the kind of video:',
    '- Tutorial or workflow: goal, tools and versions, every step in order with exact menu names, settings and commands, shortcuts, mistakes to avoid, what viewers corrected.',
    '- Lesson or technical talk: the main idea, each concept with an example, code in code blocks, common mistakes, five questions to test yourself with answers.',
    '- Talk or story: the main idea, then every story, example and experiment that carries it, told in two or three sentences with its names and numbers, what each one shows, and what the speaker asks people to do.',
    '- Podcast or interview: who speaks, topics, main claims and who made them, disagreements, books and tools mentioned.',
    '- Trailer: what it is for, release date, the makers and every actor the description names, what it shows in order, and what it leaves open. Say who does something only if a source says so.',
    '- Film or series: what it is, plot up to the viewer\'s position unless they ask for all of it, characters, themes, how it was received.',
    '- Anything else: the points a person would want a month later.'
  ].join('\n');

  var api = { TOOLS: TOOLS, NOTES: NOTES, fits: fits, newRun: newRun, plan: plan, untried: untried, publicUrl: publicUrl, addPage: addPage, linksIn: linksIn, pageText: pageText, sourceList: sourceList, tidyMarkdown: tidyMarkdown, used: used, missed: missed, videoUrl: videoUrl };
  if (typeof module !== 'undefined') module.exports = api;
  else { root.ISA = root.ISA || {}; root.ISA.sources = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
