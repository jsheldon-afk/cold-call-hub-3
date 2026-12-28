// The Sales Tracker's math: same as the Claude tracker's calc.js. In the hub, rows come from the
// "Sales Tracker Data" Sheet (already flattened by the Apps Script).

// The month being viewed, its selling days and how far through it we are.
dash.calc('period', {
  title: 'Month and selling days',
  inputs: ['months'],
  fn: (months) => {
    const p = dash.params();
    const y = Number(p.y), m = Number(p.m);
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const DAY = 864e5;
    const start = Date.UTC(y, m - 1, 1), end = Date.UTC(y, m, 0);
    const weekdays = (a, b) => { let n = 0; for (let t = a; t <= b; t += DAY) { const w = new Date(t).getUTCDay(); if (w && w < 6) n++; } return n; };
    const set = (months || []).find((r) => String(r.month) === key) || {};
    // sellingDays sets the goals (ramp x selling days) and pacing runs over the same number, so the two stay in step.
    // The months tab can list holidays (YYYY-MM-DD, comma separated): those weekdays don't count as days gone.
    // When the office is open more days than sellingDays (a floating day off), the month's last open day counts as over.
    const sellingDays = Number(set.sellingDays) || weekdays(start, end);
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const holidays = [...new Set(String(set.holidays == null ? '' : set.holidays).match(/\d{4}-\d{2}-\d{2}/g) || [])]
      .filter((k) => { const t = Date.parse(k + 'T00:00:00Z'); const w = new Date(t).getUTCDay(); return t >= start && t <= end && w && w < 6; }).sort();
    const off = new Set(holidays);
    const open = (a, b) => { let n = 0; for (let t = a; t <= b; t += DAY) { const w = new Date(t).getUTCDay(); if (w && w < 6 && !off.has(iso(t))) n++; } return n; };
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const elapsed = today > end ? sellingDays : Math.min(open(start, today - DAY), sellingDays);
    const daysLeft = Math.max(sellingDays - elapsed, 0);
    return [{
      month: key,
      label: new Date(start).toLocaleDateString('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'}),
      start: iso(start), end: iso(end), today: iso(today),
      sellingDays, confirmed: set.confirmed === true || String(set.confirmed).toUpperCase() === 'TRUE',
      companyGoal: Number(set.companyGoal) || null,
      holidays,
      daysLeft, pctThrough: (sellingDays - daysLeft) / sellingDays,
    }];
  },
});

// 2026 take rate table: take rate -> points, straight line between steps. Nothing below 12%; 30% and up = 12.75.
const RATE_TABLE = [[.12, 1], [.13, 1.5], [.14, 2], [.15, 2.5], [.16, 3], [.17, 4], [.18, 6], [.19, 7], [.20, 8], [.21, 9], [.22, 10], [.23, 11], [.24, 11.25], [.25, 11.5], [.26, 11.75], [.27, 12], [.28, 12.25], [.29, 12.5], [.30, 12.75]];

dash.calc('rate_table', {
  title: 'Take rate points table',
  inputs: ['period'],
  fn: (period) => RATE_TABLE.map(([r, p]) => ({takeRate: r, points: p, perSaleVsGoal: p - 6})),
});

// Points for each deal, exactly as the old sheet's Raw tab worked them out.
dash.calc('deal_points', {
  title: 'Points per deal',
  inputs: ['sales', 'roster', 'period'],
  fn: (sales, roster, period) => {
    const month = period && period[0] ? period[0].month : '';
    const ramps = {};
    (roster || []).filter((r) => String(r.month) === month).forEach((r) => { ramps[r.name] = Number(r.ramp); });
    const lc = (s) => (s == null ? '' : String(s)).trim().toLowerCase();
    const table = RATE_TABLE;
    const ratePoints = (r) => {
      if (r == null || r < .12 - 1e-9) return 0;
      if (r >= .30) return 12.75;
      let i = 0; while (i < table.length - 1 && table[i + 1][0] <= r + 1e-9) i++;
      const [x0, y0] = table[i], [x1, y1] = table[i + 1];
      return y0 + (r - x0) * (y1 - y0) / (x1 - x0);
    };
    const extras = {'michelin guide': 5, 'low avail (fri sat peak not avail)': 2, 'google reviews 1000+': 4, 'google reviews 2,500+': 5, 'google reviews 5,000+': 7, 'part of nd hosp group': 2, 'michelin 1': 10, 'michelin 2': 10, 'michelin 3': 10};
    const groupCount = {};
    (sales || []).forEach((s) => { if (s.Parent_Account__c) groupCount[s.Parent_Account__c] = (groupCount[s.Parent_Account__c] || 0) + 1; });
    return (sales || []).map((s) => {
      const rep = s['Owner.Name'];
      const ramp = rep in ramps ? ramps[rep] : 1;
      const rate = s.Avg_Min_Rate_Sold__c == null ? null : Number(s.Avg_Min_Rate_Sold__c) / 100;
      const fastCasual = lc(s.Restaurant_Type_Account_Mimic__c) === 'fast casual';
      const inGeo = lc(s['Account.In_Geo_Account__c']) === 'yes';
      const bigGroup = ['mid-market group (11-30)', 'enterprise group (31+)'].includes(lc(s['Account.Parent_Account_Type__c']));
      const rp = ratePoints(rate);
      const xp = fastCasual ? 0 : (extras[lc(s.Extra_Points__c)] || 0) * ramp;
      const base = rp + xp;
      const fcCut = bigGroup ? 0 : (fastCasual && inGeo ? base * .5 : 0);
      const geoCut = !fastCasual && !inGeo ? base * .5 : 0;
      const bothCut = fastCasual && !inGeo ? base * (bigGroup ? .5 : .75) : 0;
      const share = s.Parent_Account__c ? 1 / groupCount[s.Parent_Account__c] : 1;
      const c = lc(s.Sales_Concessions__c);
      const promo = share < 1 ? 0 : (c === 'dine-in: 1 month 25% off' ? .5 : c === 'dine-in: 1 month 50% off' ? 1 : 0);
      const cityBonus = fastCasual ? 0 : (['new york city', 'boston'].includes(lc(s['Account.Seated_Market__c'])) ? 1 : 0);
      return {
        id: s.Id, rep, restaurant: s['Account.Name'], closeDate: s.CloseDate, createdDate: s.CreatedDate,
        takeRate: rate, ratePoints: rp, extraPoints: xp, cityBonus,
        fcCut, geoCut, bothCut, promo,
        extraShown: xp + cityBonus, fcLoss: -fcCut, geoLoss: -geoCut, bothLoss: -bothCut, cuts: -(fcCut + geoCut + bothCut),
        dealPoints: rp + xp + cityBonus - fcCut - geoCut - bothCut,
      };
    });
  },
});

// One row per account executive: the old Tracker tab.
dash.calc('reps', {
  title: 'Account executive scorecard',
  inputs: ['deal_points', 'roster', 'period', 'last_rates', 'ss', 'adjustments'],
  fn: (deals, roster, period, lastRates, ss, adjustments) => {
    const P = period && period[0];
    if (!P) return [];
    const DAY = 864e5;
    const D = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const weekdays = (a, b) => { let n = 0; for (let t = a; t <= b; t += DAY) { const w = new Date(t).getUTCDay(); if (w && w < 6) n++; } return n; };
    const start = D(P.start), end = D(P.end), today = D(P.today);
    // Weekly checkpoints: each Monday-Friday week of the month, judged on where the rep finished it
    // (Friday, or the month's last day). A week with 2 or fewer selling days in the month doesn't count.
    const weekList = [];
    for (let t = start; t <= end; t += DAY) {
      const w = new Date(t).getUTCDay();
      if (!w || w === 6) continue;
      const last = weekList[weekList.length - 1];
      if (last && t - last.end <= 3 * DAY && w !== 1) { last.end = t; last.days++; } else weekList.push({from: t, end: t, days: 1});
    }
    // At most 4 weeks count: the first 4 with 3+ selling days.
    const counted = weekList.filter((wk) => wk.days >= 3).slice(0, 4);
    const checks = counted.map((wk) => wk.end);
    const sd = P.sellingDays, thru = P.pctThrough;
    const last = {}; (lastRates || []).forEach((r) => { last[r.rep] = r.avgRate == null ? null : Number(r.avgRate) / 100; });
    const self = {}; (ss || []).forEach((r) => { if (r.creator === r.owner) self[r.owner] = (self[r.owner] || 0) + Number(r.n); });
    const adj = {}; (adjustments || []).filter((a) => String(a.month) === P.month).forEach((a) => {
      const o = adj[a.rep] || (adj[a.rep] = {sales: 0, points: 0});
      o.sales += Number(a.sales) || 0; o.points += Number(a.points) || 0;
    });
    const ordered = (deals || []).slice().sort((a, b) => (a.closeDate + a.createdDate).localeCompare(b.closeDate + b.createdDate));
    const rows = (roster || []).filter((r) => String(r.month) === P.month && r.role === 'AE').map((r) => {
      const mine = ordered.filter((d) => d.rep === r.name);
      const ramp = Number(r.ramp), goal = Number(r.goal) || 0;
      const a = adj[r.name] || {sales: 0, points: 0};
      const sold = mine.length + a.sales;
      const pctGoal = goal ? sold / goal : 0;
      const ratePoints = mine.reduce((s, d) => s + d.ratePoints, 0);
      const ratePointsGoal = goal * 6;
      const extraPoints = mine.reduce((s, d) => s + d.extraPoints + d.cityBonus, 0);
      const restGoalAvail = ramp >= 1 ? 5 : 0;
      const restGoalPoints = ramp >= 1 && pctGoal >= 1 ? restGoalAvail : 0;
      const rates = mine.map((d) => d.takeRate).filter((v) => v != null);
      const takeRate = rates.length ? rates.reduce((s, v) => s + v, 0) / rates.length : null;
      const takeRateLast = r.name in last ? last[r.name] : null;
      const kicker = takeRate != null && takeRateLast != null && (takeRate >= .18 - 1e-12 || takeRate - takeRateLast >= .01 - 1e-12) ? 4 * ramp : 0;
      const fcCut = mine.reduce((s, d) => s + d.fcCut, 0);
      const geoCut = mine.reduce((s, d) => s + d.geoCut, 0);
      const bothCut = mine.reduce((s, d) => s + d.bothCut, 0);
      const promos = mine.map((d) => d.promo).filter((v) => v);
      const promoCut = promos.slice(2).reduce((s, v) => s + v, 0); // first two concessions are free
      const weeks = checks.map((ck) => {
        if (ramp < 1 || !(today > ck)) return {pace: null, points: null};
        const got = mine.filter((d) => D(d.closeDate) <= ck).reduce((s, d) => s + d.ratePoints + d.extraPoints, 0);
        const pace = ratePointsGoal ? (got / ratePointsGoal) / (weekdays(start, ck) / sd) : 0;
        return {pace, points: pace >= 1.2 ? 3 : pace >= 1 ? 2 : pace >= .9 ? 1 : 0};
      });
      const pacePoints = weeks.reduce((s, w) => s + (w.points || 0), 0);
      const points = ratePoints + extraPoints + restGoalPoints + kicker + pacePoints - fcCut - geoCut - bothCut - promoCut + a.points;
      const pointsGoal = ratePointsGoal + restGoalAvail;
      const pctPoints = pointsGoal ? points / pointsGoal : 0;
      let accel = 0;
      if (ramp >= 1 && pctGoal >= 1) accel = pctPoints >= 1.5 ? .2 : pctPoints >= 1.2 ? .15 : pctPoints >= 1.15 ? .1 : pctPoints >= 1.1 ? .05 : 0;
      const pointsLeft = Math.max(pointsGoal - points, 0), soldLeft = Math.max(goal - sold, 0);
      return {
        name: r.name, manager: r.manager || '', ramp, goal, sold, selfSourced: self[r.name] || 0,
        pctGoal, pacing: thru ? pctGoal / thru : 0, onPaceCount: goal * thru,
        soldLeft, perDay: P.daysLeft ? soldLeft / P.daysLeft : null,
        points, pointsGoal, pctPoints, pointsPacing: thru ? pctPoints / thru : 0, pointsLeft,
        accelerator: accel, acceleratedPct: accel ? accel + pctPoints : null,
        ratePoints, ratePointsGoal, extraPoints, restGoalPoints, restGoalAvail, kicker, pacePoints,
        fcCut: -fcCut, geoCut: -geoCut, bothCut: -bothCut, promoCut: -promoCut, adjSales: a.sales, adjPoints: a.points,
        saleBonus: extraPoints, saleDetractors: -(fcCut + geoCut + bothCut + promoCut),
        saleNet: extraPoints - fcCut - geoCut - bothCut - promoCut,
        goaledPoints: ratePoints + restGoalPoints,
        pctGoaled: pointsGoal ? (ratePoints + restGoalPoints) / pointsGoal : 0,
        monthBonus: kicker + pacePoints,
        pctRatePoints: ratePointsGoal ? ratePoints / ratePointsGoal : 0,
        ratePerSale: mine.length ? ratePoints / mine.length : null,
        gapPct: pointsGoal ? pctPoints - pctGoal : null,
        gapAbs: pointsGoal ? Math.abs(pctPoints - pctGoal) : null,
        gapRate: pointsGoal ? (ratePoints - 6 * sold) / pointsGoal : null,
        gapSale: pointsGoal ? (extraPoints - fcCut - geoCut - bothCut - promoCut) / pointsGoal : null,
        gapGoal5: pointsGoal ? (restGoalPoints - restGoalAvail * pctGoal) / pointsGoal : null,
        gapMonth: pointsGoal ? (kicker + pacePoints) / pointsGoal : null,
        gapAdj: pointsGoal ? a.points / pointsGoal : null,
        promosUsed: promos.length, takeRate, takeRateLast,
        weeksCounted: counted.length, pacePointsMax: ramp >= 1 ? 3 * counted.length : 0,
        ...Object.fromEntries([0, 1, 2, 3, 4].flatMap((i) => [
          ['wk' + (i + 1), weeks[i] ? weeks[i].pace : null], ['wk' + (i + 1) + 'pts', weeks[i] ? weeks[i].points : null],
          ['wk' + (i + 1) + 'from', counted[i] ? iso(counted[i].from) : null], ['wk' + (i + 1) + 'date', counted[i] ? iso(counted[i].end) : null],
        ])),
      };
    });
    rows.slice().sort((x, y) => y.pctPoints - x.pctPoints || y.points - x.points).forEach((r, i) => { r.rank = i + 1; });
    rows.sort((x, y) => y.ramp - x.ramp || y.pctPoints - x.pctPoints || y.points - x.points);
    return rows;
  },
});

dash.calc('teams', {
  title: 'Totals by manager and for the company',
  inputs: ['reps', 'period', 'sales'],
  fn: (reps, period, sales) => {
    const P = period && period[0];
    const thru = P ? P.pctThrough : 0;
    const groups = {};
    (reps || []).forEach((r) => {
      for (const k of [r.manager || 'No manager', 'All AEs']) {
        const g = groups[k] || (groups[k] = {manager: k, people: 0, sold: 0, goal: 0, points: 0, pointsGoal: 0});
        g.people++; g.sold += r.sold; g.goal += r.goal; g.points += r.points; g.pointsGoal += r.pointsGoal;
      }
    });
    const all = groups['All AEs'] || {manager: 'All AEs', people: 0, sold: 0, goal: 0, points: 0, pointsGoal: 0};
    const rows = Object.values(groups).filter((g) => g.manager !== 'All AEs').sort((a, b) => a.manager.localeCompare(b.manager));
    rows.push(all);
    const aes = new Set((reps || []).map((r) => r.name));
    const others = (sales || []).filter((s) => !aes.has(s['Owner.Name']));
    rows.push({manager: 'Everyone else', people: new Set(others.map((s) => s['Owner.Name'])).size, sold: others.length, goal: null, points: null, pointsGoal: null});
    rows.push({manager: 'Company', people: null, sold: all.sold + others.length, goal: P && P.companyGoal ? P.companyGoal : all.goal, points: null, pointsGoal: null});
    const daysLeft = P ? P.daysLeft : 0;
    return rows.map((g) => {
      const toGo = g.goal ? Math.max(g.goal - g.sold, 0) : null;
      return {
        ...g, pctGoal: g.goal ? g.sold / g.goal : null, pacing: g.goal && thru ? g.sold / g.goal / thru : null,
        pctPoints: g.pointsGoal ? g.points / g.pointsGoal : null,
        toGo, perDay: toGo != null && daysLeft ? toGo / daysLeft : null,
      };
    });
  },
});

// Every closed-won restaurant, added up day by day, beside the straight line to the company goal.
dash.calc('daily', {
  title: 'Company sales by day',
  inputs: ['sales', 'period', 'teams'],
  fn: (sales, period, teams) => {
    const P = period && period[0];
    if (!P) return [];
    const DAY = 864e5;
    const D = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const company = (teams || []).find((t) => t.manager === 'Company');
    const goal = company && company.goal ? company.goal : 0;
    const perDay = {};
    (sales || []).forEach((s) => { if (s.CloseDate) { const k = String(s.CloseDate).slice(0, 10); perDay[k] = (perDay[k] || 0) + 1; } });
    const start = D(P.start), end = D(P.end), today = D(P.today);
    const rows = [];
    const off = new Set(P.holidays || []);
    let total = 0, gone = 0;
    for (let t = start; t <= end; t += DAY) {
      const k = iso(t), w = new Date(t).getUTCDay();
      if (w && w < 6 && !off.has(k)) gone++;
      total += perDay[k] || 0;
      rows.push({date: k, sold: perDay[k] || 0, total: t <= today ? total : null, onPace: goal * Math.min(gone / P.sellingDays, 1)});
    }
    return rows;
  },
});

// The same day-by-day line for each AE and for each manager's team.
dash.calc('people_daily', {
  title: 'Sales by day, per rep and per team',
  inputs: ['deal_points', 'reps', 'period'],
  fn: (dealPoints, reps, period) => {
    const P = period && period[0];
    if (!P) return [];
    const DAY = 864e5;
    const D = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const groups = [];
    (reps || []).forEach((r) => groups.push({who: r.name, kind: 'rep', members: [r.name], goal: r.goal}));
    const byMgr = {};
    (reps || []).forEach((r) => { if (r.manager) (byMgr[r.manager] = byMgr[r.manager] || []).push(r); });
    Object.entries(byMgr).forEach(([m, list]) => groups.push({who: 'team:' + m, kind: 'team', members: list.map((r) => r.name), goal: list.reduce((s, r) => s + r.goal, 0)}));
    const start = D(P.start), end = D(P.end), today = D(P.today);
    const out = [];
    groups.forEach((g) => {
      const set = new Set(g.members), perDay = {};
      (dealPoints || []).forEach((d) => { if (set.has(d.rep) && d.closeDate) { const k = String(d.closeDate).slice(0, 10); perDay[k] = (perDay[k] || 0) + 1; } });
      const off = new Set(P.holidays || []);
      let total = 0, gone = 0;
      for (let t = start; t <= end; t += DAY) {
        const k = iso(t), w = new Date(t).getUTCDay();
        if (w && w < 6 && !off.has(k)) gone++;
        total += perDay[k] || 0;
        out.push({who: g.who, kind: g.kind, date: k, sold: perDay[k] || 0, total: t <= today ? total : null, onPace: g.goal * Math.min(gone / P.sellingDays, 1), goal: g.goal});
      }
    });
    return out;
  },
});

// BDRs: 1 point a demo set, 2 a demo held, 3 a location closed won.
// AE BDRs (roster role 'AE BDR') are on the table too, on the flat count, against the goal on their roster row.
// Digital BDRs with a row in bdr_points (written by tools/apps_script/BdrPoints.gs) use that row instead: it counts
// a group once, credits location closes under groups they opened, adds the hold and close multipliers and applies
// the month lock. Everyone else keeps the flat count from bdr_set / bdr_held / bdr_won, until their account list is in.
dash.calc('bdrs', {
  title: 'BDR scorecard',
  inputs: ['bdr_set', 'bdr_held', 'bdr_won', 'roster', 'period', 'adjustments', 'bdr_points', 'bdr_points_detail'],
  fn: (set, held, won, roster, period, adjustments, bdrPoints, bdrDetail) => {
    const P = period && period[0];
    if (!P) return [];
    const count = (rows) => { const o = {}; (rows || []).forEach((r) => { o[r.creator] = (o[r.creator] || 0) + Number(r.n); }); return o; };
    const sets = count(set), helds = count(held);
    const adj = {}; (adjustments || []).filter((a) => String(a.month) === P.month).forEach((a) => { adj[a.rep] = (adj[a.rep] || 0) + (Number(a.points) || 0); });
    return (roster || []).filter((r) => String(r.month) === P.month && (r.role === 'BDR' || r.role === 'AE BDR')).map((r) => {
      const mine = (won || []).filter((w) => w['Opportunity_Creator__r.Name'] === r.name);
      let locations = 0, g24 = 0, g59 = 0, g10 = 0;
      mine.forEach((w) => {
        const isGroup = w['RecordType.Name'] === 'Group Sale';
        const n = isGroup ? Number(w.Locations__c) || 0 : 1;
        locations += n;
        if (isGroup && n >= 2 && n <= 4) g24++; else if (isGroup && n >= 5 && n <= 9) g59++; else if (isGroup && n >= 10) g10++;
      });
      let demosSet = sets[r.name] || 0, demosHeld = helds[r.name] || 0, multiplier = null, note = '';
      const bp = (bdrPoints || []).find((p) => p.creator === r.name);
      if (bp) {
        demosSet = Number(bp.sets) || 0; demosHeld = Number(bp.held) || 0; locations = Number(bp.locations) || 0;
        multiplier = (Number(bp.hold_bonus) || 0) + (Number(bp.close_bonus) || 0);
        g24 = Number(bp.groups24) || 0; g59 = Number(bp.groups59) || 0; g10 = Number(bp.groups10) || 0;
        note = bp.note || '';
      }
      // The accounts behind the number (bdr_points_detail). For a rep on the flat count, the list is the count once
      // it has arrived, so the row and the list under it can't disagree.
      const detail = (bdrDetail || []).filter((d) => d.creator === r.name).map((d) => ({kind: String(d.kind), day: d.day || '', account: d.account || '',
        group: d.group || '', tier: d.tier || '', points: Number(d.points) || 0, bonus: Number(d.bonus) || 0, note: d.note || '', oppId: d.oppId || ''}));
      if (!bp && detail.length) {
        const of = (k) => detail.filter((d) => d.kind === k);
        demosSet = of('set').length; demosHeld = of('held').length; locations = of('won').reduce((t, d) => t + d.points / 3, 0);
      }
      const points = demosSet + 2 * demosHeld + 3 * locations + (multiplier || 0) + (adj[r.name] || 0);
      const goal = Number(r.goal) || 0;
      const pct = goal ? points / goal : 0;
      // A roster row can pace over its own window: paceStart (YYYY-MM-DD) and paceDays (selling days in the window).
      // Points still count for the whole month; only "where you should be by now" changes.
      let through = P.pctThrough;
      const paceDays = Number(r.paceDays) || 0;
      let startMs = NaN;
      if (typeof r.paceStart === 'number') startMs = Date.UTC(1899, 11, 30) + Math.round(r.paceStart) * 864e5; // a Sheets date
      else if (r.paceStart) startMs = Date.parse(String(r.paceStart).slice(0, 10) + 'T00:00:00Z');
      if (paceDays > 0 && isFinite(startMs)) {
        const last = Date.parse(P.today + 'T00:00:00Z') - 864e5; // through yesterday, like the month's own pacing
        let gone = 0;
        for (let t = startMs; t <= last; t += 864e5) { const w = new Date(t).getUTCDay(); if (w && w < 6 && !(P.holidays || []).includes(new Date(t).toISOString().slice(0, 10))) gone++; }
        through = Math.min(gone, paceDays) / paceDays;
      }
      return {name: r.name, role: r.role, manager: r.manager || '', demosSet, demosHeld, locations, multiplier, points, goal, pctGoal: pct,
        pctThrough: through, pacing: through ? pct / through : 0, groups24: g24, groups59: g59, groups10: g10, adjPoints: adj[r.name] || 0, note, detail};
    }).sort((a, b) => b.pctGoal - a.pctGoal);
  },
});

dash.calc('rs', {
  title: 'Restaurant Success sales',
  inputs: ['sales', 'roster', 'period'],
  fn: (sales, roster, period) => {
    const month = period && period[0] ? period[0].month : '';
    return (roster || []).filter((r) => String(r.month) === month && r.role === 'RS').map((r) => ({
      name: r.name, sold: (sales || []).filter((s) => s['Owner.Name'] === r.name).length,
    })).sort((a, b) => b.sold - a.sold || a.name.localeCompare(b.name));
  },
});

// Pay On / No Pay counts and the OB status behind them, for the company, each rep and each manager's team.
dash.calc('pay_summary', {
  title: 'Pay-on summary',
  inputs: ['my_deals', 'reps'],
  fn: (deals, reps) => {
    const mgr = {}; (reps || []).forEach((r) => { if (r.manager) mgr[r.name] = r.manager; });
    const ORDER = {'Pay On': 0, 'No Pay': 1, 'Not set': 2, 'No case yet': 3};
    const counts = {}, totals = {};
    const add = (scope, d) => {
      const pay = d.payOn || 'No case yet';
      const why = d.onboardingStatus || 'No onboarding case yet';
      totals[scope] = (totals[scope] || 0) + 1;
      for (const [level, status] of [['pay', 'All'], ['reason', why]]) {
        const k = `${scope}|${pay}|${status}`;
        const o = counts[k] || (counts[k] = {key: k, scope, level, payOn: pay, status, count: 0});
        o.count++;
      }
    };
    (deals || []).forEach((d) => {
      add('Company', d);
      if (d.rep) add(d.rep, d);
      if (mgr[d.rep]) add('team:' + mgr[d.rep], d);
    });
    return Object.values(counts).map((o) => ({...o, total: totals[o.scope], share: o.count / totals[o.scope]}))
      .sort((a, b) => a.scope.localeCompare(b.scope) || (ORDER[a.payOn] ?? 9) - (ORDER[b.payOn] ?? 9) || b.count - a.count || a.status.localeCompare(b.status));
  },
});

// SPIFFs from the account's monthly predicted GMV and the deal's average minimum take rate.
//  7K & 10K Club: $150 at $7,000-$9,999 predicted GMV, $350 at $10,000+.
//  Take rate: $50 at 20-22.99%, $100 at 23%+, only when predicted GMV is $3,500+.
//  High GMV Protection rate: $5,000-$5,999 = 77%, $6,000-$6,999 = 92% (of the $6,500 average restaurant); $7,000+ gets the club SPIFF instead.
function spiffFor(gmv, rate) {
  const g = gmv == null ? 0 : gmv;
  const club = g >= 10000 ? 350 : g >= 7000 ? 150 : 0;
  const r = rate == null ? 0 : rate;
  const rateSp = g >= 3500 ? (r >= .23 - 1e-9 ? 100 : r >= .20 - 1e-9 ? 50 : 0) : 0;
  const protection = g >= 6000 && g < 7000 ? .92 : g >= 5000 && g < 6000 ? .77 : null;
  return {club, rate: rateSp, protection};
}

// Closed Won Sales Streak Challenge: one Closed Won on each business day in a row.
// A streak is reached at 3 days. Milestones: 3 = $40, 5 = $100, 10 = $250, 15 = $450, 20 = $700, 30 = $1,000;
// between milestones each extra day adds $30 (so 4 days = $70, 6 = $130, 31 = $1,030).
const STREAK_MILESTONES = [[3, 40], [5, 100], [10, 250], [15, 450], [20, 700], [30, 1000]];
const STREAK_PER_DAY = 30;
function streakPayFor(days) {
  const m = STREAK_MILESTONES.filter(([d]) => days >= d).pop();
  return m ? m[1] + STREAK_PER_DAY * (days - m[0]) : 0;
}

// Per AE: SPIFFs (earned once Pay On, pending before), sales streaks and lulls in selling days (Mon-Fri), streak pay.
// Every streak of 3+ days in the month pays; a weekend sale counts for the Monday after.
dash.calc('rep_pay', {
  title: 'SPIFFs, streaks and lulls per AE',
  inputs: ['my_deals', 'reps', 'period'],
  fn: (deals, reps, period) => {
    const P = period && period[0];
    if (!P) return [];
    const DAY = 864e5;
    const D = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    const start = D(P.start), end = D(P.end), today = D(P.today);
    const days = [];
    // Holidays aren't selling days: they don't break a streak, and a sale on one counts for the next selling day.
    const off = new Set(P.holidays || []);
    for (let t = start; t <= Math.min(end, today); t += DAY) { const w = new Date(t).getUTCDay(); if (w && w < 6 && !off.has(iso(t))) days.push(t); }
    const onDay = (s) => { let t = D(s); while ([0, 6].includes(new Date(t).getUTCDay()) || off.has(iso(t))) t += DAY; return t; };
    return (reps || []).map((r) => {
      const mine = (deals || []).filter((d) => d.rep === r.name);
      const sold = new Set(mine.filter((d) => d.closeDate).map((d) => onDay(d.closeDate)));
      // Today only counts once there's a sale, so a streak isn't broken before the day is over.
      const done = days.filter((t) => t < today || sold.has(t));
      const runs = [];
      let best = 0, run = 0, lull = 0, longestLull = 0;
      done.forEach((t) => {
        if (sold.has(t)) { run++; best = Math.max(best, run); lull = 0; } else { if (run) runs.push(run); run = 0; lull++; longestLull = Math.max(longestLull, lull); }
      });
      if (run) runs.push(run);
      const next = STREAK_MILESTONES.find(([n]) => run < n);
      const lastSale = mine.map((d) => d.closeDate).filter(Boolean).sort().pop() || null;
      const sum = (k) => mine.reduce((s, d) => s + (d[k] || 0), 0);
      return {
        name: r.name, manager: r.manager || '',
        spiffEarned: sum('spiffEarned'), spiffPending: sum('spiffPending'), spiffTotal: sum('spiff'),
        clubDeals: mine.filter((d) => d.clubSpiff).length, rateDeals: mine.filter((d) => d.rateSpiff).length,
        currentStreak: run, bestStreak: best, daysSinceSale: lull, longestLull, lastSale,
        streakPay: runs.reduce((s, n) => s + streakPayFor(n), 0), streaksPaid: runs.filter((n) => n >= 3).length,
        currentStreakPay: streakPayFor(run), nextDayAdds: streakPayFor(run + 1) - streakPayFor(run),
        nextStreakDays: next ? next[0] : null, nextStreakPay: next ? next[1] : null,
        sellingDaysSoFar: done.length, lastDay: done.length ? iso(done[done.length - 1]) : null,
      };
    });
  },
});

// Every deal: what Salesforce says about it, its onboarding case, pay-on status, points and SPIFFs.
dash.calc('my_deals', {
  title: 'Deal details',
  inputs: ['deal_points', 'sales', 'ob_cases', 'deal_extras'],
  fn: (dealPoints, sales, obCases, dealExtras) => {
    const byId = {}; (sales || []).forEach((s) => { byId[s.Id] = s; });
    const PAY = {
      'ready to go live': 'Pay On', 'rs complete/mids pending': 'Pay On', 'waiting for group': 'Pay On', 'ready for welcome call': 'Pay On',
      'sales issue': 'No Pay', 'chasing for mids': 'No Pay', 'chasing for micros': 'No Pay', 'chasing for micros and mids': 'No Pay',
      'live partner': 'Pay On', 'paused partner': 'No Pay', 'churned': 'No Pay', 'sales approved, delayed go live': 'Pay On',
      'failed ob': 'No Pay', 'live': 'Pay On', 'waiting for tos acceptance': 'No Pay',
      "profile needs to be qa'd": 'No Pay',
    };
    const key = (s) => String(s || '').trim().toLowerCase().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ');
    const obStatus = (c) => {
      const acct = key(c['Account.Account_Status__c']);
      if (acct === 'live') return 'Live Partner';
      if (acct === 'paused') return 'Paused Partner';
      if (acct === 'churned') return 'Churned';
      if (key(c.Status) === 'failed ob') return 'Failed OB';
      return c.Reason_Not_Live__c || c.Status || null;
    };
    const caseOf = {}; (obCases || []).forEach((c) => { if (c.Associated_Opportunity__c && !(c.Associated_Opportunity__c in caseOf)) caseOf[c.Associated_Opportunity__c] = obStatus(c); });
    const mine = {}; (dealExtras || []).forEach((e) => { mine[e.id] = e; });
    return (dealPoints || []).map((d) => {
      const s = byId[d.id] || {}, e = mine[d.id] || {};
      const mrp = s['Account.Monthly_Revenue_Prediction__c'];
      const gmv = mrp == null || !isFinite(Number(mrp)) ? null : Number(mrp);
      const pay = caseOf[d.id] ? PAY[key(caseOf[d.id])] || 'Not set' : 'No case yet';
      const sp = spiffFor(gmv, d.takeRate);
      return {
        id: d.id, rep: d.rep, closeDate: d.closeDate, restaurant: d.restaurant,
        restaurantType: s.Restaurant_Type_Account_Mimic__c || null, parentAccount: s.Parent_Account__c || null,
        monthlyPredicted: gmv,
        onboardingStatus: caseOf[d.id] || null,
        payOn: pay,
        takeRate: d.takeRate, ratePoints: d.ratePoints, extraShown: d.extraShown, cuts: d.cuts, dealPoints: d.dealPoints,
        clubSpiff: sp.club, rateSpiff: sp.rate, spiff: sp.club + sp.rate,
        spiffStatus: sp.club + sp.rate ? (pay === 'Pay On' ? 'Earned' : 'Pending') : 'None',
        spiffEarned: pay === 'Pay On' ? sp.club + sp.rate : 0, spiffPending: pay === 'Pay On' ? 0 : sp.club + sp.rate,
        gmvProtection: sp.protection, notes: e.notes || null,
      };
    });
  },
});

// Morning report: the prior selling day's snapshot, added to the hub's live tracker.
//  - Org restaurant count MTD and +/- vs GTD (where a steady pace would be today)
//  - Predicted GMV sold yesterday and month to date
//  - Sales yesterday by rep (count) and the hottest by predicted GMV
//  - Group GMV yesterday, rolled up by parent account
//  - Demos set yesterday by rep (from the dated demos_today feed)
dash.calc('morning', {
  title: 'Morning report (prior selling day)',
  inputs: ['sales', 'teams', 'period', 'roster', 'demos_today'],
  fn: (sales, teams, period, roster, demos) => {
    const P = period && period[0];
    if (!P) return [];
    const DAY = 864e5;
    const D = (s) => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d); };
    const iso = (t) => new Date(t).toISOString().slice(0, 10);
    // A Sheets date can arrive as text ("2026-12-01") or as a serial number; normalise either to ISO.
    const dayIso = (v) => (v == null || v === '' ? '' : typeof v === 'number' ? iso(Date.UTC(1899, 11, 30) + v * DAY) : String(v).slice(0, 10));
    // Prior selling day: step back from today over weekends.
    let t = D(P.today) - DAY;
    while ([0, 6].includes(new Date(t).getUTCDay()) || (P.holidays || []).includes(iso(t))) t -= DAY;
    const yDate = iso(t);
    const gmvOf = (s) => { const v = s['Account.Monthly_Revenue_Prediction__c']; const n = v == null ? NaN : Number(v); return isFinite(n) ? n : 0; };
    const all = sales || [];
    const yest = all.filter((s) => dayIso(s.CloseDate) === yDate);
    const company = (teams || []).find((x) => x.manager === 'Company') || {};
    const sold = company.sold != null ? company.sold : all.length;
    const goal = company.goal || 0;
    const gtd = goal * (P.pctThrough || 0);
    const repMap = {};
    yest.forEach((s) => { const r = s['Owner.Name'] || '—'; repMap[r] = (repMap[r] || 0) + 1; });
    const salesByRep = Object.entries(repMap).map(([rep, n]) => ({rep, n})).sort((a, b) => b.n - a.n || a.rep.localeCompare(b.rep));
    const salesByGmv = yest.map((s) => ({restaurant: s['Account.Name'] || '—', rep: s['Owner.Name'] || '—', parent: s.Parent_Account__c || '', gmv: gmvOf(s)}))
      .sort((a, b) => b.gmv - a.gmv).slice(0, 10);
    const gmap = {};
    yest.forEach((s) => { const p = s.Parent_Account__c; if (!p) return; const o = gmap[p] || (gmap[p] = {parent: p, gmv: 0, locs: 0}); o.gmv += gmvOf(s); o.locs++; });
    const groupGmv = Object.values(gmap).sort((a, b) => b.gmv - a.gmv);
    const emailName = {};
    (roster || []).filter((r) => String(r.month) === P.month).forEach((r) => { if (r.email) emailName[String(r.email).toLowerCase()] = r.name; });
    const dmap = {};
    (demos || []).forEach((r) => {
      if (dayIso(r.day) !== yDate) return;
      const nm = r.own || emailName[String(r.email || '').toLowerCase()] || r.email;
      if (!nm) return; // blank-name rows in the demos feed
      dmap[nm] = (dmap[nm] || 0) + (Number(r.n) || 0);
    });
    const demosByRep = Object.entries(dmap).map(([rep, n]) => ({rep, n})).sort((a, b) => b.n - a.n || a.rep.localeCompare(b.rep));
    return [{
      yDate, sold, goal, gtd, vsGtd: sold - gtd, yestCount: yest.length,
      gmvYest: yest.reduce((s, r) => s + gmvOf(r), 0), gmvMTD: all.reduce((s, r) => s + gmvOf(r), 0),
      salesByRep, salesByGmv, groupGmv, demosByRep,
    }];
  },
});
