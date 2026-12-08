// Sign-in gate for the hub's own pages (home, how it works).
// Reuses the Cold Call Hub's morning sign-in when there is one; otherwise asks for
// a @seatedapp.io Google sign-in and remembers it for the workday.
(function () {
  var SELF = document.currentScript ? document.currentScript.src : '';
  var CLIENT_ID = '352874229289-tglifiln7raionffiran3a63p6verre0.apps.googleusercontent.com';
  var HD = 'seatedapp.io';
  var KEYS = ['seated_cch_auth', 'seated_home_auth'];
  var TTL = 14 * 3600 * 1000;

  function session() {
    for (var i = 0; i < KEYS.length; i++) {
      try {
        var a = JSON.parse(localStorage.getItem(KEYS[i]) || 'null');
        var email = a && a.profile && String(a.profile.email || '').toLowerCase();
        if (email && /@seatedapp\.io$/.test(email) && a.sessionExpiresAt > Date.now()) return a.profile;
      } catch (e) {}
    }
    return null;
  }
  function loadBanner() {
    if (window.__paceBannerStarted || document.getElementById('pace-banner-js')) return;
    var base = SELF ? SELF.replace(/[^/]*$/, '') : '';
    var s = document.createElement('script'); s.id = 'pace-banner-js'; s.src = base + 'pace-banner.js'; s.async = true;
    document.head.appendChild(s);
  }
  function show(profile) {
    document.documentElement.classList.add('signed-in');
    var g = document.getElementById('hub-gate'); if (g) g.hidden = true;
    var who = document.getElementById('hub-who'); if (who) who.textContent = profile.email || '';
    window.__hubProfile = profile;
    if (window.onHubSignedIn) window.onHubSignedIn(profile);
    loadBanner();
  }
  function msg(t) { var m = document.getElementById('hub-gate-msg'); if (m) m.textContent = t; }
  function decode(jwt) {
    var p = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(p))));
  }
  function onCred(r) {
    var c; try { c = decode(r.credential); } catch (e) { return msg('Could not read the sign-in. Try again.'); }
    if (c.hd !== HD) return msg('Use your @' + HD + ' account. You signed in as ' + c.email + '.');
    var profile = { email: c.email, name: c.name || '' };
    try { localStorage.setItem('seated_home_auth', JSON.stringify({ profile: profile, sessionExpiresAt: Date.now() + TTL })); } catch (e) {}
    show(profile);
  }
  window.hubSignOut = function () {
    KEYS.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
    location.reload();
  };
  var p = session();
  if (p) { show(p); return; }
  var sc = document.createElement('script');
  sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true;
  sc.onload = function () {
    google.accounts.id.initialize({ client_id: CLIENT_ID, callback: onCred, hd: HD, auto_select: true });
    google.accounts.id.renderButton(document.getElementById('hub-gate-btn'), { theme: 'outline', size: 'large', text: 'signin_with' });
    google.accounts.id.prompt();
  };
  sc.onerror = function () { msg('Google sign-in did not load. Check your connection and refresh.'); };
  document.head.appendChild(sc);
})();
