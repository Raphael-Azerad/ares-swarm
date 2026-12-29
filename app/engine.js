/* ARES SWARM engine: terrain, knowledge, A*, frontier strategy, simulation, metrics, experiment.
 * Headless (no DOM). UMD: Node -> module.exports, browser -> window.Ares. */
(function (root) {
  'use strict';

  // ---------- PRNG + noise ----------
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(x, y, s) {
    var h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 2147483647)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function valueNoise(x, y, s) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
    var u = smooth(xf), v = smooth(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s, oct) {
    var sum = 0, amp = 0.5, f = 1, norm = 0;
    for (var o = 0; o < oct; o++) { sum += amp * valueNoise(x * f, y * f, s + o * 101); norm += amp; amp *= 0.5; f *= 2; }
    return sum / norm;
  }

  // ---------- Terrain ----------
  var PLAIN = 0, SAND = 1, ROCK = 2, BLOCKED = 3, UNKNOWN = -1;
  var CLASS_NAMES = ['plain', 'sand', 'rock', 'blocked'];
  var TERRAIN_COST = [1, 2.2, 1.6, Infinity];
  var UNKNOWN_COST = 1.5; // optimistic: unknown cells are planned through with a penalty
  var TARGET_NAMES = ['Hematite Spherule Field', 'Layered Sedimentary Outcrop', 'Ancient Channel Delta', 'Olivine Basalt Ridge',
    'Sulfate Vein Network', 'Clay Mineral Basin', 'Opaline Silica Deposit', 'Impact Breccia Wall', 'Jarosite Crust', 'Carbonate Terrace'];
  var DEFAULT_SEED = 4207;

  function generateWorld(seed, opts) {
    opts = opts || {};
    var W = opts.width || 96, H = opts.height || 96;
    var rng = mulberry32(seed);
    var s = Math.floor(rng() * 100000);
    var elev = new Float32Array(W * H);
    var x, y, i;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      var base = fbm(x / 34, y / 34, s, 5);
      var ridge = 1 - Math.abs(fbm(x / 18, y / 18, s + 7, 3) * 2 - 1);
      elev[y * W + x] = base * 22 + Math.pow(ridge, 3) * 7;
    }
    var craters = [], nc = 5 + Math.floor(rng() * 4);
    for (var c = 0; c < nc; c++) {
      var R = 4 + rng() * 9;
      craters.push({ x: 8 + rng() * (W - 16), y: 8 + rng() * (H - 16), r: R, depth: R * 0.9, rim: R * 0.35 });
    }
    var craterD = new Float32Array(W * H).fill(9);
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x;
      for (c = 0; c < craters.length; c++) {
        var cr = craters[c], d = Math.hypot(x - cr.x, y - cr.y) / cr.r;
        if (d < 2) {
          var bowl = d < 1 ? cr.depth * (d * d - 1) : 0;
          var rim = cr.rim * Math.exp(-Math.pow((d - 1) / 0.22, 2));
          elev[i] += bowl + rim;
          if (d < craterD[i]) craterD[i] = d;
        }
      }
    }
    var slope = new Float32Array(W * H), cls = new Int8Array(W * H);
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      i = y * W + x;
      var xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1), yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1);
      var gx = (elev[y * W + xr] - elev[y * W + xl]) / (xr - xl), gy = (elev[yd * W + x] - elev[yu * W + x]) / (yd - yu);
      slope[i] = Math.hypot(gx, gy);
      var sandN = fbm(x / 14, y / 14, s + 33, 3), rockN = fbm(x / 6, y / 6, s + 55, 2);
      var k = PLAIN;
      if (sandN > 0.6) k = SAND;
      if (rockN > 0.66 || slope[i] > 1.4) k = ROCK;
      if (slope[i] > 2.3 || rockN > 0.79) k = BLOCKED;
      if (craterD[i] < 0.42 && fbm(x / 4, y / 4, s + 77, 2) > 0.45) k = BLOCKED;
      cls[i] = k;
    }
    // guarantee traversable start area
    var start = { x: Math.floor(W * 0.5), y: Math.floor(H * 0.5) };
    for (y = -3; y <= 3; y++) for (x = -3; x <= 3; x++) {
      var xx = start.x + x, yy = start.y + y;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H) cls[yy * W + xx] = PLAIN;
    }
    var reach = floodFill(cls, W, H, start.x, start.y);
    var reachableCount = 0;
    for (i = 0; i < W * H; i++) if (reach[i]) reachableCount++;
    // targets on reachable cells, spaced apart, away from start
    var targets = [], tries = 0, nt = 6 + Math.floor(rng() * 5);
    while (targets.length < nt && tries < 5000) {
      tries++;
      x = Math.floor(rng() * W); y = Math.floor(rng() * H); i = y * W + x;
      if (!reach[i] || Math.hypot(x - start.x, y - start.y) < 14) continue;
      var ok = true;
      for (var t = 0; t < targets.length; t++) if (Math.hypot(targets[t].x - x, targets[t].y - y) < 11) ok = false;
      if (ok) targets.push({ id: targets.length, name: TARGET_NAMES[targets.length % TARGET_NAMES.length], x: x, y: y });
    }
    return { seed: seed, width: W, height: H, elev: elev, slope: slope, cls: cls, craters: craters,
      reachable: reach, reachableCount: reachableCount, start: start, targets: targets };
  }

  function passable(cls, i) { return cls[i] !== BLOCKED; }
  function floodFill(cls, W, H, sx, sy) {
    var seen = new Uint8Array(W * H), q = [sy * W + sx];
    seen[q[0]] = 1;
    for (var h = 0; h < q.length; h++) {
      var i = q[h], x = i % W, y = (i / W) | 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        var j = ny * W + nx;
        if (seen[j] || !passable(cls, j)) continue;
        if (dx && dy && (!passable(cls, y * W + nx) || !passable(cls, ny * W + x))) continue;
        seen[j] = 1; q.push(j);
      }
    }
    return seen;
  }

  // ---------- Knowledge ----------
  function createKnowledge(W, H) { var k = new Int8Array(W * H); k.fill(UNKNOWN); return { width: W, height: H, cls: k }; }
  function knownCost(c) { return c === UNKNOWN ? UNKNOWN_COST : TERRAIN_COST[c]; }

  // ---------- Binary heap (deterministic tie-breaking) ----------
  function Heap() { this.a = []; }
  Heap.prototype.less = function (p, q) { return p.f < q.f || (p.f === q.f && (p.h < q.h || (p.h === q.h && p.i < q.i))); };
  Heap.prototype.push = function (n) {
    var a = this.a; a.push(n); var k = a.length - 1;
    while (k > 0) { var p = (k - 1) >> 1; if (this.less(a[k], a[p])) { var t = a[k]; a[k] = a[p]; a[p] = t; k = p; } else break; }
  };
  Heap.prototype.pop = function () {
    var a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      a[0] = last; var k = 0;
      for (;;) {
        var l = 2 * k + 1, r = l + 1, m = k;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === k) break;
        var t = a[k]; a[k] = a[m]; a[m] = t; k = m;
      }
    }
    return top;
  };
  Heap.prototype.size = function () { return this.a.length; };

  var DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  function octile(ax, ay, bx, by) { var dx = Math.abs(ax - bx), dy = Math.abs(ay - by); return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy); }

  /** A* over a KNOWLEDGE grid only ({width,height,cls}). Blocked = known obstacle. */
  function astar(know, sx, sy, gx, gy, opts) {
    opts = opts || {};
    var W = know.width, H = know.height, cls = know.cls, cap = opts.maxExpansions || 30000;
    var unknownOk = opts.unknownTraversable !== false;
    var g = new Float64Array(W * H).fill(Infinity), parent = new Int32Array(W * H).fill(-1), closed = new Uint8Array(W * H);
    function blocked(i) { var c = cls[i]; return c === BLOCKED || (c === UNKNOWN && !unknownOk); }
    var s = sy * W + sx, goal = gy * W + gx;
    if (blocked(goal)) return { found: false, path: [], cost: Infinity, expanded: 0, reason: 'goal-blocked' };
    var heap = new Heap(), expanded = 0;
    g[s] = 0; heap.push({ i: s, f: octile(sx, sy, gx, gy), h: octile(sx, sy, gx, gy) });
    while (heap.size()) {
      var n = heap.pop();
      if (closed[n.i]) continue;
      closed[n.i] = 1;
      if (n.i === goal) break;
      if (++expanded > cap) return { found: false, path: [], cost: Infinity, expanded: expanded, reason: 'expansion-cap' };
      var x = n.i % W, y = (n.i / W) | 0;
      for (var d = 0; d < 8; d++) {
        var dx = DIRS[d][0], dy = DIRS[d][1], nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        var j = ny * W + nx;
        if (closed[j] || blocked(j)) continue;
        if (dx && dy && (blocked(y * W + nx) || blocked(ny * W + x))) continue; // no corner cutting
        var ng = g[n.i] + knownCost(cls[j]) * (dx && dy ? Math.SQRT2 : 1);
        if (ng < g[j] - 1e-9) {
          g[j] = ng; parent[j] = n.i;
          var h = octile(nx, ny, gx, gy); // admissible: min step cost is 1 (plain)
          heap.push({ i: j, f: ng + h, h: h });
        }
      }
    }
    if (g[goal] === Infinity) return { found: false, path: [], cost: Infinity, expanded: expanded, reason: 'unreachable' };
    var path = [], c = goal;
    while (c !== -1) { path.push({ x: c % W, y: (c / W) | 0 }); c = parent[c]; }
    path.reverse();
    return { found: true, path: path, cost: g[goal], expanded: expanded };
  }

  /** Dijkstra cost field over knowledge (used to price many frontier candidates at once). */
  function costField(know, sx, sy) {
    var W = know.width, H = know.height, cls = know.cls;
    var g = new Float64Array(W * H).fill(Infinity), closed = new Uint8Array(W * H), heap = new Heap();
    function blocked(i) { return cls[i] === BLOCKED; }
    g[sy * W + sx] = 0; heap.push({ i: sy * W + sx, f: 0, h: 0 });
    while (heap.size()) {
      var n = heap.pop(); if (closed[n.i]) continue; closed[n.i] = 1;
      var x = n.i % W, y = (n.i / W) | 0;
      for (var d = 0; d < 8; d++) {
        var dx = DIRS[d][0], dy = DIRS[d][1], nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        var j = ny * W + nx;
        if (closed[j] || blocked(j)) continue;
        if (dx && dy && (blocked(y * W + nx) || blocked(ny * W + x))) continue;
        var ng = g[n.i] + knownCost(cls[j]) * (dx && dy ? Math.SQRT2 : 1);
        if (ng < g[j]) { g[j] = ng; heap.push({ i: j, f: ng, h: 0 }); }
      }
    }
    return g;
  }

  // ---------- Frontiers ----------
  function findFrontiers(know) {
    var W = know.width, H = know.height, cls = know.cls, isF = new Uint8Array(W * H), list = [];
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var i = y * W + x, c = cls[i];
      if (c === UNKNOWN || c === BLOCKED) continue;
      var f = false;
      for (var d = 0; d < 4 && !f; d++) {
        var nx = x + DIRS[d][0], ny = y + DIRS[d][1];
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && cls[ny * W + nx] === UNKNOWN) f = true;
      }
      if (f) { isF[i] = 1; list.push(i); }
    }
    return { isFrontier: isF, cells: list };
  }
  function clusterFrontiers(know) {
    var W = know.width, fr = findFrontiers(know), label = new Int32Array(know.width * know.height).fill(-1), clusters = [], regionCount = 0;
    for (var k = 0; k < fr.cells.length; k++) {
      var s = fr.cells[k]; if (label[s] !== -1) continue;
      var q = [s], id = regionCount++; label[s] = id;
      for (var h = 0; h < q.length; h++) {
        var i = q[h], x = i % W, y = (i / W) | 0;
        for (var d = 0; d < 8; d++) {
          var nx = x + DIRS[d][0], ny = y + DIRS[d][1];
          if (nx < 0 || ny < 0 || nx >= W || ny >= know.height) continue;
          var j = ny * W + nx;
          if (fr.isFrontier[j] && label[j] === -1) { label[j] = id; q.push(j); }
        }
      }
      // Split long frontier chains (e.g. a ring around explored ground) into chunks so rovers get distinct goals.
      // Greedy spatial partition: each chunk claims unclaimed cells of the region within Chebyshev radius CH of its seed.
      var CH = 5, chunks = [], taken = new Uint8Array(q.length);
      for (h = 0; h < q.length; h++) {
        if (taken[h]) continue;
        var sx0 = q[h] % W, sy0 = (q[h] / W) | 0, chunk = [];
        for (var m = h; m < q.length; m++) {
          if (taken[m]) continue;
          if (Math.max(Math.abs(q[m] % W - sx0), Math.abs(((q[m] / W) | 0) - sy0)) <= CH) { taken[m] = 1; chunk.push(q[m]); }
        }
        chunks.push(chunk);
      }
      for (var ci = 0; ci < chunks.length; ci++) {
        var ch = chunks[ci], cx = 0, cy = 0;
        for (h = 0; h < ch.length; h++) { cx += ch[h] % W; cy += (ch[h] / W) | 0; }
        cx /= ch.length; cy /= ch.length;
        var best = ch[0], bd = Infinity;
        for (h = 0; h < ch.length; h++) { var dd = Math.hypot(ch[h] % W - cx, ((ch[h] / W) | 0) - cy); if (dd < bd) { bd = dd; best = ch[h]; } }
        clusters.push({ id: clusters.length, region: id, size: ch.length, x: best % W, y: (best / W) | 0, cells: ch });
      }
    }
    return clusters;
  }
  /** Estimated information gain: unknown cells (from KNOWLEDGE) within sensor radius r of (x,y). */
  function infoGain(know, x, y, r) {
    var W = know.width, H = know.height, n = 0, r2 = r * r;
    for (var dy = -r; dy <= r; dy++) for (var dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      var nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H && know.cls[ny * W + nx] === UNKNOWN) n++;
    }
    return n;
  }

  var WEIGHTS = { info: 1.0, cost: 1.2, overlap: 60, energyReserve: 1.15 };

  /** Score candidate frontier clusters for one rover using only its knowledge + other rovers' reservations. */
  function scoreCandidates(know, rover, reservations, cfg) {
    var clusters = clusterFrontiers(know);
    if (!clusters.length) return [];
    var field = costField(know, rover.x, rover.y), out = [];
    for (var c = 0; c < clusters.length; c++) {
      var cl = clusters[c];
      if (cl.size < 2) continue;
      var pc = field[cl.y * know.width + cl.x];
      if (!isFinite(pc)) continue;
      var gain = infoGain(know, cl.x, cl.y, rover.sensor);
      if (gain < 3) continue;
      var overlap = 0;
      for (var r = 0; r < reservations.length; r++) {
        var res = reservations[r]; if (res.rover === rover.id) continue;
        var dist = Math.hypot(res.x - cl.x, res.y - cl.y), R = rover.sensor * 2.5;
        if (dist < R) overlap += (R - dist) / R;
      }
      var energyNeeded = pc * cfg.moveEnergy * WEIGHTS.energyReserve;
      var infeasible = energyNeeded > rover.energy ? 1e6 : 0;
      var u = WEIGHTS.info * gain - WEIGHTS.cost * pc - WEIGHTS.overlap * overlap - infeasible;
      out.push({ x: cl.x, y: cl.y, gain: gain, cost: pc, overlap: overlap, utility: u, size: cl.size });
    }
    out.sort(function (a, b) { return b.utility - a.utility || a.y - b.y || a.x - b.x; });
    return out;
  }

  // ---------- Simulation ----------
  var STATES = ['initializing', 'scanning', 'planning', 'traveling', 'replanning', 'investigating', 'waiting', 'yielding', 'offline', 'mission-complete'];
  var ROVER_DEFS = [{ id: 0, name: 'Ares', color: '#ff7a45' }, { id: 1, name: 'Atlas', color: '#4fd1c5' }, { id: 2, name: 'Nova', color: '#f6d365' }];
  var DEFAULT_CONFIG = { mode: 'cooperative', sensor: 6, energy: 320, moveEnergy: 0.32, scanEnergy: 0.04, solar: 0.0,
    commsEnabled: true, width: 96, height: 96, failure: null /* {tick, rover} */,
    los: true, mastHeight: 1.5 /* sensor mast height, elevation units */, commsRange: 28 /* cells; Infinity = unlimited (v0.1) */,
    avoidCollisions: true };
  /** v0.1 model = no line-of-sight occlusion, unlimited comms, no collision avoidance. */
  var MODEL_V1 = { los: false, commsRange: Infinity, avoidCollisions: false };

  function cloneCfg(c) { var o = {}; for (var k in DEFAULT_CONFIG) o[k] = DEFAULT_CONFIG[k]; for (k in c || {}) o[k] = c[k]; return o; }

  function createSim(seed, config) {
    var cfg = cloneCfg(config);
    var world = generateWorld(seed, { width: cfg.width, height: cfg.height });
    var W = world.width, H = world.height;
    var offs = [[-1, 0], [1, 0], [0, 1]];
    var rovers = ROVER_DEFS.map(function (d, k) {
      return { id: d.id, name: d.name, color: d.color, x: world.start.x + offs[k][0], y: world.start.y + offs[k][1],
        heading: [Math.PI, 0, Math.PI / 2][k], energy: cfg.energy, maxEnergy: cfg.energy, sensor: cfg.sensor,
        known: createKnowledge(W, H), route: [], objective: null, history: [{ x: world.start.x + offs[k][0], y: world.start.y + offs[k][1] }],
        comms: cfg.mode === 'cooperative' && cfg.commsEnabled, state: 'initializing', discoveries: [], distance: 0, energyUsed: 0,
        observedNew: 0, idleTicks: 0, investigate: 0, failed: false, planStats: { plans: 0, replans: 0, expanded: 0, failures: 0 } };
    });
    var sim = { seed: seed, cfg: cfg, world: world, rovers: rovers, tick: 0, events: [], blackoutUntil: 0, missionComplete: null, links: [],
      shared: createKnowledge(W, H), reservations: [], visits: new Uint16Array(W * H),
      discoveredTargets: {}, metrics: { repeatedVisits: 0, redundantDiscoveries: 0, coverageSeries: [], milestones: {}, failureTick: null, coverageAtFailure: null } };
    rovers.forEach(function (r) { sim.visits[r.y * W + r.x]++; });
    log(sim, null, 'Mission start: seed ' + seed + ', mode ' + cfg.mode + '.');
    observeAll(sim);
    recordMetrics(sim);
    return sim;
  }

  function log(sim, rover, msg, kind) { sim.events.push({ tick: sim.tick, rover: rover ? rover.name : null, kind: kind || 'info', msg: msg }); }

  /** Observation: the ONLY place ground truth is copied into knowledge. */
  /** Line of sight over the heightmap: Bresenham from (x0,y0) to (x1,y1). The eye is at ground + mast;
   *  the target cell is visible unless an intermediate cell rises above the straight sight line. */
  function lineOfSight(world, x0, y0, x1, y1, mast) {
    var W = world.width, e = world.elev, eye = e[y0 * W + x0] + mast, tgt = e[y1 * W + x1];
    var dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, err = dx - dy;
    var x = x0, y = y0, total = Math.max(dx, dy);
    if (total <= 1) return true;
    for (;;) {
      var e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
      if (x === x1 && y === y1) return true;
      var t = Math.max(Math.abs(x - x0), Math.abs(y - y0)) / total;
      if (e[y * W + x] > eye + (tgt - eye) * t) return false;
    }
  }
  function canSee(sim, r, x, y) { return !sim.cfg.los || lineOfSight(sim.world, r.x, r.y, x, y, sim.cfg.mastHeight); }
  function observe(sim, r) {
    var w = sim.world, W = w.width, H = w.height, R = r.sensor, n = 0;
    for (var dy = -R; dy <= R; dy++) for (var dx = -R; dx <= R; dx++) {
      if (dx * dx + dy * dy > R * R) continue;
      var x = r.x + dx, y = r.y + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      var i = y * W + x;
      if (r.known.cls[i] === UNKNOWN && canSee(sim, r, x, y)) { r.known.cls[i] = w.cls[i]; n++; }
    }
    r.observedNew += n;
    // target detection
    for (var t = 0; t < w.targets.length; t++) {
      var tg = w.targets[t];
      if (Math.hypot(tg.x - r.x, tg.y - r.y) > R) continue;
      if (r.discoveries.indexOf(tg.id) !== -1) continue;
      if (!canSee(sim, r, tg.x, tg.y)) continue;
      var teamKnows = sim.discoveredTargets[tg.id] !== undefined;
      var byLinked = teamKnows && sim.rovers.some(function (o) { return o.name === sim.discoveredTargets[tg.id].by && o.group === r.group; });
      if (sim.cfg.mode === 'cooperative' && r.comms && byLinked) { r.discoveries.push(tg.id); continue; } // shared, not a new discovery
      r.discoveries.push(tg.id);
      if (teamKnows) sim.metrics.redundantDiscoveries++;
      else { sim.discoveredTargets[tg.id] = { by: r.name, tick: sim.tick }; log(sim, r, r.name + ' discovered ' + tg.name + '.', 'discovery'); }
      r.investigate = 3;
    }
  }
  function commsUp(sim) { return sim.cfg.mode === 'cooperative' && sim.cfg.commsEnabled && sim.tick >= sim.blackoutUntil; }
  /** Comms graph: an edge joins two live rovers within commsRange (Euclidean, cells). Groups are the
   *  connected components (BFS), so knowledge can be relayed through a middle rover. Sets r.group and sim.links. */
  function commsGroups(sim) {
    var rs = sim.rovers, up = commsUp(sim), range = sim.cfg.commsRange, links = [], g = 0;
    rs.forEach(function (r) { r.comms = up && !r.failed; r.group = -1; });
    for (var a = 0; a < rs.length; a++) for (var b = a + 1; b < rs.length; b++) {
      if (rs[a].comms && rs[b].comms && Math.hypot(rs[a].x - rs[b].x, rs[a].y - rs[b].y) <= range) links.push([a, b]);
    }
    rs.forEach(function (r) {
      if (r.group !== -1) return;
      r.group = g; var q = [r];
      if (r.comms) for (var h = 0; h < q.length; h++) links.forEach(function (l) {
        var o = l[0] === q[h].id ? rs[l[1]] : l[1] === q[h].id ? rs[l[0]] : null;
        if (o && o.group === -1) { o.group = g; q.push(o); }
      });
      g++;
    });
    sim.links = links;
    return links;
  }
  function observeAll(sim) {
    commsGroups(sim);
    sim.rovers.forEach(function (r) { if (!r.failed) observe(sim, r); });
    if (sim.cfg.mode === 'cooperative') mergeShared(sim);
  }
  /** Merge knowledge inside each comms group only. Disconnected rovers keep local maps and merge on reconnection.
   *  sim.shared is the union of everything any linked group has pooled (what mission control could know). */
  function mergeShared(sim) {
    var S = sim.shared.cls, n = S.length, groups = {};
    sim.rovers.forEach(function (r) { if (r.comms) (groups[r.group] = groups[r.group] || []).push(r); });
    Object.keys(groups).forEach(function (gk) {
      var mem = groups[gk], M = mem.length === 1 ? mem[0].known.cls : new Int8Array(n).fill(UNKNOWN), disc = [];
      if (mem.length > 1) mem.forEach(function (r) { var K = r.known.cls; for (var i = 0; i < n; i++) if (M[i] === UNKNOWN && K[i] !== UNKNOWN) M[i] = K[i]; });
      for (var i = 0; i < n; i++) if (S[i] === UNKNOWN && M[i] !== UNKNOWN) S[i] = M[i];
      mem.forEach(function (r) { r.discoveries.forEach(function (t) { if (disc.indexOf(t) === -1) disc.push(t); }); });
      mem.forEach(function (r) {
        if (mem.length > 1) r.known.cls.set(M);
        disc.forEach(function (t) { if (r.discoveries.indexOf(t) === -1) r.discoveries.push(t); });
      });
    });
  }

  function routeBlocked(r) {
    for (var k = 0; k < r.route.length; k++) { var p = r.route[k]; if (r.known.cls[p.y * r.known.width + p.x] === BLOCKED) return true; }
    return false;
  }
  function objectiveExhausted(r) { return !r.objective || infoGain(r.known, r.objective.x, r.objective.y, r.sensor) < 3; }

  function planRoute(sim, r, goal, isReplan) {
    var res = astar(r.known, r.x, r.y, goal.x, goal.y); // planner sees ONLY this rover's knowledge
    r.planStats.plans++; r.planStats.expanded += res.expanded; if (isReplan) r.planStats.replans++;
    if (!res.found) { r.planStats.failures++; r.route = []; return false; }
    r.route = res.path.slice(1);
    return true;
  }

  function reservationsFor(sim, r) {
    if (sim.cfg.mode !== 'cooperative') return [];
    return sim.reservations.filter(function (x) { return x.rover === r.id || sim.rovers[x.rover].group === r.group; });
  }
  function setReservation(sim, r, goal) {
    sim.reservations = sim.reservations.filter(function (x) { return x.rover !== r.id; });
    if (goal && sim.cfg.mode === 'cooperative' && r.comms) sim.reservations.push({ rover: r.id, x: goal.x, y: goal.y });
  }

  function assignGoals(sim, needing) {
    // Greedy: repeatedly give the (rover, frontier) pair with the highest utility, then add its reservation.
    var pending = needing.slice();
    while (pending.length) {
      var best = null, bestR = -1;
      for (var k = 0; k < pending.length; k++) {
        var r = pending[k];
        var res = sim.cfg.mode === 'cooperative' && r.comms ? reservationsFor(sim, r) : [];
        var cands = scoreCandidates(r.known, r, res, sim.cfg);
        var c = cands.length && cands[0].utility > -1e5 ? cands[0] : null;
        if (c && (!best || c.utility > best.utility)) { best = c; bestR = k; }
        if (!c) { r._noGoal = true; }
      }
      if (!best) break;
      var rv = pending.splice(bestR, 1)[0];
      rv.objective = { x: best.x, y: best.y, gain: best.gain, cost: best.cost, utility: best.utility };
      setReservation(sim, rv, rv.objective);
      rv.state = 'planning';
      if (!planRoute(sim, rv, rv.objective, false)) { rv.objective = null; setReservation(sim, rv, null); }
      pending = pending.filter(function (p) { return !p._noGoal; });
    }
    needing.forEach(function (r) {
      if (!r.objective) {
        r.route = [];
        if (r._noGoal) {
          if (r.state !== 'mission-complete') log(sim, r, r.name + ': no reachable frontier with energy budget; holding.', 'info');
          r.state = 'mission-complete';
        }
      }
      r._noGoal = false;
    });
  }

  function failRover(sim, id, reason) {
    var r = sim.rovers[id]; if (!r || r.failed) return;
    r.failed = true; r.state = 'offline'; r.route = []; r.objective = null; r.comms = false;
    sim.reservations = sim.reservations.filter(function (x) { return x.rover !== id; });
    if (sim.metrics.failureTick === null) { sim.metrics.failureTick = sim.tick; sim.metrics.coverageAtFailure = coverage(sim).reachable; }
    log(sim, r, r.name + ' OFFLINE (' + (reason || 'simulated failure') + '). Reservation released; knowledge retained.', 'failure');
  }

  function step(sim) {
    sim.tick++;
    var cfg = sim.cfg, W = sim.world.width;
    if (cfg.failure && cfg.failure.tick === sim.tick) failRover(sim, cfg.failure.rover, 'scheduled failure');
    var needing = [];
    sim.rovers.forEach(function (r) {
      if (r.failed) { r.state = 'offline'; return; }
      if (cfg.solar) r.energy = Math.min(r.maxEnergy, r.energy + cfg.solar);
      if (r.energy <= 0) { r.energy = 0; if (r.state !== 'waiting') log(sim, r, r.name + ' energy depleted; waiting.', 'warn'); r.state = 'waiting'; r.route = []; setReservation(sim, r, null); return; }
      if (r.state === 'mission-complete' && sim.tick % 25 !== 0) return;
      r._inv = false;
      if (r.investigate > 0) { r.investigate--; r._inv = true; r.state = 'investigating'; spend(r, cfg.scanEnergy * 4); return; }
      if (routeBlocked(r)) { r.state = 'replanning'; if (!planRoute(sim, r, r.objective, true)) { r.objective = null; } }
      if (!r.objective || !r.route.length || objectiveExhausted(r)) { r.objective = null; setReservation(sim, r, null); needing.push(r); }
    });
    if (needing.length) assignGoals(sim, needing);
    sim.rovers.forEach(function (r) {
      if (r.failed || r.state === 'waiting' || r._inv || r.energy <= 0) return;
      if (!r.route.length) { if (r.state !== 'mission-complete') r.state = 'scanning'; spend(r, cfg.scanEnergy); return; }
      var nx = r.route[0], i = nx.y * W + nx.x;
      if (cfg.avoidCollisions && occupied(sim, r, nx.x, nx.y)) {
        // another rover holds the next cell: treat it as temporarily blocked (wait, then re-plan around it)
        r.blockedTicks = (r.blockedTicks || 0) + 1; r.state = 'yielding'; spend(r, cfg.scanEnergy);
        if (r.blockedTicks >= 3) { replanAround(sim, r); r.blockedTicks = 0; }
        return;
      }
      r.blockedTicks = 0;
      var tc = sim.world.cls[i]; // movement is ENFORCED by ground truth
      if (tc === BLOCKED) { r.route = []; r.known.cls[i] = BLOCKED; r.state = 'replanning'; return; }
      var len = (nx.x !== r.x && nx.y !== r.y) ? Math.SQRT2 : 1;
      var cost = TERRAIN_COST[tc] * len * cfg.moveEnergy;
      if (cost > r.energy) { r.energy = 0; r.state = 'waiting'; return; }
      spend(r, cost + cfg.scanEnergy);
      r.heading = Math.atan2(nx.y - r.y, nx.x - r.x);
      r.x = nx.x; r.y = nx.y; r.route.shift(); r.distance += len;
      r.history.push({ x: r.x, y: r.y });
      if (sim.visits[i] > 0) sim.metrics.repeatedVisits++;
      sim.visits[i]++;
      r.state = 'traveling';
    });
    if (sim.blackoutUntil && sim.tick === sim.blackoutUntil) log(sim, null, 'Comms blackout over; reconnecting rovers merge maps.', 'info');
    observeAll(sim);
    recordMetrics(sim);
    checkMissionComplete(sim);
    return sim;
  }
  function occupied(sim, r, x, y) {
    for (var k = 0; k < sim.rovers.length; k++) { var o = sim.rovers[k]; if (o !== r && o.x === x && o.y === y) return true; }
    return false;
  }
  /** Re-plan on a copy of the rover's knowledge with other rovers' cells marked blocked (temporary, not stored). */
  function replanAround(sim, r) {
    if (!r.objective) { r.route = []; return; }
    var tmp = { width: r.known.width, height: r.known.height, cls: r.known.cls.slice() };
    sim.rovers.forEach(function (o) { if (o !== r) tmp.cls[o.y * tmp.width + o.x] = BLOCKED; });
    var res = astar(tmp, r.x, r.y, r.objective.x, r.objective.y);
    r.planStats.plans++; r.planStats.replans++; r.planStats.expanded += res.expanded;
    r.route = res.found ? res.path.slice(1) : [];
    if (!res.found) { r.objective = null; setReservation(sim, r, null); }
  }
  function checkMissionComplete(sim) {
    if (sim.missionComplete) return;
    var live = sim.rovers.filter(function (r) { return !r.failed; });
    var done = live.every(function (r) { return r.state === 'mission-complete' || r.energy <= 0; });
    if (!done) return;
    var reason = live.length && live.every(function (r) { return r.energy <= 0; }) ? 'energy exhausted' : 'no reachable frontier remains';
    if (!live.length) reason = 'all rovers offline';
    sim.missionComplete = { tick: sim.tick, reason: reason };
    log(sim, null, 'TEAM MISSION COMPLETE: ' + reason + ' (reachable coverage ' + (100 * coverage(sim).reachable).toFixed(1) + '%).', 'discovery');
  }
  function commsBlackout(sim, duration) {
    sim.blackoutUntil = sim.tick + (duration || 40);
    log(sim, null, 'COMMS BLACKOUT until T+' + sim.blackoutUntil + '. Rovers keep local maps; they merge when links return.', 'warn');
  }
  function spend(r, e) { var d = Math.min(r.energy, e); r.energy -= d; r.energyUsed += d; }

  function run(sim, n) { for (var k = 0; k < n; k++) step(sim); return sim; }

  function coverage(sim) {
    var w = sim.world, N = w.width * w.height, union = 0, reach = 0;
    for (var i = 0; i < N; i++) {
      var known = false;
      for (var k = 0; k < sim.rovers.length; k++) if (sim.rovers[k].known.cls[i] !== UNKNOWN) { known = true; break; }
      if (known) { union++; if (w.reachable[i]) reach++; }
    }
    return { cells: union, total: N, all: union / N, reachable: reach / w.reachableCount, reachableCells: reach };
  }
  function recordMetrics(sim) {
    var c = coverage(sim), m = sim.metrics;
    m.coverageSeries.push(c.reachable);
    [0.25, 0.5, 0.75].forEach(function (th) { if (m.milestones[th] === undefined && c.reachable >= th) m.milestones[th] = sim.tick; });
    m.last = c;
  }

  function summary(sim) {
    var c = coverage(sim), m = sim.metrics, dist = 0, energy = 0, obs = 0, found = Object.keys(sim.discoveredTargets).length;
    sim.rovers.forEach(function (r) { dist += r.distance; energy += r.energyUsed; obs += r.observedNew; });
    return { seed: sim.seed, mode: sim.cfg.mode, ticks: sim.tick, uniqueCells: c.cells, coverageReachable: c.reachable, coverageAll: c.all,
      totalDistance: dist, energyUsed: energy, repeatedVisits: m.repeatedVisits, redundantObservations: obs - c.cells,
      redundantDiscoveries: m.redundantDiscoveries, targetsFound: found, targetsTotal: sim.world.targets.length,
      t25: m.milestones[0.25] === undefined ? null : m.milestones[0.25], t50: m.milestones[0.5] === undefined ? null : m.milestones[0.5],
      t75: m.milestones[0.75] === undefined ? null : m.milestones[0.75],
      gainAfterFailure: m.failureTick === null ? null : c.reachable - m.coverageAtFailure, series: m.coverageSeries.slice() };
  }

  // ---------- Experiment ----------
  function stats(arr) {
    var v = arr.filter(function (x) { return x !== null && isFinite(x); });
    if (!v.length) return { mean: null, std: null, n: 0 };
    var mean = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
    var sd = v.length > 1 ? Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (v.length - 1)) : 0;
    return { mean: mean, std: sd, n: v.length };
  }
  var EXP_DEFAULTS = { seeds: [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010], steps: 400, failure: { tick: 200, rover: 1 }, model: 'v0.2' };
  function experimentPlan(opts) {
    opts = opts || {}; var o = {}; for (var k in EXP_DEFAULTS) o[k] = opts[k] !== undefined ? opts[k] : EXP_DEFAULTS[k];
    var jobs = [];
    o.seeds.forEach(function (s) { ['independent', 'cooperative'].forEach(function (m) { jobs.push({ seed: s, mode: m }); }); });
    return { opts: o, jobs: jobs, results: [] };
  }
  function experimentConfig(opts, mode) {
    var c = { mode: mode, failure: opts.failure, sensor: opts.sensor || DEFAULT_CONFIG.sensor, energy: opts.energy || DEFAULT_CONFIG.energy };
    if (opts.model === 'v0.1') for (var k in MODEL_V1) c[k] = MODEL_V1[k];
    if (opts.commsRange !== undefined) c.commsRange = opts.commsRange;
    return c;
  }
  /** Comms-range sweep: cooperative mode only, same seeds/steps/failure, varying commsRange. */
  function commsSweep(opts, onProgress) {
    opts = opts || {}; var ranges = opts.ranges || [4, 8, 16, 28, 48, Infinity], base = experimentPlan(opts).opts, rows = [], k = 0;
    ranges.forEach(function (rg) {
      var cov = [];
      base.seeds.forEach(function (sd) {
        var o = {}; for (var key in base) o[key] = base[key]; o.commsRange = rg;
        var sim = createSim(sd, experimentConfig(o, 'cooperative')); run(sim, base.steps); cov.push(coverage(sim).reachable);
        if (onProgress) onProgress(++k, ranges.length * base.seeds.length);
      });
      var st = stats(cov); rows.push({ commsRange: rg, coverageMean: st.mean, coverageStd: st.std, n: st.n });
    });
    return { opts: base, rows: rows };
  }
  function runJob(plan, idx) {
    var j = plan.jobs[idx], sim = createSim(j.seed, experimentConfig(plan.opts, j.mode));
    run(sim, plan.opts.steps);
    var s = summary(sim); plan.results.push(s); return s;
  }
  var METRIC_KEYS = ['uniqueCells', 'coverageReachable', 'totalDistance', 'energyUsed', 'repeatedVisits', 'redundantObservations', 'redundantDiscoveries', 'targetsFound', 't25', 't50', 't75', 'gainAfterFailure'];
  function aggregate(results) {
    var out = {};
    ['independent', 'cooperative'].forEach(function (m) {
      var rs = results.filter(function (r) { return r.mode === m; }), agg = { runs: rs.length };
      METRIC_KEYS.forEach(function (k) { agg[k] = stats(rs.map(function (r) { return r[k]; })); agg[k].missing = rs.filter(function (r) { return r[k] === null; }).length; });
      var L = rs.length ? rs[0].series.length : 0, mean = [];
      for (var t = 0; t < L; t++) { var s = 0; rs.forEach(function (r) { s += r.series[t]; }); mean.push(s / rs.length); }
      agg.meanSeries = mean; out[m] = agg;
    });
    // paired differences (same seed) in reachable coverage
    var diffs = [];
    results.filter(function (r) { return r.mode === 'cooperative'; }).forEach(function (c) {
      var ind = results.filter(function (r) { return r.mode === 'independent' && r.seed === c.seed; })[0];
      if (ind) diffs.push(c.coverageReachable - ind.coverageReachable);
    });
    out.pairedCoverageDiff = stats(diffs);
    out.coopWins = diffs.filter(function (d) { return d > 0; }).length;
    out.pairs = diffs.length;
    return out;
  }
  function describe(agg) {
    var i = agg.independent, c = agg.cooperative, d = agg.pairedCoverageDiff;
    if (!i.runs || !c.runs) return 'No results yet.';
    function pct(s) { return (100 * s.mean).toFixed(1) + '% ± ' + (100 * s.std).toFixed(1); }
    var se = d.n > 1 ? d.std / Math.sqrt(d.n) : 0;
    var txt = 'Across ' + d.n + ' paired seeds (simulation results), final reachable coverage was ' + pct(c.coverageReachable) +
      ' (cooperative) vs ' + pct(i.coverageReachable) + ' (independent), mean ± sample std. ' +
      'Mean paired difference: ' + (100 * d.mean).toFixed(1) + ' percentage points (±' + (100 * se).toFixed(1) + ' standard error); cooperative was higher on ' + agg.coopWins + ' of ' + agg.pairs + ' seeds. ';
    txt += 'Repeated visits: ' + c.repeatedVisits.mean.toFixed(0) + ' vs ' + i.repeatedVisits.mean.toFixed(0) + '; redundant cell observations: ' +
      c.redundantObservations.mean.toFixed(0) + ' vs ' + i.redundantObservations.mean.toFixed(0) + '. ';
    var big = Math.abs(d.mean) > 2 * se && d.n >= 5;
    txt += big ? 'The difference is larger than twice its standard error in this sample, but this is a small simulated study (n=' + d.n + ') of one simplified model; it does not establish real-world performance.'
      : 'The difference is not larger than twice its standard error, so this sample does not clearly separate the two modes.';
    return txt;
  }
  function toCSV(results) {
    var cols = ['seed', 'mode', 'ticks'].concat(METRIC_KEYS);
    return cols.join(',') + '\n' + results.map(function (r) { return cols.map(function (k) { return r[k] === null ? '' : (typeof r[k] === 'number' ? +r[k].toFixed(4) : r[k]); }).join(','); }).join('\n') + '\n';
  }
  function runExperiment(opts, onProgress) {
    var plan = experimentPlan(opts);
    for (var k = 0; k < plan.jobs.length; k++) { runJob(plan, k); if (onProgress) onProgress(k + 1, plan.jobs.length); }
    return { opts: plan.opts, results: plan.results, aggregate: aggregate(plan.results) };
  }

  function exportMission(sim) {
    var w = sim.world, rows = [];
    for (var y = 0; y < w.height; y++) { var row = ''; for (var x = 0; x < w.width; x++) row += w.cls[y * w.width + x]; rows.push(row); }
    return { app: 'ARES SWARM', version: '0.2.0', seed: sim.seed, settings: sim.cfg, tick: sim.tick, summary: (function () { var s = summary(sim); delete s.series; return s; })(),
      rovers: sim.rovers.map(function (r) { return { id: r.id, name: r.name, state: r.state, energy: r.energy, distance: r.distance, discoveries: r.discoveries, trajectory: r.history }; }),
      targets: w.targets, events: sim.events, map: { width: w.width, height: w.height, legend: CLASS_NAMES, rows: rows } };
  }

  var API = { mulberry32: mulberry32, fbm: fbm, generateWorld: generateWorld, floodFill: floodFill, createKnowledge: createKnowledge,
    astar: astar, costField: costField, octile: octile, findFrontiers: findFrontiers, clusterFrontiers: clusterFrontiers, infoGain: infoGain,
    scoreCandidates: scoreCandidates, createSim: createSim, step: step, run: run, failRover: failRover, coverage: coverage, summary: summary,
    stats: stats, experimentPlan: experimentPlan, runJob: runJob, aggregate: aggregate, describe: describe, toCSV: toCSV, runExperiment: runExperiment,
    exportMission: exportMission, mergeShared: mergeShared, lineOfSight: lineOfSight, commsGroups: commsGroups, commsBlackout: commsBlackout,
    commsSweep: commsSweep, MODEL_V1: MODEL_V1, observe: observe, observeAll: observeAll, experimentConfig: experimentConfig,
    PLAIN: PLAIN, SAND: SAND, ROCK: ROCK, BLOCKED: BLOCKED, UNKNOWN: UNKNOWN, CLASS_NAMES: CLASS_NAMES, TERRAIN_COST: TERRAIN_COST,
    UNKNOWN_COST: UNKNOWN_COST, WEIGHTS: WEIGHTS, STATES: STATES, DEFAULT_CONFIG: DEFAULT_CONFIG, DEFAULT_SEED: DEFAULT_SEED, EXP_DEFAULTS: EXP_DEFAULTS, ROVER_DEFS: ROVER_DEFS };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.Ares = API;
})(this);
