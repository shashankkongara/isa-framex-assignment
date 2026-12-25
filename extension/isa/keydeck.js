// Isa: keys from KeyDeck, a Mac app, instead of pasted ones. The calls that need a key go to a small helper on the Mac
// (tools/keydeck/helper.js). It asks for Touch ID, adds the key and passes back the reply: no key ever comes here.
(function (root) {
  'use strict';
  var HOST = 'com.isa.framex', HOSTS = { 'generativelanguage.googleapis.com': 'gemini', 'api.anthropic.com': 'anthropic', 'api.openai.com': 'openai', 'api.notion.com': 'notion', 'api.telegram.org': 'telegram' };
  var INSTALL = 'The KeyDeck helper is not installed.';
  function fail(message) { var e = new Error(message); e.isa = true; return e; }
  function aborted() { return Object.assign(new Error('stopped'), { name: 'AbortError' }); }

  // runtime: chrome.runtime. plain: the browser's own fetch, for every other address.
  function create(runtime, plain) {
    var port = null, calls = {}, n = 0, open = false, refused = null;
    // Stands where a key would be. Only a call that carries it goes to the helper, so a link on a page the agent reads can't.
    var mark = 'keydeck-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    function rest() { if (port && !open && !Object.keys(calls).length) { var p = port; port = null; p.disconnect(); } }      // an open port keeps the worker running
    function connect() {
      if (port) return port;
      var mine = port = runtime.connectNative(HOST);
      mine.onMessage.addListener(function (m) {
        if (m.t === 'unlocked') { open = true; return; }
        if (m.t === 'locked') { open = false; return rest(); }
        var c = calls[m.id]; if (c) c(m);
      });
      mine.onDisconnect.addListener(function () {
        var why = runtime.lastError && runtime.lastError.message || '';
        if (port !== mine) return;
        port = null; open = false;
        var all = calls; calls = {};
        Object.keys(all).forEach(function (id) { all[id]({ t: 'error', message: /not found|forbidden/i.test(why) ? INSTALL : 'The KeyDeck helper stopped. Try again.', missing: /not found|forbidden/i.test(why) }); });
      });
      return mine;
    }
    // Which keys KeyDeck has, by name. No Touch ID.
    function status() {
      return new Promise(function (done) {
        var id = ++n, timer = setTimeout(function () { finish({ error: 'KeyDeck did not answer.' }); }, 12000);
        function finish(r) { clearTimeout(timer); delete calls[id]; rest(); done({ names: r.names || {}, error: r.error || '' }); }
        calls[id] = function (m) { finish(m.t === 'status' ? { names: m.names, error: m.keydeck ? '' : 'KeyDeck was not found on this Mac.' } : { error: m.message }); };
        try { connect().postMessage({ t: 'status', id: id }); } catch (e) { finish({ error: INSTALL }); }
      });
    }
    // A fetch for `want`: the services to ask Touch ID for in one go.
    function fetcher(want) {
      return function (url, init) {
        var u; try { u = new URL(url); } catch (e) { return plain(url, init); }
        var service = u.protocol === 'https:' && !u.port ? HOSTS[u.hostname] : '';
        if (!service) return plain(url, init);
        init = init || {};
        var sent = init.headers || {}, held = service === 'telegram' ? u.pathname.split('/')[1] === 'bot' + mark : [sent['x-goog-api-key'], sent['x-api-key'], String(sent.authorization || '').replace('Bearer ', '')].indexOf(mark) !== -1;
        if (!held) return plain(url, init);
        return new Promise(function (resolve, reject) {
          var id = ++n, ctl = null, begun = false, signal = init.signal;
          function over() { delete calls[id]; if (signal) signal.removeEventListener('abort', stop); rest(); }
          function broke(e) { over(); if (begun) { try { ctl.error(e); } catch (x) { /* closed */ } } else reject(e); }
          function stop() { try { if (port) port.postMessage({ t: 'abort', id: id }); } catch (e) { /* gone */ } broke(aborted()); }
          if (signal && signal.aborted) return reject(aborted());
          // What follows right behind a refusal, such as the voice, must not bring up another prompt by itself.
          if (refused && Date.now() < refused.until) return reject(fail(refused.message));
          if (signal) signal.addEventListener('abort', stop);
          var enc = new TextEncoder();
          calls[id] = function (m) {
            if (m.t === 'head') {
              var body = new ReadableStream({ start: function (c) { ctl = c; }, cancel: function () { try { if (port) port.postMessage({ t: 'abort', id: id }); } catch (e) { /* gone */ } over(); } });
              begun = true; resolve(new Response(/^(204|205|304)$/.test(m.status) ? null : body, { status: m.status, headers: { 'content-type': m.type } }));
            } else if (m.t === 'data') ctl.enqueue(enc.encode(m.text));
            else if (m.t === 'end') { over(); ctl.close(); }
            else if (m.t === 'error') { if (m.refused) refused = { message: m.message, until: Date.now() + 5000 }; broke(m.network ? new TypeError(m.message) : fail(m.message)); }
          };
          var headers = {}; Object.keys(init.headers || {}).forEach(function (h) { var l = h.toLowerCase(); if (/^(content-type|anthropic-version|notion-version)$/.test(l)) headers[l] = init.headers[h]; });
          var path = u.pathname + u.search; if (service === 'telegram') path = path.replace(/^\/bot[^/]*\//, '/bot/');
          try { connect().postMessage({ t: 'fetch', id: id, service: service, want: want || [], path: path, method: init.method || 'GET', headers: headers, body: init.body }); }
          catch (e) { broke(fail(INSTALL)); }
        });
      };
    }
    return { mark: mark, status: status, fetcher: fetcher, isOpen: function () { return open; } };
  }
  var api = { create: create, HOST: HOST };
  if (typeof module !== 'undefined') module.exports = api;
  else { root.ISA = root.ISA || {}; root.ISA.keydeck = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this);
