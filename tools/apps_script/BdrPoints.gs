/**
 * BDR points: fills the `bdr_points` and `bdr_points_detail` tabs of "Sales Tracker Data" for the Sales Tracker's
 * BDR table. Same Apps Script project as the tracker refresh (uses query_, runTab_, writeTab_ and TZ from it).
 *
 * It applies the counting rules in "BDR Points: Counting Criteria and Commission Statement Fixes" (Dec 10, 2026)
 * and "BDR points multipliers (launched Nov 2026)" to the Digital BDRs in BDR_POINTS.reps:
 *
 *  Credit      the opp's Opportunity Creator. Sets by Demo Set Date, holds by Date Meeting Held, closes by Close Date.
 *  One demo    a group's parent opp and every location opp under it are one demo: one set and one hold per group
 *              per month, however many opps carry them. Two opps on one account count once.
 *  Locations   a location opp under a group counts as the group's demo only when the BDR has no parent-level opp
 *              carrying it. It is skipped when the BDR's parent-level opp was set/held that month, or when the BDR's
 *              open or won parent-level opp was already set or held in an earlier month.
 *  Hold bonus  on the parent record: 6 pts at 10-29 locations, 10 pts at 30+ (larger of Nationwide Units and child
 *              accounts). Single locations, and groups booked only on location opps: 3 pts at $7-10K predicted GMV,
 *              4 pts at $10K+. Groups never get the GMV bonus on the parent record.
 *  Closed won  3 points per location. Single locations: 4.5 at $7-10K, 6 at $10K+. A group the BDR opened (their
 *              Group Sale opp is won, open, or lost as "Duplicate Opp") counts every location: the larger of its
 *              location opps closed won that month and # Locations Sold on the BDR's Group Sale opp won that month.
 *              A location opp the BDR created under a group they didn't open counts too.
 *  Initial sale only   a location that closes under a group already sold in an earlier month, and that Restaurant
 *              Success closed (its opp owner has role RS on the roster tab), earns nothing. Both must be true, so a
 *              later location an AE closes still counts.
 *  Once, ever  a set or hold that already counted in an earlier month never counts again: if a date is changed
 *              after the month it was in has closed, it stays in that month. A demo re-set before its month closes
 *              counts once, in the month it ends up in.
 *  Month lock  each month locks at its statement cutoff (BDR_POINTS.locks, else the end of the 10th of the next
 *              month, New York time). After that, what the month held at the cutoff is final: a locked set, hold or
 *              close never counts again, even if its date is moved. A locked-month date typed in after the cutoff
 *              counts in the month it was entered, unless that group or account already counted in the locked month.
 *
 * The rules themselves are in bdrPointsCompute_(), which is plain JavaScript with no Apps Script calls, so it can be
 * tested outside Apps Script (see tools/test_bdr_points.js).
 *
 * It runs on its own 15-minute trigger, apart from refresh(), so a problem here can't hold up the tracker's other
 * tabs. To turn it on: add this file to the project and run setupBdrPoints() once.
 */

var BDR_POINTS = {
  // Who these rules apply to. Everyone else on the tracker's BDR table keeps the flat 1 / 2 / 3 count.
  reps: ['Amanda Wiggers', 'Sophia Eidman'],
  // month -> the instant its statement locked (ISO, UTC). November 2026 locked at the end of Dec 10, New York time.
  locks: {'2026-11': '2026-12-11T05:00:00Z'},
  // A later month with no entry above locks at the end of this day of the next month (New York time). null = never.
  defaultCutoffDay: 10,
  // The first month that locks. Earlier months were closed before these rules and are left as Salesforce has them.
  firstLockedMonth: '2026-11',
  // How far back to read the BDRs' opps (a group opened longer ago than this stops earning location closes).
  lookbackDays: 730
};

// Apps Script refuses a URL over about 2,000 characters, and the query travels in the URL, so ID lists go in small batches.
var BDR_ID_BATCH = 30;

var BDR_OPP_FIELDS = 'Id, Name, StageName, IsWon, IsClosed, CloseDate, CreatedDate, RecordType.Name, ' +
  'Opportunity_Creator__r.Name, Owner.Name, Demo_Set_Date__c, Date_Held__c, Locations__c, Loss_Reason__c, AccountId, Account.Name, ' +
  'Account.ParentId, Account.Parent.Name, Account.RecordType.Name, Account.Monthly_Revenue_Prediction__c, ' +
  'Account.Nationwide_Units__c, Account.Child_Accounts__c, Account.Parent.Nationwide_Units__c, Account.Parent.Child_Accounts__c';

// Run once: installs the 15-minute trigger and does a first refresh.
function setupBdrPoints() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshBdrPoints') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshBdrPoints').timeBased().everyMinutes(15).create();
  refreshBdrPoints();
}

// This month and last month, for the Digital BDRs. A failed run leaves the tabs as they were and shows as Failed
// under Executions.
function refreshBdrPoints() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(120000)) return; // another refresh in this project is still writing
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var auth = signIn_();
    var now = new Date();
    var y = Number(Utilities.formatDate(now, TZ, 'yyyy')), m = Number(Utilities.formatDate(now, TZ, 'M'));
    var months = [[y, m], m === 1 ? [y - 1, 12] : [y, m - 1]];
    var failures = [];
    refreshBdrPoints_(ss, auth, months, failures);
    if (failures.length) throw new Error(failures.join(' | '));
  } finally {
    lock.releaseLock();
  }
}

// months = [[y, m], [py, pm]].
function refreshBdrPoints_(ss, auth, months, failures) {
  var result = null;
  runTab_(ss, 'bdr_points', failures, function () {
    result = bdrPointsBuild_(auth, keys_(months), new Date().toISOString(), bdrRsNames_(ss));
    return result.summary;
  });
  // The detail tab also carries the account list for everyone else on the BDR table (see bdrFlatDetail_).
  if (result) runTab_(ss, 'bdr_points_detail', failures, function () {
    return result.detail.concat(bdrFlatBuild_(auth, bdrFlatReps_(ss, keys_(months))));
  });
}

function keys_(months) { return months.map(function (ym) { return ym[0] + '-' + ('0' + ym[1]).slice(-2); }); }

// month -> the BDRs and AE BDRs on that month's roster who are on the flat 1 / 2 / 3 count (not in BDR_POINTS.reps).
function bdrFlatReps_(ss, monthKeys) {
  var out = {};
  monthKeys.forEach(function (mk) { out[mk] = []; });
  var sh = ss.getSheetByName('roster');
  if (!sh) return out;
  var v = sh.getDataRange().getDisplayValues(), head = v[0].map(String), mi = head.indexOf('month'), n = head.indexOf('name'), r = head.indexOf('role');
  if (mi < 0 || n < 0 || r < 0) return out;
  v.slice(1).forEach(function (row) {
    var mk = String(row[mi]).trim(), name = String(row[n]).trim(), role = String(row[r]).trim();
    if (out[mk] && name && (role === 'BDR' || role === 'AE BDR') && BDR_POINTS.reps.indexOf(name) < 0 && out[mk].indexOf(name) < 0) out[mk].push(name);
  });
  return out;
}

// The opps behind the tracker's flat counts (bdr_set / bdr_held / bdr_won), one row each, so the BDR table can list
// the accounts under a rep's number. Same filter as those counts: credit to the Opportunity Creator, and a location
// under a group is left out (the group's own opp carries it).
function bdrFlatBuild_(auth, repsByMonth) {
  var monthKeys = Object.keys(repsByMonth).sort(), all = {};
  monthKeys.forEach(function (mk) { repsByMonth[mk].forEach(function (n) { all[n] = true; }); });
  var names = Object.keys(all);
  if (!names.length) return [];
  var first = monthKeys[0] + '-01', last = bdrAddMonths_(monthKeys[monthKeys.length - 1], 1) + '-01';
  var inRange = function (f) { return '(' + f + ' >= ' + first + ' AND ' + f + ' < ' + last + ')'; };
  var opps = [];
  for (var i = 0; i < names.length; i += 12) {
    var list = names.slice(i, i + 12).map(function (n) { return "'" + n.replace(/'/g, "\\'") + "'"; }).join(',');
    opps = opps.concat(query_(auth, 'SELECT Id, IsWon, CloseDate, RecordType.Name, Opportunity_Creator__r.Name, Demo_Set_Date__c, Date_Held__c, ' +
      'Locations__c, Account.Name FROM Opportunity WHERE Opportunity_Creator__r.Name IN (' + list + ') AND Account.ParentId = null AND (' +
      inRange('Demo_Set_Date__c') + ' OR ' + inRange('Date_Held__c') + ' OR (IsWon = true AND ' + inRange('CloseDate') + '))'));
  }
  return bdrFlatDetail_(opps, repsByMonth);
}

// Plain JavaScript: opps -> detail rows in the bdr_points_detail shape. 1 a set, 2 a hold, 3 a location won
// (a Group Sale counts its # Locations Sold).
function bdrFlatDetail_(opps, repsByMonth) {
  var out = [];
  function add(o, kind, day, tier, points) {
    var mk = String(day || '').slice(0, 7), rep = o.Opportunity_Creator__r && o.Opportunity_Creator__r.Name;
    if (!repsByMonth[mk] || repsByMonth[mk].indexOf(rep) < 0) return;
    out.push({_month: mk, creator: rep, kind: kind, day: String(day).slice(0, 10), account: (o.Account && o.Account.Name) || '', group: '', tier: tier,
      points: points, bonus: 0, note: '', oppId: o.Id});
  }
  opps.forEach(function (o) {
    var group = o.RecordType && o.RecordType.Name === 'Group Sale';
    var what = group ? 'Group' : 'Single location';
    if (o.Demo_Set_Date__c) add(o, 'set', o.Demo_Set_Date__c, what, 1);
    if (o.Date_Held__c) add(o, 'held', o.Date_Held__c, what, 2);
    if (o.IsWon && o.CloseDate) {
      var n = group ? Number(o.Locations__c) || 0 : 1;
      add(o, 'won', o.CloseDate, group ? 'Group, ' + n + (n === 1 ? ' location' : ' locations') : what, 3 * n);
    }
  });
  out.sort(function (a, b) { return a._month < b._month ? 1 : a._month > b._month ? -1 : a.creator < b.creator ? -1 : a.creator > b.creator ? 1 : a.day < b.day ? -1 : a.day > b.day ? 1 : 0; });
  return out;
}

// Everyone the roster tab lists as Restaurant Success (role RS), in any month.
function bdrRsNames_(ss) {
  var sh = ss.getSheetByName('roster');
  if (!sh) return [];
  var v = sh.getDataRange().getValues(), head = v[0].map(String), n = head.indexOf('name'), r = head.indexOf('role'), out = {};
  if (n < 0 || r < 0) return [];
  v.slice(1).forEach(function (row) { if (String(row[r]).trim() === 'RS' && row[n]) out[String(row[n]).trim()] = true; });
  return Object.keys(out);
}

function bdrPointsBuild_(auth, monthKeys, nowIso, rsNames) {
  var cfg = BDR_POINTS;
  var names = cfg.reps.map(function (n) { return "'" + n.replace(/'/g, "\\'") + "'"; }).join(',');
  var opps = query_(auth, 'SELECT ' + BDR_OPP_FIELDS + ' FROM Opportunity WHERE Opportunity_Creator__r.Name IN (' + names + ') ' +
    "AND (Demo_Set_Date__c != null OR Date_Held__c != null OR IsWon = true OR RecordType.Name = 'Group Sale') " +
    'AND CreatedDate = LAST_N_DAYS:' + cfg.lookbackDays);

  // Location opps closed won under the groups these BDRs opened, whoever created them.
  var first = monthKeys.slice().sort()[0];
  var since = bdrAddMonths_(first, -1) + '-01';
  var parents = {};
  opps.forEach(function (o) { if (o.RecordType && o.RecordType.Name === 'Group Sale' && !(o.Account && o.Account.ParentId)) parents[o.AccountId] = true; });
  var parentIds = Object.keys(parents), children = [];
  for (var i = 0; i < parentIds.length; i += BDR_ID_BATCH) {
    var ids = parentIds.slice(i, i + BDR_ID_BATCH).map(function (x) { return "'" + x + "'"; }).join(',');
    children = children.concat(query_(auth, 'SELECT ' + BDR_OPP_FIELDS + ' FROM Opportunity WHERE IsWon = true AND CloseDate >= ' + since +
      " AND RecordType.Name != 'Group Sale' AND Account.ParentId IN (" + ids + ')'));
  }

  // Field history since the oldest cutoff that still matters, for the month lock.
  var locks = bdrLocks_(cfg, monthKeys, nowIso);
  var history = [], note = '';
  {
    // From the start of the oldest month shown (or the oldest lock that matters, if earlier): the month lock and
    // the once-ever rule both need to see how dates changed.
    var fromMs = Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1, 1, 5);
    if (locks.length) fromMs = Math.min(fromMs, locks[0].at);
    var from = new Date(fromMs).toISOString().replace(/\.\d+Z$/, 'Z');
    var hq = "SELECT OpportunityId, Field, OldValue, NewValue, CreatedDate FROM OpportunityFieldHistory WHERE Field IN ('Date_Held__c','Demo_Set_Date__c','CloseDate','StageName') AND CreatedDate > " + from;
    try {
      history = query_(auth, hq + ' AND Opportunity.Opportunity_Creator__r.Name IN (' + names + ')');
      var mine = {}; opps.forEach(function (o) { mine[o.Id] = true; });
      var others = children.filter(function (c) { return !mine[c.Id]; }).map(function (c) { return c.Id; });
      for (var j = 0; j < others.length; j += BDR_ID_BATCH) {
        history = history.concat(query_(auth, hq + ' AND OpportunityId IN (' + others.slice(j, j + BDR_ID_BATCH).map(function (x) { return "'" + x + "'"; }).join(',') + ')'));
      }
    } catch (e) {
      // Without history the lock can't be applied. Say so on every row instead of showing numbers that look final.
      history = []; locks = []; note = 'Month lock and once-ever rule not applied: ' + String(e && e.message || e).slice(0, 120);
    }
  }

  var summary = [], detail = [];
  monthKeys.forEach(function (mk) {
    cfg.reps.forEach(function (rep) {
      var r = bdrPointsCompute_({opps: opps, children: children, history: history, locks: locks, rs: rsNames || [], cfg: cfg}, rep, mk);
      r.summary.note = note;
      r.summary.updatedAt = nowIso;
      summary.push(r.summary);
      detail = detail.concat(r.detail);
    });
  });
  return {summary: summary, detail: detail};
}

// ---------------------------------------------------------------------------------------------------------------
// Rules. Plain JavaScript from here down: no Apps Script services.
// ---------------------------------------------------------------------------------------------------------------

function bdrAddMonths_(mk, n) {
  var y = Number(mk.slice(0, 4)), m = Number(mk.slice(5, 7)) - 1 + n;
  y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
  return y + '-' + ('0' + (m + 1)).slice(-2);
}

function bdrMs_(iso) { return new Date(String(iso).replace(/\+0000$/, 'Z')).getTime(); }

// New York calendar date (YYYY-MM-DD) and hour of an instant.
function bdrEt_(ms) {
  var p = {};
  new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23'})
    .formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
  return {date: p.year + '-' + p.month + '-' + p.day, hour: Number(p.hour)};
}

// Midnight New York time at the start of the day after `day` of the month after mk.
function bdrDefaultCutoff_(mk, day) {
  var next = bdrAddMonths_(mk, 1), y = Number(next.slice(0, 4)), m = Number(next.slice(5, 7)) - 1;
  for (var off = 4; off <= 5; off++) {
    var ms = Date.UTC(y, m, day + 1, off), et = bdrEt_(ms);
    if (et.hour === 0) return ms;
  }
  return Date.UTC(y, m, day + 1, 5);
}

// When month mk closed (ms), by the locks list or the default day. Months before the first locked month closed
// under the old process; the default day stands in for them. null = never closes.
function bdrCutoff_(cfg, mk) {
  if (cfg.locks && cfg.locks[mk]) return bdrMs_(cfg.locks[mk]);
  return cfg.defaultCutoffDay ? bdrDefaultCutoff_(mk, cfg.defaultCutoffDay) : null;
}

// The locks that matter for the months shown: every month up to the newest one shown whose cutoff has passed,
// going back two months before the oldest one shown. Oldest first: [{month, at}].
function bdrLocks_(cfg, monthKeys, nowIso) {
  var sorted = monthKeys.slice().sort(), now = bdrMs_(nowIso), out = [];
  for (var mk = bdrAddMonths_(sorted[0], -2); mk <= sorted[sorted.length - 1]; mk = bdrAddMonths_(mk, 1)) {
    if (cfg.firstLockedMonth && mk < cfg.firstLockedMonth) continue;
    var at = cfg.locks && cfg.locks[mk] ? bdrMs_(cfg.locks[mk]) : (cfg.defaultCutoffDay ? bdrDefaultCutoff_(mk, cfg.defaultCutoffDay) : null);
    if (at != null && at <= now) out.push({month: mk, at: at});
  }
  return out;
}

function bdrMon_(d) { return d ? String(d).slice(0, 7) : null; }
function bdrUnits_(a) { return a ? Math.max(Number(a.Nationwide_Units__c) || 0, Number(a.Child_Accounts__c) || 0) : 0; }
function bdrHoldBonus_(gmv) { gmv = Number(gmv) || 0; return gmv >= 10000 ? 2 : gmv >= 7000 ? 1 : 0; }
function bdrCloseBonus_(gmv) { gmv = Number(gmv) || 0; return gmv >= 10000 ? 3 : gmv >= 7000 ? 1.5 : 0; }

/**
 * data = {opps, children, history, locks}; rep = the BDR's name; mk = 'YYYY-MM'.
 * Returns {summary: {...one row...}, detail: [...one row per counted or skipped item...]}.
 */
function bdrPointsCompute_(data, rep, mk) {
  var locks = data.locks || [];
  var hist = {};
  (data.history || []).forEach(function (h) {
    var k = h.OpportunityId + '|' + h.Field;
    (hist[k] = hist[k] || []).push({at: bdrMs_(h.CreatedDate), old: h.OldValue, val: h.NewValue});
  });
  Object.keys(hist).forEach(function (k) { hist[k].sort(function (a, b) { return a.at - b.at; }); });

  // One record per opp (the BDR's own and the location wins under their groups), with effective dates.
  var all = {};
  (data.opps || []).concat(data.children || []).forEach(function (o) { if (!all[o.Id]) all[o.Id] = o; });
  var E = {};
  var lastLock = locks.length ? locks[locks.length - 1] : null;
  function at(o, field, cutoff) {                 // the field's value at a cutoff
    if (bdrMs_(o.CreatedDate) > cutoff) return null;
    var hs = hist[o.Id + '|' + field] || [];
    for (var i = 0; i < hs.length; i++) if (hs[i].at > cutoff) return hs[i].old;
    return o[field];
  }
  function enteredOn(o, field, want) {            // New York date the current value was typed in
    var hs = (hist[o.Id + '|' + field] || []).filter(function (h) { return want == null || h.val === want; });
    return bdrEt_(hs.length ? hs[hs.length - 1].at : bdrMs_(o.CreatedDate)).date;
  }
  var cfg = data.cfg || BDR_POINTS;
  function effective(o, field) {
    // Once, ever: a date changed after the month it was in had closed stays in that month. A value that was
    // itself typed in less than a day earlier is a typo being fixed, not a demo that counted.
    var hs = hist[o.Id + '|' + field] || [];
    for (var j = 0; j < hs.length; j++) {
      var old = hs[j].old;
      if (!old || bdrMon_(old) === bdrMon_(hs[j].val)) continue;
      if (j > 0 && hs[j - 1].val === old && hs[j].at - hs[j - 1].at < 86400000) continue;
      var closed = bdrCutoff_(cfg, bdrMon_(old));
      if (closed != null && closed <= hs[j].at) return {date: old, locked: true, moved: old !== o[field], redated: true};
    }
    for (var i = 0; i < locks.length; i++) {
      var v = at(o, field, locks[i].at);
      if (v && bdrMon_(v) <= locks[i].month) return {date: v, locked: true, moved: v !== o[field]};
    }
    var cur = o[field];
    if (cur && lastLock && bdrMon_(cur) <= lastLock.month) return {date: enteredOn(o, field, null), late: true, orig: cur};
    return {date: cur || null};
  }
  function effectiveWin(o) {
    for (var i = 0; i < locks.length; i++) {
      var stage = at(o, 'StageName', locks[i].at), cd = at(o, 'CloseDate', locks[i].at);
      if (stage === 'Closed Won' && cd && bdrMon_(cd) <= locks[i].month) return {date: cd, locked: true};
    }
    if (!o.IsWon) return {date: null};
    if (lastLock && bdrMon_(o.CloseDate) <= lastLock.month) {
      var won = (hist[o.Id + '|StageName'] || []).filter(function (h) { return h.val === 'Closed Won' && h.at > lastLock.at; });
      return {date: won.length ? bdrEt_(won[won.length - 1].at).date : enteredOn(o, 'CloseDate', null), late: true, orig: o.CloseDate};
    }
    return {date: o.CloseDate};
  }
  Object.keys(all).forEach(function (id) {
    var o = all[id];
    E[id] = {set: effective(o, 'Demo_Set_Date__c'), held: effective(o, 'Date_Held__c'), win: effectiveWin(o)};
  });

  function creator(o) { return o.Opportunity_Creator__r ? o.Opportunity_Creator__r.Name : ''; }
  function rt(o) { return o.RecordType ? o.RecordType.Name : ''; }
  function parentId(o) { return o.Account ? o.Account.ParentId : null; }
  var mine = Object.keys(all).map(function (id) { return all[id]; }).filter(function (o) { return creator(o) === rep; });
  var myParentLevel = {};
  mine.forEach(function (o) { if (!parentId(o)) (myParentLevel[o.AccountId] = myParentLevel[o.AccountId] || []).push(o); });

  var detail = [];
  function row(kind, date, account, group, tier, points, bonus, note, oppId) {
    detail.push({_month: mk, creator: rep, kind: kind, day: date || '', account: account || '', group: group || '', tier: tier || '',
      points: points, bonus: bonus, note: note || '', oppId: oppId || ''});
  }

  // Sets and holds for month `m`: one entry per group or account.
  function demos(m, kind) {
    var keys = {}, skipped = [];
    mine.forEach(function (o) {
      var e = E[o.Id][kind];
      if (bdrMon_(e.date) !== m) return;
      var a = o.Account || {}, pid = a.ParentId, k, ent;
      if (pid) {
        var carried = (myParentLevel[pid] || []).some(function (p) {
          var ps = E[p.Id].set.date, ph = E[p.Id].held.date;
          if (bdrMon_(E[p.Id][kind].date) === m) return true;
          return (p.IsWon || !p.IsClosed) && ((ps && bdrMon_(ps) < m) || (ph && bdrMon_(ph) < m));
        });
        if (carried) { skipped.push({o: o, why: 'Location under a group whose parent opp carries the demo'}); return; }
        k = pid;
        ent = keys[k] = keys[k] || {type: 'loc', name: (a.Parent && a.Parent.Name) || a.Name, units: bdrUnits_(a.Parent), gmv: 0, opps: [], date: e.date};
        ent.gmv = Math.max(ent.gmv, Number(a.Monthly_Revenue_Prediction__c) || 0);
      } else {
        var units = bdrUnits_(a);
        var isGroup = rt(o) === 'Group Sale' || /Group/.test((a.RecordType && a.RecordType.Name) || '') || units >= 2;
        k = o.AccountId;
        ent = keys[k] = keys[k] || {type: isGroup ? 'group' : 'single', name: a.Name, units: units, gmv: Number(a.Monthly_Revenue_Prediction__c) || 0, opps: [], date: e.date};
        if (isGroup || ent.type === 'loc') ent.type = 'group';
        ent.units = Math.max(ent.units, units);
      }
      ent.opps.push(o);
      if (e.date < ent.date) ent.date = e.date;
    });
    return {keys: keys, skipped: skipped};
  }

  var summary = {_month: mk, creator: rep, sets: 0, held: 0, locations: 0, hold_bonus: 0, close_bonus: 0, groups24: 0, groups59: 0, groups10: 0, points: 0, note: ''};
  ['set', 'held'].forEach(function (kind) {
    var d = demos(mk, kind);
    Object.keys(d.keys).forEach(function (k) {
      var ent = d.keys[k];
      // A locked-month date typed in after the cutoff counts now, unless this group/account already counted then.
      var allLate = ent.opps.every(function (o) { return E[o.Id][kind].late; });
      if (allLate) {
        var already = ent.opps.some(function (o) { return demos(bdrMon_(E[o.Id][kind].orig), kind).keys[k]; });
        if (already) { row('skip-' + kind, ent.date, ent.name, '', '', 0, 0, 'Entered after the month locked; already counted in that month', ent.opps[0].Id); return; }
      }
      var what = ent.type === 'group' ? 'Group' : ent.type === 'loc' ? 'Group, booked on location opps' : 'Single location';
      var note = (ent.opps.length > 1 ? ent.opps.length + ' opps, counted once. ' : '') + (allLate ? 'Dated ' + E[ent.opps[0].Id][kind].orig + ', entered after that month locked. ' : '');
      if (kind === 'set') {
        summary.sets += 1;
        row('set', ent.date, ent.name, '', what, 1, 0, note, ent.opps[0].Id);
      } else {
        var bonus, tier;
        if (ent.type === 'group') { bonus = ent.units >= 30 ? 8 : ent.units >= 10 ? 4 : 0; tier = 'Group, ' + ent.units + ' locations'; }
        else { bonus = bdrHoldBonus_(ent.gmv); tier = what + ', $' + (ent.gmv / 1000).toFixed(1) + 'K predicted'; }
        summary.held += 1; summary.hold_bonus += bonus;
        row('held', ent.date, ent.name, '', tier, 2 + bonus, bonus, note, ent.opps[0].Id);
      }
    });
    d.skipped.forEach(function (s) {
      row('skip-' + kind, E[s.o.Id][kind].date, s.o.Account.Name, (s.o.Account.Parent && s.o.Account.Parent.Name) || '', '', 0, 0, s.why, s.o.Id);
    });
  });

  // Demos whose date now reads as this month but that already counted in an earlier one.
  [['set', 'Demo_Set_Date__c'], ['held', 'Date_Held__c']].forEach(function (kf) {
    mine.forEach(function (o) {
      var e = E[o.Id][kf[0]];
      if (e.moved && bdrMon_(o[kf[1]]) === mk && bdrMon_(e.date) < mk) {
        row('skip-' + kf[0], o[kf[1]], o.Account.Name, (o.Account.Parent && o.Account.Parent.Name) || '', '', 0, 0, 'Already counted on ' + e.date + '; the date was changed on the same opp', o.Id);
      }
    });
  });

  // Closed won.
  var rs = {}; (data.rs || []).forEach(function (n) { rs[n] = true; });
  var opened = {};
  mine.forEach(function (o) { if (rt(o) === 'Group Sale' && !parentId(o)) (opened[o.AccountId] = opened[o.AccountId] || []).push(o); });
  var everyOpp = Object.keys(all).map(function (id) { return all[id]; });
  var used = {};
  Object.keys(opened).forEach(function (pid) {
    var list = opened[pid];
    var ok = list.some(function (o) { return o.IsWon || !o.IsClosed || /^Duplicate/.test(o.Loss_Reason__c || ''); });
    var kidsAll = everyOpp.filter(function (c) { return parentId(c) === pid && rt(c) !== 'Group Sale' && bdrMon_(E[c.Id].win.date) === mk; });
    // Initial sale only: the group's first sale, from the BDR's Group Sale opp and any location win we can see.
    var firstSale = null;
    list.forEach(function (o) { var d = E[o.Id].win.date; if (d && (!firstSale || d < firstSale)) firstSale = d; });
    everyOpp.forEach(function (c) { var d = E[c.Id].win.date; if (parentId(c) === pid && d && (!firstSale || d < firstSale)) firstSale = d; });
    var soldBefore = firstSale && bdrMon_(firstSale) < mk;
    var expansion = kidsAll.filter(function (c) { return soldBefore && rs[c.Owner ? c.Owner.Name : '']; });
    var kids = kidsAll.filter(function (c) { return expansion.indexOf(c) < 0; });
    expansion.forEach(function (c) { used[c.Id] = true; });
    var sold = 0, soldDate = '';
    list.forEach(function (o) { if (bdrMon_(E[o.Id].win.date) === mk && (Number(o.Locations__c) || 0) >= sold) { sold = Number(o.Locations__c) || 0; soldDate = E[o.Id].win.date; } });
    var name = list[0].Account.Name;
    if (!ok) {
      if (kids.length || sold) row('skip-won', '', name, '', '', 0, 0, "Not counted: the BDR's Group Sale opp was lost (" + list.map(function (o) { return o.Loss_Reason__c || 'no reason'; }).join(', ') + ')', list[0].Id);
      return;
    }
    var accounts = {}; kids.forEach(function (c) { accounts[c.AccountId] = true; used[c.Id] = true; });
    var n = Math.max(Object.keys(accounts).length, sold);
    if (expansion.length) row('skip-won', expansion.map(function (c) { return E[c.Id].win.date; }).sort().pop(), name, '', 'Group, ' + expansion.length + (expansion.length === 1 ? ' location' : ' locations'), 0, 0,
      'Not counted: first sold ' + firstSale + '; Restaurant Success closed ' + (expansion.length === 1 ? 'this location' : 'these locations'), list[0].Id);
    if (!n) return;
    summary.locations += n;
    if (n >= 10) summary.groups10 += 1; else if (n >= 5) summary.groups59 += 1; else if (n >= 2) summary.groups24 += 1;
    var last = kids.map(function (c) { return E[c.Id].win.date; }).concat(soldDate || []).sort().pop();
    row('won', last, name, '', 'Group, ' + n + (n === 1 ? ' location' : ' locations'), 3 * n, 0,
      kids.length + ' location opps closed won; # Locations Sold ' + sold, list[0].Id);
  });
  var seen = {};
  mine.forEach(function (o) {
    if (bdrMon_(E[o.Id].win.date) !== mk || rt(o) === 'Group Sale' || used[o.Id] || seen[o.AccountId]) return;
    seen[o.AccountId] = true;
    var a = o.Account || {};
    if (a.ParentId) {
      if (opened[a.ParentId]) return;
      summary.locations += 1;
      row('won', E[o.Id].win.date, a.Name, (a.Parent && a.Parent.Name) || '', "Location under a group the BDR didn't open", 3, 0, '', o.Id);
    } else {
      var bonus = bdrUnits_(a) >= 2 ? 0 : bdrCloseBonus_(a.Monthly_Revenue_Prediction__c);
      summary.locations += 1; summary.close_bonus += bonus;
      row('won', E[o.Id].win.date, a.Name, '', 'Single location, $' + ((Number(a.Monthly_Revenue_Prediction__c) || 0) / 1000).toFixed(1) + 'K predicted', 3 + bonus, bonus,
        E[o.Id].win.late ? 'Close dated ' + E[o.Id].win.orig + ', entered after that month locked.' : '', o.Id);
    }
  });

  summary.points = summary.sets + 2 * summary.held + 3 * summary.locations + summary.hold_bonus + summary.close_bonus;
  return {summary: summary, detail: detail};
}
