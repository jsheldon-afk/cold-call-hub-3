// Dial-pace banner: a thin strip at the top of every hub page showing the signed-in rep's
// calls by the hour (green at/above pace, red below) and the demos they set today.
// Loaded by hub-auth.js once the rep is signed in; reads the same "Sales Tracker Data" Sheet
// (and the same Google Sheets token) as the tracker.
(function () {
  if (window.__paceBannerStarted) return;
  window.__paceBannerStarted = true;

  var SHEET_ID = '1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk';
  var CLIENT_ID = '352874229289-tglifiln7raionffiran3a63p6verre0.apps.googleusercontent.com';
  var SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
  var TOKEN_KEYS = ['seated_cch_auth', 'seated_ccb_auth', 'seated_pi_auth', 'seated_tracker_auth'];
  var TABS = ['roster', 'calls_today', 'demos_today', 'disp_today'];
  var HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17]; // the calling window
  var RELOAD_MS = 4 * 60 * 1000;
  var token = null;

  function email() {
    var p = window.__hubProfile;
    return p && p.email ? String(p.email).toLowerCase() : '';
  }
  function monthKey() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
  }
  // The today-tabs now hold a rolling window with a `day` column (Eastern). Keep the banner on today.
  var TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  function isToday(r) { return (String(r.day || '') || TODAY) === TODAY; }
  function hourLabel(h) {
    var ap = h < 12 ? 'a' : 'p', h12 = h % 12 || 12;
    return h12 + ap;
  }
  // Connect/DM from a disp_today row, which carries a Nooks disposition (nd) and/or a SalesLoft
  // one (sd). Connect = someone picked up; DM = a decision-maker was actually reached. Falls back
  // to the old single `disp` column for pre-SalesLoft data.
  var SL_CONNECT = { 'Gatekeeper': 1, 'Connected with DM': 1, 'Partner Check In': 1, 'MIDS/Billing/TOS': 1, 'Existing Opportunity': 1, 'Churn Call': 1 };
  function ndDM(s) { s = String(s || ''); return /\bDM\b/.test(s) && !/\bGK\b/.test(s) && !/Mobile Left VM/i.test(s); }
  function rowConnect(r) {
    if (r.sd) return !!SL_CONNECT[r.sd];
    var nd = (r.nd != null && r.nd !== '') ? r.nd : r.disp, s = String(nd || '');
    return ndDM(s) || /\bGK\b/.test(s);
  }
  function rowDM(r) {
    if (r.sd) return r.sd === 'Connected with DM';
    return ndDM((r.nd != null && r.nd !== '') ? r.nd : r.disp);
  }
  function pct(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }

  // ---- styles ----
  function injectCss() {
    if (document.getElementById('pace-banner-css')) return;
    var s = document.createElement('style'); s.id = 'pace-banner-css';
    s.textContent = [
      '#pace-banner{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;margin:0 0 16px;padding:10px 14px;border:1px solid var(--border,#e3e3e3);border-radius:12px;background:var(--white,#fff);font-size:13px}',
      '#pace-banner .pb-lead{display:flex;align-items:center;gap:7px;font-weight:700;white-space:nowrap}',
      '#pace-banner .pb-hours{display:flex;gap:4px;flex-wrap:wrap}',
      '#pace-banner .pb-hr{display:flex;flex-direction:column;align-items:center;min-width:34px;padding:4px 6px;border-radius:8px;line-height:1.15;background:#F1EFE8;color:#5F5E5A}',
      '#pace-banner .pb-hr b{font-size:14px;font-weight:700}',
      '#pace-banner .pb-hr small{font-size:10px;opacity:.8}',
      '#pace-banner .pb-good{background:#E1F5EE;color:#0F6E56}',
      '#pace-banner .pb-bad{background:#FCEBEB;color:#B3261E}',
      '#pace-banner .pb-now{background:#FAEEDA;color:#854F0B;outline:1.5px solid #EF9F27}',
      '#pace-banner .pb-future{opacity:.45}',
      '#pace-banner .pb-sum{display:flex;align-items:center;gap:14px;margin-left:auto;white-space:nowrap}',
      '#pace-banner .pb-big{font-size:15px;font-weight:800}',
      '#pace-banner .pb-ok{color:#0F6E56}#pace-banner .pb-behind{color:#B3261E}',
      '#pace-banner .pb-rate{display:inline-flex;align-items:baseline;gap:4px;padding:3px 10px;border-radius:999px;background:#F1EFE8;color:#44433E;font-weight:700;white-space:nowrap}',
      '#pace-banner .pb-rate small{font-weight:600;opacity:.7}',
      '#pace-banner .pb-demos{display:flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:#EEEDFE;color:#3C3489;font-weight:700}',
      '#pace-banner .pb-btn{border:0;background:#2E2A52;color:#fff;font:inherit;font-weight:700;font-size:13px;padding:6px 12px;border-radius:8px;cursor:pointer}',
      '#pace-banner .pb-muted{color:var(--muted,#777)}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function mount() {
    var el = document.getElementById('pace-banner');
    if (el) return el;
    el = document.createElement('div'); el.id = 'pace-banner'; el.setAttribute('role', 'status');
    var host = document.getElementById('pace-banner-slot') || document.querySelector('main') || document.getElementById('main') || document.body;
    host.insertBefore(el, host.firstChild);
    return el;
  }

  // ---- Google token + Sheets read (shares the tracker's token) ----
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
  function askToken() {
    return gsi().then(function () {
      return new Promise(function (ok, no) {
        var done = false;
        function settle(isOk, arg) { if (done) return; done = true; clearTimeout(timer); (isOk ? ok : no)(arg); }
        var timer = setTimeout(function () { settle(false, new Error('timeout')); }, 60000);
        var client = google.accounts.oauth2.initTokenClient({
          client_id: CLIENT_ID, scope: SCOPE, hd: 'seatedapp.io',
          callback: function (r) {
            if (r && r.access_token) {
              token = r.access_token;
              try { localStorage.setItem('seated_tracker_auth', JSON.stringify({accessToken: token, expiresAt: Date.now() + ((+r.expires_in || 3600) - 120) * 1000})); } catch (e) {}
              settle(true, token);
            } else settle(false, new Error('no token'));
          },
          error_callback: function () { settle(false, new Error('cancelled')); }
        });
        client.requestAccessToken({prompt: ''});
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
    return values.slice(1).map(function (v) { var o = {}; head.forEach(function (h, i) { if (h) o[h] = v[i] == null ? '' : v[i]; }); return o; })
      .filter(function (o) { return Object.keys(o).some(function (k) { return o[k] !== '' && o[k] != null; }); });
  }
  function loadSheet() {
    return api('?fields=sheets.properties.title').then(function (meta) {
      var have = (meta.sheets || []).map(function (s) { return s.properties.title; });
      var tabs = TABS.filter(function (t) { return have.indexOf(t) >= 0; });
      if (tabs.indexOf('calls_today') < 0) return null; // data not set up yet
      var q = tabs.map(function (t) { return 'ranges=' + encodeURIComponent(t); }).join('&');
      return api('/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' + q).then(function (r) {
        var out = {};
        (r.valueRanges || []).forEach(function (vr, i) { out[tabs[i]] = toRows(vr.values); });
        return out;
      });
    });
  }

  // ---- render ----
  function showConnect(el) {
    el.replaceChildren();
    var lead = document.createElement('span'); lead.className = 'pb-lead'; lead.textContent = '📈 Dial pace';
    var btn = document.createElement('button'); btn.className = 'pb-btn'; btn.textContent = 'Connect to see your dial pace';
    btn.onclick = function () { btn.disabled = true; btn.textContent = 'Connecting…'; askToken().then(run).catch(function () { btn.disabled = false; btn.textContent = 'Connect to see your dial pace'; }); };
    el.append(lead, btn);
  }

  function render(el, data) {
    var me = email(), mk = monthKey();
    var roster = (data.roster || []).filter(function (r) { return String(r.month) === mk; });
    var rep = roster.find(function (r) { return String(r.email || '').toLowerCase() === me; });
    var goal = rep ? Number(rep.callGoal) : NaN;
    if (!rep || !isFinite(goal) || goal <= 0) { el.remove(); return; } // not a dialing rep this month

    var byHour = {};
    (data.calls_today || []).forEach(function (r) {
      if (String(r.email || '').toLowerCase() !== me || !isToday(r)) return;
      byHour[Number(r.hr)] = (byHour[Number(r.hr)] || 0) + Number(r.n || 0);
    });
    var total = 0; Object.keys(byHour).forEach(function (h) { total += byHour[h]; });
    var demos = 0;
    (data.demos_today || []).forEach(function (r) { if (String(r.email || '').toLowerCase() === me && isToday(r)) demos += Number(r.n || 0); });
    var conn = 0, dm = 0;
    (data.disp_today || []).forEach(function (r) {
      if (String(r.email || '').toLowerCase() !== me || !isToday(r)) return;
      var n = Number(r.n || 0);
      if (rowConnect(r)) conn += n;
      if (rowDM(r)) dm += n;
    });

    var now = new Date(), curHr = now.getHours();
    var perHr = goal / HOURS.length;
    var completed = HOURS.filter(function (h) { return h < curHr; }).length;
    var expectedSoFar = Math.round(perHr * completed);
    var onPace = total >= expectedSoFar;

    el.replaceChildren();
    var lead = document.createElement('span'); lead.className = 'pb-lead';
    lead.textContent = '📈 ' + String(rep.name || '').split(' ')[0] + '’s dial pace';
    el.append(lead);

    var hrs = document.createElement('span'); hrs.className = 'pb-hours';
    HOURS.forEach(function (h) {
      var c = byHour[h] || 0, cls = 'pb-hr';
      if (h < curHr) cls += c >= perHr ? ' pb-good' : ' pb-bad';
      else if (h === curHr) cls += ' pb-now';
      else cls += ' pb-future';
      var cell = document.createElement('span'); cell.className = cls;
      cell.title = hourLabel(h) + ': ' + c + ' call' + (c === 1 ? '' : 's') + ' (pace ' + Math.round(perHr) + '/hr)';
      var b = document.createElement('b'); b.textContent = (h > curHr) ? '·' : c;
      var s = document.createElement('small'); s.textContent = hourLabel(h);
      cell.append(b, s); hrs.append(cell);
    });
    el.append(hrs);

    var sum = document.createElement('span'); sum.className = 'pb-sum';
    var big = document.createElement('span'); big.className = 'pb-big ' + (onPace ? 'pb-ok' : 'pb-behind');
    big.textContent = total + ' / ' + goal + ' calls';
    var tag = document.createElement('span'); tag.className = 'pb-muted'; tag.textContent = onPace ? 'on pace' : 'behind pace';
    sum.append(big, tag);
    if (total > 0) {
      var cr = document.createElement('span'); cr.className = 'pb-rate'; cr.title = conn + ' connects of ' + total + ' dials';
      cr.innerHTML = pct(conn, total) + '% <small>connect</small>';
      var dr = document.createElement('span'); dr.className = 'pb-rate'; dr.title = dm + ' decision-makers reached of ' + total + ' dials';
      dr.innerHTML = pct(dm, total) + '% <small>DM</small>';
      sum.append(cr, dr);
    }
    var dem = document.createElement('span'); dem.className = 'pb-demos'; dem.textContent = demos + ' demo' + (demos === 1 ? '' : 's') + ' set today';
    sum.append(dem);
    el.append(sum);
  }

  function run() {
    injectCss();
    var el = mount();
    token = token || storedToken();
    if (!token) { showConnect(el); return; }
    loadSheet().then(function (data) {
      if (!data) { el.remove(); return; } // calls_today tab not created yet
      render(el, data);
    }).catch(function (e) {
      if (e && e.status === 401) { token = null; TOKEN_KEYS.forEach(function (k) { try { localStorage.removeItem(k); } catch (_) {} }); showConnect(el); }
      else el.remove();
    });
  }

  // kick off, and refresh quietly while the page is open
  run();
  setInterval(run, RELOAD_MS);
})();
