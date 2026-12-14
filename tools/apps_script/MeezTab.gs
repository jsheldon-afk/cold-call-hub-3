/**
 * My Meez: fills the `meez` tab of "Sales Tracker Data" for the Cold Call Hub's mymeez.html page.
 *
 * Add this file to the Apps Script attached to the Sales Tracker Data sheet (Extensions > Apps Script > + > Script,
 * name it MeezTab). It uses that script's own Salesforce connection: point MEEZ_QUERY below at the function the
 * script already uses to run SOQL (it must return every record, following nextRecordsUrl).
 *
 * Then either call refreshMeezTab() at the end of the existing 15-minute refresh, or add its own trigger:
 * Triggers (clock icon) > Add trigger > refreshMeezTab > Time-driven > Minutes timer > Every 15 minutes.
 *
 * One row per contact Meez is working (Call Status Active or Callback), with its calls from the last 45 days, plus a
 * meez_other tab of the other contacts on those accounts. No Claude, no cost: Apps Script quota only (about 40
 * Salesforce queries a run; a run takes a minute or two).
 * The hub page works out due today / overdue / upcoming / missed callbacks from these columns.
 */

// <<< Point this at the script's existing SOQL function. It gets a SOQL string and must return an array of records.
var MEEZ_QUERY = function (soql) { return sfQueryAll(soql); };

var MEEZ_TAB = 'meez';
var MEEZ_COLS = ['rep_email', 'rep', 'account_id', 'account', 'market', 'gmv', 'contact_id', 'contact', 'title', 'role',
  'phone', 'channel', 'status', 'attempt', 'priority', 'next_date', 'seq_start', 'seq_count', 'last_call',
  'callable_now', 'dm_connect', 'assigned', 'calls'];
// Other contacts on the same accounts that Meez is NOT calling (e.g. an owner's mobile added after the cadence started).
var MEEZ_OTHER_TAB = 'meez_other';
var MEEZ_OTHER_COLS = ['account_id', 'contact_id', 'contact', 'title', 'role', 'mobile', 'phone', 'status', 'bad_mobile', 'do_not_call'];
var MEEZ_CALL_DAYS = 45;   // call history window
var MEEZ_CHUNK = 250;      // ids per IN (...) query

function refreshMeezTab() {
  var soql = "SELECT Id, Name, Title, Contact_Role__c, MobilePhone, Phone, Call_Status__c, Call_Channel__c, " +
    "Call_Attempt__c, Call_Priority__c, Next_Call_Date__c, Sequence_Start_Date__c, Sequence_Count__c, " +
    "Last_Call_Date__c, Callable_Now_Live__c, DM_Connect__c, AccountId, Account.Name, Account.Seated_Market__c, " +
    "Account.Monthly_Revenue_Prediction__c, Account.Owner.Name, Account.Owner.Email, Account.Distribution_Date__c " +
    "FROM Contact WHERE Call_Status__c IN ('Active','Callback')";
  var recs = MEEZ_QUERY(soql) || [];
  var contactIds = recs.map(function (r) { return r.Id; });
  var accountIds = Object.keys(recs.reduce(function (m, r) { if (r.AccountId) m[r.AccountId] = 1; return m; }, {}));
  var calls = meezCalls_(contactIds);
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
      g(r, 'Account.Distribution_Date__c'), (calls[r.Id] || []).join(';')
    ];
  });
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById('1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk');
  var sh = ss.getSheetByName(MEEZ_TAB) || ss.insertSheet(MEEZ_TAB);
  // Dates and phone numbers stay text so the page reads them exactly as Salesforce has them.
  var all = [MEEZ_COLS].concat(rows);
  sh.clearContents();
  if (sh.getMaxRows() < all.length + 1) sh.insertRowsAfter(sh.getMaxRows(), all.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, all.length, MEEZ_COLS.length).setNumberFormat('@').setValues(all.map(function (r) {
    return r.map(function (v) { return v === '' ? '' : String(v); });
  }));
  sh.setFrozenRows(1);
  meezWriteTab_(ss, MEEZ_OTHER_TAB, [MEEZ_OTHER_COLS].concat(meezOther_(accountIds)));
  // When the tab was last refreshed, read by the page ("Updated 4 min ago").
  var st = ss.getSheetByName('meez_status') || ss.insertSheet('meez_status');
  st.clearContents();
  st.getRange(1, 1, 2, 2).setValues([['updatedAt', 'rows'], [new Date().toISOString(), rows.length]]);
}

// Calls logged on these contacts in the last MEEZ_CALL_DAYS days, oldest first, as "yyyy-mm-dd|Result|Nooks" strings.
// Nooks logs TaskSubtype Call with CallDisposition; SalesLoft logged plain tasks with Subject "Call: <result> | <detail>".
function meezCalls_(contactIds) {
  var out = {};
  meezChunks_(contactIds).forEach(function (ids) {
    var recs = MEEZ_QUERY("SELECT WhoId, CreatedDate, CallDisposition, Subject, TaskSubtype FROM Task WHERE WhoId IN (" + ids +
      ") AND CreatedDate = LAST_N_DAYS:" + MEEZ_CALL_DAYS + " AND (TaskSubtype = 'Call' OR Subject LIKE 'Call:%') ORDER BY CreatedDate") || [];
    recs.forEach(function (t) {
      var nooks = t.TaskSubtype === 'Call', res;
      if (nooks) res = t.CallDisposition || 'No result logged';
      else { var m = String(t.Subject || '').match(/^Call:\s*([^|]*)/); res = m ? m[1].trim() : 'Call'; }
      var day = Utilities.formatDate(new Date(t.CreatedDate), 'America/New_York', 'yyyy-MM-dd');
      (out[t.WhoId] = out[t.WhoId] || []).push(day + '|' + String(res).replace(/[|;]/g, '/') + '|' + (nooks ? 'Nooks' : 'SalesLoft'));
    });
  });
  return out;
}

// Contacts on the same accounts with no Meez Call Status (not Active / Callback): numbers the rep may not know about.
function meezOther_(accountIds) {
  var rows = [];
  meezChunks_(accountIds).forEach(function (ids) {
    var recs = MEEZ_QUERY("SELECT Id, AccountId, Name, Title, Contact_Role__c, MobilePhone, Phone, Call_Status__c, Bad_Mobile__c, DoNotCall " +
      "FROM Contact WHERE AccountId IN (" + ids + ") AND (Call_Status__c = null OR Call_Status__c NOT IN ('Active','Callback')) " +
      "AND (MobilePhone != null OR Phone != null)") || [];
    recs.forEach(function (r) {
      rows.push([r.AccountId, r.Id, r.Name || '', r.Title || '', r.Contact_Role__c || '', r.MobilePhone || '', r.Phone || '',
        r.Call_Status__c || '', r.Bad_Mobile__c ? 1 : 0, r.DoNotCall ? 1 : 0].map(String));
    });
  });
  return rows;
}

function meezChunks_(ids) {
  var out = [];
  for (var i = 0; i < ids.length; i += MEEZ_CHUNK) out.push(ids.slice(i, i + MEEZ_CHUNK).map(function (x) { return "'" + x + "'"; }).join(','));
  return out;
}

function meezWriteTab_(ss, name, all) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clearContents();
  if (sh.getMaxRows() < all.length + 1) sh.insertRowsAfter(sh.getMaxRows(), all.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, all.length, all[0].length).setNumberFormat('@').setValues(all);
  sh.setFrozenRows(1);
}
