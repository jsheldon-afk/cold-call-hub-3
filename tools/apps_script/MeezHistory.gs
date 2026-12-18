/**
 * My Meez account history: fills one `mh_<rep>` tab per rep in "Sales Tracker Data" with everything that happened on
 * the accounts Meez is working for them (calls with the rep's notes and the Nooks AI summary, emails, replies, texts,
 * notes, tasks, demos), for the account panel on mymeez.html.
 *
 * Lives in the same Apps Script project as MeezTab.gs and uses its MEEZ_QUERY / meezWorkHours_ / meezWriteTab_.
 * No Claude, no cost: Apps Script quota only (2 Salesforce queries a run). Run setupMeezHistory() once to install its
 * own 30-minute trigger (weekdays 7 AM to 9 PM New York; outside those hours it does nothing).
 *
 * Tabs: mh_index (rep_email -> tab) and mh_<rep> with MH_COLS. One row per event, newest first.
 */

var MH_DAYS = 90;            // history window
var MH_COLS = ['account_id', 'at', 'kind', 'dir', 'contact_id', 'contact', 'by', 'title', 'dur', 'note', 'summary',
  'body', 'link', 'open', 'due'];

function setupMeezHistory() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshMeezHistory') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshMeezHistory').timeBased().everyMinutes(30).create();
  refreshMeezHistory();
}

function refreshMeezHistory(e) {
  if (e && e.triggerUid && !meezWorkHours_()) return;
  var inMeez = "(SELECT AccountId FROM Contact WHERE Call_Status__c IN ('Active','Callback'))";

  // Account -> owner email (the tab it goes to).
  var owner = {};
  (MEEZ_QUERY("SELECT Id, Owner.Email FROM Account WHERE Id IN " + inMeez) || []).forEach(function (a) {
    owner[a.Id] = String((a.Owner && a.Owner.Email) || '').toLowerCase();
  });

  var rows = [];
  var tasks = MEEZ_QUERY("SELECT Id, AccountId, WhoId, Who.Name, CreatedDate, ActivityDate, Status, IsClosed, TaskSubtype, " +
    "Subject, CallDisposition, CallDurationInSeconds, Description, Owner.Name FROM Task WHERE AccountId IN " + inMeez +
    " AND (CreatedDate = LAST_N_DAYS:" + MH_DAYS + " OR IsClosed = false) ORDER BY CreatedDate DESC") || [];
  tasks.forEach(function (t) { var r = mhTask_(t); if (r) rows.push(r); });

  var opps = MEEZ_QUERY("SELECT Id, AccountId, Name, StageName, CreatedDate, Scheduled_FOR__c, Rescheduled_FOR__c, " +
    "Date_Held__c, CloseDate, IsClosed, IsWon, Owner.Name FROM Opportunity WHERE AccountId IN " + inMeez +
    " AND (CreatedDate = LAST_N_DAYS:180 OR IsClosed = false)") || [];
  opps.forEach(function (o) { mhOpp_(o).forEach(function (r) { rows.push(r); }); });

  // Split by account owner, newest first.
  var byRep = {};
  rows.forEach(function (r) {
    var em = owner[r[0]]; if (!em) return;
    (byRep[em] = byRep[em] || []).push(r);
  });
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById('1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk');
  var index = [['rep_email', 'tab', 'rows', 'updatedAt']], now = new Date().toISOString(), keep = {};
  Object.keys(byRep).sort().forEach(function (em) {
    var tab = 'mh_' + em.split('@')[0].replace(/[^a-z0-9]/g, '');
    var list = byRep[em].sort(function (a, b) { return a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0; });
    meezWriteTab_(ss, tab, [MH_COLS].concat(list.map(function (r) { return r.map(function (v) { return v == null ? '' : String(v); }); })));
    index.push([em, tab, String(list.length), now]);
    keep[tab] = 1;
  });
  meezWriteTab_(ss, 'mh_index', index);
  // Clear the tabs of reps who no longer have Meez accounts.
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (/^mh_/.test(n) && n !== 'mh_index' && !keep[n]) sh.clearContents();
  });
}

// ---------- one Salesforce task -> one history row ----------
function mhTask_(t) {
  var subj = String(t.Subject || ''), desc = String(t.Description || ''), st = t.TaskSubtype;
  var row = {
    account_id: t.AccountId, at: t.CreatedDate, kind: 'task', dir: 'out', contact_id: t.WhoId || '',
    contact: (t.Who && t.Who.Name) || '', by: (t.Owner && t.Owner.Name) || '', title: subj, dur: '',
    note: '', summary: '', body: '', link: '', open: t.IsClosed ? '' : '1', due: t.ActivityDate || ''
  };
  var m;
  if (st === 'Call') {                                   // Nooks call
    row.kind = 'call'; row.title = t.CallDisposition || 'Call'; row.dur = t.CallDurationInSeconds || '';
    var parsed = mhNooks_(desc); row.note = parsed.note; row.summary = parsed.summary;
  } else if ((m = subj.match(/^Call:\s*(.*)$/))) {        // SalesLoft call
    row.kind = 'call'; row.title = m[1].split('|').map(function (s) { return s.trim(); }).filter(String).join(' / ') || 'Call';
    row.link = mhUrl_(desc, /Recording:\s*(\S+)/);
    row.note = mhClip_(desc.replace(/Recording:\s*\S+/, ''), 400);
  } else if (st === 'Email' || /^Email:/.test(subj)) {
    row.kind = 'email'; row.title = subj.replace(/^Email:\s*/, '');
    row.link = mhUrl_(desc, /(https:\/\/app\.salesloft\.com\/\S+)/);
    row.body = mhClip_(desc.replace(/https?:\/\/\S+/g, '').replace(/^\s*To:[^\n]*\n?/m, '')
      .replace(/^\s*Subject:[^\n]*\n?/m, '').replace(/^\s*Body:\s*/m, '').replace(/[ \t]+/g, ' '), 300);
  } else if (/^Reply:/.test(subj)) {
    row.kind = 'reply'; row.dir = 'in'; row.title = subj.replace(/^Reply:\s*/, ''); row.body = mhClip_(desc, 700);
  } else if (/^Message:/.test(subj)) {
    row.kind = 'text'; row.title = 'Text messages'; row.body = mhClip_(desc, 700);
  } else if (/^Sent Email: (Accepted|Declined|Tentative)/.test(subj)) {
    row.kind = 'meeting'; row.dir = 'in'; row.title = subj.replace(/^Sent Email:\s*/, '').replace(/\s*@.*$/, '');
  } else if (/Voicemail/i.test(subj) && /Inbound/i.test(subj)) {
    row.kind = 'voicemail'; row.dir = 'in'; row.title = 'Voicemail left for you'; row.body = mhClip_(desc, 400);
  } else if (/^Note\b/.test(subj) || /^Other:/.test(subj)) {
    row.kind = 'note'; row.title = subj.replace(/^Other:\s*/, ''); row.body = mhClip_(desc, 700);
  } else {                                               // follow-up tasks ("Task: Call ..."), anything else
    row.kind = 'task'; row.title = subj.replace(/^Task:\s*/, ''); row.body = mhClip_(desc, 300);
  }
  return MH_COLS.map(function (c) { return row[c]; });
}

// Nooks puts "[Nooks] [Sequence: ...]", then "Call Notes: <rep's notes>", then the AI summary after a marker line.
function mhNooks_(desc) {
  var d = desc.replace(/^\s*\[Nooks\][^\n]*\n?/, '');
  var i = d.search(/-{3,}\s*Nooks AI summary[^\n]*\n?/);
  var notes = i >= 0 ? d.slice(0, i) : d, summary = '';
  if (i >= 0) summary = d.slice(i).replace(/^-{3,}\s*Nooks AI summary[^\n]*\n?/, '');
  notes = notes.replace(/^\s*Call Notes:\s*/i, '');
  return { note: mhClip_(notes, 500), summary: mhClip_(summary, 1200) };
}

function mhOpp_(o) {
  var base = function (at, title, extra) {
    var r = { account_id: o.AccountId, at: at, kind: 'opp', dir: 'out', contact_id: '', contact: '',
      by: (o.Owner && o.Owner.Name) || '', title: title, dur: '', note: '', summary: '', body: extra || '', link: o.Id, open: '', due: '' };
    return r;
  };
  var out = [], when = o.Rescheduled_FOR__c || o.Scheduled_FOR__c;
  out.push(base(o.CreatedDate, 'Demo booked' + (when ? ' for ' + mhDay_(when) : ''), o.Name + ' (' + o.StageName + ')'));
  if (when && !o.Date_Held__c && !o.IsClosed) { var u = base(when, 'Demo scheduled', o.Name); u.open = '1'; u.due = Utilities.formatDate(new Date(when), 'America/New_York', 'yyyy-MM-dd'); out.push(u); }
  if (o.Date_Held__c) out.push(base(o.Date_Held__c + 'T17:00:00.000Z', 'Demo held', o.Name));
  if (o.IsClosed) out.push(base(o.CloseDate + 'T17:00:00.000Z', o.IsWon ? 'Closed won' : 'Closed lost', o.Name + ' (' + o.StageName + ')'));
  return out.map(function (r) { return MH_COLS.map(function (c) { return r[c]; }); });
}

function mhDay_(v) { var d = new Date(v); return isNaN(d) ? String(v) : Utilities.formatDate(d, 'America/New_York', 'MMM d'); }
function mhUrl_(s, re) { var m = String(s).match(re); return m ? m[1] : ''; }
function mhClip_(s, n) {
  s = String(s || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : s;
}
