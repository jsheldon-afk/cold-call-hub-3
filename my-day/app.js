/* Rep Playbook app. Pure logic first (window.RP), then the UI. */
(function () {
  "use strict";
  var C = window.CONFIG;

  // =====================================================================
  // PURE LOGIC
  // =====================================================================
  var L = {};

  L.toMin = function (s) { var p = String(s).split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); };
  L.fmt = function (min) {
    min = ((min % 1440) + 1440) % 1440;
    var h = Math.floor(min / 60), m = min % 60, mer = h >= 12 ? "PM" : "AM";
    var h12 = h % 12 === 0 ? 12 : h % 12;
    return h12 + ":" + (m < 10 ? "0" : "") + m + " " + mer;
  };
  L.fmtRange = function (a, b) {
    var A = L.fmt(a), B = L.fmt(b);
    if (A.slice(-2) === B.slice(-2)) A = A.slice(0, -3);
    return A + "\u2013" + B;
  };
  L.dur = function (min) {
    var h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + " minutes";
    if (!m) return h + (h === 1 ? " hour" : " hours");
    return h + (h === 1 ? " hour " : " hours ") + m + " minutes";
  };
  // ---------- Time zones ----------
  // The plan is built on the Eastern clock (C.planTimeZone): minutes after midnight ET.
  // Reps see times on their own Google Calendar's clock (L.repZone). L.t / L.tr convert
  // a plan time for display on the date set with L.setViewDate.
  L.offsetAt = function (tz, date) { // minutes ahead of UTC at that moment
    var p = {};
    new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - date.getTime()) / 60000);
  };
  L.validZone = function (tz) {
    if (!tz) return false;
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
  };
  L.browserZone = function () {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; }
  };
  L.repZone = C.planTimeZone;
  L.view = { shift: 0, abbr: "ET" };
  // Short name for a zone on a date: "ET", "CT", "MT", "PT", "AKT", "HT"; otherwise what the browser gives (e.g. "GMT+1").
  L.zoneAbbr = function (tz, ymd) {
    var name = "";
    new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ymd + "T16:00:00Z"))
      .forEach(function (x) { if (x.type === "timeZoneName") name = x.value; });
    return name.replace(/^([A-Z]{1,2})[SD]T$/, "$1T");
  };
  L.setViewDate = function (ymd) {
    var d = new Date(ymd + "T16:00:00Z"); // midday, clear of daylight-saving switches
    L.view = { ymd: ymd, shift: L.offsetAt(L.repZone, d) - L.offsetAt(C.planTimeZone, d), abbr: L.zoneAbbr(L.repZone, ymd) };
  };
  L.setRepZone = function (tz) {
    L.repZone = L.validZone(tz) ? tz : C.planTimeZone;
    L.setTeam(L.teamFor(L.repZone));
    L.setViewDate(L.view.ymd || L.tzParts(new Date(), L.repZone).ymd);
  };

  // ---------- Teams ----------
  // The East coast day is the top-level config. A team's "day" replaces those values while
  // its rep uses the page, so every other function keeps reading C.dayStart, C.defaultDay, ...
  var TEAM_KEYS = ["dayStart", "dayEnd", "defaultDay", "thuFriDay", "primeMoveTimes", "reflow"];
  var EAST = {};
  TEAM_KEYS.forEach(function (k) { EAST[k] = C[k]; });
  L.teamFor = function (tz) {
    var teams = C.teams || [{ id: "east", name: "East coast" }];
    return teams.filter(function (t) { return (t.calendarZones || []).indexOf(tz) >= 0; })[0] || teams[0];
  };
  L.team = (C.teams || [{ id: "east", name: "East coast" }])[0];
  L.setTeam = function (team) {
    var day = team.day || {};
    L.team = team;
    TEAM_KEYS.forEach(function (k) {
      if (k === "reflow") C.reflow = Object.assign({}, EAST.reflow, day.reflow || {});
      else C[k] = day[k] != null ? day[k] : EAST[k];
    });
  };
  // Does start-end overlap restaurant prime time on this team's day? day = 1 (Mon) ... 5 (Fri).
  L.inPrime = function (start, end, day) {
    var template = (day === 4 || day === 5) ? C.thuFriDay : C.defaultDay;
    return template.some(function (b) { return b.type === "prime" && start < L.toMin(b.end) && end > L.toMin(b.start); });
  };
  L.t = function (min) { return L.fmt(min + L.view.shift); };
  L.tr = function (a, b) { return L.fmtRange(a + L.view.shift, b + L.view.shift); };

  L.local = function (etMin, zone) { return etMin + zone.offsetFromET * 60; };
  L.et = function (localMin, zone) { return localMin - zone.offsetFromET * 60; };
  function inWin(t, w) { return t >= L.toMin(w[0]) && t < L.toMin(w[1]); }

  var W = C.localWindows;
  // Is this zone a good target for this block type at this ET slot start?
  L.zoneOk = function (type, etMin, zone) {
    var t = L.local(etMin, zone);
    if (type === "mobile") return inWin(t, W.mobile);
    if (type === "restaurant" || type === "prime") {
      return inWin(t, W.restaurant) && !inWin(t, W.lunchRush) && t < L.toMin(W.dinnerStart);
    }
    if (type === "primeLocal") return inWin(t, W.restaurantPrime);
    if (type === "rebooks" || type === "sweep") return t >= L.toMin(W.callbackEarliest) && t < L.toMin(W.dinnerStart);
    return false;
  };
  L.zonesFor = function (type, etMin) {
    return C.zones.filter(function (z) { return L.zoneOk(type, etMin, z); });
  };

  // ---------- Day builder ----------
  var PRIORITY = { prep: 1, wrap: 1, leads: 1, break: 6, mobile: 2, restaurant: 3, prime: 5, lunch: 6, practice: 6, callbacks: 7, sweep: 7 };

  L.buildDay = function (opts) {
    var day = opts.day; // 1 = Mon ... 5 = Fri
    var items = opts.items || [];
    // The rep's choices for suggested blocks: { alt: { practice: true, ... }, skip: [{ type, start, end }] }
    var choices = opts.choices || {}, useAlt = choices.alt || {}, alts = {};
    var step = C.slotMinutes, dayStart = L.toMin(C.dayStart), dayEnd = L.toMin(C.dayEnd);
    var template = (day === 4 || day === 5) ? C.thuFriDay : C.defaultDay;
    var slots = [];
    for (var t = dayStart; t < dayEnd; t += step) {
      var base = null;
      template.forEach(function (b) { if (t >= L.toMin(b.start) && t < L.toMin(b.end)) base = b.type; });
      slots.push({ start: t, end: t + step, base: base, type: base, fixed: null, moved: false });
    }
    // Fixed intervals
    var fixedList = [];
    var callbacks = [];
    items.forEach(function (it, idx) {
      // Callbacks don't block time: you dial them from inside your calling blocks,
      // and most don't pick up. They're shown beside the calendar instead.
      if (it.type === "callback") { callbacks.push(it); return; }
      fixedList.push({ start: it.start, end: it.end, label: it.label, kind: it.type, idx: idx, item: it });
      if (it.type === "meeting" && L.isDemo(it)) {
        var fu = L.demoKind(it) === "Follow-up";
        fixedList.push({ start: it.start - C.demoPrepMinutes, end: it.start, label: fu ? "Follow-up prep" : "Demo prep", kind: "prep", idx: idx });
        fixedList.push({ start: it.end, end: it.end + C.demoWrapMinutes, label: (fu ? "Follow-up" : "Demo") + " wrap-up: log it in Salesforce, send the follow-up email", kind: "post", idx: idx });
      }
    });
    slots.forEach(function (s) {
      fixedList.forEach(function (f) {
        // Meetings win over the prep and wrap-up time around other meetings.
        if (f.start < s.end && f.end > s.start && (!s.fixed || (f.kind !== "prep" && f.kind !== "post"))) s.fixed = f;
      });
      if (s.fixed) s.type = "fixed";
    });

    var notes = [];
    function free(s) { return !s.fixed; }
    function bestDial(s) {
      if (L.zonesFor("restaurant", s.start).length && s.start >= L.toMin("13:00")) return "restaurant";
      if (L.zonesFor("mobile", s.start).length) return "mobile";
      if (L.zonesFor("restaurant", s.start).length) return "restaurant";
      return "rebooks";
    }
    function lostSlots(type) { return slots.filter(function (s) { return s.base === type && s.fixed; }).length; }
    // A lunch on the rep's own calendar replaces the plan's lunch: the plan's lunch time becomes calling time.
    var ownLunch = items.some(function (it) { return it.type === "meeting" && it.lunch; });
    if (ownLunch) slots.forEach(function (s) { if (s.base === "lunch" && !s.fixed) s.type = bestDial(s); });

    // Ensure `need` slots of `type` inside [w0,w1). Prefers one consecutive run.
    function ensure(type, need, w0, w1, donors, eligible) {
      var have = slots.filter(function (s) { return s.type === type && s.start >= w0 && s.start < w1; });
      if (have.length >= need) return true;
      // release partial leftovers so the block can move as a unit
      var orig = slots.filter(function (s) { return s.base === type; });
      var center = orig.length ? (orig[0].start + orig[orig.length - 1].end) / 2 : (w0 + w1) / 2;
      have.forEach(function (s) { s.type = bestDial(s); });
      var cand = function (s) { return free(s) && s.start >= w0 && s.start < w1 && donors.indexOf(s.type) >= 0 && (!eligible || eligible(s)); };
      var runs = [];
      for (var i = 0; i + need <= slots.length; i++) {
        var run = slots.slice(i, i + need);
        if (!run.every(cand)) continue;
        var mid = (run[0].start + run[need - 1].end) / 2;
        var rank = run.reduce(function (a, s) { return a + (PRIORITY[s.type] || 0); }, 0);
        runs.push({ i: i, dist: Math.abs(mid - center), rank: rank });
      }
      runs.sort(function (a, b) { return a.dist - b.dist || a.rank - b.rank || a.i - b.i; });
      var best = runs[0];
      if (best) {
        // Second best: the nearest other time that doesn't overlap the best one.
        var second = runs.filter(function (r) { return r.i >= best.i + need || r.i + need <= best.i; })[0] || null;
        var pick = useAlt[type] && second ? second : best;
        var span = function (r) { return r ? { start: slots[r.i].start, end: slots[r.i + need - 1].end } : null; };
        alts[type] = { best: span(best), second: span(second), usingSecond: pick === second };
        for (var j = pick.i; j < pick.i + need; j++) { slots[j].type = type; slots[j].moved = true; slots[j].alt = pick === second; }
        return true;
      }
      // fall back to the nearest single slots
      var singles = slots.filter(cand).sort(function (a, b) { return Math.abs(a.start - center) - Math.abs(b.start - center); });
      if (singles.length < need) return false;
      singles.slice(0, need).forEach(function (s) { s.type = type; s.moved = true; });
      return true;
    }

    var R = C.reflow, cbNeed = R.minCallbackMinutes / step, lunchNeed = R.lunchMinutes / step;
    var templateAt = function (type) { return template.filter(function (b) { return b.type === type; })[0]; };
    var cbOrig = templateAt("rebooks"), swOrig = templateAt("sweep"), luOrig = templateAt("lunch");

    if (lostSlots("rebooks")) {
      var cw0 = L.toMin(R.morningCallbackWindow[0]), cw1 = L.toMin(R.morningCallbackWindow[1]);
      var ok1 = ensure("rebooks", cbNeed, cw0, cw1, ["mobile", "restaurant"]) || ensure("rebooks", cbNeed, cw0, cw1, ["mobile", "restaurant", "prep"]);
      if (!ok1) notes.push("No room for missed meeting rebooks before noon. Rebook no-shows first thing after your meetings.");
    }
    if (lostSlots("sweep")) {
      var ok2 = ensure("sweep", cbNeed, L.toMin(R.afternoonSweepWindow[0]), L.toMin(R.afternoonSweepWindow[1]), ["mobile", "restaurant", "prime"]);
      if (!ok2) notes.push("No room for the afternoon callback sweep. Fit today's callbacks in wherever you can.");
    }
    if (lostSlots("lunch") && !ownLunch) {
      var ok3 = ensure("lunch", lunchNeed, L.toMin(R.lunchWindow[0]), L.toMin(R.lunchWindow[1]), ["mobile", "restaurant"]);
      if (!ok3) notes.push("There's no free " + R.lunchMinutes + " minutes for lunch between " + L.t(L.toMin(R.lunchWindow[0])) + " and " + L.t(L.toMin(R.lunchWindow[1])) + ". Eat when you can.");
    }
    // Breaks: each covered break moves to the nearest free calling slot in the afternoon.
    var bw0 = L.toMin(R.breakWindow[0]), bw1 = L.toMin(R.breakWindow[1]), lostBreaks = 0;
    slots.forEach(function (s) {
      if (s.base !== "break" || !s.fixed || (s.fixed.item && s.fixed.item.lunch)) return;   // lunch covers this break
      var cand = slots.filter(function (x) {
        return free(x) && (x.type === "mobile" || x.type === "restaurant" || x.type === "prime") && x.start >= bw0 && x.start < bw1 &&
          !slots.some(function (y) { return y.type === "break" && Math.abs(y.start - x.start) < 60; });   // keep breaks an hour apart
      }).sort(function (a, b) { return Math.abs(a.start - s.start) - Math.abs(b.start - s.start) || (PRIORITY[a.type] - PRIORITY[b.type]); })[0];
      if (cand) { cand.type = "break"; cand.moved = true; } else lostBreaks++;
    });
    if (lostBreaks) notes.push("Meetings took " + (lostBreaks === 1 ? "one of your breaks" : "both of your breaks") + ". Step away for 15 minutes between meetings if you can.");
    // Cold call bot practice: if a meeting covers it, move it to the nearest free half hour in the morning.
    // It's a lower priority than calling, so it's never moved into the afternoon.
    if (lostSlots("practice")) {
      var ok4 = ensure("practice", R.practiceMinutes / step, L.toMin(R.practiceWindow[0]), L.toMin(R.practiceWindow[1]), ["mobile", "restaurant"]);
      if (!ok4) notes.push("No free half hour for cold call bot practice this morning, so it's off today's plan. Do it if a morning meeting ends early.");
    }
    if (lostSlots("leads") && lostSlots("leads") === slots.filter(function (s) { return s.base === "leads"; }).length) {
      notes.push("Your lead-cleaning time is taken. Clean today's leads before you log off.");
    }
    // Prime time: move displaced prime minutes onto mobile time where a zone's restaurant line is in its window.
    var primeLost = lostSlots("prime");
    if (primeLost) {
      var primeOrig = slots.filter(function (s) { return s.base === "prime"; });
      var pc = (primeOrig[0].start + primeOrig[primeOrig.length - 1].end) / 2;
      var donors = slots.filter(function (s) {
        return free(s) && s.type === "mobile" && L.zonesFor("restaurant", s.start).length;
      }).sort(function (a, b) { return Math.abs(a.start - pc) - Math.abs(b.start - pc); });
      var moved = donors.slice(0, primeLost);
      moved.forEach(function (s) {
        s.type = C.zones.some(function (z) { return L.zoneOk("primeLocal", s.start, z) && L.zoneOk("restaurant", s.start, z); }) ? "prime" : "restaurant";
        s.moved = true;
      });
      if (moved.length < primeLost) notes.push("Meetings took " + L.dur((primeLost - moved.length) * step) + " of restaurant prime time that couldn't be moved.");
    }
    // Any dialing slot where no zone is reachable becomes the best type for that time.
    slots.forEach(function (s) {
      if (free(s) && (s.type === "mobile" || s.type === "restaurant" || s.type === "prime") && !L.zonesFor(s.type, s.start).length) {
        s.type = bestDial(s); s.moved = true;
      }
    });
    if (lostSlots("prep") === slots.filter(function (s) { return s.base === "prep"; }).length && lostSlots("prep") > 0) {
      notes.push("Your prep time is taken. Build your callback list before your first meeting.");
    }
    if (lostSlots("wrap") && lostSlots("wrap") === slots.filter(function (s) { return s.base === "wrap"; }).length) {
      notes.push("Your wrap-up time is taken. Check today's dispositions and set tomorrow's reminders before you log off.");
    }

    // Blocks the rep chose to skip: the time stays open on the plan.
    (choices.skip || []).forEach(function (k) {
      slots.forEach(function (s) {
        if (!s.fixed && s.type === k.type && s.start >= k.start && s.start < k.end) { s.skipped = s.type; s.type = "skipped"; }
      });
    });

    return { slots: slots, notes: notes, fixedList: fixedList, callbacks: callbacks, template: template, alts: alts };
  };

  // Revenue generating activity: talking to prospects. Calling blocks, demos and follow-ups.
  L.isRGA = function (slot) {
    if (slot.fixed) return slot.fixed.kind === "meeting" && !!slot.fixed.item && L.isDemo(slot.fixed.item);
    var bt = C.blockTypes[slot.type];
    return !!(bt && bt.rga);
  };
  L.rgaSummary = function (plan) {
    var rga = 0, non = 0;
    plan.slots.forEach(function (s) { if (L.isRGA(s)) rga += C.slotMinutes; else non += C.slotMinutes; });
    return { rga: rga, non: non, share: rga / Math.max(1, rga + non) };
  };

  // RGA from what's actually on the calendar right now: calling blocks the rep has booked
  // (minus meetings inside them) plus demos and follow-ups. calBlocks: [{start,end,kind}], items: counted events.
  L.currentRGA = function (calBlocks, items) {
    var d0 = L.toMin(C.dayStart), d1 = L.toMin(C.dayEnd), n = d1 - d0;
    var rga = new Array(n), busy = new Array(n);
    function mark(arr, a, b, v) { for (var t = Math.max(a, d0); t < Math.min(b, d1); t++) arr[t - d0] = v; }
    (items || []).forEach(function (it) {
      if (it.type !== "meeting") return;
      mark(busy, it.start, it.end, true);
      if (L.isDemo(it)) mark(rga, it.start, it.end, true);
    });
    (calBlocks || []).forEach(function (b) {
      if (b.kind === "other") return;
      for (var t = Math.max(b.start, d0); t < Math.min(b.end, d1); t++) if (!busy[t - d0]) rga[t - d0] = true;
    });
    var m = 0; for (var i = 0; i < n; i++) if (rga[i]) m++;
    return { rga: m, total: n, share: m / n };
  };

  // Group slots into calendar blocks. Same type in a row = one block, even when the
  // time zones being called change partway through; whoLine explains when each zone starts.
  L.blocks = function (plan) {
    var out = [];
    plan.slots.forEach(function (s) {
      // Mobile and restaurant time always merges; for other blocks, "(moved)" starts a new block.
      var key = s.fixed ? "fixed:" + s.fixed.kind + ":" + s.fixed.idx : s.skipped ? "skipped:" + s.skipped :
        s.type + ((s.type === "mobile" || s.type === "restaurant") ? "" : "|" + s.moved + "|" + !!s.alt);
      var last = out[out.length - 1];
      var b;
      if (last && last.key === key && last.end === s.start) { b = last; b.end = s.end; b.moved = b.moved || s.moved; }
      else { b = { key: key, start: s.start, end: s.end, type: s.fixed ? "fixed" : s.type, fixed: s.fixed, moved: s.moved, alt: !!s.alt, skipped: s.skipped || null, base: s.base, zones: [], zoneRanges: {} }; out.push(b); }
      if (s.fixed || s.skipped) return;
      L.zonesFor(s.type === "prime" ? "prime" : s.type, s.start).forEach(function (z) {
        var r = b.zoneRanges[z.name];
        if (!r) { b.zoneRanges[z.name] = [s.start, s.end]; b.zones.push(z.name); }
        else r[1] = s.end;
      });
    });
    out.forEach(function (b) {
      b.zones = C.zones.map(function (z) { return z.name; }).filter(function (n) { return b.zones.indexOf(n) >= 0; });
    });
    return out;
  };

  L.whoLine = function (b) {
    var t = b.type, names = b.zones;
    if (!names.length) return "";
    var zs = C.zones.filter(function (z) { return names.indexOf(z.name) >= 0; });
    var parts = zs.map(function (z) {
      var r = (b.zoneRanges && b.zoneRanges[z.name]) || [b.start, b.end];
      var txt = z.name + " " + L.fmtRange(L.local(r[0], z), L.local(r[1], z)) + " local";
      var ab = " " + L.view.abbr + ")";
      if (r[0] > b.start && r[1] < b.end) txt += " (" + L.tr(r[0], r[1]) + ab;
      else if (r[0] > b.start) txt += " (from " + L.t(r[0]) + ab;
      else if (r[1] < b.end) txt += " (until " + L.t(r[1]) + ab;
      return txt;
    });
    var what = t === "mobile" ? "mobiles" : (t === "restaurant" || t === "prime") ? "restaurants" : "owners";
    var lunchy = (t === "rebooks" || t === "sweep") ? zs.filter(function (z) { return inWin(L.local(b.start, z), W.lunchRush); }) : [];
    var extra = lunchy.length ? " (" + lunchy.map(function (z) { return z.name; }).join(", ") + ": mobiles only, it's lunch rush there)" : "";
    return "Calling " + names.join(" + ") + " " + what + ": " + parts.join("; ") + extra;
  };

  // ---------- Dials and expected meetings ----------
  L.estimate = function (plan, callbacksDue, dialTarget) {
    var rates = C.bookingRatePerDial;
    var blocks = L.blocks(plan).filter(function (b) { return b.type !== "fixed" && C.blockTypes[b.type] && C.blockTypes[b.type].dials; });
    var agreed = (plan.callbacks || []).length;
    blocks.forEach(function (b) { b.cap = (b.end - b.start) / 60 * C.dialsPerHour; b.used = 0; b.cbUsed = 0; });
    var capacity = blocks.reduce(function (a, b) { return a + b.cap; }, 0);
    var callbackFixedDials = agreed; // one dial each, at their fixed time
    var cbNeeded = Math.max(0, callbacksDue) * C.dialsPerCallbackToday;
    var target = Math.max(0, dialTarget);
    var remainingTarget = Math.max(0, target - callbackFixedDials);
    // 1) callback dials into callback blocks, in time order
    var cbLeft = Math.min(cbNeeded, remainingTarget);
    blocks.forEach(function (b) {
      if (b.type !== "rebooks" && b.type !== "sweep") return;
      var x = Math.min(cbLeft, b.cap); b.cbUsed = x; b.used = x; cbLeft -= x;
    });
    var cbPlaced = Math.min(cbNeeded, remainingTarget) - cbLeft;
    // callbacks that didn't fit in callback blocks go into other blocks
    blocks.forEach(function (b) {
      if (cbLeft <= 0) return;
      var x = Math.min(cbLeft, b.cap - b.used); b.cbUsed += x; b.used += x; cbLeft -= x; cbPlaced += x;
    });
    var cold = Math.max(0, remainingTarget - cbPlaced);
    var freeCap = blocks.reduce(function (a, b) { return a + (b.cap - b.used); }, 0);
    var coldPlaced = Math.min(cold, freeCap);
    blocks.forEach(function (b) {
      var share = freeCap ? (b.cap - b.used) / freeCap : 0;
      b.coldUsed = coldPlaced * share; b.used += b.coldUsed;
    });
    var rows = {};
    function add(label, dials, rate) {
      if (dials <= 0.0001) return;
      if (!rows[label]) rows[label] = { label: label, dials: 0, rate: rate, expected: 0 };
      rows[label].dials += dials; rows[label].expected += dials * rate;
    }
    if (callbackFixedDials && target > 0) add("Agreed callbacks", Math.min(callbackFixedDials, target), rates.agreedCallback);
    blocks.forEach(function (b) {
      add("Callbacks", b.cbUsed, rates.callback);
      var key = C.blockTypes[b.type].rate;
      var spare = b.type === "sweep" || b.type === "rebooks";
      var r = spare ? rates.mobileBlock : rates[key];
      var label = spare ? "Spare rebook time (dial mobiles)" : C.blockTypes[b.type].label;
      if (b.type === "prime" && !b.zones.some(function (zn) {
        var z = C.zones.filter(function (q) { return q.name === zn; })[0];
        return L.zoneOk("primeLocal", b.start, z);
      })) { r = rates.restaurantBlock; }
      add(label, b.coldUsed, r);
    });
    var list = Object.keys(rows).map(function (k) { return rows[k]; });
    var dials = list.reduce(function (a, r) { return a + r.dials; }, 0);
    var expected = list.reduce(function (a, r) { return a + r.expected; }, 0);
    var maxDials = capacity + callbackFixedDials;
    return {
      capacity: Math.floor(maxDials), dials: dials, expected: expected, rows: list,
      overCapacity: target > maxDials + 0.5, avgRate: dials ? expected / dials : 0,
      callingMinutes: blocks.reduce(function (a, b) { return a + (b.end - b.start); }, 0)
    };
  };
  // ---------- Callbacks ----------
  L.addBusinessDays = function (date, n) {
    var d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var added = 0;
    while (added < n) { d.setDate(d.getDate() + 1); var w = d.getDay(); if (w !== 0 && w !== 6) added++; }
    return d;
  };
  L.fmtDate = function (d) {
    return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  };
  // n is 1-based callback number. Returns windows in local time and ET, clipped to the rep's day.
  L.callbackWindow = function (line, zone, n) {
    var pref, full;
    if (line === "mobile") { full = W.mobile; pref = n % 2 === 1 ? ["10:30", "12:00"] : ["12:00", "14:00"]; }
    else { full = W.restaurant; pref = n % 2 === 1 ? W.restaurantPrime : ["13:00", "15:30"]; }
    var d0 = L.toMin(C.dayStart), d1 = L.toMin(C.dayEnd);
    function clip(w) {
      var a = Math.max(L.et(L.toMin(w[0]), zone), d0), b = Math.min(L.et(L.toMin(w[1]), zone), d1);
      return b - a >= 30 ? { etStart: a, etEnd: b } : null;
    }
    var c = clip(pref), fallback = false;
    if (!c) { c = clip(full); fallback = true; }
    if (!c) return null;
    return {
      etStart: c.etStart, etEnd: c.etEnd, localStart: L.local(c.etStart, zone), localEnd: L.local(c.etEnd, zone),
      part: fallback ? (line === "mobile" ? "Midday" : "Afternoon") : line === "mobile" ? (n % 2 === 1 ? "Morning" : "Afternoon") : (n % 2 === 1 ? "Late afternoon" : "Early afternoon"),
      fallback: fallback
    };
  };
  L.windowText = function (w, zone) {
    if (!w) return "No good window inside your " + L.tr(L.toMin(C.dayStart), L.toMin(C.dayEnd)) + " day. Ask your manager.";
    var s = L.fmtRange(w.localStart, w.localEnd) + " " + zone.short;
    if (zone.offsetFromET * 60 !== L.view.shift) s += " (" + L.tr(w.etStart, w.etEnd) + " " + L.view.abbr + ")";
    return s;
  };

  // ---------- Calendar (pure helpers) ----------
  // Same word matching as the Demo Reminders script: lowercase, punctuation becomes spaces,
  // whole words only, plural "s" allowed ("Follow-Up:" matches "follow up").
  L.norm = function (s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); };
  L.hasWord = function (text, words) {
    var t = " " + L.norm(text) + " ";
    return (words || []).some(function (w) { var n = L.norm(w); return n && new RegExp(" " + n + "s? ").test(t); });
  };
  // item: a My day item (calendar items carry .demo from their guest list) or a plain label.
  L.isDemo = function (item) {
    if (item && typeof item === "object") {
      if (item.demo != null) return item.demo;
      item = item.label;
    }
    return L.hasWord(item, C.demoTitleKeywords) || L.hasWord(item, C.followUpWords);
  };
  L.demoKind = function (item) {
    if (!L.isDemo(item)) return null;
    var label = typeof item === "object" ? item.label : item;
    return L.hasWord(label, C.followUpWords) ? "Follow-up" : "Demo";
  };
  // Guests outside the company who haven't declined (same as the reminders script).
  L.externalGuests = function (ev) {
    return (ev.attendees || []).filter(function (a) {
      if (a.self || a.resource || !a.email || a.responseStatus === "declined") return false;
      var e = a.email.toLowerCase();
      return !C.internalDomains.some(function (d) { return e.slice(-(d.length + 1)) === "@" + d.toLowerCase(); });
    });
  };
  // Date -> { ymd, weekday (0-6), min } on the plan clock (ET), or in tz if given.
  L.tzParts = function (date, tz) {
    var f = new Intl.DateTimeFormat("en-US", { timeZone: tz || C.planTimeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    var p = {}; f.formatToParts(date).forEach(function (x) { p[x.type] = x.value; });
    var wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
    return { ymd: p.year + "-" + p.month + "-" + p.day, weekday: wd, min: Number(p.hour) * 60 + Number(p.minute) };
  };
  // Monday-Friday dates (YYYY-MM-DD, rep's calendar time zone) for the week to plan. Weekends plan next week.
  L.planWeek = function (now) {
    var t = L.tzParts(now, L.repZone);
    var base = new Date(Date.UTC(+t.ymd.slice(0, 4), +t.ymd.slice(5, 7) - 1, +t.ymd.slice(8, 10)));
    var shift = t.weekday === 0 ? 1 : t.weekday === 6 ? 2 : 1 - t.weekday;
    var out = {};
    for (var i = 0; i < 5; i++) {
      var d = new Date(base); d.setUTCDate(base.getUTCDate() + shift + i);
      out[i + 1] = d.toISOString().slice(0, 10);
    }
    return out;
  };
  // Today (if it's a weekday) and the next business day, as YYYY-MM-DD in the rep's calendar time zone.
  // On a weekend: the next two business days.
  L.planDays = function (now) {
    var t = L.tzParts(now, L.repZone);
    var base = new Date(Date.UTC(+t.ymd.slice(0, 4), +t.ymd.slice(5, 7) - 1, +t.ymd.slice(8, 10)));
    var out = [], d = new Date(base);
    if (t.weekday >= 1 && t.weekday <= 5) out.push(t.ymd);
    while (out.length < 2) {
      d.setUTCDate(d.getUTCDate() + 1);
      var w = d.getUTCDay();
      if (w >= 1 && w <= 5) out.push(d.toISOString().slice(0, 10));
    }
    return out;
  };
  L.weekdayOf = function (ymd) { return new Date(ymd + "T12:00:00Z").getUTCDay(); };

  // A Google Calendar event -> a My day item, or { skip: reason }.
  L.eventToItem = function (ev) {
    if (!ev || ev.status === "cancelled") return { skip: "cancelled" };
    if (ev.eventType === "workingLocation") return { skip: "location" };
    var me = (ev.attendees || []).filter(function (a) { return a.self; })[0];
    if (me && me.responseStatus === "declined") return { skip: "declined" };
    var titled = ev.summary || "";
    var isReminder = (C.callbackRules.reminderText || []).some(function (x) { return titled.toUpperCase().indexOf(String(x).toUpperCase()) >= 0; });
    if ((ev.description || "").indexOf(C.confirmCall.tag) >= 0 && ev.start && ev.start.dateTime) {
      var ca = L.tzParts(new Date(ev.start.dateTime)), cz = L.tzParts(new Date(ev.end.dateTime));
      var priv = (ev.extendedProperties && ev.extendedProperties["private"]) || {};
      return { confirm: { date: ca.ymd, start: ca.min, end: cz.ymd === ca.ymd ? cz.min : 24 * 60, demoId: priv.rpConfirm || null } };
    }
    var ownBlock = !isReminder && !L.externalGuests(ev).length && L.hasWord(titled, C.callBlockWords);
    if (((ev.description || "").indexOf(C.calendarBlockTag) >= 0 || ownBlock) && ev.start && ev.start.dateTime) {
      var ba = L.tzParts(new Date(ev.start.dateTime)), bb = L.tzParts(new Date(ev.end.dateTime));
      return { block: { date: ba.ymd, start: ba.min, end: bb.ymd === ba.ymd ? bb.min : 24 * 60, kind: L.blockKind(titled) } };
    }
    if (!ev.start || !ev.start.dateTime) {
      return { allDay: true, label: ev.summary || "All-day event", date: ev.start && ev.start.date, outOfOffice: ev.eventType === "outOfOffice" };
    }
    var a = L.tzParts(new Date(ev.start.dateTime)), b = L.tzParts(new Date(ev.end.dateTime));
    var end = b.ymd === a.ymd ? b.min : 24 * 60;
    if (end <= a.min) return { skip: "zero-length" };
    var label = ev.summary || (ev.eventType === "outOfOffice" ? "Out of office" : "Busy");
    var type = L.isCallbackEvent(ev, label) ? "callback" : "meeting";
    // The rep's own lunch: no outside guests and a lunch word in the title.
    var lunch = type === "meeting" && !L.externalGuests(ev).length && L.hasWord(label, C.lunchWords);
    // Events marked "free" don't block time, except callbacks (Nooks marks its reminders free) and lunch.
    if (ev.transparency === "transparent" && type !== "callback" && !lunch) return { skip: "free" };
    var demo = type === "meeting" && L.externalGuests(ev).length > 0 && !L.hasWord(label, C.skipWords);
    return { item: { id: ev.id, date: a.ymd, start: a.min, end: type === "callback" ? a.min + 15 : end, label: label, type: type, source: "calendar", demo: demo, lunch: lunch, link: ev.htmlLink || null } };
  };

  // A calling block as a Google Calendar event, created by the site (Calendar API events.insert).
  // Always "Show as: Free" (transparent), so demos can still be booked on top of it.
  // ymd = YYYY-MM-DD, start/end = minutes ET (Google shows it on the rep's own clock).
  L.blockEvent = function (o) {
    function p(n) { return (n < 10 ? "0" : "") + n; }
    function t(min) { return { dateTime: o.ymd + "T" + p(Math.floor(min / 60)) + ":" + p(min % 60) + ":00", timeZone: C.planTimeZone }; }
    return { summary: o.title, description: o.details || "", start: t(o.start), end: t(o.end), transparency: "transparent" };
  };

  // Google Calendar "add event" link (callback plan only). ymd = YYYY-MM-DD, start/end = minutes ET.
  L.gcalLink = function (o) {
    function p(n) { return (n < 10 ? "0" : "") + n; }
    function f(min) { return o.ymd.replace(/-/g, "") + "T" + p(Math.floor(min / 60)) + p(min % 60) + "00"; }
    return "https://calendar.google.com/calendar/render?action=TEMPLATE" +
      "&text=" + encodeURIComponent(o.title) +
      "&dates=" + f(o.start) + "/" + f(o.end) +
      "&details=" + encodeURIComponent(o.details || "") +
      "&ctz=" + encodeURIComponent(C.planTimeZone);
  };
  L.ymdLocal = function (d) {
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  };

  // Callback rules (config.callbackRules):
  //   "REMINDER - " anywhere in the title (Nooks reminders): always a callback.
  //   "Callback" / "Call Back": a callback when there are no outside guests.
  //   "Call": a callback only when nobody else is invited.
  L.isCallbackEvent = function (ev, label) {
    var R = C.callbackRules || {}, t = String(label || ev.summary || "");
    if ((R.reminderText || []).some(function (x) { return t.toUpperCase().indexOf(String(x).toUpperCase()) >= 0; })) return true;
    var others = (ev.attendees || []).filter(function (a) { return !a.self && !a.resource && a.responseStatus !== "declined"; });
    if (!L.externalGuests(ev).length && L.hasWord(t, R.callbackWords)) return true;
    if (!others.length && L.hasWord(t, R.callWords)) return true;
    return false;
  };

  // What kind of calling time a calendar block is, from its title.
  L.blockKind = function (label) {
    var t = L.norm(label);
    if (/\b(practice|bot|clean leads|leads|wrap up|prep)\b/.test(t) && !/\bcall/.test(t.replace(/cold call bot/, ""))) return "other";
    if (/\bmobile/.test(t)) return "mobile";
    if (/\brestaurant/.test(t)) return "restaurant";
    return "flex";   // callback blocks and a rep's own "Call block": any kind of call
  };
  // Tasks vs. calling time. cap = minutes of { mobile, restaurant, flex } calling time.
  L.taskCheck = function (o) {
    var dph = C.dialsPerHour, r = C.bookingRatePerDial;
    var capM = o.cap.mobile / 60 * dph, capR = o.cap.restaurant / 60 * dph, flex = o.cap.flex / 60 * dph;
    var mFit = Math.min(o.mobileTasks, capM), rFit = Math.min(o.restaurantTasks, capR);
    var mFlex = Math.min(o.mobileTasks - mFit, flex); flex -= mFlex;
    var rFlex = Math.min(o.restaurantTasks - rFit, flex); flex -= rFlex;
    var mDone = mFit + mFlex, rDone = rFit + rFlex;
    var spare = (capM - mFit) + (capR - rFit) + flex;
    return {
      mobile: { tasks: o.mobileTasks, capacity: Math.floor(capM), done: Math.floor(mDone), short: Math.ceil(o.mobileTasks - mDone) },
      restaurant: { tasks: o.restaurantTasks, capacity: Math.floor(capR), done: Math.floor(rDone), short: Math.ceil(o.restaurantTasks - rDone) },
      flexCapacity: Math.floor(o.cap.flex / 60 * dph),
      callbacks: o.callbacks,
      dials: Math.round(mDone + rDone + o.callbacks),
      idleMinutes: Math.floor(spare / dph * 60),
      // Open dials left on the calendar, by kind, and what filling them would book.
      spare: { mobile: Math.floor(capM - mFit), restaurant: Math.floor(capR - rFit), flex: Math.floor(flex) },
      spareMeetings: (capM - mFit) * r.mobileBlock + (capR - rFit) * r.restaurantBlock + flex * r.mobileBlock,
      shortMeetings: (o.mobileTasks - mDone) * r.mobileBlock + (o.restaurantTasks - rDone) * r.restaurantBlock,
      expected: mDone * r.mobileBlock + rDone * r.restaurantBlock + o.callbacks * r.callback
    };
  };


  // ---------- Confirm calls before demos ----------
  // One per demo: minutesBefore the demo, or the nearest open time before it if the rep is busy then
  // (meetings, demo prep, wrap-up, lunch and breaks are busy; calling blocks aren't). Only if nothing fits before
  // does it go later, and never into the demo's own prep. onCal: confirm calls already on the calendar
  // ({ start, end, demoId }); those keep the time the rep gave them.
  L.confirmCalls = function (plan, onCal) {
    var K = C.confirmCall, step = C.slotMinutes, len = K.minutes, d0 = L.toMin(C.dayStart);
    var busy = plan.fixedList.map(function (f) { return [f.start, f.end]; });
    plan.slots.forEach(function (s) { if (s.type === "lunch" || s.type === "break") busy.push([s.start, s.end]); });   // away from the phone
    var free = function (t) { return t >= d0 && !busy.some(function (b) { return t < b[1] && t + len > b[0]; }); };
    var demos = plan.fixedList.filter(function (f) { return f.kind === "meeting" && f.item && K.kinds.indexOf(L.demoKind(f.item)) >= 0; })
      .sort(function (a, b) { return a.start - b.start; });
    var left = (onCal || []).slice(), out = [];
    // Already on the calendar: matched by demo id, otherwise to the next demo after it.
    demos.forEach(function (d) {
      var i = -1;
      left.forEach(function (c, j) { if (i < 0 && c.demoId && c.demoId === d.item.id) i = j; });
      if (i < 0) left.forEach(function (c, j) { if (i < 0 && !c.demoId && c.start < d.start && !demos.some(function (o) { return o.start > c.start && o.start < d.start; })) i = j; });
      if (i < 0) return;
      var c = left.splice(i, 1)[0];
      out.push({ start: c.start, end: c.end, demo: d.item, onCal: true, moved: false });
      busy.push([c.start, c.end]);
    });
    demos.forEach(function (d) {
      if (out.some(function (o) { return o.demo === d.item; })) return;
      var want = d.start - K.minutesBefore, latest = d.start - C.demoPrepMinutes - len, t = null, x;
      for (x = want; x >= d0; x -= step) if (free(x)) { t = x; break; }
      if (t == null) for (x = want + step; x <= latest; x += step) if (free(x)) { t = x; break; }
      if (t == null) return;
      out.push({ start: t, end: t + len, demo: d.item, onCal: false, moved: t !== want });
      busy.push([t, t + len]);
    });
    return out.sort(function (a, b) { return a.start - b.start; });
  };
  // A confirm call as a Google Calendar event (Free, tagged, linked to its demo by id).
  L.confirmEvent = function (o) {
    var ev = L.blockEvent({ ymd: o.ymd, start: o.start, end: o.end, title: C.confirmCall.title.replace("{meeting}", o.demo.label),
      details: C.confirmCall.doThis.map(function (x) { return x.replace("{time}", o.time); }).join("\n") + "\n\n" + C.confirmCall.tag });
    if (o.demo.id) ev.extendedProperties = { "private": { rpConfirm: String(o.demo.id) } };
    return ev;
  };

  // ---------- Gameplan for the manager dashboard ----------
  // The day as the rep chose it, as blocks: s/e = minutes ET, k = kind (for color), l = label,
  // rga, cal = a suggested block that's already on their Google Calendar. Meetings are sent only as
  // "Demo", "Follow-up", "Meeting" or "Lunch", and callbacks only as times: no titles, no names.
  L.gameplan = function (plan, calBlocks) {
    var blocks = L.blocks(plan).map(function (b) {
      var o = { s: b.start, e: b.end };
      if (b.type === "fixed") {
        var f = b.fixed, dk = f.item && L.demoKind(f.item);
        if (f.kind === "prep" || f.kind === "post") { o.k = "admin"; o.l = (f.kind === "prep" ? "Prep" : "Wrap-up"); o.rga = false; }
        else if (f.item && f.item.lunch) { o.k = "lunch"; o.l = "Lunch"; o.rga = false; }
        else if (dk) { o.k = "demo"; o.l = dk; o.rga = true; }
        else { o.k = "fixed"; o.l = "Meeting"; o.rga = false; }
      } else if (b.skipped) {
        o.k = "skipped"; o.l = "Skipped: " + C.blockTypes[b.skipped].label; o.rga = false;
      } else {
        var bt = C.blockTypes[b.type];
        o.k = b.type; o.l = bt.label + (b.alt ? " (second best)" : b.moved ? " (moved)" : ""); o.rga = !!bt.rga;
        if (bt.dials || b.type === "practice" || b.type === "leads") {
          o.cal = (calBlocks || []).some(function (x) { return x.start <= b.start && x.end >= b.end; });
        }
      }
      return o;
    });
    var cbs = (plan.callbacks || []).map(function (it) { return it.start; }).sort(function (a, b) { return a - b; });
    return { blocks: blocks, callbacks: cbs };
  };

  window.RP = L;
  if (typeof document === "undefined" || !document.getElementById("panel-how")) return;

  // =====================================================================
  // UI HELPERS
  // =====================================================================
  function $(id) { return document.getElementById(id); }
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] == null) return;
      if (k === "class") e.className = attrs[k];
      else if (k === "text") e.textContent = attrs[k];
      else if (k === "html") e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === "string" ? document.createTextNode(c) : c); });
    return e;
  }
  function q(s) { return "\u201c" + s + "\u201d"; }
  function pct(x, d) { return (x * 100).toFixed(d == null ? 0 : d) + "%"; }
  var SYS = ["Salesforce", "Salesloft", "Nooks", "You"];
  function tag(sys) { return el("span", { class: "tag sys-" + sys, text: sys }); }
  var R = {}; C.tempRejectReasons.forEach(function (r) { R[r.name] = r.name; });
  function reason(name) { if (!R[name]) console.warn("Unknown reason", name); return name; }

  // =====================================================================
  // TAB 1
  // =====================================================================
  function renderAutoBox() {
    var b = $("auto-box");
    b.appendChild(el("h2", { text: "Two things happen automatically" }));
    b.appendChild(el("ol", null, [
      el("li", { html: "You book a demo in Salesforce \u2192 <strong>every</strong> contact on that account is removed from their Salesloft cadences." }),
      el("li", { html: "You log " + q("Connected with DM") + " in Nooks (any sentiment) \u2192 <strong>only that one contact</strong> is removed from their cadence. Every other contact on the account (the restaurant line, another mobile, another owner) keeps getting called." })
    ]));
    b.appendChild(el("p", { text: "Everything else is up to you. If an owner's answer applies to the whole restaurant, you remove the other contacts yourself." }));
  }

  var FLOW = [
    { id: "1", sys: "Salesforce", title: "An account is assigned to you", body: ["Accounts are restaurants. Once one is on your name in Salesforce, it's yours to work."] },
    { id: "2", sys: "Salesloft", title: "Its contacts go into cadences", body: ["A cadence is a scheduled series of calls and emails to one contact. Owner mobiles go into the mobile cadence. The restaurant's main line goes into the restaurant cadence.", "One account can have several contacts in cadences at the same time."] },
    { id: "3", sys: "Nooks", title: "You call and log a disposition and a sentiment", body: ["Disposition = who you reached. Sentiment = what happened. What you do next depends on the outcome below.", "Decision-maker (DM): the owner, partner or GM who can say yes. Gatekeeper: anyone else who answers."] }
  ];
  var OUTCOMES = [
    { id: "3a", sys: "Salesforce", auto: true, title: "Demo booked", log: "Connected with DM \u203a Demo Scheduled",
      body: ["Book the demo in Salesforce.", "Automatic: every contact on the account leaves their cadence. You're done prospecting this account."] },
    { id: "3b", sys: "You", auto: true, title: "Owner said no", log: "Connected with DM \u203a Not Interested, Timing Not Right, Fully Booked or Using Competitor",
      body: ["Automatic: only that contact leaves their cadence. The others keep going.", "If the no applies to the whole restaurant, remove the other contacts from their Salesloft cadences yourself, then Temporarily Reject the account with the matching reason.", "If someone else could still say yes, leave that contact's cadence running."] },
    { id: "3c", sys: "Nooks", auto: true, title: "Owner talked but didn't decide", log: "Connected with DM \u203a Gave Callback Time, Send Info Via Email or Hung Up Before Pitch",
      body: ["Automatic: only that contact leaves their cadence, and Salesforce marks the account DM Connect.", "Make 5 callbacks with Nooks reminders (see the 5-callback rule). If you reach them, log that call and start over.", "After 5 unanswered callbacks, remove any other contacts still in cadences (unless one is worth working), then Temporarily Reject with " + q("DM Connect, Failed to Reconnect") + "."] },
    { id: "3d", sys: "Nooks", title: "Gatekeeper", log: "Gatekeeper \u203a the matching sentiment",
      body: ["Nothing is removed. The cadence keeps going.", "Get the owner's name, when they're in and a better number."] },
    { id: "3e", sys: "Nooks", title: "No answer or voicemail", log: "No Answer or Left Voicemail",
      body: ["Nothing is removed. The cadence keeps going."] },
    { id: "3f", sys: "Salesloft", title: "Bad number", log: "Bad Number \u203a Wrong Number or Not In Service",
      body: ["If the contact has another number, keep going. If not, remove the contact."] },
    { id: "3g", sys: "Salesforce", title: "Asked not to be called", log: "Gatekeeper or Connected with DM \u203a Asked Not to Be Called",
      body: ["Remove the contact from all cadences right away and mark them Do Not Call in Salesforce."] },
    { id: "3h", sys: "Salesforce", title: "Cadence ended, never reached the owner",
      body: ["If no other contacts are still in a cadence, Temporarily Reject with " + q("GK Connect, Unable to Reach DM") + " if someone picked up, or " + q("Unable to connect to a human") + " if no one did."] },
    { id: "3i", sys: "Salesforce", title: "Never sell to this restaurant", body: ["For example, it closed for good. Mark the account Does Not Qualify. This is permanent."] },
    { id: "3j", sys: "Salesloft", title: "Demo no-show", body: C.noShowStep }
  ];

  function flowNode(step) {
    var wrapper = el("div", { class: "flow-step", id: "flow-" + step.id });
    var detail = el("div", { class: "flow-detail", hidden: "" });
    if (step.log) detail.appendChild(el("p", { html: "<strong>Log it as:</strong> " + step.log }));
    step.body.forEach(function (t) { detail.appendChild(el("p", { text: t })); });
    var btn = el("button", { class: "flow-node", type: "button", "aria-expanded": "false" }, [
      tag(step.sys),
      el("span", null, [el("span", { class: "title", text: step.title }), step.auto ? el("span", { class: "auto-flag", text: "Automatic" }) : null]),
      el("span", { class: "chev", "aria-hidden": "true", text: "+" })
    ]);
    btn.addEventListener("click", function () {
      var open = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!open));
      btn.querySelector(".chev").textContent = open ? "+" : "\u2212";
      if (open) detail.setAttribute("hidden", ""); else detail.removeAttribute("hidden");
    });
    wrapper.appendChild(btn); wrapper.appendChild(detail);
    return wrapper;
  }
  function renderFlow() {
    var f = $("flow");
    FLOW.forEach(function (s, i) {
      f.appendChild(flowNode(s));
      f.appendChild(el("div", { class: "flow-arrow", "aria-hidden": "true" }));
    });
    var grid = el("div", { class: "flow-outcomes" });
    OUTCOMES.forEach(function (s) { grid.appendChild(flowNode(s)); });
    f.appendChild(grid);
    $("compare").appendChild(el("div", null, [
      el("h3", { text: "Temporarily Reject" }),
      el("p", { text: "You're done for now. The account comes off your name and goes back out in " + C.tempRejectRedistributionLabel + ", maybe to you, maybe to someone else." }),
      el("p", { html: "<strong>Example:</strong> the owner said they're too busy until after the holidays." })
    ]));
    $("compare").appendChild(el("div", { class: "dnq" }, [
      el("h3", { text: "Does Not Qualify" }),
      el("p", { text: "Never sell to this restaurant. It's removed for good. Not a stronger \u201cno\u201d." }),
      el("p", { html: "<strong>Example:</strong> the restaurant has closed permanently." })
    ]));
  }
  function highlightFlow(id) {
    document.querySelectorAll(".flow-highlight").forEach(function (n) { n.classList.remove("flow-highlight"); });
    var n = $("flow-" + id); if (!n) return;
    n.classList.add("flow-highlight");
    var btn = n.querySelector(".flow-node");
    if (btn.getAttribute("aria-expanded") !== "true") btn.click();
    n.scrollIntoView({ block: "center" });
    btn.focus({ preventScroll: true });
  }

  function countsPill(c) { return el("span", { class: "pill pill-" + c.replace(/\s/g, ""), text: c }); }
  function renderCheat() {
    var box = $("cheat");
    function table(list) {
      var tb = el("tbody");
      list.forEach(function (d) {
        var sents = d.sentiments.length ? d.sentiments : [null];
        sents.forEach(function (s, i) {
          var tr = el("tr");
          if (i === 0) {
            var td = el("td", { rowspan: String(sents.length) }, [el("div", { class: "sent-name", text: d.name }), el("div", { class: "hint", text: d.when })]);
            tr.appendChild(td);
          }
          if (s) {
            var info = C.sentiments[s] || { def: "" };
            tr.appendChild(el("td", null, [el("span", { class: "sent-name", text: s })]));
            tr.appendChild(el("td", { text: info.def }));
            tr.appendChild(el("td", null, [countsPill(info.counts || d.counts)]));
          } else {
            tr.appendChild(el("td", { text: "\u2014" })); tr.appendChild(el("td", { text: "No sentiment needed." }));
            tr.appendChild(el("td", null, [countsPill(d.counts)]));
          }
          tb.appendChild(tr);
        });
      });
      return el("div", { class: "table-scroll" }, [el("table", null, [
        el("thead", null, [el("tr", null, [el("th", { text: "Disposition" }), el("th", { text: "Sentiment" }), el("th", { text: "Use it when" }), el("th", { text: "Counts as" })])]), tb])]);
    }
    box.appendChild(table(C.dispositions.filter(function (d) { return d.prospecting; })));
    box.appendChild(el("div", { class: "note", html: "<strong>Two easy mix-ups.</strong> " + q("Refused to Engage / Hung Up") + " is for gatekeepers. " + q("Hung Up Before Pitch") + " is for owners. And " + q("Timing Not Right") + " means open but not now, while " + q("Not Interested") + " means no." }));
    var det = el("details", { class: "collapsible" }, [el("summary", { text: "Calls that aren't prospecting" })]);
    det.appendChild(table(C.dispositions.filter(function (d) { return !d.prospecting; })));
    box.appendChild(det);
  }

  function renderRejectTable() {
    var tb = el("tbody");
    C.tempRejectReasons.forEach(function (r) {
      tb.appendChild(el("tr", null, [el("td", null, [el("span", { class: "sent-name", text: r.name })]), el("td", { text: r.use }), el("td", { text: r.notConfuse })]));
    });
    tb.appendChild(el("tr", null, [el("td", null, [el("span", { class: "sent-name", text: "Does Not Qualify" }), el("div", { class: "hint", text: "Not a Temporarily Reject" })]), el("td", { text: "The restaurant should never be sold to, for example it closed for good. Permanent." }), el("td", { text: "Temp Closed, which is for restaurants that will reopen." })]));
    $("reject-table").appendChild(el("div", { class: "table-scroll" }, [el("table", null, [
      el("thead", null, [el("tr", null, [el("th", { text: "Reason" }), el("th", { text: "Use it when" }), el("th", { text: "Don't confuse it with" })])]), tb])]));
  }

  function renderCallbacks() {
    var box = $("callbacks");
    var s = C.callbackSpeedDemoRate;
    box.appendChild(el("div", { class: "stats" }, [
      el("div", { class: "stat" }, [el("div", { class: "big", text: C.callbackVsColdMultiple + "\u00d7" }), el("p", { text: "A callback is about " + C.callbackVsColdMultiple + " times more likely to book a demo than a cold dial." })]),
      el("div", { class: "stat" }, [el("div", { class: "big", text: pct(s.withinOneDay) }), el("p", { text: "of callbacks made within a day book a demo. After 3 days it's about " + pct(s.overThreeDays) + "." })]),
      el("div", { class: "stat" }, [el("div", { class: "big", text: pct(C.callbacksNeverCalledShare) }), el("p", { text: "of callback requests last quarter never got a second call." })])
    ]));
    box.appendChild(el("p", { class: "lede", html: "The daily goal is <strong>" + C.goalColdDials + " and " + C.goalCallbacks + "</strong>: " + C.goalColdDials + " cold dials and " + C.goalCallbacks + " callbacks. Every owner you talked to who didn't book or say no gets " + C.callbackDials + " callbacks, on a mobile or a restaurant line." }));
    var tl = el("div", { class: "timeline" });
    C.followUpDays.forEach(function (d, i) {
      tl.appendChild(el("div", null, [el("strong", { text: "Callback " + (i + 1) }), el("span", { text: "Business day " + d + ", " + (i % 2 === 0 ? "earlier" : "later") + " in the day" })]));
    });
    box.appendChild(tl);
    box.appendChild(el("ul", { class: "rules" }, [
      el("li", { text: "If they gave you a time, callback 1 is at that time, in their time zone. Otherwise it's the next business day." }),
      el("li", { text: "Mobiles: " + L.fmtRange(L.toMin(W.mobile[0]), L.toMin(W.mobile[1])) + " their time. Restaurant lines: " + L.fmtRange(L.toMin(W.restaurant[0]), L.toMin(W.restaurant[1])) + " their time, " + L.fmtRange(L.toMin(W.restaurantPrime[0]), L.toMin(W.restaurantPrime[1])) + " is best. Never during lunch rush (" + L.fmtRange(L.toMin(W.lunchRush[0]), L.toMin(W.lunchRush[1])) + ") or after " + L.fmt(L.toMin(W.dinnerStart)) + "." }),
      el("li", { text: "If they asked for an email, send it the same day. Callback 1 is two business days later." }),
      el("li", { html: "No answer after " + C.callbackDials + " callbacks: Temporarily Reject with " + q("DM Connect, Failed to Reconnect") + "." })
    ]));
    box.appendChild(el("p", { class: "hint", text: "The simulator at the bottom of this page works out the exact dates and times for any callback." }));
  }

  // ---------- Wizard engine ----------
  function Wizard(root, tree, startId) {
    this.root = root; this.tree = tree; this.startId = startId;
    this.history = []; this.vars = {};
    this.go(startId);
  }
  Wizard.prototype.go = function (id) {
    this.current = id; this.render();
  };
  Wizard.prototype.choose = function (opt) {
    this.history.push({ id: this.current, label: opt.label, vars: JSON.parse(JSON.stringify(this.vars)) });
    if (opt.set) for (var k in opt.set) this.vars[k] = opt.set[k];
    var next = typeof opt.next === "function" ? opt.next(this.vars) : opt.next;
    this.go(next);
  };
  Wizard.prototype.back = function () {
    var h = this.history.pop(); if (!h) return;
    this.vars = h.vars; this.go(h.id);
  };
  Wizard.prototype.reset = function () { this.history = []; this.vars = {}; this.go(this.startId); };
  Wizard.prototype.render = function () {
    var self = this, node = this.tree[this.current], root = this.root;
    if (!node) { console.error("Missing wizard node", this.current); return; }
    root.innerHTML = "";
    if (this.history.length) {
      var trail = el("ol", { class: "wiz-trail", "aria-label": "Your answers so far" });
      this.history.forEach(function (h) { trail.appendChild(el("li", { text: h.label })); });
      root.appendChild(trail);
    }
    if (node.result) {
      var r = typeof node.result === "function" ? node.result(this.vars) : node.result;
      root.appendChild(el("h3", { class: "result-title", text: r.title }));
      if (r.log !== undefined) {
        root.appendChild(el("div", { class: "log-it" }, [el("span", { class: "label", text: "Log it in Nooks as" }), el("span", { class: "value", text: r.log || "Nothing new to log" })]));
      }
      if (r.auto) root.appendChild(el("div", { class: "auto-line", html: r.auto }));
      if (r.steps && r.steps.length) {
        root.appendChild(el("p", { html: "<strong>Do this next</strong>" }));
        var ol = el("ol", { class: "checklist" });
        r.steps.forEach(function (s) {
          var li = el("li");
          if (SYS.indexOf(s[0]) >= 0) { li.appendChild(tag(s[0])); li.appendChild(document.createTextNode(s[1])); }
          else li.appendChild(document.createTextNode(s));
          ol.appendChild(li);
        });
        root.appendChild(ol);
      }
      if (r.extra) root.appendChild(r.extra);
      var nav = el("div", { class: "wiz-nav" });
      if (r.restartLabel) nav.appendChild(el("button", { class: "btn btn-primary", type: "button", text: r.restartLabel, onclick: function () { self.reset(); } }));
      if (r.flow) nav.appendChild(el("button", { class: "btn", type: "button", text: "Show me in the flow", onclick: function () { highlightFlow(r.flow); } }));
      nav.appendChild(el("button", { class: "btn", type: "button", text: "Back", onclick: function () { self.back(); } }));
      nav.appendChild(el("button", { class: "btn" + (r.restartLabel ? "" : " btn-primary"), type: "button", text: "Start over", onclick: function () { self.reset(); } }));
      root.appendChild(nav);
    } else {
      var qs = typeof node.q === "function" ? node.q(this.vars) : node.q;
      root.appendChild(el("p", { class: "wiz-q", text: qs }));
      if (node.help) root.appendChild(el("p", { class: "wiz-help", text: node.help }));
      var opts = typeof node.options === "function" ? node.options(this.vars) : node.options;
      var grid = el("div", { class: "wiz-options" });
      opts.forEach(function (o) { grid.appendChild(el("button", { type: "button", text: o.label, onclick: function () { self.choose(o); } })); });
      root.appendChild(grid);
      var nav2 = el("div", { class: "wiz-nav" });
      nav2.appendChild(el("button", { class: "btn", type: "button", text: "Back", onclick: function () { self.back(); } }));
      if (!this.history.length) nav2.lastChild.setAttribute("disabled", "");
      nav2.appendChild(el("button", { class: "btn", type: "button", text: "Start over", onclick: function () { self.reset(); } }));
      root.appendChild(nav2);
    }
    if (this.rendered) {
      var focusTarget = root.querySelector(".wiz-q, .result-title");
      if (focusTarget) { focusTarget.setAttribute("tabindex", "-1"); focusTarget.focus({ preventScroll: false }); }
    }
    this.rendered = true;
  };

  // ---------- Simulator tree ----------
  var AUTO_ONE = "<strong>Automatic:</strong> only this contact left their cadence. Check the account in Salesloft for other contacts still being called (the restaurant line or another mobile).";
  var AUTO_ALL = "<strong>Automatic:</strong> every contact on the account left their cadence.";
  var DMC = "Connected with DM";
  function lg(d, s) { return s ? d + " \u203a " + s : d; }
  var rejectNoteTxt = "It goes back out in " + C.tempRejectRedistributionLabel + ". It might come back to you.";
  var noReasonFor = {
    "Not Interested": "DM Connect, Not Interested",
    "Timing Not Right": "DM Connect, Timing Not Right",
    "Fully Booked": "Fully Booked (Lilia, 4 Charles, etc.)",
    "Using Competitor": C.usingCompetitorReason
  };
  function zoneByName(n) { return C.zones.filter(function (z) { return z.name === n; })[0]; }

  function callbackPlan(v) {
    var zone = zoneByName(v.zone), done = v.count, n = done + 1;
    var days = v.kind === "email" ? C.emailFollowUpDays : C.followUpDays;
    var today = new Date();
    var rows = el("tbody");
    for (var i = 1; i <= C.callbackDials; i++) {
      var w = L.callbackWindow(v.line, zone, i);
      var when;
      if (i === 1 && v.kind === "callbackTime") when = "At the time they gave you";
      else if (done === 0) when = L.fmtDate(L.addBusinessDays(today, days[i - 1])) + " (business day " + days[i - 1] + ")";
      else when = "Business day " + days[i - 1] + " after your talk";
      var link = null;
      if (done === 0 && w && !(i === 1 && v.kind === "callbackTime")) {
        var line = v.line === "mobile" ? "mobile" : "restaurant line";
        link = addLink("+ Calendar", L.gcalLink({
          ymd: L.ymdLocal(L.addBusinessDays(today, days[i - 1])), start: w.etStart, end: w.etStart + 15,
          title: "Callback " + i + " of " + C.callbackDials + " (" + zone.name + ", " + line + ")",
          details: "Owner asked for a callback. Call their " + line + " between " + L.windowText(w, zone) + ".\nAdd the restaurant name to this title, and set the Nooks reminder too."
        }), "Add callback " + i + " to Google Calendar");
      }
      var tr = el("tr", null, [
        el("td", { text: "Callback " + i + (i <= done ? " (done)" : i === n ? " (next)" : "") }),
        el("td", { text: when }),
        el("td", { text: (i === 1 && v.kind === "callbackTime") ? "Their time, converted to yours" : (w ? w.part + ": " + L.windowText(w, zone) : "\u2014") }),
        el("td", null, [link])
      ]);
      if (i === n) tr.querySelectorAll("td").forEach(function (td) { td.className = "now"; });
      rows.appendChild(tr);
    }
    return el("div", { class: "table-scroll plan-table" }, [el("table", null, [el("thead", null, [el("tr", null, [el("th", { text: "Callback" }), el("th", { text: "When" }), el("th", { text: "Call between" }), el("th", { text: "" })])]), rows])]);
  }

  var SIM = {
    start: { q: "Who did you reach?", options: [
      { label: "Nobody", next: "nobody" },
      { label: "Wrong person, or the number doesn't work", next: "badnum" },
      { label: "A gatekeeper (host, server, manager)", next: "gk" },
      { label: "The owner or decision-maker", next: "dm" },
      { label: "The cadence ended", next: "ce" },
      { label: "They didn't show up to the demo", next: "r_noshow" },
      { label: "Something else about this restaurant", next: "special" },
      { label: "This wasn't a prospecting call", next: "nonpro" }
    ] },

    nobody: { q: "What happened?", options: [
      { label: "It rang out", set: { s: "No Answer", d: "No Answer" }, next: "r_nobody" },
      { label: "Busy signal", set: { s: "Busy Signal", d: "No Answer" }, next: "r_nobody" },
      { label: "I left a voicemail", set: { s: "Left Voicemail", d: "Left Voicemail" }, next: "r_nobody" }
    ] },
    r_nobody: { result: function (v) { return { title: "Keep the cadence going", log: lg(v.d, v.s), flow: "3e",
      steps: [["Salesloft", "Nothing else to do. The cadence keeps going."], ["You", "Next time, try this contact at a different time of day."]] }; } },

    badnum: { q: "Which one?", options: [
      { label: "Someone answered, but it's the wrong person or restaurant", set: { s: "Wrong Number" }, next: "badnum2" },
      { label: "The number doesn't work", set: { s: "Not In Service" }, next: "badnum2" }
    ] },
    badnum2: { q: "Does this contact have another number?", options: [
      { label: "Yes", next: "r_bad_yes" }, { label: "No", next: "r_bad_no" }
    ] },
    r_bad_yes: { result: function (v) { return { title: "Mark it and try the other number", log: lg("Bad Number", v.s), flow: "3f",
      steps: [["Salesloft", "Mark this number as bad on the contact."], ["Salesloft", "Keep the cadence going on the other number."]] }; } },
    r_bad_no: { result: function (v) { return { title: "Remove this contact", log: lg("Bad Number", v.s), flow: "3f",
      steps: [["Salesloft", "Mark the number bad and remove the contact from the cadence."], ["Salesloft", "Check the account for other contacts still in a cadence. If there are none, pick the right reason from the reject reasons list above."]] }; } },

    gk: { q: "What did you get from the gatekeeper?", options: [
      { label: "The owner's name, a better number, or when they're usually in", next: "r_gk_info" },
      { label: "A specific time to call the owner", next: "r_gk_time" },
      { label: "Nothing useful", next: "r_gk_none" },
      { label: "They blocked me or hung up", next: "r_gk_refused" },
      { label: "They asked us to stop calling", set: { d: "Gatekeeper" }, next: "r_dnc" }
    ] },
    r_gk_info: { result: { title: "Save what you learned", log: lg("Gatekeeper", "GK Gave DM Info"), flow: "3d",
      steps: [["Salesloft", "Add the owner's name or better number to the contact. A new owner cell can go into the mobile cadence."], ["Nooks", "If they told you when the owner is in, set a reminder for then, converted to your time zone."], ["Salesloft", "The cadence keeps running."]] } },
    r_gk_time: { result: { title: "Call the owner at that time", log: lg("Gatekeeper", "Gave Callback Time"), flow: "3d",
      steps: [["Nooks", "Set a reminder for that exact time, converted to your time zone."], ["You", "Ask for the owner by name when you call."], ["Salesloft", "The cadence keeps running."]] } },
    r_gk_none: { result: { title: "Keep the cadence going", log: lg("Gatekeeper", "DM Not Available"), flow: "3d",
      steps: [["Salesloft", "The cadence keeps running."], ["You", "Next time, ask for the owner's name and the best time to reach them."]] } },
    r_gk_refused: { result: { title: "Keep the cadence going", log: lg("Gatekeeper", "Refused to Engage / Hung Up"), flow: "3d",
      steps: [["Salesloft", "The cadence keeps running."], ["You", "Try a different time of day. Avoid lunch rush and dinner service in their time zone."]] } },
    r_dnc: { result: function (v) { return { title: "Stop calling this contact", log: lg(v.d || DMC, "Asked Not to Be Called"), flow: "3g",
      auto: v.d === "Gatekeeper" ? null : AUTO_ONE,
      steps: [["Salesloft", "Remove the contact from all cadences now."], ["Salesforce", "Mark them Do Not Call."], ["You", "If they spoke for the whole restaurant, tell your manager."]] }; } },

    dm: { q: "How did the call end?", options: [
      { label: "They booked a demo", next: "r_demo" },
      { label: "I gave the full pitch on the phone", next: "r_phonepitch" },
      { label: "I transferred them live to an AE", next: "r_transfer" },
      { label: "They said no", next: "dm_no" },
      { label: "They asked me to call back", set: { s: "Gave Callback Time" }, next: "dm_cbtime" },
      { label: "They want an email first", set: { s: "Send Info Via Email", kind: "email" }, next: "cb_line" },
      { label: "They hung up before I could pitch", set: { s: "Hung Up Before Pitch", kind: "later" }, next: "cb_line" },
      { label: "We couldn't understand each other", next: "dm_lang" },
      { label: "They asked us to stop calling", set: { d: DMC }, next: "r_dnc" }
    ] },
    r_demo: { result: { title: "Book it and confirm", log: lg(DMC, "Demo Scheduled"), flow: "3a", auto: AUTO_ALL,
      steps: [["Salesforce", "Book the demo."], ["You", "Send the invite and a confirmation."], ["Salesloft", "Within the hour, check that every contact on the account left their cadence. If not, remove them and tell your manager."]] } },
    r_phonepitch: { result: { title: "Phone pitch done", log: lg(DMC, "Phone Pitch"), flow: "3a", auto: AUTO_ONE,
      steps: C.phonePitchNextSteps.map(function (s) { return ["You", s]; }) } },
    r_transfer: { result: { title: "Live transfer done", log: lg(DMC, "Live Call Transfer"), flow: "3a", auto: AUTO_ONE,
      steps: C.liveTransferNextSteps.map(function (s) { return ["You", s]; }) } },

    dm_no: { q: "Why did they say no?", options: [
      { label: "Not interested", set: { s: "Not Interested" }, next: "dm_no_scope" },
      { label: "Not right now (busy season, opening, renovating)", set: { s: "Timing Not Right" }, next: "dm_no_scope" },
      { label: "They're already full", set: { s: "Fully Booked" }, next: "dm_no_scope" },
      { label: "They use a competitor", set: { s: "Using Competitor" }, next: "dm_no_scope" }
    ] },
    dm_no_scope: { q: "Does their answer apply to the whole restaurant?", help: "For example, they're the only owner, or they spoke for everyone.", options: [
      { label: "Yes", next: "r_no_whole" }, { label: "No", next: "dm_no_other" }, { label: "Not sure", next: "dm_no_other" }
    ] },
    dm_no_other: { q: "Is there another contact who could say yes (a partner, another owner, a GM)?", options: [
      { label: "Yes", next: "r_no_other" }, { label: "No", next: "r_no_whole" }
    ] },
    r_no_whole: { result: function (v) { return { title: "Close out the account", log: lg(DMC, v.s), flow: "3b", auto: AUTO_ONE,
      steps: [["Salesloft", "Remove every other contact on the account from their cadences."], ["Salesforce", "Temporarily Reject the account with " + q(reason(noReasonFor[v.s])) + ". " + rejectNoteTxt]] }; } },
    r_no_other: { result: function (v) { return { title: "Try the other contact", log: lg(DMC, v.s), flow: "3b", auto: AUTO_ONE,
      steps: [["Salesloft", "Keep the other contact's cadence running, or add them if they aren't in one."], ["You", "Use what this owner told you on your next call."]] }; } },

    dm_cbtime: { q: "Did they give you a specific time?", options: [
      { label: "Yes", set: { kind: "callbackTime" }, next: "cb_line" }, { label: "No, just \u201ccall me later\u201d", set: { kind: "later" }, next: "cb_line" }
    ] },
    cb_line: { q: "Which number will you call them back on?", options: [
      { label: "Their mobile", set: { line: "mobile" }, next: "cb_zone" }, { label: "The restaurant line", set: { line: "restaurant" }, next: "cb_zone" }
    ] },
    cb_zone: { q: "What time zone is the restaurant in?", options: function () {
      return C.zones.map(function (z) { return { label: z.name, set: { zone: z.name }, next: "cb_count" }; });
    } },
    cb_count: { q: "How many callbacks have you already made to them?", help: "Count only calls after the conversation you just picked.", options: function () {
      var o = []; for (var i = 0; i <= C.callbackDials; i++) o.push({ label: String(i), set: { count: i }, next: i >= C.callbackDials ? "cb_reached" : "r_cb_next" });
      return o;
    } },
    r_cb_next: { result: function (v) {
      var n = v.count + 1, zone = zoneByName(v.zone), w = L.callbackWindow(v.line, zone, n);
      var steps = [["Salesforce", "Check the account shows DM Connect. It's set automatically when you log " + q(DMC) + "."]];
      if (v.kind === "email" && v.count === 0) steps.push(["You", "Send the email today."]);
      if (n === 1 && v.kind === "callbackTime") steps.push(["Nooks", "Set a reminder for the exact time they gave you, converted to your time zone."]);
      else steps.push(["Nooks", "Set a reminder for callback " + n + ": " + (w ? w.part.toLowerCase() + ", " + L.windowText(w, zone) : "ask your manager for a time") + "."]);
      if (w && w.fallback) steps.push(["You", "Their best window falls outside your 9\u20136 day, so this is the closest good time."]);
      steps.push(["You", "If you reach them, log that call and start over here."]);
      return { title: "Next up: callback " + n + " of " + C.callbackDials, log: v.count === 0 ? lg(DMC, v.s) : "Log each callback by what happened on it", flow: "3c", auto: v.count === 0 ? AUTO_ONE : null, steps: steps, extra: callbackPlan(v) };
    } },
    cb_reached: { q: "Did you reach them on any of those callbacks?", options: [
      { label: "Yes", next: "r_reached" }, { label: "No", next: "cb_other" }
    ] },
    r_reached: { result: { title: "Log that call instead", restartLabel: "Start over with that call", steps: ["Start over and pick what happened on the call where you reached them."] } },
    cb_other: { q: "Is another contact on this account still worth working?", options: [
      { label: "Yes", next: "r_cb_other" }, { label: "No", next: "r_cb_failed" }
    ] },
    r_cb_other: { result: { title: "Move on to the other contact", log: null, flow: "3c",
      steps: [["Salesloft", "Keep that contact's cadence running."], ["You", "This owner is done. Don't add more callbacks."]] } },
    r_cb_failed: { result: { title: "Close out the account", log: null, flow: "3c",
      steps: [["Salesloft", "Remove any other contacts still in cadences."], ["Salesforce", "Temporarily Reject the account with " + q(reason("DM Connect, Failed to Reconnect")) + ". " + rejectNoteTxt]] } },

    dm_lang: { q: "Is there another contact you could talk to?", options: [
      { label: "Yes", next: "r_lang_other" }, { label: "No", next: "r_lang_no" }
    ] },
    r_lang_other: { result: { title: "Try the other contact", log: lg(DMC, "Language Barrier"), flow: "3b", auto: AUTO_ONE,
      steps: [["Salesloft", "Keep the other contact's cadence running, or add them."]] } },
    r_lang_no: { result: { title: "Close out the account", log: lg(DMC, "Language Barrier"), flow: "3b", auto: AUTO_ONE,
      steps: [["Salesloft", "Remove any other contacts from their cadences."], ["Salesforce", "Temporarily Reject the account with " + q(reason("Language Barrier")) + ". " + rejectNoteTxt]] } },

    ce: { q: "Are other contacts on this account still in a cadence?", options: [
      { label: "Yes", next: "r_ce_keep" }, { label: "No", next: "ce_dm" }
    ] },
    r_ce_keep: { result: { title: "Keep working the other contacts", log: null, flow: "3h",
      steps: [["Salesloft", "Let their cadences run. Decide on the account once they finish."]] } },
    ce_dm: { q: "Did you ever talk to the owner?", options: [
      { label: "Yes", next: "ce_dm_yes" }, { label: "No", next: "ce_any" }
    ] },
    ce_dm_yes: { q: "What happened with the owner?", options: [
      { label: "They said no", next: "dm_no" },
      { label: "I made all 5 callbacks and never reached them again", next: "r_cb_failed" },
      { label: "I haven't finished the 5 callbacks", set: { s: "Gave Callback Time", kind: "later" }, next: "cb_line" }
    ] },
    ce_any: { q: "Did anyone pick up during the cadence?", help: "A host, server or manager counts.", options: [
      { label: "Yes", next: "r_ce_gk" }, { label: "No", next: "r_ce_human" }
    ] },
    r_ce_gk: { result: { title: "Close out the account", log: null, flow: "3h",
      steps: [["Salesforce", "Temporarily Reject the account with " + q(reason("GK Connect, Unable to Reach DM")) + ". " + rejectNoteTxt]] } },
    r_ce_human: { result: { title: "Close out the account", log: null, flow: "3h",
      steps: [["Salesforce", "Temporarily Reject the account with " + q(reason("Unable to connect to a human")) + ". " + rejectNoteTxt]] } },

    r_noshow: { result: { title: "Try to rebook", log: null, flow: "3j", steps: C.noShowStep.map(function (s) { return ["Salesloft", s]; }) } },

    special: { q: "What's going on with the restaurant?", options: [
      { label: "Closed for now, reopening later", next: "r_tempclosed" },
      { label: "Closed for good, or should never be sold to", next: "sp_perm" },
      { label: "They used to be a Seated partner", next: "r_churned" },
      { label: "They signed but never launched", next: "r_failedob" },
      { label: "They took a demo but didn't sign", next: "r_clheld" },
      { label: "They booked a demo that never happened", next: "r_cldnh" },
      { label: "They're always full", next: "r_full" }
    ] },
    sp_perm: { q: "Is it permanent? For example, closed for good.", options: [
      { label: "Yes, permanent", next: "r_dnq" }, { label: "No, or not sure", next: "r_dnq_no" }
    ] },
    r_dnq: { result: { title: "Mark it Does Not Qualify", log: null, flow: "3i",
      steps: [["Salesloft", "Remove every contact on the account from their cadences."], ["Salesforce", "Mark the account Does Not Qualify. This is permanent."]] } },
    r_dnq_no: { result: { title: "Don't use Does Not Qualify", log: null, flow: "3i",
      steps: [["Salesforce", "Temporarily Reject with the reason that fits (see the reject reasons list above). " + rejectNoteTxt], ["You", "If you're unsure, ask your manager."]] } },
    r_tempclosed: { result: { title: "Temporarily Reject it", log: null, flow: "3i",
      steps: [["Salesloft", "Remove every contact from their cadences."], ["Salesforce", "Temporarily Reject with " + q(reason("Temp Closed")) + ". " + rejectNoteTxt]] } },
    r_churned: { result: { title: "Temporarily Reject it", log: null,
      steps: [["Salesloft", "Remove every contact from their cadences."], ["Salesforce", "Temporarily Reject with " + q(reason("Churned Partner")) + "."]] } },
    r_failedob: { result: { title: "Temporarily Reject it", log: null,
      steps: [["Salesloft", "Remove every contact from their cadences."], ["Salesforce", "Temporarily Reject with " + q(reason("Failed OB")) + "."]] } },
    r_clheld: { result: { title: "Temporarily Reject it", log: null,
      steps: [["Salesforce", "Temporarily Reject with " + q(reason("CL Opportunity (Held Demo)")) + "."]] } },
    r_cldnh: { result: { title: "Rebook first, then reject", log: null, flow: "3j",
      steps: [["Salesloft", "If you haven't yet, try to rebook through the Missed Meeting cadence."], ["Salesforce", "If rebooking failed, Temporarily Reject with " + q(reason("CL Opportunity (Did Not Hold)")) + "."]] } },
    r_full: { result: { title: "Temporarily Reject it", log: null, flow: "3b",
      steps: [["Salesloft", "Remove every contact from their cadences."], ["Salesforce", "Temporarily Reject with " + q(reason("Fully Booked (Lilia, 4 Charles, etc.)")) + ". " + rejectNoteTxt]] } },

    nonpro: { q: "What kind of call was it?", options: [
      { label: "Following up on a deal that's already open", set: { d: "Existing Opportunity", s: "Existing Opp - Following Up" }, next: "r_nonpro" },
      { label: "Rescheduling a demo", set: { d: "Existing Opportunity", s: "Existing Opp - Rescheduling" }, next: "r_nonpro" },
      { label: "Partner paperwork", set: { d: "MIDS/Billing/TOS", s: "MIDS/Billing/TOS Completed" }, next: "r_nonpro" },
      { label: "A partner who's leaving", set: { d: "Churn Call", s: "" }, next: "r_nonpro" },
      { label: "Checking in with a partner", set: { d: "Partner Check In", s: "" }, next: "r_nonpro" },
      { label: "A colleague", set: { d: "Internal", s: "Internal" }, next: "r_nonpro" }
    ] },
    r_nonpro: { result: function (v) { return { title: "Log it and move on", log: lg(v.d, v.s),
      steps: ["These calls don't count toward your prospecting numbers."] }; } }
  };

  // =====================================================================
  // TAB 2: MY DAY
  // =====================================================================
  var STORE_KEY = "repPlaybook.v2";
  var state = { date: null, days: {}, cal: { connected: false } };
  var token = null, calMsg = null;
  var WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  function load() {
    try { var s = JSON.parse(localStorage.getItem(STORE_KEY) || "null"); if (s && s.days) state = s; } catch (e) { /* storage blocked */ }
    if (!state.cal) state.cal = { connected: false };
    if (!state.choices) state.choices = {};
    if (!state.submitted) state.submitted = {};
    // The rep's clock: their Google Calendar's time zone once we've read it, until then the computer's.
    L.setRepZone(state.tz || L.browserZone());
    var days = L.planDays(new Date());
    if (days.indexOf(state.date) < 0) state.date = days[0];
    // forget task counts for days that have passed
    Object.keys(state.days).forEach(function (k) { if (k < days[0]) delete state.days[k]; });
    Object.keys(state.choices).forEach(function (k) { if (k < days[0]) delete state.choices[k]; });
    Object.keys(state.submitted).forEach(function (k) { if (k < days[0]) delete state.submitted[k]; });
  }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ } }
  function dayData(ymd) {
    ymd = ymd || state.date;
    // Every rep's daily calling capacity comes from Meez, so it's the same every day.
    var m = C.meezDailyCalls || { mobile: 0, restaurant: 0 };
    if (m.monday && L.weekdayOf(ymd) === 1) m = m.monday;
    return { mobileTasks: m.mobile, restaurantTasks: m.restaurant };
  }
  function calFresh() {
    return !!(state.cal.connected && state.cal.range && state.cal.range[0] === L.planDays(new Date())[0]);
  }
  function calItems(ymd) {
    if (!calFresh()) return [];
    var hidden = state.cal.hidden || [];
    return ((state.cal.items || {})[ymd || state.date] || []).map(function (it) { it.ignored = hidden.indexOf(it.id) >= 0; return it; });
  }
  function listItems(ymd) { return calItems(ymd); }                                        // every event, ignored ones included
  function allItems(ymd) { return listItems(ymd).filter(function (it) { return !it.ignored; }); }  // events that count
  function blockOnCal(b) {
    return ((state.cal.blocks || {})[state.date] || []).some(function (x) { return x.start <= b.start && x.end >= b.end; });
  }
  function addLink(text, href, label) {
    return el("a", { class: "cal-add", href: href, target: "_blank", rel: "noopener", "aria-label": label, text: text });
  }
  function blockLinkEl(b) {
    var bt = C.blockTypes[b.type];
    if (blockOnCal(b)) return el("span", { class: "cal-add on", text: "\u2713 On calendar" });
    var ev = L.blockEvent({
      ymd: state.date, start: b.start, end: b.end,
      title: bt.dials ? "Calling: " + bt.label + (b.zones.length ? " (" + b.zones.join(" + ") + ")" : "") : bt.label,
      details: [L.whoLine(b), bt.why, "", C.calendarBlockTag].join("\n")
    });
    return el("button", { class: "cal-add", type: "button", text: "+ Calendar", "aria-label": "Add " + bt.label + " " + L.tr(b.start, b.end) + " to Google Calendar",
      onclick: function () { addBlock(ev, { date: state.date, start: b.start, end: b.end }, this); } });
  }
  function confirmLinkEl(c) {
    if (c.onCal) return el("span", { class: "cal-add on", text: "\u2713 On calendar" });
    var ev = L.confirmEvent({ ymd: state.date, start: c.start, end: c.end, demo: c.demo, time: L.t(c.demo.start) });
    return el("button", { class: "cal-add", type: "button", text: "+ Calendar", "aria-label": "Add the confirm call " + L.tr(c.start, c.end) + " to Google Calendar",
      onclick: function () { closeMenu(); addBlock(ev, { date: state.date, start: c.start, end: c.end, demoId: c.demo.id || null }, null, false, "confirms"); } });
  }
  // The rep's choice for a suggested block: keep it (best time), second best, or skip it today.
  function dayChoices(ymd) {
    ymd = ymd || state.date;
    if (!state.choices[ymd]) state.choices[ymd] = { alt: {}, skip: [] };
    return state.choices[ymd];
  }
  function setChoice(b, how) {
    var ch = dayChoices(), type = b.skipped || b.type;
    ch.skip = ch.skip.filter(function (k) { return !(k.type === type && k.start < b.end && k.end > b.start); });
    if (how === "skip") ch.skip.push({ type: type, start: b.start, end: b.end });
    else ch.alt[type] = how === "second";
    save(); renderDay();
  }
  function setIgnored(it, on) {
    var h = (state.cal.hidden || []).filter(function (id) { return id !== it.id; });
    if (on) h.push(it.id);
    state.cal.hidden = h;
    it.ignored = !!on;
  }
  function planFor(ymd) {
    ymd = ymd || state.date;
    var plan = L.buildDay({ day: L.weekdayOf(ymd), items: allItems(ymd), choices: dayChoices(ymd) });
    var dd = dayData(ymd);
    return { plan: plan, est: L.estimate(plan, 0, dd.mobileTasks + dd.restaurantTasks) };
  }
  function dayName(ymd) {
    return ymd === L.tzParts(new Date(), L.repZone).ymd ? "Today" : WEEKDAY[L.weekdayOf(ymd)];
  }
  function shortDate(ymd) {
    var d = new Date(ymd + "T12:00:00");
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  // ---------- Day switch: today and the next business day ----------
  function renderDaySwitch() {
    var box = $("day-switch"); box.innerHTML = "";
    L.planDays(new Date()).forEach(function (ymd) {
      box.appendChild(el("button", { type: "button", "aria-pressed": String(state.date === ymd), onclick: function () { state.date = ymd; save(); renderDay(); } },
        [el("strong", { text: dayName(ymd) }), el("span", { text: WEEKDAY[L.weekdayOf(ymd)].slice(0, 3) + ", " + shortDate(ymd) })]));
    });
  }

  // ---------- Treating calendar events ----------
  function setTreatment(it, how) {
    if (it.origEnd == null) it.origEnd = it.end;
    if (how === "ignore") setIgnored(it, true);
    else { setIgnored(it, false); it.type = how; it.end = how === "callback" ? it.start + 15 : it.origEnd; }
    save(); renderDay();
  }
  var openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; } }
  function popover(anchor, cls, label) {
    closeMenu();
    var menu = el("div", { class: "cal-menu " + (cls || ""), role: "dialog", "aria-label": label });
    menu.style.top = (anchor.offsetTop + Math.min(anchor.offsetHeight, 44)) + "px";
    $("calendar").appendChild(menu);
    openMenu = menu;
    return menu;
  }
  function makeClickable(node, label, fn) {
    node.classList.add("clickable");
    node.setAttribute("tabindex", "0");
    node.setAttribute("role", "button");
    node.setAttribute("aria-label", label);
    node.addEventListener("click", function (e) { if (e.target.closest("a")) return; e.stopPropagation(); fn(); });
    node.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
  }
  function showInfo(anchor, info) {
    var menu = popover(anchor, "cal-info", info.title);
    menu.appendChild(el("p", { class: "cal-menu-title", text: info.title }));
    menu.appendChild(el("p", { class: "cal-menu-sub", text: info.when + " " + L.view.abbr + (info.rga != null ? (info.rga ? " \u00b7 RGA" : " \u00b7 Non-RGA") : "") }));
    if (info.who) menu.appendChild(el("p", { class: "cal-menu-who", text: info.who }));
    var g = info.guide || {};
    [["What to do", g.doThis], ["Tips", g.tips]].forEach(function (sec) {
      if (!sec[1] || !sec[1].length) return;
      menu.appendChild(el("p", { class: "info-h", text: sec[0] }));
      var ul = el("ul", { class: "info-list" }); sec[1].forEach(function (t) { ul.appendChild(el("li", { text: t })); }); menu.appendChild(ul);
    });
    if (info.choices) {
      menu.appendChild(el("p", { class: "info-h", text: "Your plan" }));
      info.choices.options.forEach(function (o) {
        menu.appendChild(el("button", { type: "button", role: "menuitemradio", "aria-checked": String(info.choices.cur === o[0]), class: "opt" + (info.choices.cur === o[0] ? " on" : ""),
          onclick: function () { closeMenu(); info.choices.pick(o[0]); } }, [el("strong", { text: o[1] }), el("span", { text: o[2] })]));
      });
    }
    var foot = el("div", { class: "info-foot" });
    if (info.link) foot.appendChild(info.link);
    foot.appendChild(el("button", { type: "button", class: "btn", text: "Close", onclick: function () { closeMenu(); anchor.focus(); } }));
    menu.appendChild(foot);
    menu.querySelector("button").focus();
  }
  function showMenu(anchor, it, note) {
    var menu = popover(anchor, "", "How to treat " + it.label);
    var cur = it.ignored ? "ignore" : it.type;
    menu.appendChild(el("p", { class: "cal-menu-title", text: it.label }));
    if (note) menu.appendChild(el("p", { class: "cal-menu-note" }, [note, it.link ? " " : null, it.link ? addLink("Open meeting", it.link, "Open " + it.label + " in Google Calendar") : null]));
    [["meeting", "Meeting", "Blocks this time"], ["callback", "Callback", "Dial it during a calling block. Doesn't block time"], ["ignore", "Ignore", "Call during it"]].forEach(function (o) {
      menu.appendChild(el("button", { type: "button", role: "menuitemradio", "aria-checked": String(cur === o[0]), class: "opt" + (cur === o[0] ? " on" : ""),
        onclick: function () { closeMenu(); setTreatment(it, o[0]); } }, [el("strong", { text: o[1] }), el("span", { text: o[2] })]));
    });
    menu.querySelector("button.on, button.opt").focus();
  }
  document.addEventListener("click", function (e) { if (openMenu && !openMenu.contains(e.target) && !e.target.closest(".clickable, .ign-undo, .cb-pill")) closeMenu(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(); });

  // ---------- The calendar ----------
  function isRgaBlock(b) {
    return b.type === "fixed" ? (b.fixed.kind === "meeting" && !!b.fixed.item && L.isDemo(b.fixed.item)) : !!(C.blockTypes[b.type] && C.blockTypes[b.type].rga);
  }
  // Options for a suggested block that isn't on the calendar yet. A block the planner moved
  // also gets its second-best time, when there is one.
  function blockChoices(plan, b) {
    var type = b.skipped || b.type, a = (plan.alts || {})[type];
    if (a && !(a.best.start < b.end && a.best.end > b.start) && !(a.second && a.second.start < b.end && a.second.end > b.start)) a = null;
    var opts = a && a.second ?
      [["best", "Best time", L.tr(a.best.start, a.best.end) + " " + L.view.abbr], ["second", "Second best", L.tr(a.second.start, a.second.end) + " " + L.view.abbr]] :
      [["best", "Keep it", "Add it to your calendar with + Calendar"]];
    opts.push(["skip", "Skip it today", "Take it off your plan"]);
    return { options: opts, cur: b.skipped ? "skip" : a && a.usingSecond ? "second" : "best", pick: function (how) { setChoice(b, how); } };
  }
  function renderCalendar(plan) {
    var cal = $("calendar"); cal.innerHTML = "";
    var slotPx = 30, start = L.toMin(C.dayStart), end = L.toMin(C.dayEnd);
    var px = function (min) { return (min - start) / C.slotMinutes * slotPx; };
    cal.style.height = px(end) + "px";
    var hours = el("div", { class: "cal-hours", "aria-hidden": "true" });
    for (var t = start; t <= end; t += 60) hours.appendChild(el("div", { style: "top:" + px(t) + "px", text: L.t(t).replace(":00", "") }));
    cal.appendChild(hours);
    var list = el("ol", { class: "cal-list", "aria-label": "Your plan, times in " + L.view.abbr });
    L.blocks(plan).forEach(function (b) {
      var h = px(b.end) - px(b.start), rga = isRgaBlock(b);
      var isLunch = b.type === "fixed" && !!b.fixed.item && !!b.fixed.item.lunch;
      var li = el("li", { class: "cal-block t-" + (b.type === "fixed" ? (isLunch ? "lunch" : b.fixed.kind === "meeting" ? (rga ? "demo" : "fixed") : "admin") : b.type),
        style: "top:" + (px(b.start) + 1) + "px;height:" + (h - 2) + "px" });
      if (b.type === "fixed") {
        var f = b.fixed, title;
        if (f.kind === "meeting") {
          var dk = L.demoKind(f.item || f.label);
          title = (dk && !L.hasWord(f.label, [dk]) ? dk + ": " : "") + f.label;
        } else title = f.label;
        var conflict = f.kind === "meeting" && !rga && L.inPrime(f.start, f.end, L.weekdayOf(state.date));
        li.appendChild(el("div", { class: "b-title" }, [isLunch ? el("span", { class: "cal-add on", text: "\u2713 On calendar" }) : null, conflict ? el("span", { class: "chip warn", text: "Prime time" }) : null, el("span", { text: title }), el("span", { class: "b-time", text: L.tr(f.start, f.end) })]));
        if (f.kind === "prep" || f.kind === "post") {
          makeClickable(li, title + ". Show what to do", function () { showInfo(li, { title: title, when: L.tr(f.start, f.end), guide: C.meetingGuides[f.kind], rga: false }); });
        } else if (f.item) {
          var note = !conflict ? null : isLunch ? "Your lunch sits in restaurant prime time. If you can, take it between " + L.t(L.toMin(C.reflow.lunchWindow[0])) + " and " + L.t(L.toMin(C.reflow.lunchWindow[1])) + "." :
            "This sits in restaurant prime time. If you can, move it before " + L.t(L.toMin(C.primeMoveTimes[0])) + " or to " + L.t(L.toMin(C.primeMoveTimes[1])) + ".";
          makeClickable(li, title + ". Change how it's treated", function () { showMenu(li, f.item, note); });
        }
      } else if (b.skipped) {
        var st = "Skipped: " + C.blockTypes[b.skipped].label;
        li.appendChild(el("div", { class: "b-title" }, [el("span", { text: st }), el("span", { class: "b-time", text: L.tr(b.start, b.end) })]));
        makeClickable(li, st + ", " + L.tr(b.start, b.end) + ". Change it", function () {
          showInfo(li, { title: st, when: L.tr(b.start, b.end), rga: false, choices: blockChoices(plan, b) });
        });
      } else {
        var bt = C.blockTypes[b.type], who = L.whoLine(b), suggested = bt.dials || b.type === "practice" || b.type === "leads", link = suggested ? blockLinkEl(b) : null;
        var t2 = bt.label + (b.alt ? " (second best)" : b.moved ? " (moved)" : "");
        li.appendChild(el("div", { class: "b-title" }, [link, el("span", { text: t2 }), el("span", { class: "b-time", text: L.tr(b.start, b.end) })]));
        if (who && h >= 44) li.appendChild(el("div", { class: "b-who", text: who.replace(/^Calling /, "") }));
        makeClickable(li, t2 + ", " + L.tr(b.start, b.end) + ". Show what to do", function () {
          showInfo(li, { title: t2, when: L.tr(b.start, b.end), who: who, guide: bt, rga: rga, link: link ? blockLinkEl(b) : null,
            choices: suggested && !blockOnCal(b) ? blockChoices(plan, b) : null });
        });
      }
      list.appendChild(li);
      cal.appendChild(el("div", { class: "rga-tag " + (rga ? "is-rga" : "non-rga"), style: "top:" + (px(b.start) + 1) + "px;height:" + (h - 2) + "px", "aria-hidden": "true" }, [h >= 20 ? (rga ? "RGA" : "Non-RGA") : ""]));
    });
    cal.appendChild(list);
    nowLine();
    // Callbacks and demo confirm calls: pills beside the calendar. They don't block time.
    var cbs = (plan.callbacks || []).filter(function (it) { return it.start >= start && it.start < end; });
    var cfs = L.confirmCalls(plan, (state.cal.confirms || {})[state.date] || []).filter(function (c) { return c.start >= start && c.start < end; });
    cal.classList.toggle("has-lane", cbs.length + cfs.length > 0);
    var lane = cbs.map(function (it) { return { start: it.start, cb: it }; }).concat(cfs.map(function (c) { return { start: c.start, cf: c }; }));
    var lastY = -Infinity, gap = slotPx * 0.8;   // pills sit at their time, pushed down so they never overlap
    lane.sort(function (a, b) { return a.start - b.start; }).forEach(function (x) {
      var y = Math.max(px(x.start), lastY + gap), pill;
      lastY = y;
      if (x.cb) {
        var it = x.cb, name = String(it.label).replace(/^\s*REMINDER\s*-\s*/i, "");
        pill = el("button", { type: "button", class: "cb-pill", style: "top:" + (y + 3) + "px", title: L.t(it.start) + " " + it.label,
          "aria-label": "Callback at " + L.t(it.start) + ": " + name + ". Change how it's treated" }, [el("strong", { text: L.t(it.start) }), " " + name]);
        pill.addEventListener("click", function (e) { e.stopPropagation(); showMenu(pill, it); });
      } else {
        var c = x.cf, K = C.confirmCall, title = K.title.replace("{meeting}", c.demo.label);
        pill = el("button", { type: "button", class: "cb-pill cf-pill", style: "top:" + (y + 3) + "px", title: L.t(c.start) + " " + title,
          "aria-label": title + " at " + L.t(c.start) + ". Show what to do" }, [el("strong", { text: L.t(c.start) }), " " + K.pill + ": " + c.demo.label]);
        pill.addEventListener("click", function (e) {
          e.stopPropagation();
          showInfo(pill, { title: title, when: L.tr(c.start, c.end), who: c.moved ? K.moved : null,
            guide: { doThis: K.doThis.map(function (t) { return t.replace("{time}", L.t(c.demo.start)); }) }, link: confirmLinkEl(c) });
        });
      }
      cal.appendChild(pill);
    });
    // Ignored meetings: dashed outline with a tag to change it back.
    listItems().filter(function (it) { return it.ignored && it.end > start && it.start < end; }).forEach(function (it) {
      var a = Math.max(it.start, start), z = Math.min(it.type === "callback" ? it.start + 15 : it.end, end);
      var box = el("div", { class: "cal-ignored", style: "top:" + (px(a) + 1) + "px;height:" + Math.max(px(z) - px(a) - 2, 18) + "px" });
      box.appendChild(el("button", { type: "button", class: "ign-undo", "aria-label": "Ignored: " + it.label + ". Change how it's treated",
        onclick: function (e) { e.stopPropagation(); showMenu(box, it); } }, ["Ignored: " + it.label]));
      cal.appendChild(box);
    });
  }

  // A red line at the current time on today's plan, like a phone calendar. Moves every minute.
  function nowLine() {
    var cal = $("calendar"), line = cal.querySelector(".cal-now"), start = L.toMin(C.dayStart), end = L.toMin(C.dayEnd);
    var t = L.tzParts(new Date()), show = state.date === t.ymd && t.min >= start && t.min <= end;
    if (!show) { if (line) line.remove(); return; }
    if (!line) cal.appendChild(line = el("div", { class: "cal-now", "aria-hidden": "true" }));
    line.style.top = ((t.min - start) / C.slotMinutes * 30) + "px";
  }
  setInterval(function () { if (calFresh()) nowLine(); }, 60000);

  // ---------- RGA summary (with the definition) ----------
  function renderRGA(plan) {
    var opt = L.rgaSummary(plan);
    var now = L.currentRGA((state.cal.blocks || {})[state.date] || [], allItems());
    var pNow = Math.round(now.share * 100), pOpt = Math.round(opt.share * 100);
    var box = $("rga"); box.innerHTML = "";
    function line(label, pctV, mins, cls) {
      return el("div", { class: "rga-line " + cls }, [
        el("div", { class: "rga-top" }, [el("span", { text: label }), el("strong", { text: pctV + "%" }), el("span", { class: "rga-mins", text: L.dur(mins) })]),
        el("div", { class: "rga-meter", role: "img", "aria-label": label + ": " + pctV + "% of the day" }, [el("div", { class: "rga-fill", style: "width:" + pctV + "%" })])
      ]);
    }
    box.appendChild(el("p", { class: "eyebrow", text: "RGA time" }));
    box.appendChild(line("On your calendar now", pNow, now.rga, "now"));
    box.appendChild(line("If you add the suggested blocks", pOpt, opt.rga, "opt"));
    box.appendChild(el("p", { class: "rga-def", text: "RGA (revenue-generating activity) is time with prospects: calling, rebooks, demos and follow-ups. Everything else (prep, practice, internal meetings, admin, lunch and breaks) is non-RGA." }));
    return { now: now, opt: opt };
  }

  // ---------- Capacity, goal and recommendations ----------
  function callbackCount() { return allItems().filter(function (it) { return it.type === "callback"; }).length; }
  function capacity(cur) {
    // Calling blocks are marked "free," so demos can be booked on top of them.
    // Time taken by meetings, demo prep and wrap-up doesn't count as calling time.
    var cap = { mobile: 0, restaurant: 0, flex: 0 };
    var fixedSlots = cur.plan.slots.filter(function (s) { return s.fixed; });
    ((state.cal.blocks || {})[state.date] || []).forEach(function (b) {
      var k = b.kind || "flex"; if (k === "other") return;
      var mins = Math.max(0, b.end - b.start);
      fixedSlots.forEach(function (s) { mins -= Math.max(0, Math.min(b.end, s.end) - Math.max(b.start, s.start)); });
      cap[k] += Math.max(0, mins);
    });
    return cap;
  }
  function fmtMeet(n) { return n < 0.1 && n > 0 ? n.toFixed(2) : n.toFixed(1); }
  function payoff(meetings, dials) {
    var mins = Math.max(15, Math.ceil(dials / C.dialsPerHour * 60 / 15) * 15);
    var month = Math.max(1, Math.round(meetings * C.callingDaysPerMonth));
    return "+" + fmtMeet(meetings) + (fmtMeet(meetings) === "1.0" ? " meeting" : " meetings") + " a day, about " + month + " a month, for " + L.dur(mins) + " of dialing.";
  }
  // Two rings, like closing your rings: cold dials outside, callbacks inside.
  function rings(rows) {
    var R = [56, 38], W = 14, svg = '<svg class="rings" viewBox="0 0 132 132" aria-hidden="true">';
    rows.forEach(function (r, i) {
      var c = 2 * Math.PI * R[i], f = Math.min(1, r.val / Math.max(1, r.goal));
      svg += '<circle cx="66" cy="66" r="' + R[i] + '" stroke="' + r.color + '" stroke-opacity=".16" stroke-width="' + W + '"/>' +
        '<circle class="arc" cx="66" cy="66" r="' + R[i] + '" stroke="' + r.color + '" stroke-width="' + W + '" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' +
        (c * (1 - f)).toFixed(1) + '" transform="rotate(-90 66 66)"' + (f ? '' : ' stroke-opacity="0"') + '/>';
    });
    var legend = el("dl", { class: "ring-legend" });
    rows.forEach(function (r) {
      legend.appendChild(el("div", { class: r.val >= r.goal ? "done" : null, role: "img", "aria-label": r.label + ": " + r.val + " of " + r.goal }, [
        el("i", { style: "background:" + r.color, "aria-hidden": "true" }),
        el("dt", null, [String(r.val), el("small", { text: " of " + r.goal })]),
        el("dd", { text: r.label })]));
    });
    return [el("div", { html: svg + "</svg>" }).firstChild, legend];
  }
  function renderGoal(cur) {
    var dd = dayData(), r = C.bookingRatePerDial, dph = C.dialsPerHour, gC = C.goalColdDials, gB = C.goalCallbacks;
    var cbs = callbackCount(), cap = capacity(cur);
    var chk = L.taskCheck({ mobileTasks: dd.mobileTasks, restaurantTasks: dd.restaurantTasks, callbacks: cbs, cap: cap });
    var bookedMin = cap.mobile + cap.restaurant + cap.flex;
    var coldTasks = dd.mobileTasks + dd.restaurantTasks, coldPlanned = chk.dials - cbs;
    var capDials = Math.floor(bookedMin / 60 * dph);
    var onTrack = coldPlanned >= gC && cbs >= gB;
    var usedMin = Math.round(coldPlanned / dph * 60);
    var util = bookedMin ? Math.min(100, Math.round(usedMin / bookedMin * 100)) : 0;
    var shortTotal = Math.max(0, chk.mobile.short) + Math.max(0, chk.restaurant.short);

    $("goal-label").textContent = (state.date === L.tzParts(new Date(), L.repZone).ymd ? "Today's" : WEEKDAY[L.weekdayOf(state.date)] + "'s") + " goal";
    $("goal-big").textContent = gC + " + " + gB;
    var pill = $("goal-pill"); pill.textContent = onTrack ? "On track" : "Not there yet"; pill.className = "status-pill " + (onTrack ? "good" : "bad");
    $("cb-count").textContent = String(cbs);

    var m = $("meters"); m.innerHTML = "";
    rings([{ label: "Cold dials you're set up for", val: coldPlanned, goal: gC, color: "var(--ring-cold)" },
           { label: "Callbacks on your calendar", val: cbs, goal: gB, color: "var(--ring-cb)" }]).forEach(function (n) { m.appendChild(n); });

    // Next steps: one line each, most important first
    var steps = $("next-steps"); steps.innerHTML = "";
    var add = function (text, extra) { steps.appendChild(el("li", null, [el("span", { text: text }), extra || null])); };
    if (coldTasks < gC) add("Meez gives you " + coldTasks + " cold calls today, " + (gC - coldTasks) + " short of " + gC + ". Tell your manager.");
    if (capDials < gC || shortTotal > 0) {
      var needMin = Math.ceil(Math.max(gC - capDials, shortTotal) / dph * 60 / 15) * 15;
      var want = chk.mobile.short > 0 && chk.restaurant.short <= 0 ? ["mobile"] : chk.restaurant.short > 0 && chk.mobile.short <= 0 ? ["restaurant", "prime"] : ["mobile", "restaurant", "prime"];
      var cands = L.blocks(cur.plan).filter(function (b) { return want.indexOf(b.type) >= 0 && !blockOnCal(b); });
      var list = null;
      if (cands.length) {
        list = el("ul", { class: "add-list" });
        cands.forEach(function (b) { list.appendChild(el("li", null, [C.blockTypes[b.type].label + ", " + L.tr(b.start, b.end), blockLinkEl(b)])); });
      }
      add("Book about " + L.dur(needMin) + " more calling time" + (bookedMin ? "" : " (you have none yet)") + "." + (list ? " Add these blocks:" : ""), list);
    }
    if (cbs < gB) add((gB - cbs) + " more " + (gB - cbs === 1 ? "callback" : "callbacks") + " to reach " + gB + ". Set a Nooks reminder for every \u201ccall me back.\u201d");
    if (!steps.children.length && chk.idleMinutes >= 15) {
      var extra = chk.spare.mobile + chk.spare.restaurant + chk.spare.flex;
      add("You have room for about " + extra + " more calls in the time you've booked. Work further down your Meez lists: " + payoff(chk.spareMeetings, extra));
    }
    if (!steps.children.length) add("You're set up to hit it. Work every callback within a day.");
    var gain = Math.max(0, gC - coldPlanned) * (r.mobileBlock + r.restaurantBlock) / 2 + Math.max(0, gB - cbs) * r.callback;
    $("goal-payoff").textContent = gain > 0 ? "Hitting " + gC + " + " + gB + ": " + payoff(gain, Math.max(0, gC - coldPlanned) + Math.max(0, gB - cbs)) : "";

    // Stats
    var focusMin = Math.round(chk.dials / dph * 60 / 5) * 5;
    var stats = $("goal-stats"); stats.innerHTML = "";
    [[chk.expected.toFixed(1), "expected meetings"], [focusMin ? L.dur(focusMin).replace(/ hours?/, "h").replace(" minutes", "m") : "0m", "focused dialing at " + dph + "/hr"],
     [bookedMin ? L.dur(bookedMin).replace(/ hours?/, "h").replace(" minutes", "m") : "None", "calling time booked" + (bookedMin ? ", " + util + "% used" : "")]].forEach(function (x) {
      stats.appendChild(el("div", null, [el("div", { class: "stat-num", text: x[0] }), el("div", { class: "stat-label", text: x[1] })]));
    });

    // Details: the full breakdown
    var det = $("goal-details"); det.innerHTML = "";
    function row(label, rw, minutes, spare) {
      var st = rw.short > 0 ? [minutes ? rw.short + " won't fit" : "No time booked", "bad"] : !rw.tasks ? ["No tasks", "bad"] : ["Fits", "ok"];
      return el("tr", null, [el("td", { text: label }), el("td", { class: "num", text: String(rw.tasks) }), el("td", { class: "num", text: minutes ? L.dur(minutes) : "\u2014" }),
        el("td", { class: "num", text: String(rw.capacity) }), el("td", { class: "num", text: spare > 0 ? "+" + spare : "\u2014" }), el("td", { class: st[1], text: st[0] })]);
    }
    var tb = el("tbody", null, [row("Mobile", chk.mobile, cap.mobile, chk.spare.mobile), row("Restaurant", chk.restaurant, cap.restaurant, chk.spare.restaurant)]);
    if (cap.flex) tb.appendChild(el("tr", null, [el("td", { text: "Other call blocks" }), el("td", { class: "num", text: "\u2014" }), el("td", { class: "num", text: L.dur(cap.flex) }), el("td", { class: "num", text: String(chk.flexCapacity) }), el("td", { class: "num", text: chk.spare.flex > 0 ? "+" + chk.spare.flex : "\u2014" }), el("td", { class: "hint", text: "Covers either" })]));
    det.appendChild(el("div", { class: "table-scroll" }, [el("table", { class: "check-table" }, [
      el("thead", null, [el("tr", null, ["Meez list", "Calls", "Time booked", "Can dial", "Room for more", ""].map(function (h, i) { return el("th", { class: i && i < 5 ? "num" : null, text: h }); }))]), tb])]));
    det.appendChild(el("p", { class: "hint", text: "Expected meetings use the share of dials that booked a demo last quarter: mobile " + pct(r.mobileBlock, 1) + ", restaurant line " + pct(r.restaurantBlock, 1) + ", callback " + pct(r.callback, 1) +
      ". Calling time is the calling blocks on your calendar at " + dph + " dials an hour, minus any meetings inside them." }));

    return { chk: chk, cbs: cbs, bookedMin: bookedMin, cap: cap, coldPlanned: coldPlanned, coldTasks: coldTasks, onTrack: onTrack, util: util, shortTotal: shortTotal };
  }

  function renderNotes(cur) {
    var notes = cur.plan.notes.slice();
    var allDay = (state.cal.allDay || {})[state.date] || [];
    allDay.forEach(function (a) { notes.unshift((a.outOfOffice ? "You're marked out of office: " : "All-day event: ") + q(a.label) + "."); });
    var box = $("plan-notes"); box.innerHTML = "";
    notes.forEach(function (n) { box.appendChild(el("li", { text: n })); });
    box.hidden = !notes.length;
  }

  // ---------- Google Calendar ----------
  function calStatus(text, isErr) { calMsg = text ? { text: text, err: !!isErr } : null; renderConnect(); }
  function renderConnect() {
    var connected = calFresh();
    $("connect-card").hidden = connected;
    $("planner").hidden = !connected;
    var box = $("cal-box"); box.innerHTML = "";
    var mini = $("cal-mini"); mini.innerHTML = "";
    if (!C.googleClientId) { box.appendChild(el("p", { class: "hint", text: "Calendar connection isn't set up yet. Your manager adds it once (see the README)." })); return; }
    if (connected) {
      mini.appendChild(el("span", { class: calMsg && calMsg.err ? "cal-status err" : "hint", text: calMsg ? calMsg.text : "Calendar updated " + clock(state.cal.fetchedAt) }));
      mini.appendChild(el("button", { class: "link-btn", type: "button", text: "Refresh", onclick: function () { if (token) fetchDays(); else connect(); } }));
      mini.appendChild(el("button", { class: "link-btn", type: "button", text: "Disconnect", onclick: disconnect }));
      return;
    }
    if (calMsg) box.appendChild(el("p", { class: "cal-status" + (calMsg.err ? " err" : ""), text: calMsg.text }));
    box.appendChild(el("button", { class: "btn btn-primary btn-big", type: "button", text: state.cal.connected ? "Reconnect Google Calendar" : "Connect Google Calendar", onclick: connect }));
  }
  function loadGis(cb) {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return cb();
    var sc = document.createElement("script");
    sc.src = "https://accounts.google.com/gsi/client"; sc.async = true; sc.onload = cb;
    sc.onerror = function () { calStatus("Couldn't reach Google. Check your internet connection and try again.", true); };
    document.head.appendChild(sc);
  }
  function connect(then) {
    if (location.protocol === "file:") { calStatus("Google sign-in only works from the site's web address, not a file on your computer.", true); return; }
    calStatus("Opening Google sign-in\u2026");
    loadGis(function () {
      try {
        window.google.accounts.oauth2.initTokenClient({
          client_id: C.googleClientId, scope: C.calendarScope,
          callback: function (resp) {
            if (resp.error) { calStatus("Google didn't give access: " + resp.error + ".", true); return; }
            token = resp.access_token; state.cal.connected = true; save();
            if (typeof then === "function") then(); else fetchDays();
          },
          error_callback: function (e) {
            calStatus(e && e.type === "popup_closed" ? "Sign-in was closed before it finished. Try again." :
              e && e.type === "popup_failed_to_open" ? "Your browser blocked the sign-in pop-up. Allow pop-ups for this site and try again." : "Sign-in didn't work. Try again.", true);
          }
        }).requestAccessToken({ prompt: state.cal.connected ? "" : "consent" });
      } catch (err) { calStatus("Sign-in didn't start. Check the client ID in config.js.", true); }
    });
  }
  function fetchDays() {
    var days = L.planDays(new Date());
    var from = new Date(days[0] + "T00:00:00Z"); from.setUTCDate(from.getUTCDate() - 1);
    var to = new Date(days[1] + "T00:00:00Z"); to.setUTCDate(to.getUTCDate() + 2);
    var url = "https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=250" +
      "&timeMin=" + encodeURIComponent(from.toISOString()) + "&timeMax=" + encodeURIComponent(to.toISOString()) +
      "&fields=" + encodeURIComponent("timeZone,items(id,summary,description,htmlLink,start,end,status,transparency,eventType,attendees(email,self,resource,responseStatus),extendedProperties)");
    calStatus("Loading your calendar\u2026");
    fetch(url, { headers: { Authorization: "Bearer " + token } }).then(function (r) {
      if (r.status === 401) { token = null; throw new Error("Your Google sign-in expired. Click Refresh."); }
      if (r.status === 403) throw new Error("Google blocked access. Your Workspace admin may need to allow this app.");
      if (!r.ok) throw new Error("Google Calendar didn't respond (" + r.status + "). Try again in a minute.");
      return r.json();
    }).then(function (data) {
      // Show everything on the rep's own calendar clock. If that changes which days to plan, load again.
      if (data.timeZone && L.validZone(data.timeZone) && data.timeZone !== L.repZone) {
        state.tz = data.timeZone; L.setRepZone(data.timeZone); save();
        var now = L.planDays(new Date());
        if (now.join() !== days.join()) { if (now.indexOf(state.date) < 0) state.date = now[0]; fetchDays(); return; }
      }
      var items = {}, allDay = {}, blocks = {}, confirms = {};
      days.forEach(function (d) { items[d] = []; allDay[d] = []; blocks[d] = []; confirms[d] = []; });
      (data.items || []).forEach(function (ev) {
        var r = L.eventToItem(ev);
        if (r.confirm) { if (confirms[r.confirm.date]) confirms[r.confirm.date].push(r.confirm); }
        else if (r.block) { if (blocks[r.block.date]) blocks[r.block.date].push(r.block); }
        else if (r.item) { if (items[r.item.date]) items[r.item.date].push(r.item); }
        else if (r.allDay && allDay[r.date]) allDay[r.date].push({ label: r.label, outOfOffice: r.outOfOffice });
      });
      var ids = []; days.forEach(function (d) { items[d].forEach(function (it) { ids.push(it.id); }); });
      var keepHidden = (state.cal.hidden || []).filter(function (id) { return ids.indexOf(id) >= 0; });
      state.cal = { connected: true, range: days, items: items, allDay: allDay, blocks: blocks, confirms: confirms, hidden: keepHidden, fetchedAt: Date.now() };
      save(); calMsg = null; renderDay();
    }).catch(function (err) { calStatus(err.message || "Couldn't load your calendar.", true); });
  }
  // Adds a calling block to the rep's calendar as Free, then reloads the calendar so it shows "On calendar".
  function addBlock(ev, block, btn, retried, store) {
    store = store || "blocks";
    if (!token) { connect(function () { addBlock(ev, block, btn, true, store); }); return; }
    if (btn) { btn.disabled = true; btn.textContent = "Adding\u2026"; }
    fetch("https://www.googleapis.com/calendar/v3/calendars/primary/events", {
      method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(ev)
    }).then(function (r) {
      if (r.status === 401 && !retried) { token = null; return "retry"; }
      if (r.status === 401 || r.status === 403) throw new Error("Google didn't let the site add the block. Click Disconnect, then connect again and allow calendar access.");
      if (!r.ok) throw new Error("Google Calendar didn't add the block (" + r.status + "). Try again in a minute.");
      return r.json();
    }).then(function (res) {
      if (res === "retry") { connect(function () { addBlock(ev, block, btn, true, store); }); return; }
      state.cal[store] = state.cal[store] || {};
      (state.cal[store][block.date] = state.cal[store][block.date] || []).push(block); save(); calMsg = null; renderDay(); fetchDays();
    }).catch(function (err) {
      if (btn) { btn.disabled = false; btn.textContent = "+ Calendar"; }
      calStatus(err.message || "Couldn't add the block.", true);
    });
  }
  function disconnect() {
    try { if (token && window.google) window.google.accounts.oauth2.revoke(token, function () {}); } catch (e) { /* ignore */ }
    token = null; state.cal = { connected: false }; save(); calMsg = null; renderDay();
  }

  function renderDay() {
    closeMenu();
    renderConnect();
    if (!calFresh()) return;
    L.setViewDate(state.date);
    renderDaySwitch();
    var dd = dayData();
    $("mobile-tasks").textContent = String(dd.mobileTasks);
    $("restaurant-tasks").textContent = String(dd.restaurantTasks);
    var cur = planFor();
    var tc = renderGoal(cur);
    $("plan-title").textContent = dayName(state.date) === "Today" ? "Today's plan" : WEEKDAY[L.weekdayOf(state.date)] + "'s plan";
    cur.rga = renderRGA(cur.plan);
    renderNotes(cur);
    renderCalendar(cur.plan);
    // Say which day and clock this is, unless it's the plain East coast day on Eastern time.
    var zn = $("zone-note"), other = L.view.abbr !== L.zoneAbbr(C.planTimeZone, state.date) || L.team !== C.teams[0];
    zn.hidden = !other;
    zn.textContent = other ? C.repZoneNote.replace("{team}", L.team.name).replace("{hours}", L.tr(L.toMin(C.dayStart), L.toMin(C.dayEnd))).replace("{zone}", L.view.abbr) : "";
    renderSubmit(cur, tc);
  }

  // ---------- Submit Gameplan: share the day as planned with the manager dashboard ----------
  // Sent only when the rep clicks the button. No meeting titles, callback names or guests.
  function gameplanDay(cur, tc) {
    var items = allItems(), dd = dayData(), cal = (state.cal.blocks || {})[state.date] || [];
    var rgaNow = cur.rga ? cur.rga.now : L.currentRGA(cal, items), rgaOpt = L.rgaSummary(cur.plan);
    return {
      date: state.date,
      mobileTasks: dd.mobileTasks, restaurantTasks: dd.restaurantTasks, callbacks: tc.cbs,
      coldPlanned: tc.coldPlanned, goalCold: C.goalColdDials, goalCallbacks: C.goalCallbacks, onTrack: tc.onTrack,
      bookedMinutes: tc.bookedMin, mobileMinutes: Math.round(tc.cap.mobile), restaurantMinutes: Math.round(tc.cap.restaurant), flexMinutes: Math.round(tc.cap.flex),
      utilization: tc.util, expectedMeetings: Math.round(tc.chk.expected * 100) / 100,
      rgaMinutes: rgaNow.rga, nonRgaMinutes: rgaNow.total - rgaNow.rga, rgaPlanMinutes: rgaOpt.rga,
      demos: items.filter(function (it) { return it.type === "meeting" && L.demoKind(it) === "Demo"; }).length,
      followUps: items.filter(function (it) { return it.type === "meeting" && L.demoKind(it) === "Follow-up"; }).length,
      internalMeetings: items.filter(function (it) { return it.type === "meeting" && !L.isDemo(it) && !it.lunch; }).length,
      ignored: listItems().filter(function (it) { return it.ignored; }).length,
      shortTasks: tc.shortTotal, idleMinutes: tc.chk.idleMinutes,
      plan: L.gameplan(cur.plan, cal)
    };
  }
  var submitting = false, submitErr = null, lastDay = null;
  function clock(ms) { return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: L.repZone }); }
  function renderSubmit(cur, tc) {
    var box = $("submit-box"), T = C.submitText;
    box.hidden = !C.dashboardEndpoint || !tc;
    if (box.hidden) return;
    lastDay = gameplanDay(cur, tc);
    var sub = state.submitted[state.date], same = sub && sub.sig === JSON.stringify(lastDay);
    var btn = $("submit-plan"), st = $("submit-status");
    btn.hidden = !!same && !submitting;
    btn.disabled = submitting;
    btn.textContent = submitting ? T.sending : T.button;
    st.className = "hint submit-status" + (submitErr || (sub && !same) ? " warn" : same ? " ok" : "");
    st.textContent = submitErr || (!sub ? T.share : (same ? T.done : T.changed).replace("{time}", clock(sub.at)));
  }
  function submitPlan(retried) {
    if (!lastDay || submitting) return;
    if (!token) { connect(function () { submitPlan(true); }); return; }
    var day = lastDay, sig = JSON.stringify(day);
    submitting = true; submitErr = null; renderDay();
    fetch(C.dashboardEndpoint, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ action: "submit", token: token, day: day }) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        submitting = false;
        if (res && res.ok) { state.submitted[day.date] = { at: Date.now(), sig: sig }; save(); renderDay(); return; }
        if (res && res.auth && !retried) { token = null; renderDay(); connect(function () { submitPlan(true); }); return; }
        submitErr = (res && res.error) || C.submitText.failed; renderDay();
      })
      .catch(function () { submitting = false; submitErr = C.submitText.failed; renderDay(); });
  }

  function initDay() {
    load();
    $("submit-plan").addEventListener("click", function () { submitPlan(false); });
    renderDay();
  }

  // =====================================================================
  // TABS + INIT
  // =====================================================================
  function showTab() {
    var day = !C.showHowItWorks || location.hash === "#my-day";
    $("tabs").hidden = !C.showHowItWorks;
    $("panel-how").hidden = day; $("panel-day").hidden = !day;
    $("tab-how").setAttribute("aria-current", day ? "false" : "page");
    $("tab-day").setAttribute("aria-current", day ? "page" : "false");
  }
  window.addEventListener("hashchange", function () { showTab(); window.scrollTo(0, 0); });

  if (C.showHowItWorks) {
    renderAutoBox(); renderFlow(); renderCheat(); renderRejectTable(); renderCallbacks();
    new Wizard($("sim"), SIM, "start");
  }
  initDay();
  showTab();
})();
