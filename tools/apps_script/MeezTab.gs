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
 * One row per contact Meez is working (Call Status Active or Callback). No Claude, no cost: Apps Script quota only.
 * The hub page works out due today / overdue / upcoming / missed callbacks from these columns.
 */

// <<< Point this at the script's existing SOQL function. It gets a SOQL string and must return an array of records.
var MEEZ_QUERY = function (soql) { return sfQueryAll(soql); };

var MEEZ_TAB = 'meez';
var MEEZ_COLS = ['rep_email', 'rep', 'account_id', 'account', 'market', 'gmv', 'contact_id', 'contact', 'title', 'role',
  'phone', 'channel', 'status', 'attempt', 'priority', 'next_date', 'seq_start', 'seq_count', 'last_call',
  'callable_now', 'dm_connect'];

function refreshMeezTab() {
  var soql = "SELECT Id, Name, Title, Contact_Role__c, MobilePhone, Phone, Call_Status__c, Call_Channel__c, " +
    "Call_Attempt__c, Call_Priority__c, Next_Call_Date__c, Sequence_Start_Date__c, Sequence_Count__c, " +
    "Last_Call_Date__c, Callable_Now_Live__c, DM_Connect__c, AccountId, Account.Name, Account.Seated_Market__c, " +
    "Account.Monthly_Revenue_Prediction__c, Account.Owner.Name, Account.Owner.Email " +
    "FROM Contact WHERE Call_Status__c IN ('Active','Callback')";
  var recs = MEEZ_QUERY(soql) || [];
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
      g(r, 'Last_Call_Date__c'), r.Callable_Now_Live__c ? 1 : 0, r.DM_Connect__c ? 1 : 0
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
  // When the tab was last refreshed, read by the page ("Updated 4 min ago").
  var st = ss.getSheetByName('meez_status') || ss.insertSheet('meez_status');
  st.clearContents();
  st.getRange(1, 1, 2, 2).setValues([['updatedAt', 'rows'], [new Date().toISOString(), rows.length]]);
}
