/* ARES SWARM mission-control UI: wires DOM controls to the headless engine and renderer. */
(function () {
  'use strict';
  var A = window.Ares, $ = function (id) { return document.getElementById(id); };
  var canvas = $('map'), R = new AresRender.Renderer(canvas);
  var state = { sim: null, playing: true, speed: 12, acc: 0, last: performance.now(), follow: false, lastEvents: -1, exp: null };

  function cfgFromUI() { return { mode: $('modeSel').value, commsEnabled: $('comms').checked, los: $('losTog').checked, commsRange: rangeVal() }; }
  function rangeVal() { var v = +$('commsRange').value; return v >= 100 ? Infinity : v; }
  function newSim(seed, keepCam) {
    state.sim = A.createSim(seed, cfgFromUI());
    R.setWorld(state.sim.world);
    $('seed').value = seed; $('sSeed').textContent = seed;
    if (!keepCam) R.overview();
    state.lastEvents = -1; buildCards(); updateUI();
  }
  function fmtT(t) { return 'T+' + String(t).padStart(4, '0'); }

  function buildCards() {
    var box = $('roverCards'); box.innerHTML = '';
    state.sim.rovers.forEach(function (r) {
      var b = document.createElement('button');
      b.className = 'rover-card'; b.style.setProperty('--c', r.color); b.id = 'card' + r.id;
      b.setAttribute('aria-label', 'Select rover ' + r.name);
      b.innerHTML = '<span class="dot"></span><span class="name">' + r.name.toUpperCase() + '</span><span class="state"></span>' +
        '<span class="ebar" role="meter" aria-label="' + r.name + ' energy" aria-valuemin="0" aria-valuemax="' + r.maxEnergy + '"><span></span></span><span class="meta"></span>';
      b.onclick = function () { select(r.id); };
      box.appendChild(b);
    });
  }
  function select(id) { R.opts.selected = id; updateUI(); }

  function updateUI() {
    var s = state.sim, c = A.coverage(s);
    $('clock').textContent = fmtT(s.tick);
    $('sExplored').textContent = (100 * c.all).toFixed(1) + '%';
    $('sReach').textContent = (100 * c.reachable).toFixed(1) + '%';
    $('covFill').style.width = (100 * c.reachable) + '%';
    $('sTargets').textContent = Object.keys(s.discoveredTargets).length + '/' + s.world.targets.length;
    var dist = 0; s.rovers.forEach(function (r) { dist += r.distance; });
    $('sDist').textContent = dist.toFixed(0);
    $('sRepeat').textContent = s.metrics.repeatedVisits;
    $('modePill').textContent = s.cfg.mode.toUpperCase() + (s.cfg.mode === 'cooperative' && !s.cfg.commsEnabled ? ' · COMMS DOWN' : '');
    $('modePill').classList.toggle('ind', s.cfg.mode !== 'cooperative');
    if (s.missionComplete) $('modePill').textContent += ' · MISSION COMPLETE';
    $('modePill').classList.toggle('done', !!s.missionComplete);
    $('blackoutBtn').disabled = s.cfg.mode !== 'cooperative' || s.tick < s.blackoutUntil;
    drawSpark();
    s.rovers.forEach(function (r) {
      var card = $('card' + r.id); if (!card) return;
      card.classList.toggle('sel', R.opts.selected === r.id);
      card.setAttribute('aria-pressed', R.opts.selected === r.id ? 'true' : 'false');
      var st = card.querySelector('.state'); st.textContent = r.state; st.className = 'state ' + r.state;
      var eb = card.querySelector('.ebar'); eb.firstChild.style.width = (100 * r.energy / r.maxEnergy) + '%'; eb.setAttribute('aria-valuenow', r.energy.toFixed(0));
      var obj = r.objective ? 'frontier (' + r.objective.x + ',' + r.objective.y + ') gain ' + r.objective.gain : '—';
      card.querySelector('.meta').innerHTML = '<span>⚡ ' + r.energy.toFixed(0) + '</span><span>↦ ' + r.distance.toFixed(0) + ' m</span><span>◆ ' +
        r.discoveries.length + '</span><span>' + linkText(s, r) + '</span><span style="flex-basis:100%">obj: ' + obj + '</span>';
    });
    $('failBtn').textContent = 'Simulate failure: ' + s.rovers[R.opts.selected].name;
    $('failBtn').disabled = s.rovers[R.opts.selected].failed;
    if (s.events.length !== state.lastEvents) {
      state.lastEvents = s.events.length;
      var ol = $('events'); ol.innerHTML = '';
      s.events.slice(-40).reverse().forEach(function (e) {
        var li = document.createElement('li'); li.className = e.kind;
        li.innerHTML = '<time>' + fmtT(e.tick) + '</time><span></span>'; li.lastChild.textContent = e.msg; ol.appendChild(li);
      });
    }
  }

  function linkText(s, r) {
    if (s.cfg.mode !== 'cooperative') return 'solo';
    if (!r.comms) return s.tick < s.blackoutUntil ? 'blackout' : 'link ✕';
    var n = s.rovers.filter(function (o) { return o !== r && o.comms && o.group === r.group; }).length;
    return n ? 'link ✓ ' + (n + 1) + ' net' : 'out of range';
  }
  /** Coverage-vs-time sparkline: current run, plus experiment means (if an experiment has been run). */
  function drawSpark() {
    var cv = $('spark'); if (!cv || !cv.getContext) return;
    var ctx = cv.getContext('2d'), W = cv.width, H = cv.height, s = state.sim.metrics.coverageSeries, ex = state.expResult;
    var L = Math.max(s.length, ex ? ex.aggregate.cooperative.meanSeries.length : 0, 100);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = '#3d2219'; ctx.lineWidth = 1;
    [0.25, 0.5, 0.75].forEach(function (v) { ctx.beginPath(); ctx.moveTo(0, H - 4 - v * (H - 8)); ctx.lineTo(W, H - 4 - v * (H - 8)); ctx.stroke(); });
    function line(arr, col, w) {
      if (!arr || !arr.length) return; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath();
      arr.forEach(function (v, t) { var x = W * t / (L - 1), y = H - 4 - v * (H - 8); if (t) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
    }
    if (ex) { line(ex.aggregate.independent.meanSeries, '#f0b35a88', 1.5); line(ex.aggregate.cooperative.meanSeries, '#4fd1c588', 1.5); }
    line(s, '#ffffff', 2);
    var last = s[s.length - 1] || 0;
    $('sparkLegend').textContent = 'Coverage vs time · this run (white) ' + (100 * last).toFixed(1) + '%' +
      (ex ? ' · experiment means (' + ex.opts.model + '): independent (ochre), cooperative (teal)' : '');
  }

  function frame(now) {
    var dt = Math.min(0.25, (now - state.last) / 1000); state.last = now;
    if (state.playing && !state.exp) {
      state.acc += dt * state.speed;
      var n = 0;
      while (state.acc >= 1 && n < 30) { A.step(state.sim); state.acc -= 1; n++; }
      if (n) updateUI();
    }
    if (state.follow) { var r = state.sim.rovers[R.opts.selected]; if (r._px !== undefined) { R.cam.x += (r._px - R.cam.x) * 0.15; R.cam.y += (r._py - R.cam.y) * 0.15; } }
    R.draw(state.sim, state.playing ? Math.min(1, state.acc) : 1);
    requestAnimationFrame(frame);
  }

  // ---- camera interaction ----
  var drag = null;
  canvas.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, cx: R.cam.x, cy: R.cam.y, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag) return; var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; state.follow = false; $('follow').setAttribute('aria-pressed', 'false'); }
    R.cam.x = drag.cx - dx / R.cam.z; R.cam.y = drag.cy - dy / R.cam.z;
  });
  canvas.addEventListener('pointerup', function (e) {
    if (drag && !drag.moved) {
      var rect = canvas.getBoundingClientRect(), cw = rect.width, ch = rect.height, best = -1, bd = 28 / R.cam.z;
      var wx = (e.clientX - rect.left - cw / 2) / R.cam.z + R.cam.x, wy = (e.clientY - rect.top - ch / 2) / R.cam.z + R.cam.y;
      state.sim.rovers.forEach(function (r) { if (r._px === undefined) return; var d = Math.hypot(r._px - wx, r._py - wy); if (d < bd) { bd = d; best = r.id; } });
      if (best >= 0) select(best);
    }
    drag = null;
  });
  canvas.addEventListener('wheel', function (e) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  canvas.addEventListener('keydown', function (e) {
    var p = 40 / R.cam.z;
    if (e.key === 'ArrowLeft') R.cam.x -= p; else if (e.key === 'ArrowRight') R.cam.x += p; else if (e.key === 'ArrowUp') R.cam.y -= p; else if (e.key === 'ArrowDown') R.cam.y += p;
    else if (e.key === '+' || e.key === '=') zoom(1.2); else if (e.key === '-') zoom(1 / 1.2); else if (e.key === ' ') togglePlay(); else return;
    e.preventDefault();
  });
  function zoom(f) { R.cam.z = Math.max(0.3, Math.min(8, R.cam.z * f)); }
  $('zoomIn').onclick = function () { zoom(1.25); };
  $('zoomOut').onclick = function () { zoom(1 / 1.25); };
  $('overview').onclick = function () { state.follow = false; $('follow').setAttribute('aria-pressed', 'false'); R.overview(); };
  $('follow').onclick = function () { state.follow = !state.follow; this.setAttribute('aria-pressed', String(state.follow)); if (state.follow && R.cam.z < 1.5) R.cam.z = 2; };
  $('viewSel').onchange = function () { R.opts.view = this.value; };
  function setProjection(iso) {
    R.setIso(iso); $('vIso').setAttribute('aria-pressed', String(iso)); $('vMap').setAttribute('aria-pressed', String(!iso));
    canvas.setAttribute('aria-label', (iso ? 'Isometric 3D terrain view' : 'Top-down terrain map') + ' with rovers. Drag to pan, scroll to zoom, click a rover to select.');
  }
  $('vIso').onclick = function () { setProjection(true); };
  $('vMap').onclick = function () { setProjection(false); };
  $('losTog').onchange = function () { newSim(state.sim.seed, true); };
  $('commsRange').oninput = function () {
    var v = rangeVal(); state.sim.cfg.commsRange = v; $('commsRangeVal').textContent = v === Infinity ? 'unlimited' : v + ' cells';
  };
  $('blackoutBtn').onclick = function () { A.commsBlackout(state.sim, 40); updateUI(); };
  $('tPaths').onchange = function () { R.opts.paths = this.checked; };
  $('tSensors').onchange = function () { R.opts.sensors = this.checked; };
  $('tTruth').onchange = function () { R.opts.truth = this.checked; };

  // ---- controls ----
  function togglePlay() { state.playing = !state.playing; $('play').textContent = state.playing ? 'Pause' : 'Start'; }
  $('play').onclick = togglePlay;
  $('stepBtn').onclick = function () { if (state.playing) togglePlay(); A.step(state.sim); updateUI(); };
  $('reset').onclick = function () { newSim(state.sim.seed, true); };
  $('regen').onclick = function () { var v = parseInt($('seed').value, 10); newSim(v > 0 ? v : A.DEFAULT_SEED); };
  $('randSeed').onclick = function () { newSim(1 + Math.floor(Math.random() * 99999)); };
  $('speed').oninput = function () { state.speed = +this.value; $('speedVal').textContent = this.value + ' t/s'; };
  $('modeSel').onchange = function () { newSim(state.sim.seed, true); };
  $('comms').onchange = function () {
    state.sim.cfg.commsEnabled = this.checked;
    state.sim.events.push({ tick: state.sim.tick, rover: null, kind: 'warn', msg: 'Comms ' + (this.checked ? 'restored' : 'lost') + ' (operator toggle).' });
    updateUI();
  };
  $('failBtn').onclick = function () { A.failRover(state.sim, R.opts.selected, 'operator-injected failure'); updateUI(); };

  // ---- exports (Blob + a[download]) ----
  function download(name, data, type) {
    var blob = data instanceof Blob ? data : new Blob([data], { type: type });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  $('exJson').onclick = function () { download('ares-mission-seed' + state.sim.seed + '-t' + state.sim.tick + '.json', JSON.stringify(A.exportMission(state.sim), null, 1), 'application/json'); };
  $('exPng').onclick = function () { canvas.toBlob(function (b) { download('ares-map-seed' + state.sim.seed + '-t' + state.sim.tick + '.png', b); }, 'image/png'); };

  // ---- experiment (chunked so the UI stays responsive) ----
  function openExp() {
    var plan = A.experimentPlan({ model: $('expModel').value });
    $('expModelLbl').textContent = '· ' + plan.opts.model + ' model'; $('sweepTable').hidden = true; $('sweepStatus').textContent = '';
    state.exp = { plan: plan, i: 0 };
    $('expModal').hidden = false; $('expBody').hidden = true; $('expClose').focus();
    $('expSetup').textContent = plan.opts.seeds.length + ' seeds × 2 modes, ' + plan.opts.steps + ' ticks each, identical terrain/starts/energy/sensors; scheduled failure of ' +
      A.ROVER_DEFS[plan.opts.failure.rover].name + ' at tick ' + plan.opts.failure.tick + '. Seeds: ' + plan.opts.seeds.join(', ') + '.';
    setTimeout(chunk, 30);
  }
  function chunk() {
    var ex = state.exp; if (!ex) return;
    A.runJob(ex.plan, ex.i++);
    var pct = Math.round(100 * ex.i / ex.plan.jobs.length);
    $('expProgFill').style.width = pct + '%'; $('expProg').setAttribute('aria-valuenow', pct);
    $('expStatus').textContent = 'Running ' + ex.i + ' / ' + ex.plan.jobs.length + ' simulations…';
    if (ex.i < ex.plan.jobs.length) setTimeout(chunk, 0); else showResults(ex.plan);
  }
  function showResults(plan) {
    var agg = A.aggregate(plan.results); state.expResult = { opts: plan.opts, results: plan.results, aggregate: agg }; drawSpark();
    $('expStatus').textContent = 'Complete: ' + plan.results.length + ' simulations.';
    $('expBody').hidden = false; $('expText').textContent = A.describe(agg);
    var rows = [['coverageReachable', 'Reachable coverage', 100, '%'], ['uniqueCells', 'Unique cells', 1, ''], ['totalDistance', 'Total movement', 1, ''],
      ['energyUsed', 'Energy used', 1, ''], ['repeatedVisits', 'Repeated visits', 1, ''], ['redundantObservations', 'Redundant observations', 1, ''],
      ['redundantDiscoveries', 'Redundant discoveries', 1, ''], ['targetsFound', 'Targets found', 1, ''], ['t25', 'Ticks to 25%', 1, ''],
      ['t50', 'Ticks to 50%', 1, ''], ['t75', 'Ticks to 75%', 1, ''], ['gainAfterFailure', 'Coverage gain after failure', 100, '%']];
    function cell(s, m, u) { if (s.mean === null) return 'n/a'; var t = (s.mean * m).toFixed(m === 100 ? 1 : 0) + ' ± ' + (s.std * m).toFixed(m === 100 ? 1 : 0) + u; return s.missing ? t + ' (' + s.missing + ' not reached)' : t; }
    $('aggTable').innerHTML = '<caption>Means ± sample standard deviation (n per mode = ' + agg.cooperative.runs + ')</caption><tr><th>Metric</th><th class="c-ind">Independent</th><th class="c-coop">Cooperative</th></tr>' +
      rows.map(function (r) { return '<tr><td>' + r[1] + '</td><td>' + cell(agg.independent[r[0]], r[2], r[3]) + '</td><td>' + cell(agg.cooperative[r[0]], r[2], r[3]) + '</td></tr>'; }).join('');
    $('seedTable').innerHTML = '<caption>Per-seed final reachable coverage</caption><tr><th>Seed</th><th class="c-ind">Indep.</th><th class="c-coop">Coop.</th><th>Δ pp</th></tr>' +
      plan.opts.seeds.map(function (sd) {
        var i = plan.results.filter(function (r) { return r.seed === sd && r.mode === 'independent'; })[0], c = plan.results.filter(function (r) { return r.seed === sd && r.mode === 'cooperative'; })[0];
        return '<tr><td>' + sd + '</td><td>' + (100 * i.coverageReachable).toFixed(1) + '%</td><td>' + (100 * c.coverageReachable).toFixed(1) + '%</td><td>' + (100 * (c.coverageReachable - i.coverageReachable)).toFixed(1) + '</td></tr>';
      }).join('');
    drawChart(agg, plan.opts);
  }
  function drawChart(agg, opts) {
    var cv = $('expChart'), ctx = cv.getContext('2d'), W = cv.width, H = cv.height, P = { l: 44, r: 16, t: 16, b: 30 };
    ctx.clearRect(0, 0, W, H); ctx.font = '11px system-ui'; ctx.fillStyle = '#b59a88'; ctx.strokeStyle = '#3d2219';
    for (var g = 0; g <= 4; g++) {
      var y = P.t + (H - P.t - P.b) * (1 - g / 4); ctx.beginPath(); ctx.moveTo(P.l, y); ctx.lineTo(W - P.r, y); ctx.stroke(); ctx.fillText((g * 25) + '%', 8, y + 4);
    }
    var L = agg.cooperative.meanSeries.length;
    function X(t) { return P.l + (W - P.l - P.r) * t / (L - 1); } function Y(v) { return P.t + (H - P.t - P.b) * (1 - v); }
    ctx.fillText('tick 0', P.l, H - 10); ctx.fillText('tick ' + (L - 1), W - P.r - 50, H - 10);
    var fx = X(opts.failure.tick); ctx.strokeStyle = '#ff5d5d88'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(fx, P.t); ctx.lineTo(fx, H - P.b); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#ff8a8a'; ctx.fillText('scheduled failure', fx + 4, P.t + 12);
    [['independent', '#f0b35a'], ['cooperative', '#4fd1c5']].forEach(function (m) {
      var s = agg[m[0]].meanSeries; ctx.strokeStyle = m[1]; ctx.lineWidth = 2.5; ctx.beginPath();
      s.forEach(function (v, t) { if (t) ctx.lineTo(X(t), Y(v)); else ctx.moveTo(X(t), Y(v)); }); ctx.stroke();
      ctx.fillStyle = m[1]; ctx.fillText(m[0] + ' (mean of ' + agg[m[0]].runs + ')', X(L - 1) - 170, Y(s[L - 1]) - 8);
    });
    ctx.lineWidth = 1;
  }
  $('expBtn').onclick = openExp;
  // comms-range sweep (cooperative only), chunked one simulation at a time
  $('sweepBtn').onclick = function () {
    var ranges = [4, 8, 16, 28, 48, Infinity], seeds = A.EXP_DEFAULTS.seeds, rows = [], ri = 0, si = 0, cov = [];
    $('sweepBtn').disabled = true;
    (function next() {
      if (!state.exp) { $('sweepBtn').disabled = false; return; }
      var sim = A.createSim(seeds[si], A.experimentConfig({ failure: A.EXP_DEFAULTS.failure, commsRange: ranges[ri] }, 'cooperative'));
      A.run(sim, A.EXP_DEFAULTS.steps); cov.push(A.coverage(sim).reachable);
      $('sweepStatus').textContent = 'Sweep: range ' + ranges[ri] + ', seed ' + seeds[si] + ' (' + (ri * seeds.length + si + 1) + '/' + ranges.length * seeds.length + ')…';
      if (++si >= seeds.length) { var st = A.stats(cov); rows.push([ranges[ri], st]); cov = []; si = 0; ri++; }
      if (ri < ranges.length) return setTimeout(next, 0);
      $('sweepBtn').disabled = false;
      $('sweepStatus').textContent = 'Comms-range sweep complete (simulation results, cooperative mode, v0.2 sensing, ' + seeds.length + ' seeds × ' + A.EXP_DEFAULTS.steps + ' ticks).';
      var tb = $('sweepTable'); tb.hidden = false;
      tb.innerHTML = '<caption>Final reachable coverage vs comms range (mean ± sample std)</caption><tr><th>Range (cells)</th><th class="c-coop">Coverage</th></tr>' +
        rows.map(function (r) { return '<tr><td>' + (r[0] === Infinity ? 'unlimited' : r[0]) + '</td><td>' + (100 * r[1].mean).toFixed(1) + '% ± ' + (100 * r[1].std).toFixed(1) + '</td></tr>'; }).join('');
    })();
  };
  $('expClose').onclick = function () { state.exp = null; $('expModal').hidden = true; $('expBtn').focus(); };
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('expModal').hidden) $('expClose').onclick(); });
  $('exCsv').onclick = function () { if (state.expResult) download('ares-experiment.csv', A.toCSV(state.expResult.results), 'text/csv'); };
  $('exExpJson').onclick = function () {
    if (!state.expResult) return;
    var r = state.expResult, out = { opts: r.opts, text: A.describe(r.aggregate), aggregate: r.aggregate, results: r.results };
    download('ares-experiment.json', JSON.stringify(out, null, 1), 'application/json');
  };
  // experiment finished -> leave state.exp non-null until closed so the live sim stays paused behind the modal

  window.addEventListener('resize', function () { R.resize(); });
  R.resize();
  newSim(A.DEFAULT_SEED);
  requestAnimationFrame(frame);
})();
