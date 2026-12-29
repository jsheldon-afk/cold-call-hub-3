/**
 * My Meez: fills the `meez` tab of "Sales Tracker Data" for the Cold Call Hub's mymeez.html page.
 *
 * Lives in the "Sales Tracker Data — Salesforce refresh" Apps Script project (attached to the Sales Tracker Data
 * sheet), next to the tracker's refresh, and reuses its Salesforce sign-in. Run setupMeezTab() once to install
 * its own 15-minute trigger.
 *
 * One row per contact Meez is working (Call Status Active or Callback), with its calls from the last 45 days, plus a
 * meez_other tab of the other contacts on those accounts. No Claude, no cost: Apps Script quota only (3 Salesforce
 * queries a run). The trigger only does work on weekdays 7 AM to 9 PM New York time.
 * The hub page works out due today / overdue / upcoming / missed callbacks from these columns.
 */

// Uses the project's own Salesforce sign-in (signIn_) and paging query (query_) from the main file.
var MEEZ_AUTH_ = null;
var MEEZ_QUERY = function (soql) { if (!MEEZ_AUTH_) MEEZ_AUTH_ = signIn_(); return query_(MEEZ_AUTH_, soql); };

// Run once from the editor: installs the 15-minute trigger for refreshMeezTab (separate from the tracker's refresh,
// so a Meez problem never stops the tracker tabs) and runs a first refresh.
function setupMeezTab() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshMeezTab') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshMeezTab').timeBased().everyMinutes(15).create();
  refreshMeezTab();
}

var MEEZ_TAB = 'meez';
var MEEZ_COLS = ['rep_email', 'rep', 'account_id', 'account', 'market', 'gmv', 'contact_id', 'contact', 'title', 'role',
  'phone', 'channel', 'status', 'attempt', 'priority', 'next_date', 'seq_start', 'seq_count', 'last_call',
  'callable_now', 'dm_connect', 'assigned', 'calls', 'callable_from', 'callable_until', 'dm_conv_date',
  // callbacks by call time (Meez, 12/23): Missed Callback ticked, and the Nooks callback time on the contact it was set with
  'missed', 'callback_time',
  // still running until the rep resolves it (James 12/28): the account's latest "PR – DM Not Interested" and
  // "PR – DM Booked Meeting" calls in the call window, as "yyyy-mm-dd|contact name", on any contact of the account
  'dm_no', 'mtg',
  // callback times set on the contact, for the extra tries
  'cb_sets',
  // the day an open opportunity was created on the account (nothing left to prospect)
  'opp'];
// Other contacts on the same accounts that Meez is NOT calling (e.g. an owner's mobile added after the cadence started).
var MEEZ_OTHER_TAB = 'meez_other';
var MEEZ_OTHER_COLS = ['account_id', 'contact_id', 'contact', 'title', 'role', 'mobile', 'phone', 'status', 'bad_mobile', 'do_not_call', 'attempt', 'ended', 'inactive', 'end_calls', 'dm_call'];
var MEEZ_CALL_DAYS = 45;   // call history window

function refreshMeezTab(e) {
  if (e && e.triggerUid && !meezWorkHours_()) return;
  var soql = "SELECT Id, Name, Title, Contact_Role__c, MobilePhone, Phone, Call_Status__c, Call_Channel__c, " +
    "Call_Attempt__c, Call_Priority__c, Next_Call_Date__c, Sequence_Start_Date__c, Sequence_Count__c, " +
    "Last_Call_Date__c, Callable_Now_Live__c, DM_Connect__c, AccountId, Account.Name, Account.Seated_Market__c, " +
    "Account.Monthly_Revenue_Prediction__c, Account.Owner.Name, Account.Owner.Email, Account.Distribution_Date__c, " +
    "Callable_From__c, Callable_Until__c, Account.Last_DM_Conversation__c, Missed_Callback__c, Callback_Time__c " +
    "FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')";
  var recs = MEEZ_QUERY(soql) || [];
  var calls = meezCalls_();
  var need = meezNeeds_();
  var cbs = meezCallbacks_();
  var g = function (o, path) {
    var v = o; path.split('.').forEach(function (k) { v = (v == null) ? null : v[k]; });
    return v == null ? '' : v;
  };
  var rows = recs.map(function (r) {
    var mobile = r.Call_Channel__c === 'Mobile';
    return [
      String(g(r, 'Account.Owner.Email')).toLowerCase(), g(r, 'Account.Owner.Name'), g(r, 'AccountId'),
      g(r, 'Account.Name'), g(r, 'Account.Seated_Market__c'), g(r, 'Account.Monthly_Revenue_Prediction__c'),
      r.Id, g(r, 'Name'), g(r, 'Title'), g(r, 'Contact_Role__c'),
      (mobile ? (r.MobilePhone || r.Phone) : (r.Phone || r.MobilePhone)) || '',
      g(r, 'Call_Channel__c'), g(r, 'Call_Status__c'), g(r, 'Call_Attempt__c'), g(r, 'Call_Priority__c'),
      g(r, 'Next_Call_Date__c'), g(r, 'Sequence_Start_Date__c'), g(r, 'Sequence_Count__c'),
      g(r, 'Last_Call_Date__c'), r.Callable_Now_Live__c ? 1 : 0, r.DM_Connect__c ? 1 : 0,
      g(r, 'Account.Distribution_Date__c'), (calls[r.Id] || []).join(';'),
      // Today's restaurant-line window (Meez writes it each morning; blank on mobiles / unknown hours) and the
      // account's last DM conversation date: what Callable Now (Live) uses, so the page can show callable by hour.
      g(r, 'Callable_From__c'), g(r, 'Callable_Until__c'), g(r, 'Account.Last_DM_Conversation__c'),
      r.Missed_Callback__c ? 1 : 0, g(r, 'Callback_Time__c'),
      (need[r.AccountId] || {}).no || '', (need[r.AccountId] || {}).mtg || '',
      (cbs[r.Id] || []).join(';'),
      (need[r.AccountId] || {}).opp || ''
    ];
  });
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById('1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk');
  if (!rows.length) throw new Error('Salesforce returned no Meez contacts; the meez tab was left as it was.');
  var sh = ss.getSheetByName(MEEZ_TAB) || ss.insertSheet(MEEZ_TAB);
  // Dates and phone numbers stay text so the page reads them exactly as Salesforce has them.
  var all = [MEEZ_COLS].concat(rows);
  // the tab grows with MEEZ_COLS: on a sheet narrower than the header the write below would fail after the clear
  if (sh.getMaxColumns() < MEEZ_COLS.length) sh.insertColumnsAfter(sh.getMaxColumns(), MEEZ_COLS.length - sh.getMaxColumns());
  sh.clearContents();
  if (sh.getMaxRows() < all.length + 1) sh.insertRowsAfter(sh.getMaxRows(), all.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, all.length, MEEZ_COLS.length).setNumberFormat('@').setValues(all.map(function (r) {
    return r.map(function (v) { return v === '' ? '' : String(v); });
  }));
  sh.setFrozenRows(1);
  meezWriteTab_(ss, MEEZ_OTHER_TAB, [MEEZ_OTHER_COLS].concat(meezOther_()));
  // When the tab was last refreshed, read by the page ("Updated 4 min ago").
  var st = ss.getSheetByName('meez_status') || ss.insertSheet('meez_status');
  st.clearContents();
  st.getRange(1, 1, 2, 2).setValues([['updatedAt', 'rows'], [new Date().toISOString(), rows.length]]);
}

// Calls logged on Meez contacts in the last MEEZ_CALL_DAYS days, oldest first, as "yyyy-mm-dd|Result|Nooks" strings.
// Nooks logs TaskSubtype Call with CallDisposition; SalesLoft logged plain tasks with Subject "Call: <result> | <detail>".
// A subquery instead of a list of ids: Apps Script refuses URLs over about 2,000 characters.
function meezCalls_() {
  var out = {};
  var recs = MEEZ_QUERY("SELECT WhoId, CreatedDate, CallDisposition, Subject, TaskSubtype FROM Task WHERE WhoId IN " +
    "(SELECT Id FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')) AND CreatedDate = LAST_N_DAYS:" + MEEZ_CALL_DAYS +
    " AND (TaskSubtype = 'Call' OR Subject LIKE 'Call:%') ORDER BY CreatedDate") || [];
  recs.forEach(function (t) {
    var nooks = t.TaskSubtype === 'Call', res;
    if (nooks) res = t.CallDisposition || 'No result logged';
    else { var m = String(t.Subject || '').match(/^Call:\s*([^|]*)/); res = m ? m[1].trim() : 'Call'; }
    var day = Utilities.formatDate(new Date(t.CreatedDate), 'America/New_York', 'yyyy-MM-dd');
    (out[t.WhoId] = out[t.WhoId] || []).push(day + '|' + String(res).replace(/[|;]/g, '/') + '|' + (nooks ? 'Nooks' : 'SalesLoft'));
  });
  return out;
}

// Callback times set in Nooks on each contact, as "set day|callback day". Each one gives that contact 2 more tries (Meez
// callbacks.extra_tries), counted from 12/22 and from the day the account was last assigned. Never stops the refresh.
function meezCallbacks_() {
  var out = {};
  try {
    var recs = MEEZ_QUERY("SELECT WhoId, CreatedDate, Nooks_Callback_Time__c, Account.Distribution_Date__c FROM Task " +
      "WHERE Nooks_Callback_Time__c != null AND CreatedDate >= 2026-12-22T05:00:00Z AND WhoId IN " +
      "(SELECT Id FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')) ORDER BY CreatedDate") || [];
    var ny = function (t) { return Utilities.formatDate(new Date(t), 'America/New_York', 'yyyy-MM-dd'); };
    recs.forEach(function (t) {
      var set = ny(t.CreatedDate), due = ny(t.Nooks_Callback_Time__c), dist = (t.Account && t.Account.Distribution_Date__c) || '';
      if (due < set || (dist && set < dist)) return;
      (out[t.WhoId] = out[t.WhoId] || []).push(set + '|' + due);
    });
  } catch (e) { Logger.log('meezCallbacks_: ' + e); }
  return out;
}

// Accounts that keep running until the rep resolves them: the latest "owner said no" and "meeting booked" call on each
// account Meez is working, whichever contact it was logged on (a contact Meez has stopped isn't in meezCalls_).
// account id -> { no: 'yyyy-mm-dd|contact', mtg: 'yyyy-mm-dd|contact' }. Never stops the refresh: on an error the columns are blank.
function meezNeeds_() {
  var out = {};
  try {
    var recs = MEEZ_QUERY("SELECT AccountId, Who.Name, CreatedDate, CallDisposition FROM Task WHERE TaskSubtype = 'Call' " +
      "AND CreatedDate = LAST_N_DAYS:120 AND (CallDisposition LIKE 'PR%DM Not Interested' OR CallDisposition LIKE 'PR%Booked Meeting') " +
      "AND AccountId IN (SELECT AccountId FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')) ORDER BY CreatedDate") || [];
    recs.forEach(function (t) {
      var day = Utilities.formatDate(new Date(t.CreatedDate), 'America/New_York', 'yyyy-MM-dd');
      var who = String((t.Who && t.Who.Name) || '').replace(/[|;]/g, '/');
      var o = out[t.AccountId] = out[t.AccountId] || {};
      o[/Booked Meeting/i.test(t.CallDisposition) ? 'mtg' : 'no'] = day + '|' + who;   // oldest first, so the latest wins
    });
  } catch (e) { Logger.log('meezNeeds_: ' + e); }
  // An open opportunity ends prospecting (Meez's rule), so the page stops asking for one without waiting for the next run.
  try {
    (MEEZ_QUERY("SELECT AccountId, CreatedDate FROM Opportunity WHERE IsClosed = false AND AccountId IN " +
      "(SELECT AccountId FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')) ORDER BY CreatedDate") || []).forEach(function (t) {
      (out[t.AccountId] = out[t.AccountId] || {}).opp = Utilities.formatDate(new Date(t.CreatedDate), 'America/New_York', 'yyyy-MM-dd');
    });
  } catch (e) { Logger.log('meezNeeds_ opps: ' + e); }
  return out;
}

// How each finished contact ended (James 12/29): its own last call that ends a number, and the last time someone else on
// the account was reached by then (Meez stops the other numbers when that happens). Never stops the refresh.
function meezEnds_() {
  var out = { own: {}, dm: {} };
  try {
    var recs = MEEZ_QUERY("SELECT WhoId, AccountId, Who.Name, CreatedDate, CallDisposition FROM Task WHERE TaskSubtype = 'Call' " +
      "AND CreatedDate = LAST_N_DAYS:120 AND (CallDisposition LIKE 'PR%DM Not Interested' OR CallDisposition = 'DM Not Interested' " +
      "OR CallDisposition LIKE '%Bad Number' OR CallDisposition LIKE 'Wrong Number%' OR CallDisposition IN " +
      "('Not in Service','Bad Contact','No Longer at Restaurant','Meeting','Booked Demo','Phone Demo','Demo Scheduled','Connected with DM') " +
      "OR CallDisposition LIKE '%Business Closed' OR CallDisposition LIKE 'End Cadence%' OR CallDisposition LIKE 'PR%Booked Meeting' " +
      "OR CallDisposition LIKE 'PR%DM Callback%' OR CallDisposition LIKE 'PR%DM HU Immediately' OR CallDisposition LIKE 'PR%GK Got DM Mobile') " +
      "AND AccountId IN (SELECT AccountId FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused')) ORDER BY CreatedDate") || [];
    recs.forEach(function (t) {
      var day = Utilities.formatDate(new Date(t.CreatedDate), 'America/New_York', 'yyyy-MM-dd');
      var res = String(t.CallDisposition).replace(/[|;]/g, '/'), who = String((t.Who && t.Who.Name) || '').replace(/[|;]/g, '/');
      if (t.WhoId) (out.own[t.WhoId] = out.own[t.WhoId] || []).push(day + '|' + res);
      // a decision maker conversation: what stops the account's other numbers
      if (/DM Not Interested|DM Callback|DM HU|Connected with DM|Booked|Meeting|Demo/i.test(res))
        (out.dm[t.AccountId] = out.dm[t.AccountId] || []).push(day + '|' + who + '|' + (t.WhoId || ''));
    });
  } catch (e) { Logger.log('meezEnds_: ' + e); }
  return out;
}

// Contacts with a phone number on Meez's accounts that have no Meez Call Status (not Active / Callback): numbers the
// rep may not know about, like an owner's mobile added after the cadence started.
function meezOther_() {
  var rows = [];
  var ends = meezEnds_();
  var recs = MEEZ_QUERY("SELECT Id, (SELECT Id, Name, Title, Contact_Role__c, MobilePhone, Phone, Call_Status__c, Bad_Mobile__c, DoNotCall, " +
    "Call_Attempt__c, Sequence_End_Date__c, Inactive__c " +
    "FROM Contacts WHERE (Call_Status__c = null OR Call_Status__c NOT IN ('Active','Callback','Paused')) AND (MobilePhone != null OR Phone != null)) " +
    "FROM Account WHERE Id IN (SELECT AccountId FROM Contact WHERE Call_Status__c IN ('Active','Callback','Paused'))") || [];
  recs.forEach(function (a) {
    ((a.Contacts && a.Contacts.records) || []).forEach(function (r) {
      rows.push([a.Id, r.Id, r.Name || '', r.Title || '', r.Contact_Role__c || '', r.MobilePhone || '', r.Phone || '',
        r.Call_Status__c || '', r.Bad_Mobile__c ? 1 : 0, r.DoNotCall ? 1 : 0,
        r.Call_Attempt__c || 0, r.Sequence_End_Date__c || '', r.Inactive__c ? 1 : 0, (ends.own[r.Id] || []).slice(-4).join(';'),
        // the last decision maker conversation with someone else on the account, on or before the day this one stopped
        (ends.dm[a.Id] || []).filter(function (x) { var p = x.split('|'); return p[2] !== r.Id && (!r.Sequence_End_Date__c || p[0] <= r.Sequence_End_Date__c); })
          .slice(-1).join('')].map(String));
    });
  });
  return rows;
}

// The trigger runs every 15 minutes; outside the calling day (weekdays 7 AM to 9 PM New York) it does nothing.
function meezWorkHours_() {
  var now = new Date(), d = Number(Utilities.formatDate(now, 'America/New_York', 'u')), h = Number(Utilities.formatDate(now, 'America/New_York', 'H'));
  return d <= 5 && h >= 7 && h < 21;
}

function meezWriteTab_(ss, name, all) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clearContents();
  if (sh.getMaxRows() < all.length + 1) sh.insertRowsAfter(sh.getMaxRows(), all.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, all.length, all[0].length).setNumberFormat('@').setValues(all);
  sh.setFrozenRows(1);
}
