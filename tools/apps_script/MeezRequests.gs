/**
 * Meez requests: the inbox behind the "Ask Meez" buttons on My Meez (mymeez.html).
 *
 * A rep asks for a change: add a contact to a cadence, take a contact off, temp reject an account, disqualify it
 * ("Reject account" on My Meez offers both; the disqualify reason travels in temp_reject_reason), or pause / resume a
 * whole account or one number (12/29; a pause carries its resume date in `until`, at most MRQ_PAUSE_DAYS days out).
 * This script only SAVES the request as a row on the `meez_requests` tab. It never touches Salesforce.
 * Meez (seated-tech/meez, engine/hub_requests.py) reads the open rows on its morning run, checks each one the way it
 * checks an @Meez request in Slack (the account is in the rep's own book, the reason is one Meez allows, no open
 * opportunity...), makes the change through its normal upload files, and writes back Applied / Not applied.
 *
 * Who can ask: anyone signed in with a seatedapp.io Google account on the Cold Call Hub. The page sends a short-lived
 * Google token; the script asks Google whose it is, so the requester email can't be typed in by hand.
 *
 * Where it runs: this code is pasted at the bottom of MeezTab.gs in the "Sales Tracker Data — Salesforce refresh" Apps
 * Script project (there is no separate MeezRequests.gs file there). After a change, Deploy > Manage deployments > edit
 * "Meez requests inbox" > New version, so the web app URL stays the same. Version 2 (12/23) added disqualify.
 * Version 3 (12/29) adds pause / resume and the `until` column (the header is added to the tab by itself).
 *
 * Setup (once, by the sheet owner):
 *   1. Add this file to the Sales Tracker Data Apps Script project.
 *   2. Run setupMeezRequests() once: it makes the tab and a private MEEZ_REQUESTS_TOKEN (the same value goes to the
 *      Meez run as MEEZ_HUB_REQUESTS_TOKEN). It is what lets Meez read the open requests and write results back.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. (The Google token is what keeps
 *      requests to Seated people, and MEEZ_REQUESTS_TOKEN keeps the Meez side private; without either the URL does nothing.)
 *   4. Put the web app URL in mymeez.html (REQ_URL) and give it to the Meez run as MEEZ_HUB_REQUESTS_URL.
 */
var MRQ_TAB = 'meez_requests';
var MRQ_COLS = ['id', 'created_at', 'requester_email', 'action', 'account_id', 'contact_id', 'temp_reject_reason',
  'account', 'contact', 'status', 'detail', 'done_at', 'until'];
var MRQ_ACTIONS = ['add_contact', 'remove_contact', 'temp_reject', 'disqualify', 'pause_account', 'pause_contact', 'resume_account', 'resume_contact'];
var MRQ_ON_ACCOUNT = ['temp_reject', 'disqualify', 'pause_account', 'resume_account'];   // about the account, not one contact
var MRQ_PAUSE_DAYS = 14;   // the longest pause (rep_pause.max_days in Meez's config)
var MRQ_REASONS = ['Unable to connect to a human', 'GK Connect, Unable to Reach DM', 'DM Connect, Not Interested',
  'DM Connect, Timing Not Right', 'Language Barrier', 'Temp Closed', 'Fully Booked (Lilia, 4 Charles, etc.)', 'Churned Partner'];
// Does Not Qualify values a rep can ask for (the same list as requests.disqualify_reasons in Meez's config).
var MRQ_DQ_REASONS = ['Business Closed', 'Duplicate Restaurant', 'Fast Casual', 'Not a Restaurant', 'Out of Geographic Target', 'Cash Only',
  'Hotel Restaurant', 'Venue/Club', 'Campus/Resort/Private', 'DNC', 'Rewards Network Partner'];
var MRQ_CLIENT = '352874229289-tglifiln7raionffiran3a63p6verre0.apps.googleusercontent.com';   // the Cold Call Hub's Google sign-in
var MRQ_SHEET = '1PkISus4fKscG2CacgEUxbx49JMMgZ99SFVs7R6jf8kk';

function mrqJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function mrqSheet_() {
  var ss = SpreadsheetApp.openById(MRQ_SHEET), sh = ss.getSheetByName(MRQ_TAB);
  if (!sh) { sh = ss.insertSheet(MRQ_TAB, ss.getSheets().length); sh.getRange(1, 1, 1, MRQ_COLS.length).setValues([MRQ_COLS]); }
  // a column added later (until, 12/29): My Meez reads the tab by its header row, so the header has to be there
  if (sh.getMaxColumns() < MRQ_COLS.length) sh.insertColumnsAfter(sh.getMaxColumns(), MRQ_COLS.length - sh.getMaxColumns());
  if (String(sh.getRange(1, MRQ_COLS.length).getValue()) !== MRQ_COLS[MRQ_COLS.length - 1]) sh.getRange(1, 1, 1, MRQ_COLS.length).setValues([MRQ_COLS]);
  return sh;
}
function mrqRows_(sh) {
  var v = sh.getDataRange().getValues(), out = [];
  for (var i = 1; i < v.length; i++) { var o = { _row: i + 1 }; MRQ_COLS.forEach(function (c, k) { o[c] = v[i][k] == null ? '' : mrqStr_(v[i][k]); }); out.push(o); }
  return out;
}
function mrqMeez_(tok) { var t = PropertiesService.getScriptProperties().getProperty('MEEZ_REQUESTS_TOKEN'); return !!t && tok === t; }
/** Whose Google token is this? Returns a seatedapp.io email, or '' */
function mrqWho_(token) {
  if (!token) return '';
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  var j = JSON.parse(r.getContentText() || '{}'), email = String(j.email || '').toLowerCase();
  if ((j.aud !== MRQ_CLIENT && j.azp !== MRQ_CLIENT) || String(j.email_verified) !== 'true' || !/@seatedapp\.io$/.test(email)) return '';
  return email;
}
/** A cell as text. Sheets turns a typed date into a Date; until must stay YYYY-MM-DD. */
function mrqStr_(v) { return Object.prototype.toString.call(v) === '[object Date]' ? Utilities.formatDate(v, 'America/New_York', 'yyyy-MM-dd') : String(v); }
function mrqDay_(d) { return Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd'); }
function mrqId_(v) { v = String(v || ''); return /^[A-Za-z0-9]{15,18}$/.test(v) ? v : ''; }

/** Pure check of a request body (also run by a test). Returns { error } or { row } without id, time and requester. */
function mrqCheck_(b, today) {
  var action = String(b.action || '');
  if (MRQ_ACTIONS.indexOf(action) < 0) return { error: 'Unknown request.' };
  var aid = mrqId_(b.account_id), cid = mrqId_(b.contact_id), reason = String(b.temp_reject_reason || '');
  if (!aid) return { error: 'No account on the request.' };
  var onAccount = MRQ_ON_ACCOUNT.indexOf(action) >= 0, isPause = action === 'pause_account' || action === 'pause_contact';
  var withReason = action === 'temp_reject' || action === 'disqualify', until = '';
  if (isPause) {   // a resume date after today and at most MRQ_PAUSE_DAYS days out (New York days)
    until = String(b.until || '').slice(0, 10); today = today || mrqDay_(new Date());
    var t = today.split('-'), last = new Date(Date.UTC(+t[0], +t[1] - 1, +t[2] + MRQ_PAUSE_DAYS)).toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until <= today || until > last) return { error: 'Pick a resume date in the next ' + MRQ_PAUSE_DAYS + ' days.' };
  }
  if (!onAccount && !cid) return { error: 'No contact on the request.' };
  if (action === 'temp_reject' && MRQ_REASONS.indexOf(reason) < 0) return { error: 'Pick a temp reject reason from the list.' };
  if (action === 'disqualify' && MRQ_DQ_REASONS.indexOf(reason) < 0) return { error: 'Pick a disqualify reason from the list.' };
  var clip = function (s) { return String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/^[=+\-@]+/, '').slice(0, 120); };   // plain text in the sheet
  return { row: { action: action, account_id: aid, contact_id: onAccount ? '' : cid, temp_reject_reason: withReason ? reason : '',
    account: clip(b.account), contact: clip(b.contact), status: 'Requested', detail: '', done_at: '', until: until } };
}

function doPost(e) {
  var b = {}; try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return mrqJson_({ ok: false, error: 'Bad request.' }); }
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = mrqSheet_();
    // Meez writing results back: { meez_token, results: [{ id, status, detail }] }
    if (b.meez_token != null) {
      if (!mrqMeez_(b.meez_token)) return mrqJson_({ ok: false, error: 'Not allowed.' });
      var rows = mrqRows_(sh), byId = {}, n = 0, now = new Date().toISOString();
      rows.forEach(function (r) { byId[r.id] = r; });
      (b.results || []).forEach(function (x) {
        var r = byId[String(x.id)]; if (!r || r.status !== 'Requested') return;
        var st = ['Applied', 'Not applied', 'No change'].indexOf(x.status) >= 0 ? x.status : 'Not applied';
        sh.getRange(r._row, MRQ_COLS.indexOf('status') + 1, 1, 3).setValues([[st, String(x.detail || '').slice(0, 300), now]]); n++;
      });
      return mrqJson_({ ok: true, updated: n });
    }
    var who = mrqWho_(b.token);
    if (!who) return mrqJson_({ ok: false, error: 'Sign in with your Seated Google account and try again.' });
    var c = mrqCheck_(b); if (c.error) return mrqJson_({ ok: false, error: c.error });
    var all = mrqRows_(sh), same = function (act) { return all.filter(function (r) { return r.status === 'Requested' && r.action === act && r.account_id === c.row.account_id && r.contact_id === c.row.contact_id; })[0]; };
    // Resume while the pause is still waiting for Meez's run: the pause is cancelled, there is nothing to resume
    var undo = c.row.action.indexOf('resume_') === 0 ? same(c.row.action.replace('resume_', 'pause_')) : null;
    if (undo) {
      sh.getRange(undo._row, MRQ_COLS.indexOf('status') + 1, 1, 3).setValues([['Cancelled', 'Cancelled by ' + who + ' before Meez ran', new Date().toISOString()]]);
      undo.status = 'Cancelled'; delete undo._row; return mrqJson_({ ok: true, row: undo, cancelled: true });
    }
    var open = same(c.row.action);
    if (open) {
      if (c.row.until && open.until !== c.row.until) { sh.getRange(open._row, MRQ_COLS.indexOf('until') + 1).setValue("'" + c.row.until); open.until = c.row.until; }   // a new resume date on a pause not yet applied
      delete open._row; return mrqJson_({ ok: true, row: open, already: true });
    }
    var row = c.row; row.id = Utilities.getUuid().slice(0, 13); row.created_at = new Date().toISOString(); row.requester_email = who;
    sh.appendRow(MRQ_COLS.map(function (k) { return k === 'until' && row[k] ? "'" + row[k] : row[k]; }));   // ' keeps the date as text
    return mrqJson_({ ok: true, row: row });
  } finally { lock.releaseLock(); }
}

/** Meez reading the open requests: ?token=<MEEZ_REQUESTS_TOKEN> */
function doGet(e) {
  if (!mrqMeez_((e && e.parameter && e.parameter.token) || '')) return mrqJson_({ ok: false });
  var rows = mrqRows_(mrqSheet_()).filter(function (r) { return r.status === 'Requested'; });
  rows.forEach(function (r) { delete r._row; });
  return mrqJson_({ ok: true, requests: rows });
}

/** Run once: makes the meez_requests tab and, if there is none yet, a private token for the Meez run.
 *  The token is never logged. Read it in Project Settings > Script Properties (MEEZ_REQUESTS_TOKEN). */
function setupMeezRequests() {
  mrqSheet_();
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('MEEZ_REQUESTS_TOKEN')) p.setProperty('MEEZ_REQUESTS_TOKEN', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  console.log('meez_requests tab ready; MEEZ_REQUESTS_TOKEN is set.');
}
