/**
 * Meez Health: fills the `mz_health` tab of "Sales Tracker Data" for the Cold Call Hub's meez-health.html page.
 * One row per rep with a JSON blob of counts (never rates, so the page can add reps up into a team view).
 *
 * Same Apps Script project as MeezTab.gs (uses MEEZ_QUERY, meezWorkHours_). No Claude, no cost: 3 Salesforce queries
 * a run. Run setupMeezHealth() once to install its hourly trigger (weekdays 7 AM to 9 PM New York).
 *
 * What it measures (definitions the page shows too):
 *  stock     contacts Meez is working today by line and state: Active by calls made (0-3), Callback, on the list or
 *            Next up (due, not on today's list), and how overdue the due ones are (workdays)
 *  flow      per week: rounds started (Sequence Start Date) and ended (Sequence End Date, or last call for a Callback),
 *            split by how they ended
 *  speed     workdays from a round's start to its end (plan: 7), and workdays between one call and the next on the
 *            same contact (plan: 2)
 *  steps     by line and kind of call: dials, conversations, DM conversations, meetings booked. Keys:
 *              <Channel>|1..4   cadence calls: the nth day the contact was called since its round started
 *                               (Salesforce doesn't store the step a call was made on)
 *              <Channel>|dmcb   DM callbacks: every call after a "DM Callback / Send Info" call on that contact
 *              Restaurant|gkcb  gatekeeper callbacks: every call after a "GK Got Callback Time" call on a restaurant
 *                               line, until a DM callback takes over
 *              <Channel>|x      extra calls: a 5th or later cadence day with no callback set
 *  wkdials   per week: dials (the denominator for removals per 100 dials)
 *  removals  per week: contacts taken off (Bad Mobile, Do Not Call, Inactive, bad-number dispositions) and accounts
 *            temp rejected, by reason
 * Window: MZH_DAYS back. Each contact and account is credited to the rep who last called it (else its owner).
 */

var MZH_DAYS = 45;
var MZH_POOL = 'Natalie Marshall';

function setupMeezHealth() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshMeezHealth') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshMeezHealth').timeBased().everyHours(1).create();
  refreshMeezHealth();
}

function refreshMeezHealth(e) {
  if (e && e.triggerUid && !meezWorkHours_()) return;
  var contacts = MEEZ_QUERY("SELECT Id, AccountId, Call_Status__c, Call_Channel__c, Call_Attempt__c, Call_Priority__c, " +
    "Next_Call_Date__c, Sequence_Start_Date__c, Sequence_End_Date__c, Bad_Mobile__c, DoNotCall, Inactive__c, " +
    "Contact_Role__c, MobilePhone, Owner.Name, Owner.Email, Account.Owner.Name, Account.Owner.Email " +
    "FROM Contact WHERE Call_Status__c != null") || [];
  var calls = MEEZ_QUERY("SELECT WhoId, AccountId, CreatedDate, CallDisposition, Owner.Name, Owner.Email FROM Task " +
    "WHERE TaskSubtype = 'Call' AND CreatedDate = LAST_N_DAYS:" + MZH_DAYS + " AND WhoId != null ORDER BY CreatedDate") || [];
  var rejects = MEEZ_QUERY("SELECT Id, Temp_Reject_Reason__c, Temp_Reject_Date__c FROM Account " +
    "WHERE Temp_Reject_Date__c = LAST_N_DAYS:" + MZH_DAYS) || [];
  var today = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd');
  var toNy = function (iso) { return Utilities.formatDate(new Date(String(iso).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')), 'America/New_York', 'yyyy-MM-dd'); };
  var out = mzhCompute_(contacts, calls, rejects, today, toNy);
  var now = new Date().toISOString(), rows = [['rep_email', 'rep', 'updatedAt', 'data']];
  Object.keys(out).sort().forEach(function (em) { rows.push([em, out[em].rep, now, JSON.stringify(out[em].d)]); });
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById('1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk');
  var sh = ss.getSheetByName('mz_health') || ss.insertSheet('mz_health', ss.getSheets().length);
  sh.clearContents();
  sh.getRange(1, 1, rows.length, 4).setValues(rows);
  SpreadsheetApp.flush();
}

// ---------- pure: Salesforce rows in, per-rep counts out (also run by tools/tests) ----------
function mzhCat_(d) {
  d = String(d || '');
  var c = { conv: false, dm: false, meet: false, ni: false, bad: false, eo: /^EO\b/.test(d), endcad: /^End Cadence/i.test(d) };
  if (/Booked Meeting|Booked Demo|Phone Demo/i.test(d)) c.meet = true;
  if (/Not Interested/i.test(d)) c.ni = true;
  if (/Bad Contact|Wrong Number|No Longer at Restaurant|Business Closed/i.test(d)) c.bad = true;
  var quiet = /No Answer|Left VM|Left Voicemail|unknown|Mids Call/i.test(d) || !d;
  c.conv = !quiet && !c.bad;
  c.dm = c.conv && /\bDM\b/.test(d) && !/\bGK\b/.test(d);
  c.dmcb = c.dm && /DM Callback/i.test(d);
  c.gkcb = /GK Got Callback Time/i.test(d);
  return c;
}

function mzhCompute_(contacts, calls, rejects, today, toNy) {
  var pd = function (s) { var p = String(s).slice(0, 10).split('-'); return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])); };
  var wd = function (a, b) {   // workdays after a, up to and including b
    if (!a || !b || a >= b) return 0;
    var n = 0, d = pd(a), e = pd(b);
    while (d < e) { d = new Date(d.getTime() + 864e5); var k = d.getUTCDay(); if (k !== 0 && k !== 6) n++; }
    return n;
  };
  var week = function (day) { var d = pd(day), k = (d.getUTCDay() + 6) % 7; return new Date(d.getTime() - k * 864e5).toISOString().slice(0, 10); };
  var g = function (o, path) { var v = o; path.split('.').forEach(function (k) { v = v == null ? null : v[k]; }); return v == null ? '' : v; };
  var num = function (v) { return +v || 0; };

  var reps = {};
  var R = function (email, name) {
    email = String(email || '').toLowerCase();
    if (!email || name === MZH_POOL) return null;
    if (!reps[email]) reps[email] = { rep: name || email, d: { stock: {}, overdue: {}, flow: {}, dur: {}, gap: {}, steps: {}, removals: {}, wkdials: {}, tot: { dials: 0, conv: 0, dm: 0, meet: 0 } } };
    return reps[email].d;
  };
  var inc = function (o, k, n) { o[k] = (o[k] || 0) + (n == null ? 1 : n); };
  var inc2 = function (o, a, b) { o[a] = o[a] || {}; inc(o[a], b); };

  // contacts by id; calls grouped by contact
  var C = {}; contacts.forEach(function (c) { C[c.Id] = c; });
  var byWho = {};
  calls.forEach(function (t) {
    if (!C[t.WhoId]) return;                                   // not a Meez contact
    var cat = mzhCat_(t.CallDisposition); if (cat.eo) return;   // existing-opp calls aren't prospecting
    (byWho[t.WhoId] = byWho[t.WhoId] || []).push({ day: toNy(t.CreatedDate), cat: cat, em: g(t, 'Owner.Email'), nm: g(t, 'Owner.Name') });
  });
  var lastCaller = {}, accCaller = {};
  Object.keys(byWho).forEach(function (id) {
    var L = byWho[id], last = L[L.length - 1];
    lastCaller[id] = last;
    var a = C[id].AccountId; if (!accCaller[a] || accCaller[a].day <= last.day) accCaller[a] = last;
  });
  var chan = function (c) { return c.Call_Channel__c || (c.Contact_Role__c === 'Decisionmaker' && c.MobilePhone ? 'Mobile' : 'Restaurant'); };

  // steps, gaps, totals from calls
  Object.keys(byWho).forEach(function (id) {
    var c = C[id], ch = chan(c), start = String(c.Sequence_Start_Date__c || '').slice(0, 10), nth = 0, prev = '', prevCad = '', mode = '';
    byWho[id].forEach(function (k) {
      var d = R(k.em, k.nm); if (!d) return;
      if (start && k.day < start) return;                       // an earlier round
      if (k.day !== prev) { if (prev) inc(d.gap, String(Math.min(6, wd(prev, k.day)))); prev = k.day; }
      if (!mode && k.day !== prevCad) { nth++; prevCad = k.day; }
      var key = ch + '|' + (mode || (nth > 4 ? 'x' : nth));
      // a callback set on this call makes every later call on this contact a callback
      if (k.cat.dmcb) mode = 'dmcb'; else if (k.cat.gkcb && ch === 'Restaurant' && !mode) mode = 'gkcb';
      d.steps[key] = d.steps[key] || { dials: 0, conv: 0, dm: 0, meet: 0 };
      var s = d.steps[key]; s.dials++; d.tot.dials++;
      inc(d.wkdials, week(k.day));
      if (k.cat.conv) { s.conv++; d.tot.conv++; }
      if (k.cat.dm) { s.dm++; d.tot.dm++; }
      if (k.cat.meet) { s.meet++; d.tot.meet++; }
    });
  });

  // stock, flow, speed, contact removals
  var cutoff = new Date(pd(today).getTime() - MZH_DAYS * 864e5).toISOString().slice(0, 10);
  contacts.forEach(function (c) {
    var st = c.Call_Status__c, ch = chan(c), lc = lastCaller[c.Id];
    var own = st === 'Active' || st === 'Callback' ? R(g(c, 'Account.Owner.Email'), g(c, 'Account.Owner.Name'))
      : (lc ? R(lc.em, lc.nm) : R(g(c, 'Owner.Email'), g(c, 'Owner.Name')));
    if (!own) return;
    var start = String(c.Sequence_Start_Date__c || '').slice(0, 10), end = String(c.Sequence_End_Date__c || '').slice(0, 10);
    var nd = String(c.Next_Call_Date__c || '').slice(0, 10);
    if (st === 'Active') {
      inc(own.stock, ch + '|step' + Math.min(3, num(c.Call_Attempt__c)));
      if (nd && nd <= today) {
        var late = wd(nd, today), listed = c.Call_Priority__c != null && c.Call_Priority__c !== '';
        inc(own.stock, ch + (listed ? '|listed' : '|nextup'));
        inc(own.overdue, ch + '|' + (late === 0 ? 'today' : late <= 2 ? '1-2' : late <= 5 ? '3-5' : late <= 10 ? '6-10' : '10+'));
      } else inc(own.stock, ch + '|later');
    } else if (st === 'Callback') {
      inc(own.stock, ch + '|callback');
      if (!nd) inc(own.stock, 'cb|none'); else if (nd < today && !(lc && lc.day >= nd)) inc(own.stock, 'cb|missed'); else inc(own.stock, 'cb|ok');
    }
    if (start && start >= cutoff) inc2(own.flow, week(start), 'started');
    // how the round ended
    var how = '', when = '';
    if (st === 'Callback' && lc) { how = 'callback'; when = lc.day; }
    else if ((st === 'Done' || st === 'Opp') && end) {
      when = end;
      var L = byWho[c.Id] || [], flags = { meet: false, ni: false, bad: false, endcad: false };
      L.forEach(function (k) { if (!start || k.day >= start) ['meet', 'ni', 'bad', 'endcad'].forEach(function (f) { if (k.cat[f]) flags[f] = true; }); });
      var removed = c.Bad_Mobile__c === true || c.DoNotCall === true || c.Inactive__c === true;
      how = st === 'Opp' || flags.meet ? 'meeting' : flags.ni ? 'not_interested' : (removed || flags.bad) ? 'removed'
        : flags.endcad ? 'ended_by_rep' : num(c.Call_Attempt__c) >= 4 ? 'called_through' : 'stopped_early';
      if (how === 'removed' && when >= cutoff) {
        inc2(own.removals, week(when), c.DoNotCall === true ? 'Do Not Call' : c.Inactive__c === true ? 'Left the restaurant' : c.Bad_Mobile__c === true ? 'Bad Mobile' : 'Bad number (disposition)');
      }
      if (start && when >= cutoff && how !== 'stopped_early') inc(own.dur, String(Math.min(15, wd(start, when))));
    }
    if (how && when && when >= cutoff) inc2(own.flow, week(when), how);
  });

  // account temp rejects, credited to whoever last called the account
  rejects.forEach(function (a) {
    var k = accCaller[a.Id]; if (!k) return;
    var d = R(k.em, k.nm); if (!d) return;
    inc2(d.removals, week(String(a.Temp_Reject_Date__c).slice(0, 10)), 'Temp reject: ' + (a.Temp_Reject_Reason__c || 'no reason'));
  });

  // keep only people who are really calling Meez lists
  Object.keys(reps).forEach(function (em) { var d = reps[em].d; if (d.tot.dials < 20 && !Object.keys(d.stock).length) delete reps[em]; });
  return reps;
}
