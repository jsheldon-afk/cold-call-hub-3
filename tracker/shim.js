// Runs the Sales Tracker's calc.js and page.js outside Claude.
// Data comes from the "Sales Tracker Data" Google Sheet, read with the rep's own Google sign-in
// (read-only). An Apps Script refreshes its Salesforce tabs every 15 minutes; this page re-reads
// the Sheet every 5 minutes while it's open.
(function () {
  var SHEET_ID = '1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk';
  var CLIENT_ID = '352874229289-tglifiln7raionffiran3a63p6verre0.apps.googleusercontent.com';
  var SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
  var TOKEN_KEYS = ['seated_cch_auth', 'seated_ccb_auth', 'seated_pi_auth', 'seated_tracker_auth'];
  var SF_TABS = ['sales', 'last_rates', 'ss', 'bdr_set', 'bdr_held', 'bdr_won', 'ob_cases', 'bdr_points', 'bdr_points_detail'];
  // Tabs the page can do without until the Apps Script has written them once.
  var OPTIONAL_TABS = ['bdr_points', 'bdr_points_detail'];
  var STORE_TABS = ['roster', 'months', 'adjustments', 'status', 'demos_today'];
  var RELOAD_MS = 5 * 60 * 1000;

  var calcs = {}, draws = [], onDatas = [];
  var sheet = null;          // tab -> rows, once loaded
  var sheetError = null;     // message when the Sheet couldn't be read
  var results = {};          // id -> {status, data, error}
  var token = null, tokenClient = null;

  // ---- params live in the URL hash so links and the back button work ----
  function readParams() {
    var p = {};
    new URLSearchParams(location.hash.replace(/^#/, '')).forEach(function (v, k) { p[k] = v; });
    return p;
  }
  var params = readParams();
  window.addEventListener('hashchange', function () { params = readParams(); compute(); render(); });

  window.dash = {
    colors: ['#185FA5', '#0F6E56', '#854F0B', '#3C3489'],
    loader: function () {},
    calc: function (id, def) { calcs[id] = def; },
    draw: function (name, fn) { draws.push([name, fn]); },
    onData: function (fn) { onDatas.push(fn); },
    params: function () { return Object.assign({}, params); },
    setParams: function (obj) {
      Object.keys(obj).forEach(function (k) { if (obj[k] == null || obj[k] === '') delete params[k]; else params[k] = String(obj[k]); });
      var h = new URLSearchParams(params).toString();
      history.replaceState(null, '', location.pathname + location.search + (h ? '#' + h : ''));
      compute(); render();
    },
    data: function (id) { return results[id] || {status: 'loading', data: null}; },
  };
  // The tracker asks Claude for its database and the viewer; neither exists here.
  window.claude = {use: function () { return Promise.resolve(null); }};

  // ---- turn Sheet tabs into the tracker's sources, then run every calc ----
  function monthKey() {
    var y = Number(params.y), m = Number(params.m);
    return y && m ? y + '-' + ('0' + m).slice(-2) : '';
  }
  function source(id) {
    if (sheetError) return {status: 'error', error: sheetError};
    if (!sheet) return {status: 'loading'};
    if (id === 'deal_extras') return {status: 'ok', data: []};
    var rows = sheet[id];
    if (!rows) return SF_TABS.indexOf(id) >= 0 && OPTIONAL_TABS.indexOf(id) < 0 ? {status: 'error', error: 'Waiting for the first Salesforce refresh.'} : {status: 'ok', data: []};
    if (SF_TABS.indexOf(id) >= 0) { var mk = monthKey(); rows = rows.filter(function (r) { return r._month === mk; }); }
    return {status: 'ok', data: rows};
  }
  function compute() {
    results = {};
    var visiting = {};
    function get(id) {
      if (results[id]) return results[id];
      var def = calcs[id];
      if (!def) return (results[id] = source(id));
      if (visiting[id]) return {status: 'error', error: 'loop'};
      visiting[id] = true;
      var ins = (def.inputs || []).map(get);
      var bad = ins.filter(function (r) { return r.status !== 'ok'; });
      if (bad.length) {
        results[id] = bad.some(function (r) { return r.status === 'error'; }) ? {status: 'error', error: 'input failed'} : {status: 'loading'};
      } else {
        try { results[id] = {status: 'ok', data: def.fn.apply(null, ins.map(function (r) { return r.data; }))}; }
        catch (e) { console.error('calc ' + id + ' failed', e); results[id] = {status: 'error', error: String(e)}; }
      }
      visiting[id] = false;
      return results[id];
    }
    Object.keys(calcs).forEach(get);
    SF_TABS.concat(STORE_TABS).forEach(get);
  }
  function render() {
    onDatas.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
    draws.forEach(function (d) {
      document.querySelectorAll('[data-draw="' + d[0] + '"]').forEach(function (el) {
        try { d[1](el); } catch (e) { console.error('draw ' + d[0] + ' failed', e); }
      });
    });
    showStatus();
  }

  // ---- reading the Sheet ----
  function storedToken() {
    for (var i = 0; i < TOKEN_KEYS.length; i++) {
      try { var a = JSON.parse(localStorage.getItem(TOKEN_KEYS[i]) || 'null'); if (a && a.accessToken && a.expiresAt > Date.now()) return a.accessToken; } catch (e) {}
    }
    return null;
  }
  function gsi() {
    return new Promise(function (ok, no) {
      if (window.google && google.accounts && google.accounts.oauth2) return ok();
      var sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
      sc.onload = ok; sc.onerror = no; document.head.appendChild(sc);
    });
  }
  function askToken(prompt) {
    return gsi().then(function () {
      return new Promise(function (ok, no) {
        // Settle exactly once: a blocked/closed popup must not leave this hanging forever.
        var done = false;
        function settle(isOk, arg) { if (done) return; done = true; clearTimeout(timer); (isOk ? ok : no)(arg); }
        var timer = setTimeout(function () {
          settle(false, new Error('Google didn’t respond — a popup may be blocked. Allow popups for this site, then click “Load my numbers”.'));
        }, 60000);
        // A fresh client each call so the callbacks below always close over this attempt.
        var client = google.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID, scope: SCOPE, hd: 'seatedapp.io',
          callback: function (r) {
            if (r && r.access_token) {
              token = r.access_token;
              try { localStorage.setItem('seated_tracker_auth', JSON.stringify({accessToken: token, expiresAt: Date.now() + ((+r.expires_in || 3600) - 120) * 1000})); } catch (e) {}
              settle(true, token);
            } else settle(false, new Error('Sign-in didn’t finish.'));
          },
          error_callback: function (err) {
            var t = err && err.type;
            settle(false, new Error(
              t === 'popup_failed_to_open' ? 'Your browser blocked the Google popup. Allow popups for this site, then click “Load my numbers”.'
              : t === 'popup_closed' ? 'The Google window closed before finishing. Click “Load my numbers” to try again.'
              : 'Google sign-in error' + (t ? ' (' + t + ')' : '') + '. Click “Load my numbers” to try again.'));
          }
        });
        client.requestAccessToken({prompt: prompt || ''});
      });
    });
  }
  function api(path) {
    return fetch('https://sheets.googleapis.com/v4/spreadsheets/' + SHEET_ID + path, {headers: {Authorization: 'Bearer ' + token}})
      .then(function (r) { if (!r.ok) { var e = new Error('Sheets ' + r.status); e.status = r.status; throw e; } return r.json(); });
  }
  function toRows(values) {
    if (!values || !values.length) return [];
    var head = values[0];
    return values.slice(1).filter(function (v) { return v.some(function (c) { return c !== '' && c != null; }); }).map(function (v) {
      var o = {};
      head.forEach(function (h, i) { if (h) { var c = v[i]; o[h] = c === '' || c === undefined ? null : c; } });
      return o;
    });
  }
  function load(retried) {
    if (!token) token = storedToken();
    if (!token) { needSignIn(true); compute(); render(); return Promise.resolve(); }
    needSignIn(false);
    return api('?fields=sheets.properties.title')
      .then(function (meta) {
        var have = (meta.sheets || []).map(function (s) { return s.properties.title; });
        var tabs = SF_TABS.concat(STORE_TABS).filter(function (t) { return have.indexOf(t) >= 0; });
        var q = tabs.map(function (t) { return 'ranges=' + encodeURIComponent(t); }).join('&');
        return api('/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' + q).then(function (r) {
          var out = {};
          (r.valueRanges || []).forEach(function (vr, i) { out[tabs[i]] = toRows(vr.values); });
          sheet = out; sheetError = null;
        });
      })
      .catch(function (e) {
        if (e && e.status === 401) {
          token = null; TOKEN_KEYS.forEach(function (k) { try { localStorage.removeItem(k); } catch (_) {} });
          needSignIn(true); return;
        }
        sheetError = e && e.status === 403
          ? 'Your Google account can’t open the tracker’s data yet. Ask your manager to share “Sales Tracker Data” with you.'
          : 'The tracker’s data didn’t load (' + (e && e.message || e) + '). Refresh to try again.';
      })
      .then(function () { compute(); render(); });
  }

  // Google only hands out a Sheets token from a click, so ask with a button when there isn't one.
  function needSignIn(on) {
    var b = document.getElementById('tracker-connect');
    if (b) b.hidden = !on;
    if (on && !sheet) sheetError = null;
  }

  // "Updated 4 minutes ago" from the Sheet's status tab, and any load problem.
  function showStatus() {
    var el = document.getElementById('tracker-status');
    if (!el) return;
    if (sheetError) { el.textContent = sheetError; el.className = 'tr-status st-bad'; return; }
    var s = sheet && sheet.status && sheet.status[0];
    if (!s) { el.textContent = sheet ? 'Waiting for the first Salesforce refresh.' : 'Loading…'; el.className = 'tr-status'; return; }
    var mins = Math.max(0, Math.round((Date.now() - new Date(s.updatedAt).getTime()) / 60000));
    var hrs = Math.round(mins / 60);
    var ageTxt = !isFinite(mins) ? 'an unknown time'
      : mins < 1 ? 'just now'
      : mins < 90 ? mins + ' minute' + (mins === 1 ? '' : 's') + ' ago'
      : hrs + ' hour' + (hrs === 1 ? '' : 's') + ' ago';
    var stale = !isFinite(mins) || mins > 45;   // a 15-min refresh is overdue
    var paused = !isFinite(mins) || mins > 60;  // past this it has clearly skipped — flag it loudly
    var tail = s.state === 'error' ? ' · the last refresh failed, so these may be out of date'
      : paused ? ' · ⚠️ refresh looks paused — these numbers are stale'
      : stale ? ' · refreshes run every 15 minutes' : '';
    el.textContent = 'Salesforce numbers as of ' + ageTxt + tail;
    el.className = 'tr-status' + (s.state === 'error' || paused ? ' st-bad' : stale ? ' st-warn' : '');
  }

  // Start once the hub's sign-in gate lets the person in.
  var started = false;
  window.onHubSignedIn = function () {
    if (started) return; started = true;
    compute(); render();
    load();
    setInterval(function () { load(); }, RELOAD_MS);
    var resized; window.addEventListener('resize', function () { clearTimeout(resized); resized = setTimeout(render, 200); });
  };
  window.trackerSignIn = function () {
    var el = document.getElementById('tracker-status');
    if (el) { el.textContent = 'Connecting to Google…'; el.className = 'tr-status'; }
    askToken('').then(function () { return load(true); }).catch(function (e) {
      var el2 = document.getElementById('tracker-status');
      if (el2) { el2.textContent = (e && e.message) || 'Sign-in didn’t finish. Click “Load my numbers” to try again.'; el2.className = 'tr-status st-bad'; }
    });
  };
})();
