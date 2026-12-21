/**
 * Cold call bingo: the shared scoreboard behind bingo.html on the Cold Call Hub.
 *
 * Every rep's card is dealt from their sign-in email, so the page needs no server to know who has which card.
 * This script only keeps each rep's MARKS (25 on/off squares) so the team leaderboard can show them live.
 * Nothing here touches Salesforce or any sheet: marks live in this script's own properties.
 *
 * Who can use it: anyone signed in with a seatedapp.io Google account on the Cold Call Hub. The page sends a
 * short-lived Google token; the script asks Google whose it is, so nobody can mark a card that isn't theirs.
 *
 * Setup (once):
 *   1. script.google.com > New project. Name it "Cold call bingo". Paste this file in. It must be its OWN project:
 *      the Sales Tracker Data project already has a doPost (MeezRequests.gs) and a project can only have one.
 *   2. Run setupBingo() once and approve the permission prompt.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 *   4. Put the web app URL in bingo.html (BINGO_URL).
 * New game: change ROUND in bingo.html. Every card is re-dealt and the leaderboard starts empty.
 */
var BG_CLIENT = '352874229289-tglifiln7raionffiran3a63p6verre0.apps.googleusercontent.com';   // the Cold Call Hub's Google sign-in

function bgJson_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
/** Whose Google token is this? Returns a seatedapp.io email, or '' */
function bgWho_(token) {
  if (!token) return '';
  var r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  var j = JSON.parse(r.getContentText() || '{}'), email = String(j.email || '').toLowerCase();
  if ((j.aud !== BG_CLIENT && j.azp !== BG_CLIENT) || String(j.email_verified) !== 'true' || !/@seatedapp\.io$/.test(email)) return '';
  return email;
}

function doPost(e) {
  var b = {}; try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return bgJson_({ ok: false, error: 'Bad request.' }); }
  var email = bgWho_(b.token);
  if (!email) return bgJson_({ ok: false, error: 'Sign in with your seatedapp.io account.' });
  var round = String(b.round || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  if (!round) return bgJson_({ ok: false, error: 'No round on the request.' });
  var P = PropertiesService.getScriptProperties(), pre = 'bingo:' + round + ':';
  if (b.action === 'save') {
    var marks = String(b.marks || '');
    if (!/^[01]{25}$/.test(marks)) return bgJson_({ ok: false, error: 'Bad card.' });
    var name = String(b.name || '').replace(/[\r\n\t]+/g, ' ').slice(0, 60);
    P.setProperty(pre + email, JSON.stringify({ n: name, m: marks, t: Date.now() }));
  }
  var all = P.getProperties(), board = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(pre) !== 0) return;
    try { var v = JSON.parse(all[k]); board.push({ email: k.slice(pre.length), name: v.n || '', marks: v.m, at: v.t || 0 }); } catch (err) {}
  });
  return bgJson_({ ok: true, board: board });
}

/** Run once from the editor so Google asks for the permission the script needs. */
function setupBingo() { UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=x', { muteHttpExceptions: true }); return 'Ready to deploy.'; }
/** Optional tidy-up: removes every saved card from every round. */
function clearBingo() {
  var P = PropertiesService.getScriptProperties();
  Object.keys(P.getProperties()).forEach(function (k) { if (k.indexOf('bingo:') === 0) P.deleteProperty(k); });
}
