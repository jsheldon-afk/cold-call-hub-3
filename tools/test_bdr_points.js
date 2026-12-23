// Runs the rules in apps_script/BdrPoints.gs against saved Salesforce pulls, outside Apps Script.
//   node tools/test_bdr_points.js <dir with opps.json, children.json, history.json> [nowIso]
// Each file is the JSON a Salesforce query returns ({records: [...]}) or a bare array of records.
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = process.argv[2], now = process.argv[3] || new Date().toISOString();
const ctx = vm.createContext({Intl, Date, Math, Number, String, Object, console});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'apps_script', 'BdrPoints.gs'), 'utf8'), ctx);
const load = (f) => { const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); return Array.isArray(j) ? j : j.records; };
const data = {opps: load('opps.json'), children: load('children.json'), history: load('history.json')};
const months = process.argv.slice(4).length ? process.argv.slice(4) : ['2026-12', '2026-11'];
ctx.data = data; ctx.months = months; ctx.now = now;
ctx.rs = fs.existsSync(path.join(dir, 'rs.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'rs.json'), 'utf8')) : [];
const out = vm.runInContext(`(function () {
  data.locks = bdrLocks_(BDR_POINTS, months, now); data.cfg = BDR_POINTS; data.rs = rs;
  var res = {locks: data.locks.map(function (l) { return l.month + ' locked ' + new Date(l.at).toISOString(); }), rows: [], detail: []};
  months.forEach(function (mk) { BDR_POINTS.reps.forEach(function (rep) { var r = bdrPointsCompute_(data, rep, mk); res.rows.push(r.summary); res.detail = res.detail.concat(r.detail); }); });
  return res;
})()`, ctx);
console.log(out.locks.join('\n'));
console.table(out.rows);
if (process.env.DETAIL) console.table(out.detail.filter((d) => d.kind.startsWith('skip') || d.bonus || /Group|group/.test(d.tier) || d.note).map((d) => ({m: d._month, who: d.creator.split(' ')[0], kind: d.kind, date: d.day, account: d.account.slice(0, 34), tier: d.tier.slice(0, 40), pts: d.points, note: d.note.slice(0, 70)})));
fs.writeFileSync(path.join(dir, 'out.json'), JSON.stringify(out));
