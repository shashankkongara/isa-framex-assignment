// Isa: the part that runs inside the YouTube or Netflix page, next to the site's own player. It answers
// three requests from the panel: what is playing ("info"), the caption file ("captions"), and player
// actions ("act"). It changes nothing unless asked, and sends nothing anywhere itself.
(function (root) {
  'use strict';
  if (root.__isaAskPage) return;
  root.__isaAskPage = true;

  var IS_NETFLIX = /(^|\.)netflix\.com$/.test(location.hostname);
  var IS_YOUTUBE = /(^|\.)youtube\.com$/.test(location.hostname);

  function bigVideo() {
    var best = null, area = 0;
    document.querySelectorAll('video').forEach(function (v) {
      var a = v.offsetWidth * v.offsetHeight;
      if (a > area) { best = v; area = a; }
    });
    return best;
  }
  function attempt(fn, fallback) { try { var r = fn(); return r === undefined ? fallback : r; } catch (e) { return fallback; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function textOf(x) { return !x ? '' : typeof x === 'string' ? x : x.simpleText || (x.runs || []).map(function (r) { return r.text; }).join(''); }

  // Matches "english", "en", "en-US", "Japanese" ... against a track's code and name.
  var LANGS = { english: 'en', japanese: 'ja', korean: 'ko', hindi: 'hi', telugu: 'te', tamil: 'ta', spanish: 'es', french: 'fr', german: 'de',
    italian: 'it', portuguese: 'pt', chinese: 'zh', arabic: 'ar', russian: 'ru', malayalam: 'ml', kannada: 'kn', bengali: 'bn', turkish: 'tr' };
  function langMatch(want, code, name) {
    want = String(want || '').toLowerCase().trim(); code = String(code || '').toLowerCase(); name = String(name || '').toLowerCase();
    if (!want) return false;
    var w = LANGS[want] || want;
    return code === w || code.split('-')[0] === w.split('-')[0] || name.indexOf(want) !== -1;
  }
  function pickTrack(tracks, want, code, name) {
    for (var i = 0; i < tracks.length; i++) if (langMatch(want, code(tracks[i]), name(tracks[i]))) return tracks[i];
    return null;
  }

  // ---------- YouTube ----------
  // Caption files the player itself downloads are remembered, in case asking for one directly is refused.
  var ytSeen = {};   // video id -> { lang, text }
  function ytRemember(url, text) {
    try {
      if (!text || text.length < 20) return;
      var u = new URL(url, location.href), v = u.searchParams.get('v');
      if (v) ytSeen[v] = { lang: u.searchParams.get('tlang') || u.searchParams.get('lang') || '', text: text };
    } catch (e) { /* not a caption address */ }
  }
  if (IS_YOUTUBE) {
    var XO = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      try {
        if (typeof url === 'string' && url.indexOf('/api/timedtext') !== -1) {
          this.addEventListener('load', function () { try { ytRemember(url, this.responseText); } catch (e) { /* binary */ } });
        }
      } catch (e) { /* leave the request alone */ }
      return XO.apply(this, arguments);
    };
    if (root.fetch) {
      var F = root.fetch;
      root.fetch = function (input) {
        var p = F.apply(this, arguments);
        try {
          var url = typeof input === 'string' ? input : input && input.url;
          if (url && url.indexOf('/api/timedtext') !== -1) p.then(function (r) { r.clone().text().then(function (t) { ytRemember(url, t); }, function () {}); }, function () {});
        } catch (e) { /* leave the request alone */ }
        return p;
      };
    }
  }
  function ytPlayer() {
    // Shorts have a player of their own. The other one can still be on the page then, with no size.
    var all = ['movie_player', 'shorts-player'].map(function (n) { return document.getElementById(n); }).filter(function (p) { return p && typeof p.getCurrentTime === 'function'; });
    return all.filter(function (p) { return p.offsetWidth > 0; })[0] || all[0] || null;
  }
  function ytTracks(p) {
    return attempt(function () { return p.getPlayerResponse().captions.playerCaptionsTracklistRenderer.captionTracks; }, []) || [];
  }
  function ytCurrentTrack(p) {
    var t = attempt(function () { return p.getOption('captions', 'track'); }, null);
    return t && t.languageCode ? t : null;
  }
  function ytInfo() {
    var p = ytPlayer(), v = bigVideo();
    if (!p) return basicInfo('YouTube');
    var d = attempt(function () { return p.getVideoData(); }, {}) || {}, tracks = ytTracks(p), cur = ytCurrentTrack(p);
    var details = attempt(function () { return p.getPlayerResponse().videoDetails; }, {}) || {};
    return {
      site: 'YouTube', id: d.video_id || '', title: d.title || details.title || document.title.replace(/ - YouTube$/, ''), channel: d.author || details.author || '',
      description: details.shortDescription || '', live: !!(d.isLive || details.isLive || (details.isLiveContent && !(p.getDuration() > 0))), advert: p.classList.contains('ad-showing'),
      duration: attempt(function () { return p.getDuration(); }, 0) || 0, time: attempt(function () { return p.getCurrentTime(); }, 0) || 0,
      paused: v ? v.paused : attempt(function () { return p.getPlayerState() !== 1; }, true),
      rate: attempt(function () { return p.getPlaybackRate(); }, 1), volume: attempt(function () { return p.getVolume() / 100; }, 1),
      muted: attempt(function () { return p.isMuted(); }, false),
      captionTracks: tracks.map(function (t) { return textOf(t.name) || t.languageCode; }), captionsOn: !!cur, captionLang: cur ? (cur.displayName || cur.languageCode) : '',
      audioTracks: attempt(function () { return (p.getAvailableAudioTracks() || []).map(function (a) { return String(a); }); }, [])
    };
  }
  function ytChoose(tracks, cur) {
    // The language being shown, else English (a real track before an automatic one), else the first.
    var by = function (f) { return tracks.filter(f)[0]; };
    return (cur && by(function (t) { return t.languageCode === cur.languageCode; })) ||
      by(function (t) { return /^en/.test(t.languageCode) && t.kind !== 'asr'; }) || by(function (t) { return /^en/.test(t.languageCode); }) ||
      by(function (t) { return t.kind !== 'asr'; }) || tracks[0] || null;
  }
  // The lines of the page's "Show transcript" panel, asked for the way the page does, as a json3 caption file.
  async function ytTranscript(id) {
    var c = attempt(function () { return root.ytcfg.get('INNERTUBE_CONTEXT').client; }, null);
    if (!c || !/^[\w-]{11}$/.test(id)) return '';
    // The panel's address is a small binary message (protobuf) with the video's id in it.
    var params = btoa('\xaa\x09\x0f\x0a\x0b' + id + '\x18\x04');
    var r = await fetch('/youtubei/v1/get_panel?prettyPrint=false', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({ context: { client: { clientName: c.clientName, clientVersion: c.clientVersion, hl: c.hl || 'en' } }, panelId: 'PAmodern_transcript_view', params: params }) });
    if (!r.ok) return '';
    var lines = [];
    (function walk(n) {
      if (!n || typeof n !== 'object') return;
      var g = n.transcriptSegmentViewModel;
      if (g && g.simpleText && /^\d+(:\d+)+$/.test(g.timestamp)) {
        lines.push({ tStartMs: g.timestamp.split(':').reduce(function (sum, x) { return sum * 60 + Number(x); }, 0) * 1000, segs: [{ utf8: g.simpleText }] });
        return;
      }
      Object.keys(n).forEach(function (k) { walk(n[k]); });
    })(await r.json());
    lines.forEach(function (l, i) { l.dDurationMs = (lines[i + 1] ? Math.max(0, lines[i + 1].tStartMs - l.tStartMs) : 4000); });
    return lines.length ? JSON.stringify({ events: lines }) : '';
  }
  async function ytCaptions() {
    var p = ytPlayer();
    if (!p) return { text: '', lang: '' };
    var id = attempt(function () { return p.getVideoData().video_id; }, ''), tracks = ytTracks(p), cur = ytCurrentTrack(p);
    var track = ytChoose(tracks, cur);
    if (!track) return { text: '', lang: '' };
    var lang = textOf(track.name) || track.languageCode;
    try {
      var r = await fetch(track.baseUrl + (/[?&]fmt=/.test(track.baseUrl) ? '' : '&fmt=json3'), { credentials: 'same-origin' });
      var t = r.ok ? await r.text() : '';
      if (t && t.length > 20) return { text: t, lang: lang };
    } catch (e) { /* fall through to the player's own copy */ }
    if (ytSeen[id]) return { text: ytSeen[id].text, lang: ytSeen[id].lang || lang };
    // YouTube sometimes answers with an empty file. Its own transcript panel still has the words then.
    var panel = await ytTranscript(id).catch(function () { return ''; });
    if (panel) return { text: panel, lang: '' };
    // Last resort: have the player load the captions (kept invisible), read its copy, and put things back.
    var hide = document.createElement('style');
    hide.textContent = '.ytp-caption-window-container{visibility:hidden!important}';
    try {
      if (!cur) document.documentElement.appendChild(hide);
      attempt(function () { p.loadModule('captions'); });
      attempt(function () { p.setOption('captions', 'track', { languageCode: track.languageCode }); });
      for (var i = 0; i < 12 && !ytSeen[id]; i++) await sleep(250);
    } finally {
      if (!cur) { attempt(function () { p.setOption('captions', 'track', {}); }); setTimeout(function () { hide.remove(); }, 400); }
    }
    return ytSeen[id] ? { text: ytSeen[id].text, lang: ytSeen[id].lang || lang } : { text: '', lang: '' };
  }
  // The top comments, asked for the way the page itself does: once for the list's address, once for the list.
  async function ytComments() {
    var p = ytPlayer(), id = p && attempt(function () { return p.getVideoData().video_id; }, ''), cfg = root.ytcfg;
    var client = attempt(function () { return cfg.get('INNERTUBE_CONTEXT').client; }, null);
    if (!id || !client) return { comments: [] };
    var next = async function (body) {
      var r = await fetch('/youtubei/v1/next?prettyPrint=false', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign({ context: { client: { clientName: client.clientName, clientVersion: client.clientVersion, hl: client.hl || 'en' } } }, body)) });
      return r.ok ? r.json() : {};
    };
    var token = '';
    (function walk(n) {
      if (token || !n || typeof n !== 'object') return;
      if (n.itemSectionRenderer && n.itemSectionRenderer.sectionIdentifier === 'comment-item-section') { var m = /"token":"([^"]+)"/.exec(JSON.stringify(n)); if (m) { token = m[1]; return; } }
      Object.keys(n).forEach(function (k) { walk(n[k]); });
    })(await next({ videoId: id }));
    if (!token) return { comments: [] };
    var list = await next({ continuation: token });
    return { comments: ((((list.frameworkUpdates || {}).entityBatchUpdate || {}).mutations) || []).map(function (m) { return m.payload && m.payload.commentEntityPayload; })
      .filter(Boolean).slice(0, 20).map(function (c) { return { text: attempt(function () { return c.properties.content.content; }, '') || '', likes: attempt(function () { return c.toolbar.likeCountNotliked; }, '0') || '0' }; }) };
  }
  function ytAct(a) {
    var p = ytPlayer(), v = bigVideo();
    if (!p) return videoAct(a, v);
    switch (a.type) {
      case 'play': p.playVideo(); return ok();
      case 'pause': p.pauseVideo(); return ok();
      case 'mute': p.mute(); return ok();
      case 'unmute': p.unMute(); return ok();
      case 'seek': p.seekTo(Math.max(0, a.value), true); return ok();
      case 'skip': p.seekTo(Math.max(0, p.getCurrentTime() + a.value), true); return ok();
      case 'set_speed': p.setPlaybackRate(a.value); return Math.abs(p.getPlaybackRate() - a.value) < 0.01 ? ok() : no('YouTube does not offer that speed.');
      case 'set_volume': p.unMute(); p.setVolume(a.value); return ok();
      case 'captions_on': case 'set_captions': {
        var tracks = ytTracks(p);
        if (!tracks.length) return no('This video has no subtitles.');
        var t = a.type === 'set_captions' ? pickTrack(tracks, a.text, function (x) { return x.languageCode; }, function (x) { return textOf(x.name); }) : ytChoose(tracks, null);
        if (!t) return no('This video has no ' + a.text + ' subtitles.');
        attempt(function () { p.loadModule('captions'); });
        p.setOption('captions', 'track', { languageCode: t.languageCode });
        return ok();
      }
      case 'captions_off': attempt(function () { p.setOption('captions', 'track', {}); }); return ok();
      case 'set_audio': {
        var list = attempt(function () { return p.getAvailableAudioTracks(); }, []) || [];
        var pick = null;
        list.forEach(function (x) { var s = String(x).toLowerCase(); if (!pick && (s.indexOf(String(a.text).toLowerCase()) !== -1 || langMatch(a.text, attempt(function () { return x.getLanguageInfo().getId().split('.')[0]; }, ''), s))) pick = x; });
        if (!pick) return no('This video has no ' + a.text + ' audio.');
        p.setAudioTrack(pick); return ok();
      }
    }
    return null;
  }

  // ---------- Netflix ----------
  var nfTracks = {};   // movie id -> caption tracks from Netflix's own stream list
  if (IS_NETFLIX) {
    var parse = JSON.parse;
    JSON.parse = function (source) {
      var data = parse.apply(this, arguments);
      try {
        if (typeof source === 'string' && source.length > 2000 && source.indexOf('timedtexttracks') !== -1) nfCollect(data, 0);
      } catch (e) { /* never get in the player's way */ }
      return data;
    };
  }
  function nfCollect(node, depth) {
    if (!node || typeof node !== 'object' || depth > 6) return;
    if (Array.isArray(node)) { for (var i = 0; i < node.length && i < 20; i++) nfCollect(node[i], depth + 1); return; }
    if (Array.isArray(node.timedtexttracks)) {
      var id = String(node.movieId || node.viewableId || 'last');
      nfTracks[id] = nfTracks.last = node.timedtexttracks;
      return;
    }
    for (var k in node) if (Object.prototype.hasOwnProperty.call(node, k) && node[k] && typeof node[k] === 'object') nfCollect(node[k], depth + 1);
  }
  function nfPlayer() {
    return attempt(function () {
      var api = root.netflix.appContext.state.playerApp.getAPI().videoPlayer, ids = api.getAllPlayerSessionIds();
      var id = ids.filter(function (s) { return String(s).indexOf('watch') !== -1; })[0] || ids[0];
      return id ? api.getVideoPlayerBySessionId(id) : null;
    }, null);
  }
  function nfMeta(p) {
    var out = { title: '', episode: '', synopsis: '' };
    var id = attempt(function () { return p.getMovieId(); }, null) || (/\/watch\/(\d+)/.exec(location.pathname) || [])[1];
    var v = attempt(function () { return root.netflix.appContext.state.playerApp.getState().videoPlayer.videoMetadata[id]._metadata.video; }, null);
    if (v) {
      out.title = v.title || ''; out.synopsis = v.synopsis || '';
      (v.seasons || []).forEach(function (s) {
        (s.episodes || []).forEach(function (e) {
          if (String(e.id) === String(v.currentEpisode || id)) out.episode = 'Season ' + s.seq + ', episode ' + e.seq + (e.title ? ': ' + e.title : '');
        });
      });
    }
    if (!out.title) {
      var el = document.querySelector('[data-uia="video-title"]');
      if (el) {
        var h = el.querySelector('h4');
        out.title = (h ? h.textContent : el.textContent) || '';
        if (h) out.episode = Array.prototype.map.call(el.querySelectorAll('span'), function (s) { return s.textContent; }).join(' ').trim();
      }
    }
    if (!out.title) out.title = document.title.replace(/\s*[-|]\s*Netflix$/, '').replace(/^Netflix$/, '');
    out.id = id || '';
    return out;
  }
  function nfName(t) { return t ? (t.displayName || t.languageDescription || t.bcp47 || t.language || '') : ''; }
  function nfInfo() {
    var p = nfPlayer(), v = bigVideo(), b = basicInfo('Netflix');
    if (!p) { var m0 = nfMeta(null); b.title = m0.title || b.title; b.channel = m0.episode; return b; }
    var m = nfMeta(p);
    var texts = attempt(function () { return p.getTextTrackList(); }, []) || [], cur = attempt(function () { return p.getTextTrack(); }, null);
    var on = !!cur && !cur.isNoneTrack && !/^off$/i.test(nfName(cur));
    return {
      site: 'Netflix', id: String(m.id), title: m.title, channel: m.episode, description: m.synopsis,
      duration: attempt(function () { return p.getDuration() / 1000; }, b.duration), time: attempt(function () { return p.getCurrentTime() / 1000; }, b.time),
      paused: v ? v.paused : b.paused, rate: v ? v.playbackRate : 1, volume: attempt(function () { return p.getVolume(); }, b.volume),
      muted: attempt(function () { return p.isMuted(); }, b.muted),
      captionTracks: texts.filter(function (t) { return !t.isNoneTrack && !t.isForcedNarrative; }).map(nfName), captionsOn: on, captionLang: on ? nfName(cur) : '',
      audioTracks: (attempt(function () { return p.getAudioTrackList(); }, []) || []).map(nfName)
    };
  }
  function nfUrl(track) {
    var d = track.ttDownloadables || {}, order = ['webvtt-lssdh-ios8', 'dfxp-ls-sdh', 'simplesdh', 'imsc1.1'];
    var keys = order.concat(Object.keys(d).filter(function (k) { return order.indexOf(k) === -1 && k.indexOf('nflx-cmisc') === -1; }));
    for (var i = 0; i < keys.length; i++) {
      var x = d[keys[i]];
      if (!x) continue;
      var u = (x.urls && x.urls[0] && x.urls[0].url) || (x.downloadUrls && x.downloadUrls[Object.keys(x.downloadUrls)[0]]);
      if (u) return u;
    }
    return '';
  }
  async function nfCaptions() {
    var p = nfPlayer(), id = String(attempt(function () { return p.getMovieId(); }, '') || (/\/watch\/(\d+)/.exec(location.pathname) || [])[1] || '');
    var tracks = (nfTracks[id] || nfTracks.last || []).filter(function (t) { return !t.isNoneTrack && !t.isForcedNarrative && nfUrl(t); });
    if (!tracks.length) return { text: '', lang: '' };
    var cur = attempt(function () { return p.getTextTrack(); }, null), curLang = cur && !cur.isNoneTrack ? String(cur.bcp47 || '') : '';
    var by = function (f) { return tracks.filter(f)[0]; };
    var t = (curLang && by(function (x) { return x.language === curLang; })) || by(function (x) { return /^en/.test(x.language) && x.rawTrackType !== 'closedcaptions'; }) ||
      by(function (x) { return /^en/.test(x.language); }) || tracks[0];
    try {
      var r = await fetch(nfUrl(t));
      return { text: r.ok ? await r.text() : '', lang: t.languageDescription || t.language || '' };
    } catch (e) { return { text: '', lang: '' }; }
  }
  function nfAct(a) {
    var p = nfPlayer(), v = bigVideo();
    if (!p) return a.type === 'seek' || a.type === 'skip' ? no('Netflix\'s player is not ready yet.') : videoAct(a, v);
    switch (a.type) {
      // Netflix stops with an error if the video's time is set directly, so seeking goes through its player.
      case 'seek': p.seek(Math.max(0, a.value) * 1000); return ok();
      case 'skip': p.seek(Math.max(0, p.getCurrentTime() + a.value * 1000)); return ok();
      case 'play': p.play(); return ok();
      case 'pause': p.pause(); return ok();
      case 'mute': p.setMuted(true); return ok();
      case 'unmute': p.setMuted(false); return ok();
      case 'set_volume': p.setMuted(false); p.setVolume(a.value / 100); return ok();
      case 'captions_on': case 'set_captions': case 'captions_off': {
        var list = attempt(function () { return p.getTextTrackList(); }, []) || [];
        var t = a.type === 'captions_off' ? list.filter(function (x) { return x.isNoneTrack; })[0]
          : pickTrack(list.filter(function (x) { return !x.isNoneTrack && !x.isForcedNarrative; }), a.type === 'set_captions' ? a.text : 'english', function (x) { return x.bcp47; }, nfName);
        if (!t) return no(a.type === 'captions_off' ? 'Could not turn subtitles off.' : 'This title has no ' + (a.text || 'English') + ' subtitles.');
        p.setTextTrack(t); return ok();
      }
      case 'set_audio': {
        var al = attempt(function () { return p.getAudioTrackList(); }, []) || [];
        var at = pickTrack(al, a.text, function (x) { return x.bcp47; }, nfName);
        if (!at) return no('This title has no ' + a.text + ' audio.');
        p.setAudioTrack(at); return ok();
      }
    }
    return videoAct(a, v);
  }

  // ---------- any player ----------
  function ok() { return { ok: true }; }
  function no(why) { return { ok: false, note: why }; }
  function basicInfo(site) {
    var v = bigVideo();
    return { site: site, id: '', title: document.title, channel: '', description: '', duration: v && isFinite(v.duration) ? v.duration : 0, time: v ? v.currentTime : 0,
      paused: v ? v.paused : true, rate: v ? v.playbackRate : 1, volume: v ? v.volume : 1, muted: v ? v.muted : false, captionTracks: [], captionsOn: false, captionLang: '', audioTracks: [] };
  }
  function videoAct(a, v) {
    if (!v) return no('No video is playing.');
    switch (a.type) {
      case 'play': v.play(); return ok();
      case 'pause': v.pause(); return ok();
      case 'mute': v.muted = true; return ok();
      case 'unmute': v.muted = false; return ok();
      case 'set_volume': v.muted = false; v.volume = a.value / 100; return ok();
      case 'set_speed': v.playbackRate = a.value; return ok();
      case 'seek': if (IS_NETFLIX) return no('Netflix\'s player is not ready yet.'); v.currentTime = Math.max(0, a.value); return ok();
      case 'skip': if (IS_NETFLIX) return no('Netflix\'s player is not ready yet.'); v.currentTime = Math.max(0, v.currentTime + a.value); return ok();
      case 'fullscreen_off': if (document.fullscreenElement) document.exitFullscreen(); return ok();
      case 'fullscreen_on': {
        if (document.fullscreenElement) return ok();
        var b = document.querySelector('.ytp-fullscreen-button:not(.isa-framex-btn), [data-uia="control-fullscreen-enter"]');
        if (b) { b.click(); return ok(); }
        return no('The full screen button is hidden. Press F.');
      }
    }
    return no('This player can\'t do that.');
  }
  function act(a) {
    var r = null;
    try { r = IS_YOUTUBE ? ytAct(a) : IS_NETFLIX ? nfAct(a) : null; if (!r) r = videoAct(a, bigVideo()); }
    catch (e) { r = no('The player refused that.'); }
    return r;
  }

  addEventListener('message', function (e) {
    var m = e.data;
    if (e.source !== window || !m || m.isaAsk !== 'req') return;
    function reply(data) { postMessage({ isaAsk: 'res', id: m.id, data: data }, location.origin); }
    try {
      if (m.cmd === 'info') reply(IS_YOUTUBE ? ytInfo() : IS_NETFLIX ? nfInfo() : basicInfo(location.hostname));
      else if (m.cmd === 'captions') (IS_YOUTUBE ? ytCaptions() : IS_NETFLIX ? nfCaptions() : Promise.resolve({ text: '', lang: '' })).then(reply, function () { reply({ text: '', lang: '' }); });
      else if (m.cmd === 'comments') (IS_YOUTUBE ? ytComments() : Promise.resolve({ comments: [] })).then(reply, function () { reply({ comments: [] }); });
      else if (m.cmd === 'act') reply(act(m.arg || {}));
      else reply(null);
    } catch (err) { reply(null); }
  });
  if (document.documentElement) document.documentElement.setAttribute('data-isa-ask', '1');
})(this);
