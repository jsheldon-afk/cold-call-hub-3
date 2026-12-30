// Draws the Sales Tracker in the Cold Call Hub. Every number comes from the calcs in calc.js.
// Same drawing as the Claude tracker, without its manager tools and per-rep notes (managers edit the Sheet).
(function () {
  const KEY = 'srt-rep';
  const ok = (id) => { const d = dash.data(id); return d.status === 'ok' && Array.isArray(d.data) ? d.data : null; };
  const failed = (id) => dash.data(id).status === 'error';
  const pct = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v * 100) + '%');
  const num = (v, dp = 1) => (v == null || !isFinite(v) ? '—' : (Math.round(v * 10 ** dp) / 10 ** dp).toLocaleString('en-US', {maximumFractionDigits: dp}));
  const signed = (v) => (v == null || !isFinite(v) || Math.abs(v) < 1e-9 ? '0' : (v > 0 ? '+' : '') + num(v, 2));
  const rate = (v) => (v == null || !isFinite(v) ? '—' : (Math.round(v * 1000) / 10) + '%');
  const date = (s) => (s ? d3.utcFormat('%b %-d')(new Date(String(s).slice(0, 10) + 'T00:00:00Z')) : '—');
  const money = (v) => (v == null || !isFinite(v) ? '—' : '$' + Math.round(v).toLocaleString('en-US'));
  const tone = (v) => (v == null || !isFinite(v) ? '' : v >= 1 ? 'st-ok' : v >= 0.9 ? 'st-warn' : 'st-bad');
  const enc = (s) => encodeURIComponent(String(s));
  const LEVEL = (r) => (r >= 1.2 ? 'Senior' : r >= 1 ? 'Ramped' : r >= 0.75 ? 'M4' : r >= 0.5 ? 'M3' : r >= 0.25 ? 'M2' : 'M1');
  const FORMAT = {
    pctGoal: pct, pctPoints: pct, pacing: pct, pointsPacing: pct, acceleratedPct: pct, pctThrough: pct,
    wk1: pct, wk2: pct, wk3: pct, wk4: pct, wk5: pct, wk5pts: (v) => num(v, 0), accelerator: (v) => (v ? '+' + Math.round(v * 100) + '%' : 'Not yet'),
    takeRate: rate, takeRateLast: rate, onPaceCount: (v) => num(v, 1), perDay: (v) => num(v, 1),
    sold: (v) => num(v, 0), goal: (v) => num(v, 0), toGo: (v) => num(v, 0), soldLeft: (v) => num(v, 0),
    points: (v) => num(v, 1), pointsGoal: (v) => num(v, 0), pointsLeft: (v) => num(v, 1),
    ratePoints: (v) => num(v, 2), extraPoints: (v) => num(v, 2), restGoalPoints: (v) => num(v, 2), kicker: (v) => num(v, 2), pacePoints: (v) => num(v, 2),
    fcCut: signed, geoCut: signed, bothCut: signed, promoCut: signed, adjPoints: signed,
    wk1pts: (v) => num(v, 2), wk2pts: (v) => num(v, 2), wk3pts: (v) => num(v, 2), wk4pts: (v) => num(v, 2),
    wk1date: date, wk2date: date, wk3date: date, wk4date: date, closeDate: date,
    daysLeft: (v) => num(v, 1), sellingDays: (v) => num(v, 1),
    goaledPoints: (v) => num(v, 1), restGoalAvail: (v) => num(v, 0), pctGoaled: pct,
    saleNet: signed, saleDetractors: signed, monthBonus: signed, ratePointsGoal: (v) => num(v, 0), ratePerSale: (v) => num(v, 1),
  };
  const fmt = (k, v) => (FORMAT[k] ? FORMAT[k](v) : v == null ? '—' : typeof v === 'number' ? num(v, 2) : String(v));
  const PILL = new Set(['pacing', 'pointsPacing', 'wk1', 'wk2', 'wk3', 'wk4']);
  const span = (source, field, where, text, cls) => {
    const s = document.createElement('span');
    s.dataset.source = source; s.dataset.field = field; if (where) s.dataset.where = where;
    s.textContent = text; if (cls) s.className = cls;
    return s;
  };
  const dashOut = (el) => { el.textContent = '—'; };
  const toTop = () => document.querySelectorAll('#top').forEach((t) => t.scrollIntoView({block: 'start'}));

  // ---- Month the page shows ----
  const now = new Date();
  const p0 = dash.params();
  if (!p0.y || !p0.m) setMonth(now.getFullYear(), now.getMonth() + 1);
  function setMonth(y, m) {
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
    dash.setParams({y, m, py, pm});
  }

  // ---- Who the page is about ----
  function chosen() {
    let p = dash.params().rep;
    if (!p) { try { p = localStorage.getItem(KEY) || ''; } catch { p = ''; } }
    if (p && !p.startsWith('team:')) { const r = monthRoster().find((x) => x.name === p); if (r && r.role !== 'AE') return ''; }
    return p;
  }
  function choose(name) {
    try { name ? localStorage.setItem(KEY, name) : localStorage.removeItem(KEY); } catch { /* private mode */ }
    dash.setParams({rep: name || null});
  }
  const period = () => { const p = ok('period'); return p && p[0]; };
  const monthRoster = () => { const P = period(), r = ok('roster'); return P && r ? r.filter((x) => String(x.month) === P.month) : []; };
  const company = () => { const t = ok('teams'); return t && t.find((r) => r.manager === 'Company'); };
  const managers = () => [...new Set(monthRoster().filter((r) => r.role === 'AE' && r.manager).map((r) => r.manager))].sort();
  const teamPick = () => { const p = chosen(); return p.startsWith('team:') ? p.slice(5) : ''; };
  const teamRow = () => { const t = ok('teams'), m = teamPick(); return t && m ? t.find((r) => r.manager === m) : null; };

  // The Sheet holds this month and last month.
  dash.draw('monthpick', (sel) => {
    const p = dash.params();
    const opts = [];
    for (let i = 0; i < 2; i++) {
      const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - i, 1));
      opts.push(new Option(d3.utcFormat('%B %Y')(d), `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`));
    }
    sel.replaceChildren(...opts);
    sel.value = `${Number(p.y)}-${Number(p.m)}`;
    sel.onchange = () => { const [y, m] = sel.value.split('-').map(Number); setMonth(y, m); };
  });

  dash.draw('personpick', (sel) => {
    const people = monthRoster();
    const pick = chosen();
    const kids = [new Option('Company only', '')];
    const mgrs = managers();
    if (mgrs.length) {
      const g = document.createElement('optgroup'); g.label = 'Managers (team view)';
      mgrs.forEach((m) => g.append(new Option(`${m}’s team`, 'team:' + m)));
      kids.push(g);
    }
    const list = people.filter((r) => r.role === 'AE').map((r) => r.name).sort();
    if (list.length) {
      const g = document.createElement('optgroup'); g.label = 'Account executives';
      list.forEach((n) => g.append(new Option(n, n)));
      kids.push(g);
    }
    if (pick && !pick.startsWith('team:') && !people.some((r) => r.name === pick)) kids.push(new Option(pick + ' (not on this month’s roster)', pick));
    sel.replaceChildren(...kids);
    sel.value = pick;
    sel.onchange = () => choose(sel.value);
  });

  // Which personal card shows, and whether goals are provisional. Runs before drawings.
  dash.onData(() => {
    const P = period();
    const me = monthRoster().find((r) => r.name === chosen());
    const role = me ? me.role : '';
    const team = teamPick();
    const show = {'me-none': !me && !team, 'me-ae': role === 'AE', 'me-team': !!team};
    Object.entries(show).forEach(([id, on]) => document.querySelectorAll('#' + id).forEach((el) => { el.hidden = !on; }));
    document.querySelectorAll('#provisional').forEach((el) => { el.hidden = !P || P.confirmed; });
    const rsRows = ok('rs') || [];
    document.querySelectorAll('#rs').forEach((el) => { el.hidden = !rsRows.some((r) => r.sold > 0); });
  });

  dash.draw('lede', (el) => {
    const P = period(), c = company();
    if (!P || !c) {
      el.classList.toggle('dash-skeleton', dash.data('teams').status === 'loading');
      return dashOut(el);
    }
    el.classList.remove('dash-skeleton');
    const ahead = c.pacing != null && c.pacing >= 1;
    el.replaceChildren(
      span('teams', 'sold', 'manager=Company', fmt('sold', c.sold)), ' of ', span('teams', 'goal', 'manager=Company', fmt('goal', c.goal)),
      ' restaurants sold so far in ', span('period', 'label', null, P.label), '. ',
      ahead ? 'We’re on pace, at ' : 'We’re behind pace, at ', span('teams', 'pacing', 'manager=Company', pct(c.pacing), tone(c.pacing)),
      ' of where we should be today.'
    );
  });

  dash.draw('period', (el) => {
    const P = period(), k = el.dataset.k;
    if (!P) return dashOut(el);
    el.replaceChildren(span('period', k, null, fmt(k, P[k])));
  });

  dash.draw('co', (el) => {
    const c = company(), k = el.dataset.k;
    if (!c) return dashOut(el);
    el.replaceChildren(span('teams', k, 'manager=Company', fmt(k, c[k]), k === 'pacing' ? tone(c[k]) : ''));
  });

  // A progress bar: fill = done, tick = where on-pace would be today. The grey track ends at the goal;
  // when anyone sharing the scale is over goal the track shortens so the fill can run past it.
  const OVER_CAP = 2.5;
  const scaleFor = (...vals) => Math.min(OVER_CAP, Math.max(1, ...vals.filter((v) => Number.isFinite(v))));
  function bar(el, v, mark, label, scale) {
    const sc = Math.max(1, scale || scaleFor(v));
    const fill = document.createElement('i');
    const pace = mark ? v / mark : null;
    fill.style.width = Math.max(0, Math.min((v || 0) / sc, 1)) * 100 + '%';
    fill.style.background = pace == null ? dash.colors[0] : pace >= 1 ? 'var(--color-ok)' : pace >= 0.9 ? 'var(--color-warn)' : 'var(--color-bad)';
    el.style.setProperty('--st-goal', 100 / sc + '%');
    const kids = [fill];
    const ticked = mark != null && mark > 0 && mark < 1.0001;
    // Over goal: a light notch on the fill marks where the goal is (unless the pace tick already sits there).
    if (v > 1.0001 && !(ticked && mark > 0.985)) {
      const goal = document.createElement('s'); goal.style.left = `calc(${100 / sc}% - 1px)`;
      kids.push(goal);
    }
    if (ticked) {
      const tick = document.createElement('b'); tick.style.left = `calc(${Math.min(mark, 1) / sc * 100}% - 1px)`;
      kids.push(tick);
    }
    el.replaceChildren(...kids);
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label || `${pct(v)} of goal; on pace today would be ${pct(mark)}`);
  }
  dash.draw('cobar', (el) => {
    const c = company(), P = period();
    if (!c || !P) return el.replaceChildren();
    bar(el, c.pctGoal, P.pctThrough);
  });

  // ---- Morning report: the prior selling day's snapshot ----
  dash.draw('morning', (el) => {
    const rows = ok('morning'), P = period();
    if (!rows || !rows.length || !P) {
      el.replaceChildren();
      if (failed('morning') || failed('sales')) { const p = document.createElement('p'); p.className = 'st-sub'; p.textContent = 'The morning report didn’t load.'; el.append(p); }
      return;
    }
    const m = rows[0];
    const h3 = (t) => { const e = document.createElement('h3'); e.textContent = t; e.style.marginTop = '0'; return e; };
    const listBlock = (title, items, empty) => {
      const d = document.createElement('div');
      const p = document.createElement('p'); p.className = 'st-sub';
      p.textContent = items.length ? items.join('   ·   ') : empty;
      d.append(h3(title), p); return d;
    };
    const tableBlock = (title, heads, body, empty, numCols) => {
      const d = document.createElement('div'); d.append(h3(title));
      const scroll = document.createElement('div'); scroll.className = 'st-scroll';
      const tbl = document.createElement('table'); tbl.className = 'st-table';
      const thead = document.createElement('thead'), htr = document.createElement('tr');
      heads.forEach((hn, i) => { const th = document.createElement('th'); th.textContent = hn; if (numCols && numCols[i]) th.className = 'n'; htr.append(th); });
      thead.append(htr);
      const tbody = document.createElement('tbody');
      if (!body.length) { const tr = document.createElement('tr'); const td = cell(empty, 'st-empty'); td.colSpan = heads.length; tr.append(td); tbody.append(tr); }
      else body.forEach((r) => { const tr = document.createElement('tr'); r.forEach((v, i) => tr.append(cell(String(v), numCols && numCols[i] ? 'n' : ''))); tbody.append(tr); });
      tbl.append(thead, tbody); scroll.append(tbl); d.append(scroll); return d;
    };

    const frag = document.createDocumentFragment();

    const big = document.createElement('div'); big.className = 'st-big';
    big.append(Object.assign(document.createElement('span'), {className: 'st-num-md', textContent: num(m.yestCount, 0)}),
      Object.assign(document.createElement('span'), {className: 'st-of', textContent: `restaurants sold ${date(m.yDate)} (prior selling day)`}));
    frag.append(big);

    const stats = document.createElement('div'); stats.className = 'st-stats';
    const tile = (b, cap, cls) => { const d = document.createElement('div'); d.className = 'st-stat'; const bb = document.createElement('b'); bb.textContent = b; if (cls) bb.className = cls; const s = document.createElement('span'); s.className = 'st-cap'; s.textContent = cap; d.append(bb, s); return d; };
    const vs = (m.vsGtd > 0 ? '+' : '') + num(Math.round(m.vsGtd), 0);
    stats.append(
      tile(`${num(m.sold, 0)} / ${num(m.goal, 0)}`, 'Org restaurant count · month to date'),
      tile(vs, `vs GTD (${num(Math.round(m.gtd), 0)} by today)`, m.vsGtd >= -1e-9 ? 'st-ok' : 'st-bad'),
      tile(money(m.gmvYest), 'Predicted GMV sold yesterday'),
      tile(money(m.gmvMTD), 'Predicted GMV sold · month to date'),
    );
    frag.append(stats);

    const two = document.createElement('div'); two.className = 'st-two'; two.style.marginTop = 'var(--cds-gap-lg)';
    two.append(
      listBlock('Sales yesterday, by rep', m.salesByRep.map((r) => `${r.rep} (${num(r.n, 0)})`), 'No sales yesterday.'),
      listBlock('Demos set yesterday, by rep', m.demosByRep.map((r) => `${r.rep} (${num(r.n, 0)})`), 'No demos set yesterday.'),
    );
    frag.append(two);

    const two2 = document.createElement('div'); two2.className = 'st-two'; two2.style.marginTop = 'var(--cds-gap-lg)';
    two2.append(
      tableBlock('Hottest sales yesterday, by predicted GMV', ['Restaurant', 'Rep', 'Parent account', 'Pred. GMV'],
        m.salesByGmv.map((r) => [r.restaurant, r.rep, r.parent || '—', money(r.gmv)]), 'No sales yesterday.', [false, false, false, true]),
      tableBlock('Group GMV yesterday · by parent account', ['Parent account', 'Locations', 'Pred. GMV'],
        m.groupGmv.map((r) => [r.parent, num(r.locs, 0), money(r.gmv)]), 'No group sales yesterday.', [false, true, true]),
    );
    frag.append(two2);

    const reps = ok('reps') || [];
    const rp = document.createElement('div'); rp.style.marginTop = 'var(--cds-gap-lg)';
    rp.append(tableBlock('Rep pacing & take rate · month to date', ['Rep', 'Sold', 'Goal', 'Pacing', 'Points %', 'Avg take rate'],
      reps.map((r) => [r.name, num(r.sold, 0), num(r.goal, 0), pct(r.pacing), pct(r.pctPoints), r.takeRate == null ? '—' : rate(r.takeRate)]),
      'No account executives on this month’s roster yet.', [false, true, true, true, true, true]));
    frag.append(rp);

    el.replaceChildren(frag);
  });

  // ---- Line charts: restaurants sold by day vs the line to goal ----
  dash.draw('daily', (el) => {
    const rows = ok('daily'), P = period(), c = company();
    if (!rows || !rows.length || !P) {
      el.replaceChildren();
      if (failed('daily') || failed('sales')) { const p = document.createElement('p'); p.className = 'st-sub'; p.textContent = 'Sales by day didn’t load.'; el.append(p); }
      return;
    }
    lineChart(el, rows, P, c && c.goal, 'Restaurants sold by day');
  });
  const drawPersonDaily = (who) => (el) => {
    const all = ok('people_daily'), P = period(), w = who();
    const rows = all && w ? all.filter((r) => r.who === w) : null;
    if (!rows || !rows.length || !P) {
      el.replaceChildren();
      if (failed('people_daily')) { const p = document.createElement('p'); p.className = 'st-sub'; p.textContent = 'Sales by day didn’t load.'; el.append(p); }
      return;
    }
    lineChart(el, rows, P, rows[0].goal, w.startsWith('team:') ? `${w.slice(5)}’s team, restaurants sold by day` : `${w}, restaurants sold by day`);
  };
  dash.draw('medaily', drawPersonDaily(() => chosen()));
  dash.draw('teamdaily', drawPersonDaily(() => (chosen().startsWith('team:') ? chosen() : '')));

  function lineChart(el, rows, P, goal, what) {
    const W = Math.max(el.clientWidth || 600, 280), H = W < 480 ? 190 : 230;
    const t = (s) => new Date(s + 'T00:00:00Z');
    const maxY = d3.max(rows, (r) => Math.max(r.total || 0, r.onPace || 0)) || 1;
    const y = d3.scaleLinear().domain([0, maxY]).nice().range([H - 26, 12]);
    const m = {t: 12, r: 44, b: 26, l: 12 + String(y.ticks(4).slice(-1)[0]).length * 7};
    const x = d3.scaleUtc().domain([t(rows[0].date), t(rows[rows.length - 1].date)]).range([m.l, W - m.r]);
    const done = rows.filter((r) => r.total != null);
    const last = done[done.length - 1];
    const svg = d3.create('svg').attr('class', 'st-svg').attr('width', W).attr('height', H).attr('viewBox', `0 0 ${W} ${H}`)
      .attr('role', 'img').attr('aria-label', `${what} in ${P.label}: ${last ? last.total : 0} so far; the line to the goal of ${goal || '—'} would be at ${last ? Math.round(last.onPace) : 0}.`);
    svg.append('g').attr('class', 'st-grid').attr('transform', `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat(d3.format('d')))
      .call((g) => g.select('.domain').remove());
    svg.append('g').attr('class', 'st-axis').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(W < 480 ? 4 : 6).tickFormat(d3.utcFormat('%b %-d')).tickSizeOuter(0));
    const pace = d3.line().x((r) => x(t(r.date))).y((r) => y(r.onPace));
    const sold = d3.line().x((r) => x(t(r.date))).y((r) => y(r.total));
    const area = d3.area().x((r) => x(t(r.date))).y0(y(0)).y1((r) => y(r.total));
    svg.append('path').attr('d', area(done)).style('fill', dash.colors[0]).style('opacity', 0.12);
    svg.append('path').attr('d', pace(rows)).attr('class', 'st-pace');
    svg.append('path').attr('d', sold(done)).attr('class', 'st-sold').style('stroke', dash.colors[0]);
    const endPace = rows[rows.length - 1];
    svg.append('text').attr('class', 'st-endlabel').attr('x', x(t(endPace.date)) + 4).attr('y', y(endPace.onPace) + 4).text(num(endPace.onPace, 0));
    if (last) {
      svg.append('circle').attr('cx', x(t(last.date))).attr('cy', y(last.total)).attr('r', 4).style('fill', dash.colors[0]);
      svg.append('text').attr('class', 'st-endlabel st-strong').attr('x', x(t(last.date)) + 7).attr('y', y(last.total) - 6).text(num(last.total, 0));
    }
    const rule = svg.append('line').attr('class', 'st-rule').attr('y1', m.t).attr('y2', H - m.b).style('display', 'none');
    const tip = document.createElement('div'); tip.className = 'st-tip'; tip.hidden = true;
    const bis = d3.bisector((r) => t(r.date)).center;
    svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', W - m.l - m.r).attr('height', H).style('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const r = rows[bis(rows, x.invert(px))];
        if (!r) return;
        const cx = x(t(r.date));
        rule.attr('x1', cx).attr('x2', cx).style('display', null);
        tip.replaceChildren();
        const h = document.createElement('b'); h.textContent = date(r.date); tip.append(h);
        const a = document.createElement('div'); a.textContent = r.total == null ? 'Not here yet' : `${num(r.total, 0)} sold (${num(r.sold, 0)} that day)`; tip.append(a);
        const b = document.createElement('div'); b.textContent = `On pace: ${num(r.onPace, 0)}`; tip.append(b);
        tip.hidden = false;
        tip.style.left = Math.min(Math.max(cx + 10, 0), W - 150) + 'px'; tip.style.top = '8px';
      })
      .on('pointerleave', () => { tip.hidden = true; rule.style('display', 'none'); });
    el.replaceChildren(svg.node(), tip);
  }

  // ---- Personal cards ----
  const rowFor = (id) => { const rows = ok(id), pick = chosen(); return rows && rows.find((r) => r.name === pick); };
  dash.draw('me', (el) => {
    const r = rowFor('reps'), k = el.dataset.k;
    if (!r) return dashOut(el);
    el.replaceChildren(span('reps', k, 'name=' + enc(r.name), fmt(k, r[k]), PILL.has(k) ? 'st-pill ' + tone(r[k]) : ''));
  });

  const ppts = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) < 0.005 ? '0%' : (v > 0 ? '+' : '-') + Math.round(Math.abs(v) * 100) + '%');
  dash.draw('mewhy', (el) => {
    const r = rowFor('reps');
    if (!r || r.gapPct == null) return dashOut(el);
    const w = 'name=' + enc(r.name);
    const same = Math.abs(r.gapPct) < 0.005;
    el.replaceChildren('You’re at ', span('reps', 'pctPoints', w, pct(r.pctPoints)), ' of your points goal and ',
      span('reps', 'pctGoal', w, pct(r.pctGoal)), ' of your restaurant goal. ',
      ...(same ? ['They’re level. Here’s what moves points against restaurants:']
        : ['Points are ', span('reps', 'gapAbs', w, pct(r.gapAbs), r.gapPct > 0 ? 'st-ok' : 'st-bad'),
          r.gapPct > 0 ? ' ahead. Here’s why:' : ' behind. Here’s why:']));
  });
  dash.draw('megap', (el) => {
    const r = rowFor('reps'), k = el.dataset.k;
    if (!r || r[k] == null) return dashOut(el);
    el.replaceChildren(span('reps', k, 'name=' + enc(r.name), ppts(r[k]), r[k] > 0.004 ? 'st-ok' : r[k] < -0.004 ? 'st-bad' : ''));
  });
  // The same five gap drivers, as a waterfall stepping from "at goal" to the net points-vs-restaurants gap.
  dash.draw('mewaterfall', (el) => {
    const r = rowFor('reps');
    if (!r || r.gapPct == null) return el.replaceChildren();
    const defs = [['Take rate', r.gapRate], ['Bonus/detr.', r.gapSale], ['Hit-goal', r.gapGoal5], ['Month bon.', r.gapMonth], ['Mgr adj.', r.gapAdj]];
    const full = {'Take rate': 'Take rate', 'Bonus/detr.': 'Bonus & detractors', 'Hit-goal': 'Hit-goal 5 pts', 'Month bon.': 'Month bonuses', 'Mgr adj.': 'Manager adjustments'};
    let cum = 0;
    const bars = defs.map(([label, v]) => { const x = (v == null || !isFinite(v)) ? 0 : v; const start = cum; cum += x; return {label, v: x, start, end: cum, net: false}; });
    bars.push({label: 'Net', v: cum, start: 0, end: cum, net: true});

    const W = Math.max(el.clientWidth || 600, 280), H = 210;
    const pts = bars.flatMap((b) => [b.start, b.end]).concat(0);
    const lo = Math.min(...pts), hi = Math.max(...pts), pad = Math.max((hi - lo) * 0.18, 0.01);
    const y = d3.scaleLinear().domain([lo - pad, hi + pad]).nice().range([H - 34, 12]);
    const m = {t: 12, r: 10, b: 34, l: 38};
    const x = d3.scaleBand().domain(bars.map((b, i) => i)).range([m.l, W - m.r]).padding(0.32);
    const OK = '#0F6E56', BAD = '#B3261E', NET = dash.colors[0];

    const svg = d3.create('svg').attr('class', 'st-svg').attr('width', W).attr('height', H).attr('viewBox', `0 0 ${W} ${H}`)
      .attr('role', 'img').attr('aria-label', `Why ${r.name}’s points are ${pct(Math.abs(r.gapAbs))} ${r.gapPct > 0 ? 'ahead of' : 'behind'} restaurants: ` + bars.slice(0, -1).map((b) => `${full[b.label]} ${ppts(b.v)}`).join(', ') + `; net ${ppts(cum)}.`);
    svg.append('g').attr('class', 'st-grid').attr('transform', `translate(${m.l},0)`)
      .call(d3.axisLeft(y).ticks(4).tickSize(-(W - m.l - m.r)).tickFormat((d) => Math.round(d * 100) + '%'))
      .call((g) => g.select('.domain').remove());
    svg.append('line').attr('class', 'st-axis').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0));
    bars.forEach((b, i) => {
      const x0 = x(i), bw = x.bandwidth();
      const top = y(Math.max(b.start, b.end)), h = Math.max(1, y(Math.min(b.start, b.end)) - top);
      svg.append('rect').attr('x', x0).attr('y', top).attr('width', bw).attr('height', h).attr('rx', 2)
        .style('fill', b.net ? NET : b.v >= 0 ? OK : BAD).style('opacity', b.net ? 1 : 0.92);
      svg.append('text').attr('class', 'st-endlabel' + (b.net ? ' st-strong' : '')).attr('text-anchor', 'middle')
        .attr('x', x0 + bw / 2).attr('y', b.v >= 0 ? top - 4 : y(Math.min(b.start, b.end)) + 12).text(ppts(b.v));
      svg.append('text').attr('class', 'st-wflabel').attr('text-anchor', 'middle').attr('x', x0 + bw / 2).attr('y', H - 8).text(b.label);
    });
    bars.slice(0, -2).forEach((b, i) => {
      svg.append('line').attr('class', 'st-wfconn').attr('x1', x(i) + x.bandwidth()).attr('x2', x(i + 1)).attr('y1', y(b.end)).attr('y2', y(b.end));
    });
    el.replaceChildren(svg.node());
  });

  // ---- Who you're looking at, said plainly ----
  const jump = (label, value) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'st-btn st-jump'; b.textContent = label;
    b.onclick = () => { choose(value); toTop(); };
    return b;
  };
  dash.draw('viewing', (el) => {
    const pick = chosen(), team = teamPick();
    const txt = document.createElement('span'), btns = document.createElement('span'); btns.className = 'st-jumps';
    if (!pick) {
      txt.textContent = 'Showing company numbers. Pick a team or an account executive to see just theirs:';
      managers().forEach((m) => btns.append(jump(`${m}’s team`, 'team:' + m)));
    } else if (team) {
      const n = monthRoster().filter((r) => r.role === 'AE' && r.manager === team).length;
      txt.append('Team view: ', Object.assign(document.createElement('b'), {textContent: `${team}’s team`}), ` (${n} account executive${n === 1 ? '' : 's'} added together). Click a rep in the team table to see just them.`);
      managers().filter((m) => m !== team).forEach((m) => btns.append(jump(`${m}’s team`, 'team:' + m)));
      btns.append(jump('Company only', ''));
    } else {
      const me = monthRoster().find((r) => r.name === pick);
      txt.append('Rep view: ', Object.assign(document.createElement('b'), {textContent: pick}), me && me.manager ? ` (${me.manager}’s team), just their own numbers.` : me ? ', just their own numbers.' : ' (not on this month’s roster).');
      if (me && me.manager) btns.append(jump(`See ${me.manager}’s whole team`, 'team:' + me.manager));
      btns.append(jump('Company only', ''));
    }
    el.replaceChildren(txt, btns);
  });

  // ---- Team view ----
  dash.draw('team', (el) => {
    const t = teamRow(), k = el.dataset.k;
    if (!t) return dashOut(el);
    el.replaceChildren(span('teams', k, 'manager=' + enc(t.manager), fmt(k, t[k]), k === 'pacing' ? 'st-pill ' + tone(t[k]) : ''));
  });
  dash.draw('teamname', (el) => { const m = teamPick(); el.textContent = m ? `${m}’s team` : '—'; });
  dash.draw('teambar', (el) => {
    const t = teamRow(), P = period();
    if (!t || !P) return el.replaceChildren();
    bar(el, t[el.dataset.k], P.pctThrough, null, scaleFor(t.pctGoal, t.pctPoints));
  });
  const nameCell = (r, sub) => {
    const nm = document.createElement('td'); nm.className = 'st-name';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'st-namebtn'; b.textContent = r.name;
    b.setAttribute('aria-label', `See just ${r.name}’s numbers`);
    b.onclick = () => { choose(r.name); toTop(); };
    const sm = document.createElement('small'); sm.textContent = sub;
    nm.append(b, sm);
    return nm;
  };
  dash.draw('teamboard', (tb) => {
    const rows = ok('reps'), P = period(), m = teamPick();
    if (!rows || !P) return waitOrFail(tb, 'reps', 8);
    const mine = rows.filter((r) => r.manager === m);
    if (!mine.length) return emptyRow(tb, 8, 'No account executives on this team this month.');
    const sc = scaleFor(...mine.flatMap((r) => [r.pctGoal, r.pctPoints]));
    tb.replaceChildren(...mine.slice().sort((a, b) => b.pctPoints - a.pctPoints).map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.name;
      tr.append(nameCell(r, `${LEVEL(r.ramp)} · ramp ${num(r.ramp, 2)}`), cell(fmt('sold', r.sold), 'n'), cell(fmt('goal', r.goal), 'n'), barCell(r.pctGoal, P.pctThrough, sc), pillCell(r.pacing),
        barCell(r.pctPoints, P.pctThrough, sc), cell(fmt('points', r.points), 'n st-hide-sm'), ...streakCells(r.name));
      return tr;
    }));
  });

  // One box per week that counts: its dates, the pace where it finished, and the points it earned.
  dash.draw('meweeks', (el) => {
    const r = rowFor('reps'), P = period();
    if (!r || !P) return el.replaceChildren();
    if (!r.weeksCounted) { el.textContent = 'No weeks count this month.'; return; }
    const w = 'name=' + enc(r.name);
    const boxes = [];
    for (let i = 1; i <= Math.min(r.weeksCounted, 5); i++) {
      const box = document.createElement('div'); box.className = 'st-week';
      const cap = document.createElement('span'); cap.className = 'st-cap';
      const from = r[`wk${i}from`], to = r[`wk${i}date`];
      cap.textContent = `Week ${i} · ${date(from)}${to !== from ? '–' + (String(from).slice(5, 7) === String(to).slice(5, 7) ? d3.utcFormat('%-d')(new Date(to + 'T00:00:00Z')) : date(to)) : ''}`;
      const pace = r['wk' + i], pts = r[`wk${i}pts`];
      const mid = pace == null
        ? Object.assign(document.createElement('span'), {className: 'st-cap', textContent: r.ramp < 1 ? 'Ramping: not scored' : P.today <= to ? 'Week not finished' : '—'})
        : span('reps', 'wk' + i, w, pct(pace), 'st-pill ' + tone(pace));
      const foot = document.createElement('span'); foot.className = 'st-cap';
      if (pts != null) foot.append(span('reps', `wk${i}pts`, w, num(pts, 0)), ' pts');
      box.append(cap, mid, foot);
      boxes.push(box);
    }
    el.replaceChildren(...boxes);
  });

  dash.draw('mebar', (el) => {
    const r = rowFor('reps'), P = period();
    if (!r || !P) return el.replaceChildren();
    bar(el, r[el.dataset.k], P.pctThrough, null, scaleFor(r.pctGoal, r.pctPoints));
  });
  const PARTS = ['ratePoints', 'extraPoints', 'restGoalPoints', 'kicker', 'pacePoints', 'fcCut', 'geoCut', 'bothCut', 'promoCut', 'adjPoints'];
  dash.draw('mepart', (el) => {
    const r = rowFor('reps'), k = el.dataset.k;
    if (!r) return el.replaceChildren();
    const max = Math.max(1, ...PARTS.map((p) => Math.abs(r[p] || 0)));
    const v = r[k] || 0;
    const i = document.createElement('i');
    i.style.width = (Math.abs(v) / max) * 100 + '%';
    i.style.background = v < 0 ? 'var(--color-bad)' : dash.colors[0];
    el.replaceChildren(i);
  });

  // ---- Tables ----
  const cell = (text, cls) => { const td = document.createElement('td'); td.textContent = text; if (cls) td.className = cls; return td; };
  // Restaurant name that opens its Salesforce Opportunity in a new tab (plain text if there's no valid Id).
  const SF_OPP = 'https://seatedapp.lightning.force.com/lightning/r/Opportunity/';
  const oppCell = (id, text) => {
    const td = document.createElement('td'); td.className = 'st-name';
    if (!/^006[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(String(id || ''))) { td.textContent = text; return td; }
    const a = document.createElement('a'); a.className = 'st-opplink';
    a.href = SF_OPP + id + '/view'; a.target = '_blank'; a.rel = 'noopener';
    a.title = 'Open the opportunity in Salesforce'; a.textContent = text;
    td.append(a); return td;
  };
  function barCell(v, mark, scale) {
    const td = document.createElement('td'); td.className = 'st-barcell';
    const t = document.createElement('span'); t.className = 'st-barval'; t.textContent = pct(v);
    const b = document.createElement('div'); b.className = 'st-mini';
    bar(b, v, mark, null, scale);
    td.append(t, b);
    return td;
  }
  function pillCell(v) {
    const td = document.createElement('td'); td.className = 'n';
    const s = document.createElement('span'); s.className = 'st-pill ' + tone(v); s.textContent = pct(v);
    td.append(s); return td;
  }
  function emptyRow(tbody, cols, text) {
    const tr = document.createElement('tr'); const td = cell(text, 'st-empty'); td.colSpan = cols; tr.append(td);
    tbody.replaceChildren(tr);
  }
  function waitOrFail(tbody, id, cols) {
    if (failed(id)) emptyRow(tbody, cols, 'This table didn’t load.'); else tbody.replaceChildren();
  }

  // One combined column: a live sale streak (🔥 only at 3+ days), otherwise days since the last sale.
  function streakCells(name) {
    const d = ok('rep_pay'), p = d && d.find((x) => x.name === name);
    if (!p) return [cell('—', 'n')];
    const w = 'name=' + enc(name);
    const td = document.createElement('td'); td.className = 'n';
    const cs = p.currentStreak || 0;
    if (cs >= 1) {
      const txt = (cs >= 3 ? '🔥 ' : '') + cs + 'd';
      td.append(span('rep_pay', 'currentStreak', w, txt, cs >= 3 ? 'st-strong' : ''));
    } else {
      const ds = p.daysSinceSale || 0;
      const txt = ds > 0 ? ds + 'd since' : '—';
      td.append(span('rep_pay', 'daysSinceSale', w, txt, ds >= 5 ? 'st-bad' : ds >= 3 ? 'st-warn' : ''));
    }
    return [td];
  }
  // The picked rep's SPIFFs, streaks and lulls
  const payFor = () => { const d = ok('rep_pay'), n = chosen(); return d && d.find((x) => x.name === n); };
  dash.draw('mepay', (el) => {
    const p = payFor(), k = el.dataset.k;
    if (!p) return dashOut(el);
    const text = k.startsWith('spiff') || k === 'streakPay' ? money(p[k]) : num(p[k], 0);
    el.replaceChildren(span('rep_pay', k, 'name=' + enc(p.name), text, (k === 'spiffEarned' || k === 'streakPay') && p[k] > 0 ? 'st-ok' : k === 'daysSinceSale' ? (p[k] >= 5 ? 'st-bad' : p[k] >= 3 ? 'st-warn' : '') : ''));
  });
  dash.draw('mestreaknote', (el) => {
    const p = payFor();
    if (!p) return dashOut(el);
    const w = 'name=' + enc(p.name);
    const bits = [];
    bits.push(p.lastSale ? `Last sale ${date(p.lastSale)}. ` : 'No sales yet this month. ');
    bits.push('Longest stretch without a sale: ', span('rep_pay', 'longestLull', w, num(p.longestLull, 0)), ` selling day${p.longestLull === 1 ? '' : 's'}. `);
    if (p.currentStreak >= 3) bits.push(`Your current ${p.currentStreak}-day streak is worth `, span('rep_pay', 'currentStreakPay', w, money(p.currentStreakPay)), '. ');
    if (p.currentStreak + 1 >= 3) bits.push(`A sale on the next selling day adds ${money(p.nextDayAdds)}.`);
    else bits.push(`Sell ${3 - p.currentStreak} selling day${3 - p.currentStreak === 1 ? '' : 's'} in a row to start a streak ($40 at 3 days).`);
    if (p.nextStreakDays && p.currentStreak >= 3) bits.push(` Next milestone: ${p.nextStreakDays} days (${money(p.nextStreakPay)}).`);
    el.replaceChildren(...bits);
  });

  dash.draw('board', (tb) => {
    const rows = ok('reps'), P = period();
    if (!rows || !P) return waitOrFail(tb, 'reps', 8);
    if (!rows.length) return emptyRow(tb, 8, 'No account executives on this month’s roster yet.');
    const pick = chosen(), out = [];
    const sc = scaleFor(...rows.flatMap((r) => [r.pctGoal, r.pctPoints]));
    let level = null;
    rows.forEach((r) => {
      const lv = `${LEVEL(r.ramp)} · ramp ${num(r.ramp, 2)}`;
      if (lv !== level) {
        level = lv;
        const g = document.createElement('tr'); g.className = 'st-group';
        const td = cell(lv); td.colSpan = 8; g.append(td); out.push(g);
      }
      const tr = document.createElement('tr'); tr.dataset.key = r.name;
      if (r.name === pick || (teamPick() && r.manager === teamPick())) tr.className = 'st-mine';
      tr.append(nameCell(r, r.manager || ''), cell(fmt('sold', r.sold), 'n'), cell(fmt('goal', r.goal), 'n'), barCell(r.pctGoal, P.pctThrough, sc), pillCell(r.pacing),
        barCell(r.pctPoints, P.pctThrough, sc), cell(fmt('points', r.points), 'n st-hide-sm'), ...streakCells(r.name));
      out.push(tr);
    });
    tb.replaceChildren(...out);
  });

  dash.draw('teams', (tb) => {
    const rows = ok('teams'), P = period();
    if (!rows || !P) return waitOrFail(tb, 'teams', 6);
    const sc = scaleFor(...rows.flatMap((r) => [r.goal ? r.pctGoal : NaN, r.pointsGoal ? r.pctPoints : NaN]));
    tb.replaceChildren(...rows.filter((r) => r.manager !== 'Everyone else' || r.sold > 0).map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.manager;
      if (r.manager === 'Company') tr.className = 'st-total';
      tr.append(cell(r.manager, 'st-name'), cell(fmt('sold', r.sold), 'n'), cell(fmt('goal', r.goal), 'n'),
        r.goal ? barCell(r.pctGoal, P.pctThrough, sc) : cell('—'), r.goal ? pillCell(r.pacing) : cell('—', 'n'),
        r.pointsGoal ? barCell(r.pctPoints, P.pctThrough, sc) : cell('—'));
      return tr;
    }));
  });

  // ---- BDR table: click a rep to see the accounts behind their points ----
  let openBdr = '';
  const BDR_KINDS = [['set', 'Set', '1 point each'], ['held', 'Held', '2 points each'], ['won', 'Won', '3 points a location']];
  function bdrPanel(r) {
    const box = document.createElement('div'); box.className = 'st-acct';
    const rows = r.detail || [];
    const counted = rows.filter((d) => !d.kind.startsWith('skip'));
    const skipped = rows.filter((d) => d.kind.startsWith('skip'));
    if (!counted.length) {
      const p = document.createElement('p'); p.className = 'st-sub';
      p.textContent = r.points ? 'The account list for ' + r.name + ' hasn’t come through from Salesforce yet.' : 'Nothing counted yet this month.';
      box.append(p);
    } else {
      const cols = document.createElement('div'); cols.className = 'st-acct-cols';
      BDR_KINDS.forEach(([kind, label, rule]) => {
        const list = counted.filter((d) => d.kind === kind).sort((x, y) => String(x.day).localeCompare(String(y.day)));
        const col = document.createElement('div');
        const h = document.createElement('h3'); h.textContent = label + ' · ' + (kind === 'won' ? num(r.locations, 0) : list.length);
        const sub = document.createElement('small'); sub.textContent = rule; h.append(sub);
        const ul = document.createElement('ul');
        list.forEach((d) => {
          const li = document.createElement('li');
          const main = document.createElement('div');
          if (/^006[A-Za-z0-9]{12,15}$/.test(d.oppId)) {
            const a = document.createElement('a'); a.href = SF_OPP + d.oppId + '/view'; a.target = '_blank'; a.rel = 'noopener';
            a.title = 'Open the opportunity in Salesforce'; a.textContent = d.account || 'Opportunity'; main.append(a);
          } else main.append(d.account || '—');
          const meta = document.createElement('small');
          meta.textContent = [date(d.day), d.group ? 'under ' + d.group : '', d.tier, d.note].filter(Boolean).join(' · ');
          main.append(meta);
          const pts = document.createElement('span'); pts.className = 'st-acct-pts'; pts.textContent = num(d.points - d.bonus, 1);
          if (d.bonus) { const m = document.createElement('small'); m.textContent = '+' + num(d.bonus, 1) + ' multiplier'; pts.append(m); }
          li.append(main, pts); ul.append(li);
        });
        if (!list.length) { const li = document.createElement('li'); li.className = 'st-empty'; li.textContent = 'None yet'; ul.append(li); }
        col.append(h, ul); cols.append(col);
      });
      box.append(cols);
    }
    const parts = [num(r.demosSet, 0) + ' set × 1', num(r.demosHeld, 0) + ' held × 2', num(r.locations, 0) + ' won × 3'];
    if (r.multiplier) parts.push(num(r.multiplier, 1) + ' multiplier');
    if (r.adjPoints) parts.push(signed(r.adjPoints) + ' manager adjustment');
    const sum = document.createElement('p'); sum.className = 'st-acct-sum';
    const b = document.createElement('b'); b.textContent = num(r.points, 1) + ' points';
    sum.append(parts.join(' + ') + ' = ', b);
    box.append(sum);
    if (skipped.length) {
      const det = document.createElement('details');
      const sm = document.createElement('summary'); sm.textContent = 'Didn’t count · ' + skipped.length;
      const ul = document.createElement('ul');
      skipped.forEach((d) => {
        const li = document.createElement('li'); const main = document.createElement('div');
        main.append((d.account || '—') + ' (' + ({'skip-set': 'set', 'skip-held': 'held', 'skip-won': 'won'}[d.kind] || d.kind) + (d.day ? ', ' + date(d.day) : '') + ')');
        const meta = document.createElement('small'); meta.textContent = d.note || ''; main.append(meta);
        li.append(main); ul.append(li);
      });
      det.append(sm, ul); box.append(det);
    }
    return box;
  }
  dash.draw('bdrs', (tb) => {
    const rows = ok('bdrs'), P = period();
    if (!rows || !P) return waitOrFail(tb, 'bdrs', 9);
    if (!rows.length) return emptyRow(tb, 9, 'No BDRs on this month’s roster yet.');
    const out = [];
    const sc = scaleFor(...rows.map((r) => r.pctGoal));
    rows.forEach((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.name; tr.className = 'st-click';
      const open = openBdr === r.name;
      if (r.note) tr.title = r.note;
      const name = cell('', 'st-name');
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'st-rowbtn'; btn.setAttribute('aria-expanded', String(open));
      btn.textContent = r.role === 'AE BDR' ? r.name + ' · AE BDR' : r.name;
      name.append(btn);
      tr.append(name, cell(num(r.demosSet, 0), 'n'), cell(num(r.demosHeld, 0), 'n'), cell(num(r.locations, 0), 'n'),
        cell(r.multiplier == null ? '—' : num(r.multiplier, 1), 'n'), cell(num(r.points, 1), 'n'), cell(num(r.goal, 0), 'n'), barCell(r.pctGoal, r.pctThrough == null ? P.pctThrough : r.pctThrough, sc), pillCell(r.pacing));
      tr.addEventListener('click', (e) => { if (e.target.closest('a')) return; openBdr = open ? '' : r.name; dash.setParams({}); });
      out.push(tr);
      if (open) {
        const dr = document.createElement('tr'); dr.className = 'st-acct-row';
        const td = document.createElement('td'); td.colSpan = 9; td.append(bdrPanel(r)); dr.append(td); out.push(dr);
      }
    });
    tb.replaceChildren(...out);
  });

  dash.draw('rs', (tb) => {
    const all = ok('rs');
    if (!all) return waitOrFail(tb, 'rs', 2);
    const rows = all.filter((r) => r.sold > 0);
    if (!rows.length) return emptyRow(tb, 2, 'No Restaurant Success sales yet this month.');
    const max = Math.max(1, ...rows.map((r) => r.sold));
    tb.replaceChildren(...rows.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.name;
      const td = document.createElement('td'); td.className = 'st-barcell';
      const t = document.createElement('span'); t.className = 'st-barval'; t.textContent = num(r.sold, 0);
      const b = document.createElement('div'); b.className = 'st-mini';
      const i = document.createElement('i'); i.style.width = (r.sold / max) * 100 + '%'; i.style.background = dash.colors[0];
      b.append(i); td.append(t, b);
      tr.append(cell(r.name, 'st-name'), td);
      return tr;
    }));
  });

  const myDeals = () => { const d = ok('my_deals'), pick = chosen(); return d ? d.filter((r) => r.rep === pick) : null; };
  const payCell = (v) => {
    const td = document.createElement('td'), s = document.createElement('span');
    s.className = 'st-pill ' + (v === 'Pay On' ? 'st-ok' : v === 'No Pay' ? 'st-bad' : 'st-warn');
    s.textContent = v || '—'; td.append(s); return td;
  };
  function spiffCell(r) {
    const td = document.createElement('td'); td.className = 'n';
    if (!r.spiff) { td.textContent = '—'; return td; }
    const b = document.createElement('b'); b.textContent = money(r.spiff);
    const s = document.createElement('small'); s.className = 'st-spiffnote ' + (r.spiffStatus === 'Earned' ? 'st-ok' : 'st-warn');
    s.textContent = (r.spiffStatus === 'Earned' ? 'Earned' : 'Pending Pay On') + ' · ' + [r.clubSpiff ? `${money(r.clubSpiff)} club` : '', r.rateSpiff ? `${money(r.rateSpiff)} take rate` : ''].filter(Boolean).join(' + ');
    td.append(b, s);
    return td;
  }
  dash.draw('mydeals', (tb) => {
    const mine = myDeals();
    if (!mine) return waitOrFail(tb, 'my_deals', 14);
    if (!mine.length) return emptyRow(tb, 14, 'No closed-won deals yet this month.');
    tb.replaceChildren(...mine.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.id;
      tr.append(cell(date(r.closeDate)), oppCell(r.id, r.restaurant || '—'), cell(r.parentAccount || '—'),
        cell(r.restaurantType || '—'), cell(money(r.monthlyPredicted), 'n'), payCell(r.payOn), cell(r.onboardingStatus || '—'),
        cell(rate(r.takeRate), 'n'), cell(num(r.ratePoints, 2), 'n'), cell(signed(r.extraShown), 'n st-ok'),
        cell(signed(r.cuts), 'n' + (r.cuts < -1e-9 ? ' st-bad' : '')), cell(num(r.dealPoints, 2), 'n st-strong'),
        spiffCell(r), cell(r.gmvProtection == null ? '—' : pct(r.gmvProtection), 'n'));
      return tr;
    }));
  });

  dash.draw('ratetable', (tb) => {
    const rows = ok('rate_table');
    if (!rows) return waitOrFail(tb, 'rate_table', 3);
    const under = document.createElement('tr');
    under.append(cell('Under 12%'), cell('0', 'n'), cell('-6', 'n st-bad'));
    tb.replaceChildren(under, ...rows.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = String(r.takeRate);
      if (Math.abs(r.takeRate - 0.18) < 1e-9) tr.className = 'st-mine';
      const d = r.perSaleVsGoal;
      tr.append(cell(Math.round(r.takeRate * 100) + '%' + (r.takeRate >= 0.3 - 1e-9 ? ' and up' : '')), cell(num(r.points, 2), 'n st-strong'),
        cell(Math.abs(d) < 1e-9 ? '0 (on goal)' : (d > 0 ? '+' : '') + num(d, 2), 'n ' + (d > 1e-9 ? 'st-ok' : d < -1e-9 ? 'st-bad' : '')));
      return tr;
    }));
  });

  dash.draw('allsales', (tb) => {
    const d = ok('my_deals');
    if (!d) return waitOrFail(tb, 'my_deals', 10);
    if (!d.length) return emptyRow(tb, 10, 'No closed-won sales yet this month.');
    const rows = d.slice().sort((a, b) => String(b.closeDate).localeCompare(String(a.closeDate)) || String(a.rep).localeCompare(String(b.rep)));
    tb.replaceChildren(...rows.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.id;
      if (r.rep === chosen()) tr.className = 'st-mine';
      tr.append(cell(date(r.closeDate)), cell(r.rep || '—'), oppCell(r.id, r.restaurant || '—'), cell(r.parentAccount || '—'),
        cell(r.restaurantType || '—'), cell(money(r.monthlyPredicted), 'n'), payCell(r.payOn), cell(r.onboardingStatus || '—'),
        cell(rate(r.takeRate), 'n'), cell(num(r.dealPoints, 2), 'n st-strong'));
      return tr;
    }));
  });

  // ---- Pay On / No Pay, and why. Follows the view: company, a rep or a team. ----
  const PAY_COLOR = {'Pay On': 'var(--color-ok)', 'No Pay': 'var(--color-bad)', 'Not set': 'var(--color-warn)', 'No case yet': 'var(--cds-chart-reference)'};
  const payScope = () => chosen() || 'Company';
  const payRows = (level) => { const d = ok('pay_summary'), s = payScope(); return d ? d.filter((r) => r.scope === s && r.level === level) : null; };
  const scopeName = (s) => (s === 'Company' ? 'the whole company' : s.startsWith('team:') ? `${s.slice(5)}’s team` : s);
  dash.draw('payscope', (el) => {
    const rows = payRows('pay'), P = period();
    if (!rows || !P) return dashOut(el);
    const total = rows.reduce((s, r) => s + r.count, 0);
    el.replaceChildren(`${total} closed-won deal${total === 1 ? '' : 's'} for `, Object.assign(document.createElement('b'), {textContent: scopeName(payScope())}), ' in ', P.label,
      '. Pay-on comes from each deal’s onboarding case; it changes as onboarding moves along.');
  });
  dash.draw('paybar', (el) => {
    const rows = payRows('pay');
    if (!rows || !rows.length) { el.replaceChildren(); el.removeAttribute('role'); return; }
    el.replaceChildren(...rows.map((r) => {
      const i = document.createElement('i');
      i.style.flex = `${r.count} 1 0`; i.style.background = PAY_COLOR[r.payOn] || 'var(--cds-chart-reference)';
      i.title = `${r.payOn}: ${r.count} (${pct(r.share)})`;
      return i;
    }));
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', rows.map((r) => `${r.payOn} ${r.count} (${pct(r.share)})`).join(', '));
  });
  dash.draw('paylegend', (el) => {
    const rows = payRows('pay');
    if (!rows) return el.replaceChildren();
    if (!rows.length) { el.textContent = 'No closed-won deals yet.'; return; }
    el.replaceChildren(...rows.map((r) => {
      const item = document.createElement('span');
      const sw = document.createElement('i'); sw.className = 'st-sw'; sw.style.background = PAY_COLOR[r.payOn] || 'var(--cds-chart-reference)';
      const b = document.createElement('b'); b.textContent = num(r.count, 0);
      item.append(sw, r.payOn + ' ', b, ` (${pct(r.share)})`);
      return item;
    }));
  });
  dash.draw('payreasons', (tb) => {
    const rows = payRows('reason');
    if (!rows) return waitOrFail(tb, 'pay_summary', 4);
    if (!rows.length) return emptyRow(tb, 4, 'No closed-won deals yet.');
    tb.replaceChildren(...rows.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.key;
      const share = document.createElement('td'); share.className = 'st-barcell';
      const t = document.createElement('span'); t.className = 'st-barval'; t.textContent = pct(r.share);
      const b = document.createElement('div'); b.className = 'st-mini';
      const i = document.createElement('i'); i.style.width = r.share * 100 + '%'; i.style.background = PAY_COLOR[r.payOn] || 'var(--cds-chart-reference)';
      b.append(i); share.append(t, b);
      tr.append(cell(r.status, 'st-name'), payCell(r.payOn), cell(num(r.count, 0), 'n st-strong'), share);
      return tr;
    }));
  });

  // ---- All AEs together, above the AE board ----
  dash.draw('aetotal', (el) => {
    const t = ok('teams'), all = t && t.find((r) => r.manager === 'All AEs');
    if (!all) { el.textContent = '—'; return; }
    const k = el.dataset.k;
    const text = k === 'pctGoal' || k === 'pctPoints' || k === 'pacing' ? pct(all[k]) : k === 'points' || k === 'pointsGoal' ? num(all[k], k === 'points' ? 1 : 0) : num(all[k], k === 'perDay' ? 1 : 0);
    el.replaceChildren(span('teams', k, 'manager=All%20AEs', text, k === 'pacing' ? 'st-pill ' + tone(all.pacing) : ''));
  });
  dash.draw('aebar', (el) => {
    const t = ok('teams'), all = t && t.find((r) => r.manager === 'All AEs'), P = period();
    if (!all || !P) { el.replaceChildren(); return; }
    bar(el, el.dataset.k === 'pctPoints' ? all.pctPoints : all.pctGoal, P.pctThrough, null, scaleFor(all.pctGoal, all.pctPoints));
  });
})();
