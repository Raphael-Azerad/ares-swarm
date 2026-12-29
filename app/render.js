/* ARES SWARM renderer: reads simulation state, never mutates it. */
(function (root) {
  'use strict';
  var S = 8; // pixels per cell in the terrain texture

  // Martian colour ramp by normalised elevation
  var RAMP = [[0, [64, 26, 18]], [0.25, [122, 50, 30]], [0.5, [176, 86, 52]], [0.75, [204, 124, 76]], [1, [236, 182, 126]]];
  function ramp(t) {
    t = Math.max(0, Math.min(1, t));
    for (var k = 1; k < RAMP.length; k++) if (t <= RAMP[k][0]) {
      var a = RAMP[k - 1], b = RAMP[k], u = (t - a[0]) / (b[0] - a[0]);
      return [a[1][0] + (b[1][0] - a[1][0]) * u, a[1][1] + (b[1][1] - a[1][1]) * u, a[1][2] + (b[1][2] - a[1][2]) * u];
    }
    return RAMP[RAMP.length - 1][1];
  }

  function buildTerrain(world) {
    var W = world.width, H = world.height, cv = document.createElement('canvas');
    cv.width = W * S; cv.height = H * S;
    var ctx = cv.getContext('2d'), img = ctx.createImageData(cv.width, cv.height), d = img.data;
    var e = world.elev, lo = Infinity, hi = -Infinity, i;
    for (i = 0; i < e.length; i++) { if (e[i] < lo) lo = e[i]; if (e[i] > hi) hi = e[i]; }
    function E(x, y) { // bilinear elevation in cell space
      x = Math.max(0, Math.min(W - 1.001, x)); y = Math.max(0, Math.min(H - 1.001, y));
      var xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
      var a = e[yi * W + xi], b = e[yi * W + xi + 1], c = e[(yi + 1) * W + xi], dd = e[(yi + 1) * W + xi + 1];
      return a + (b - a) * fx + (c - a) * fy + (a - b - c + dd) * fx * fy;
    }
    var L = [-0.6, -0.65, 0.48], ln = Math.hypot(L[0], L[1], L[2]); L = [L[0] / ln, L[1] / ln, L[2] / ln];
    for (var py = 0; py < cv.height; py++) for (var px = 0; px < cv.width; px++) {
      var x = (px + 0.5) / S - 0.5, y = (py + 0.5) / S - 0.5, h = 0.25;
      var gx = (E(x + h, y) - E(x - h, y)) / (2 * h), gy = (E(x, y + h) - E(x, y - h)) / (2 * h);
      var nx = -gx * 0.9, ny = -gy * 0.9, nz = 1, nn = Math.hypot(nx, ny, nz);
      var shade = Math.max(0, (nx * L[0] + ny * L[1] + nz * L[2]) / nn);
      var cx = Math.min(W - 1, Math.max(0, Math.round(x))), cy = Math.min(H - 1, Math.max(0, Math.round(y)));
      var cl = world.cls[cy * W + cx], col = ramp((E(x, y) - lo) / (hi - lo));
      var grain = ((Math.sin(px * 12.9898 + py * 78.233) * 43758.5453) % 1 + 1) % 1;
      if (cl === 1) col = [col[0] * 0.55 + 232 * 0.45, col[1] * 0.55 + 168 * 0.45, col[2] * 0.55 + 96 * 0.45];
      else if (cl === 2) col = [col[0] * 0.7, col[1] * 0.62, col[2] * 0.6];
      else if (cl === 3) { col = [col[0] * 0.42, col[1] * 0.32, col[2] * 0.3]; if (((px + py) % 6) < 2) col = [col[0] * 0.7, col[1] * 0.7, col[2] * 0.7]; }
      var k = 0.35 + 0.95 * shade + (grain - 0.5) * 0.08, o = (py * cv.width + px) * 4;
      d[o] = Math.min(255, col[0] * k); d[o + 1] = Math.min(255, col[1] * k); d[o + 2] = Math.min(255, col[2] * k); d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return cv;
  }

  function Renderer(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.fog = document.createElement('canvas'); this.fogCtx = this.fog.getContext('2d');
    this.cam = { x: 0, y: 0, z: 1 }; this.terrain = null; this.world = null;
    this.opts = { view: 'shared', paths: true, sensors: true, truth: false, selected: 0, iso: true };
  }
  Renderer.prototype.setWorld = function (world) {
    this.world = world; this.terrain = buildTerrain(world); this.iso = null;
    this.fog.width = world.width; this.fog.height = world.height;
    this.fogImg = this.fogCtx.createImageData(world.width, world.height);
  };
  Renderer.prototype.resize = function () {
    var dpr = window.devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, r.width * dpr); this.canvas.height = Math.max(1, r.height * dpr); this.dpr = dpr;
  };
  Renderer.prototype.overview = function () {
    if (!this.world) return;
    var cw = this.canvas.width / this.dpr, ch = this.canvas.height / this.dpr, ww = this.world.width * S, wh = this.world.height * S;
    if (this.opts.iso) { this.ensureIso(); ww = this.iso.width; wh = this.iso.height; }
    this.cam.z = Math.min(cw / ww, ch / wh) * 0.96; this.cam.x = ww / 2; this.cam.y = wh / 2;
  };
  Renderer.prototype.screenToCell = function (sx, sy) {
    var cw = this.canvas.width / this.dpr, ch = this.canvas.height / this.dpr;
    var wx = (sx - cw / 2) / this.cam.z + this.cam.x, wy = (sy - ch / 2) / this.cam.z + this.cam.y;
    if (this.opts.iso) { // inverse iso projection on the mid-elevation plane
      this.ensureIso(); var g = this.iso, X = (wx - g.H * TW / 2) / (TW / 2), Y = (wy - (g.hi - (g.lo + g.hi) / 2) * ZS - PAD) / (TH / 2);
      return { x: (X + Y) / 2, y: (Y - X) / 2 };
    }
    return { x: wx / S, y: wy / S };
  };

  /** Knowledge layer being displayed (team union, a single rover's map, or null for ground truth). */
  function viewKnowledge(sim, opts) {
    if (opts.view === 'rover') return sim.rovers[opts.selected].known.cls;
    if (opts.view === 'observer') return null;
    if (sim.cfg.mode === 'cooperative') return sim.shared.cls;
    return null; // independent: union computed in draw
  }

  Renderer.prototype.draw = function (sim, alpha) {
    if (this.opts.iso) return this.drawIso(sim, alpha);
    var ctx = this.ctx, o = this.opts, w = sim.world, W = w.width, H = w.height, dpr = this.dpr;
    var cw = this.canvas.width / dpr, ch = this.canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b0605'; ctx.fillRect(0, 0, cw, ch);
    ctx.setTransform(dpr * this.cam.z, 0, 0, dpr * this.cam.z, dpr * (cw / 2 - this.cam.x * this.cam.z), dpr * (ch / 2 - this.cam.y * this.cam.z));
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.terrain, 0, 0);
    // fog of war
    var K = viewKnowledge(sim, o), fd = this.fogImg.data, N = W * H, fogA = o.view === 'observer' ? 70 : (o.truth ? 150 : 236);
    for (var i = 0; i < N; i++) {
      var known;
      if (K) known = K[i] !== -1;
      else { known = false; for (var r = 0; r < sim.rovers.length; r++) if (sim.rovers[r].known.cls[i] !== -1) { known = true; break; } }
      fd[i * 4] = 20; fd[i * 4 + 1] = 10; fd[i * 4 + 2] = 14; fd[i * 4 + 3] = known ? 0 : fogA;
    }
    this.fogCtx.putImageData(this.fogImg, 0, 0);
    ctx.drawImage(this.fog, 0, 0, W * S, H * S);
    // grid frame
    ctx.strokeStyle = '#e2683c55'; ctx.lineWidth = 2 / this.cam.z; ctx.strokeRect(0, 0, W * S, H * S);
    var t = performance.now() / 1000, still = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // targets
    w.targets.forEach(function (tg) {
      var found = sim.discoveredTargets[tg.id], cx = (tg.x + 0.5) * S, cy = (tg.y + 0.5) * S;
      if (!found && o.view !== 'observer') return;
      ctx.save(); ctx.translate(cx, cy);
      if (found) {
        var pulse = still ? 1 : 1 + 0.15 * Math.sin(t * 3 + tg.id);
        ctx.strokeStyle = '#f6d365'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, S * 1.6 * pulse, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#f6d365'; ctx.beginPath(); ctx.moveTo(0, -S); ctx.lineTo(S * 0.7, 0); ctx.lineTo(0, S); ctx.lineTo(-S * 0.7, 0); ctx.closePath(); ctx.fill();
        ctx.font = '600 ' + Math.max(9, 11 / this.cam.z) + 'px ' + FONT; ctx.fillStyle = '#fff3d6'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
        ctx.fillText(tg.name, S * 2, 4);
      } else {
        ctx.strokeStyle = '#f6d36588'; ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.arc(0, 0, S * 1.3, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }, this);
    drawLinks(ctx, sim, function (r) { return { x: (r.x + 0.5) * S, y: (r.y + 0.5) * S }; }, this.cam.z);
    var self = this;
    sim.rovers.forEach(function (rv) {
      var prev = rv.history.length > 1 ? rv.history[rv.history.length - 2] : rv.history[0];
      var moved = rv.state === 'traveling', a = moved ? alpha : 1;
      var px = ((prev.x + (rv.x - prev.x) * a) + 0.5) * S, py = ((prev.y + (rv.y - prev.y) * a) + 0.5) * S;
      rv._px = px; rv._py = py;
      // trail
      var hist = rv.history, start = Math.max(0, hist.length - 600);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = rv.color + '99'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (var k = start; k < hist.length; k++) { var hx = (hist[k].x + 0.5) * S, hy = (hist[k].y + 0.5) * S; if (k === start) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy); }
      ctx.stroke();
      if (o.paths && rv.route.length && !rv.failed) {
        ctx.setLineDash([5, 5]); ctx.strokeStyle = rv.color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(px, py);
        rv.route.forEach(function (p) { ctx.lineTo((p.x + 0.5) * S, (p.y + 0.5) * S); }); ctx.stroke(); ctx.setLineDash([]);
      }
      if (o.paths && rv.objective && !rv.failed) {
        var ox = (rv.objective.x + 0.5) * S, oy = (rv.objective.y + 0.5) * S;
        ctx.strokeStyle = rv.color; ctx.lineWidth = 2; ctx.beginPath();
        ctx.moveTo(ox - S, oy - S); ctx.lineTo(ox + S, oy + S); ctx.moveTo(ox + S, oy - S); ctx.lineTo(ox - S, oy + S); ctx.stroke();
        ctx.beginPath(); ctx.arc(ox, oy, S * 1.4, 0, Math.PI * 2); ctx.stroke();
      }
      if (o.sensors && !rv.failed) {
        var g = ctx.createRadialGradient(px, py, 0, px, py, rv.sensor * S);
        g.addColorStop(0, rv.color + '30'); g.addColorStop(1, rv.color + '00');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, rv.sensor * S, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = rv.color + 'aa'; ctx.lineWidth = 1; ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.arc(px, py, rv.sensor * S, still ? 0 : t, (still ? 0 : t) + Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
      }
      // rover glyph: chassis + wheels + heading mast
      ctx.save(); ctx.translate(px, py); ctx.rotate(rv.heading);
      var sel = self.opts.selected === rv.id, sz = S * 1.25;
      ctx.shadowColor = rv.failed ? '#ff3b3b' : rv.color; ctx.shadowBlur = sel ? 18 : 10;
      ctx.fillStyle = '#1a0f0c'; [[-0.8, -0.85], [0, -0.95], [0.8, -0.85], [-0.8, 0.85], [0, 0.95], [0.8, 0.85]].forEach(function (wpos) {
        ctx.beginPath(); ctx.arc(wpos[0] * sz, wpos[1] * sz, sz * 0.28, 0, Math.PI * 2); ctx.fill();
      });
      ctx.fillStyle = rv.failed ? '#5a2a2a' : rv.color;
      ctx.beginPath(); ctx.moveTo(sz * 1.2, 0); ctx.lineTo(sz * 0.4, -sz * 0.7); ctx.lineTo(-sz * 0.9, -sz * 0.7); ctx.lineTo(-sz * 0.9, sz * 0.7); ctx.lineTo(sz * 0.4, sz * 0.7); ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0; ctx.fillStyle = '#1a0f0c'; ctx.beginPath(); ctx.arc(-sz * 0.15, 0, sz * 0.32, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(sz * 0.7, 0, sz * 0.14, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      if (sel) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(px, py, sz * 2, 0, Math.PI * 2); ctx.stroke(); }
      ctx.font = '700 ' + Math.max(9, 11 / self.cam.z) + 'px ' + FONT; ctx.fillStyle = rv.failed ? '#ff8080' : '#fff';
      ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.fillText(rv.name.toUpperCase() + (rv.failed ? ' ✕' : ''), px + sz * 1.6, py - sz * 1.4); ctx.shadowBlur = 0;
    });
    // start pad
    ctx.strokeStyle = '#ffffff66'; ctx.lineWidth = 1; ctx.strokeRect((w.start.x - 2) * S, (w.start.y - 2) * S, 5 * S, 5 * S);
  };


  // ---------- 2.5D isometric terrain view ----------
  // Cell-space point (u, v, z) -> iso "world pixel" (X, Y):
  //   X = (u - v) * TW/2 + H * TW/2        Y = (u + v) * TH/2 + (hi - z) * ZS + PAD
  // u,v are continuous cell coordinates (cell (x,y) spans [x,x+1]×[y,y+1]); z is elevation.
  var TW = 16, TH = 8, ZS = 2, PAD = 24, SKIRT = 26;
  var LIGHT = (function () { var L = [-0.6, -0.65, 0.55], n = Math.hypot(L[0], L[1], L[2]); return [L[0] / n, L[1] / n, L[2] / n]; })();

  function IsoGeom(world) {
    var W = world.width, H = world.height, e = world.elev, lo = Infinity, hi = -Infinity, i, x, y;
    for (i = 0; i < e.length; i++) { if (e[i] < lo) lo = e[i]; if (e[i] > hi) hi = e[i]; }
    var cz = new Float32Array((W + 1) * (H + 1));
    for (y = 0; y <= H; y++) for (x = 0; x <= W; x++) {
      var s = 0, n = 0;
      for (var dy = -1; dy <= 0; dy++) for (var dx = -1; dx <= 0; dx++) {
        var cx = x + dx, cy = y + dy;
        if (cx >= 0 && cy >= 0 && cx < W && cy < H) { s += e[cy * W + cx]; n++; }
      }
      cz[y * (W + 1) + x] = s / n;
    }
    this.W = W; this.H = H; this.lo = lo; this.hi = hi; this.cz = cz;
    this.width = Math.ceil((W + H) * TW / 2); this.height = Math.ceil((W + H) * TH / 2 + (hi - lo) * ZS + PAD + SKIRT + 4);
  }
  IsoGeom.prototype.X = function (u, v) { return (u - v) * TW / 2 + this.H * TW / 2; };
  IsoGeom.prototype.Y = function (u, v, z) { return (u + v) * TH / 2 + (this.hi - z) * ZS + PAD; };
  IsoGeom.prototype.corner = function (x, y) { return this.cz[y * (this.W + 1) + x]; };
  /** Surface elevation at the centre of cell (x, y): mean of its four corners. */
  IsoGeom.prototype.cellZ = function (x, y) {
    x = Math.max(0, Math.min(this.W - 1, x)); y = Math.max(0, Math.min(this.H - 1, y));
    return (this.corner(x, y) + this.corner(x + 1, y) + this.corner(x, y + 1) + this.corner(x + 1, y + 1)) / 4;
  };
  /** Project a cell-centre position (fractional allowed) lifted by `lift` pixels. */
  IsoGeom.prototype.at = function (cx, cy, z, lift) { var u = cx + 0.5, v = cy + 0.5; return { x: this.X(u, v), y: this.Y(u, v, z) - (lift || 0) }; };
  IsoGeom.prototype.quad = function (ctx, x, y) { ctx.beginPath(); this.quadPath(ctx, x, y); };
  IsoGeom.prototype.quadPath = function (ctx, x, y) {
    ctx.moveTo(this.X(x, y), this.Y(x, y, this.corner(x, y)));
    ctx.lineTo(this.X(x + 1, y), this.Y(x + 1, y, this.corner(x + 1, y)));
    ctx.lineTo(this.X(x + 1, y + 1), this.Y(x + 1, y + 1, this.corner(x + 1, y + 1)));
    ctx.lineTo(this.X(x, y + 1), this.Y(x, y + 1, this.corner(x, y + 1)));
    ctx.closePath();
  };
  /** Painter's order: back (small x+y) to front. */
  IsoGeom.prototype.eachCell = function (fn) {
    for (var d = 0; d <= this.W + this.H - 2; d++)
      for (var x = Math.max(0, d - this.H + 1); x <= Math.min(this.W - 1, d); x++) fn(x, d - x);
  };

  function cellColour(world, g, x, y) {
    var W = world.width, c00 = g.corner(x, y), c10 = g.corner(x + 1, y), c01 = g.corner(x, y + 1), c11 = g.corner(x + 1, y + 1);
    var gx = (c10 + c11 - c00 - c01) / 2, gy = (c01 + c11 - c00 - c10) / 2, nx = -gx * 0.8, ny = -gy * 0.8, nn = Math.hypot(nx, ny, 1);
    var shade = Math.max(0, (nx * LIGHT[0] + ny * LIGHT[1] + LIGHT[2]) / nn);
    var col = ramp((g.cellZ(x, y) - g.lo) / (g.hi - g.lo)), cl = world.cls[y * W + x];
    if (cl === 1) col = [col[0] * 0.55 + 232 * 0.45, col[1] * 0.55 + 168 * 0.45, col[2] * 0.55 + 96 * 0.45];
    else if (cl === 2) col = [col[0] * 0.72, col[1] * 0.64, col[2] * 0.62];
    else if (cl === 3) col = [col[0] * 0.45, col[1] * 0.34, col[2] * 0.32];
    var grain = ((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1 + 1) % 1;
    var k = 0.3 + 1.0 * shade + (grain - 0.5) * 0.06;
    return 'rgb(' + Math.min(255, col[0] * k | 0) + ',' + Math.min(255, col[1] * k | 0) + ',' + Math.min(255, col[2] * k | 0) + ')';
  }

  function buildIsoTerrain(world, g) {
    var cv = document.createElement('canvas'); cv.width = g.width; cv.height = g.height;
    var ctx = cv.getContext('2d'); ctx.lineWidth = 0.6; ctx.lineJoin = 'round';
    g.eachCell(function (x, y) { var c = cellColour(world, g, x, y); ctx.fillStyle = c; ctx.strokeStyle = c; g.quad(ctx, x, y); ctx.fill(); ctx.stroke(); });
    // skirts on the two front faces so the terrain reads as a solid block
    var base = g.lo - SKIRT / ZS, k;
    function wall(x0, y0, x1, y1, fill) {
      ctx.fillStyle = fill; ctx.beginPath();
      ctx.moveTo(g.X(x0, y0), g.Y(x0, y0, g.corner(x0, y0))); ctx.lineTo(g.X(x1, y1), g.Y(x1, y1, g.corner(x1, y1)));
      ctx.lineTo(g.X(x1, y1), g.Y(x1, y1, base)); ctx.lineTo(g.X(x0, y0), g.Y(x0, y0, base)); ctx.closePath(); ctx.fill();
    }
    for (k = 0; k < g.W; k++) wall(k, g.H, k + 1, g.H, k % 2 ? '#3a1d14' : '#3c1e15');
    for (k = 0; k < g.H; k++) wall(g.W, k, g.W, k + 1, k % 2 ? '#2a140e' : '#2c150f');
    return cv;
  }

  /** Is cell i known in the displayed knowledge layer? K null -> union of rover maps. */
  function makeKnown(sim, K) {
    if (K) return function (i) { return K[i] !== -1; };
    return function (i) { for (var r = 0; r < sim.rovers.length; r++) if (sim.rovers[r].known.cls[i] !== -1) return true; return false; };
  }
  function fogAlpha(o) { return o.view === 'observer' ? 70 / 255 : (o.truth ? 150 / 255 : 236 / 255); }

  Renderer.prototype.ensureIso = function () {
    if (this.iso || !this.world) return;
    this.iso = new IsoGeom(this.world); this.isoTerrain = buildIsoTerrain(this.world, this.iso);
    this.isoFog = document.createElement('canvas'); this.isoFog.width = this.iso.width; this.isoFog.height = this.iso.height;
    this.isoFogKey = null;
  };
  /** Redraw the iso fog layer only when the displayed knowledge changes. Painter's order: unknown cells paint fog,
   *  known cells erase (destination-out) whatever fog lies behind them, so hills in front occlude fog correctly. */
  Renderer.prototype.updateIsoFog = function (sim) {
    var o = this.opts, K = viewKnowledge(sim, o), known = makeKnown(sim, K), W = sim.world.width, N = W * sim.world.height, cnt = 0;
    for (var i = 0; i < N; i++) if (known(i)) cnt++;
    var key = o.view + '|' + o.truth + '|' + o.selected + '|' + cnt;
    if (key === this.isoFogKey) return;
    this.isoFogKey = key;
    var g = this.iso, ctx = this.isoFog.getContext('2d');
    ctx.clearRect(0, 0, g.width, g.height); ctx.lineWidth = 0.7; ctx.lineJoin = 'round';
    var fog = 'rgba(20,10,14,' + fogAlpha(o).toFixed(3) + ')', cur = null;
    // consecutive cells (in painter's order) with the same state are batched into one path -> few fill calls
    function flush() { if (cur === null) return; ctx.fill(); ctx.stroke(); }
    g.eachCell(function (x, y) {
      var k = known(y * W + x);
      if (k !== cur) {
        flush(); cur = k;
        ctx.globalCompositeOperation = k ? 'destination-out' : 'source-over';
        ctx.fillStyle = k ? '#000' : fog; ctx.strokeStyle = ctx.fillStyle; ctx.beginPath();
      }
      g.quadPath(ctx, x, y);
    });
    flush();
    ctx.globalCompositeOperation = 'source-over';
  };
  /** World-pixel position of a cell centre in the current view (used for camera hand-over, follow and picking). */
  Renderer.prototype.cellToWorld = function (cx, cy) {
    if (this.opts.iso) { this.ensureIso(); var p = this.iso.at(cx, cy, this.iso.cellZ(Math.round(cx), Math.round(cy))); return p; }
    return { x: (cx + 0.5) * S, y: (cy + 0.5) * S };
  };
  Renderer.prototype.setIso = function (on) {
    if (!this.world) { this.opts.iso = on; return; }
    var cw = this.canvas.width / this.dpr, ch = this.canvas.height / this.dpr, c = this.screenToCell(cw / 2, ch / 2), z = this.cam.z;
    this.opts.iso = on;
    var p = this.cellToWorld(c.x - 0.5, c.y - 0.5);
    this.cam.x = p.x; this.cam.y = p.y; this.cam.z = on ? z * S / (TW * 0.7) : z * (TW * 0.7) / S;
  };

  Renderer.prototype.drawIso = function (sim, alpha) {
    this.ensureIso();
    var ctx = this.ctx, o = this.opts, g = this.iso, dpr = this.dpr, cw = this.canvas.width / dpr, ch = this.canvas.height / dpr, self = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var bg = ctx.createLinearGradient(0, 0, 0, ch); bg.addColorStop(0, '#1a0c08'); bg.addColorStop(1, '#070304');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, cw, ch);
    ctx.setTransform(dpr * this.cam.z, 0, 0, dpr * this.cam.z, dpr * (cw / 2 - this.cam.x * this.cam.z), dpr * (ch / 2 - this.cam.y * this.cam.z));
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.isoTerrain, 0, 0);
    this.updateIsoFog(sim);
    ctx.drawImage(this.isoFog, 0, 0);
    var t = performance.now() / 1000, still = reducedMotion(), z = this.cam.z, w = sim.world;
    function P(cx, cy, lift) { return g.at(cx, cy, g.cellZ(Math.round(cx), Math.round(cy)), lift); }
    // start pad outline
    ctx.strokeStyle = '#ffffff66'; ctx.lineWidth = 1 / z; ctx.beginPath();
    [[-2, -2], [3, -2], [3, 3], [-2, 3]].forEach(function (d, k) { var u = w.start.x + d[0], v = w.start.y + d[1], X = g.X(u, v), Y = g.Y(u, v, g.corner(u, v)); if (k) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); });
    ctx.closePath(); ctx.stroke();
    // trails + routes + objectives (on the ground)
    sim.rovers.forEach(function (rv) {
      var prev = rv.history.length > 1 ? rv.history[rv.history.length - 2] : rv.history[0], a = rv.state === 'traveling' ? alpha : 1;
      var fx = prev.x + (rv.x - prev.x) * a, fy = prev.y + (rv.y - prev.y) * a;
      var zr = g.cellZ(prev.x, prev.y) + (g.cellZ(rv.x, rv.y) - g.cellZ(prev.x, prev.y)) * a;
      var p = g.at(fx, fy, zr); rv._px = p.x; rv._py = p.y; rv._z = zr;
      var hist = rv.history, start = Math.max(0, hist.length - 600);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = rv.color + '99'; ctx.lineWidth = 1.6; ctx.beginPath();
      for (var k = start; k < hist.length; k++) { var q = P(hist[k].x, hist[k].y, 1); if (k === start) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y); }
      ctx.stroke();
      if (o.paths && rv.route.length && !rv.failed) {
        ctx.setLineDash([4, 4]); ctx.strokeStyle = rv.color; ctx.lineWidth = 1.3; ctx.beginPath(); ctx.moveTo(p.x, p.y - 1);
        rv.route.forEach(function (c) { var q = P(c.x, c.y, 1); ctx.lineTo(q.x, q.y); }); ctx.stroke(); ctx.setLineDash([]);
      }
      if (o.paths && rv.objective && !rv.failed) {
        var ob = P(rv.objective.x, rv.objective.y, 0);
        ctx.strokeStyle = rv.color; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(ob.x, ob.y, TW * 0.9, TH * 0.9, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(ob.x, ob.y); ctx.lineTo(ob.x, ob.y - 22); ctx.stroke();
        ctx.fillStyle = rv.color; ctx.beginPath(); ctx.moveTo(ob.x, ob.y - 22); ctx.lineTo(ob.x + 8, ob.y - 18); ctx.lineTo(ob.x, ob.y - 14); ctx.closePath(); ctx.fill();
      }
      if (o.sensors && !rv.failed) {
        // circle of radius r cells in the ground plane -> axis-aligned ellipse with radii r·√2·TW/2 and r·√2·TH/2
        var rx = rv.sensor * Math.SQRT2 * TW / 2, ry = rv.sensor * Math.SQRT2 * TH / 2;
        ctx.fillStyle = rv.color + '1c'; ctx.beginPath(); ctx.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = rv.color + 'aa'; ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.lineDashOffset = still ? 0 : -t * 8;
        ctx.stroke(); ctx.setLineDash([]); ctx.lineDashOffset = 0;
      }
    });
    // target beacons
    w.targets.forEach(function (tg) {
      var found = sim.discoveredTargets[tg.id];
      if (!found && o.view !== 'observer') return;
      var b = P(tg.x, tg.y, 0), hgt = found ? 34 : 18, pulse = still ? 1 : 1 + 0.15 * Math.sin(t * 3 + tg.id);
      ctx.strokeStyle = found ? '#f6d365' : '#f6d36588'; ctx.lineWidth = 1.2;
      if (!found) ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.ellipse(b.x, b.y, TW * 1.2 * pulse, TH * 1.2 * pulse, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(b.x, b.y - hgt); ctx.stroke(); ctx.setLineDash([]);
      if (found) {
        ctx.fillStyle = '#f6d365'; ctx.beginPath(); ctx.moveTo(b.x, b.y - hgt - 7); ctx.lineTo(b.x + 5, b.y - hgt); ctx.lineTo(b.x, b.y - hgt + 7); ctx.lineTo(b.x - 5, b.y - hgt); ctx.closePath(); ctx.fill();
        ctx.font = '600 ' + Math.max(8, 11 / z) + 'px ' + FONT; ctx.fillStyle = '#fff3d6'; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
        ctx.fillText(tg.name, b.x + 8, b.y - hgt + 4); ctx.shadowBlur = 0;
      }
    });
    drawLinks(ctx, sim, function (r) { return { x: r._px, y: r._py - 14 }; }, z);
    // rovers, painter's order
    sim.rovers.slice().sort(function (a, b) { return (a.x + a.y) - (b.x + b.y); }).forEach(function (rv) { drawIsoRover(ctx, rv, self.opts.selected === rv.id, z); });
  };

  /** Small original rover glyph: shadow, six wheels, extruded body, mast with camera head, heading-aware. */
  function drawIsoRover(ctx, rv, sel, z) {
    var px = rv._px, py = rv._py, ch = Math.cos(rv.heading), sh = Math.sin(rv.heading), sz = 0.62;
    function V(f, s, lift) { // body-local (forward f, side s) in cells -> screen offset
      var u = f * ch - s * sh, v = f * sh + s * ch;
      return { x: px + (u - v) * TW / 2 * sz, y: py + (u + v) * TH / 2 * sz - (lift || 0) };
    }
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(px, py + 1, TW * 0.7, TH * 0.7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a0f0c';
    [[-0.8, -0.75], [0, -0.8], [0.8, -0.75], [-0.8, 0.75], [0, 0.8], [0.8, 0.75]].forEach(function (wp) {
      var q = V(wp[0], wp[1], 1.5); ctx.beginPath(); ctx.ellipse(q.x, q.y, 2.1, 1.6, 0, 0, Math.PI * 2); ctx.fill();
    });
    var body = [[1.1, 0], [0.5, -0.6], [-0.9, -0.6], [-0.9, 0.6], [0.5, 0.6]], lo = 3, hi = 6.5;
    var col = rv.failed ? '#5a2a2a' : rv.color;
    ctx.fillStyle = shadeHex(col, 0.55);
    for (var k = 0; k < body.length; k++) {
      var a = body[k], b = body[(k + 1) % body.length], a0 = V(a[0], a[1], lo), b0 = V(b[0], b[1], lo), b1 = V(b[0], b[1], hi), a1 = V(a[0], a[1], hi);
      ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(b0.x, b0.y); ctx.lineTo(b1.x, b1.y); ctx.lineTo(a1.x, a1.y); ctx.closePath(); ctx.fill();
    }
    ctx.shadowColor = rv.failed ? '#ff3b3b' : rv.color; ctx.shadowBlur = sel ? 14 : 6;
    ctx.fillStyle = col; ctx.beginPath();
    body.forEach(function (p, k) { var q = V(p[0], p[1], hi); if (k) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
    ctx.closePath(); ctx.fill(); ctx.shadowBlur = 0;
    var m0 = V(0.45, 0, hi), m1 = V(0.45, 0, hi + 8), cam = V(0.75, 0, hi + 8);
    ctx.strokeStyle = '#e8ddd0'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(m0.x, m0.y); ctx.lineTo(m1.x, m1.y); ctx.lineTo(cam.x, cam.y); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(cam.x, cam.y, 1.6, 0, Math.PI * 2); ctx.fill();
    if (sel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(px, py, TW * 1.3, TH * 1.3, 0, 0, Math.PI * 2); ctx.stroke(); }
    ctx.font = '700 ' + Math.max(8, 11 / z) + 'px ' + FONT; ctx.fillStyle = rv.failed ? '#ff8080' : '#fff';
    ctx.shadowColor = '#000'; ctx.shadowBlur = 4; ctx.fillText(rv.name.toUpperCase() + (rv.failed ? ' ✕' : ''), px + 10, py - 20); ctx.shadowBlur = 0;
  }
  function shadeHex(hex, k) {
    var n = parseInt(hex.slice(1, 7), 16);
    return 'rgb(' + ((n >> 16 & 255) * k | 0) + ',' + ((n >> 8 & 255) * k | 0) + ',' + ((n & 255) * k | 0) + ')';
  }
  /** Comms links (cooperative mode): one line per in-range pair from sim.links, drawn in either view. */
  function drawLinks(ctx, sim, pos, z) {
    if (!sim.links || !sim.links.length) return;
    ctx.strokeStyle = '#7fe7ff'; ctx.lineWidth = 1.4 / Math.max(0.6, z); ctx.setLineDash([6 / z, 4 / z]);
    sim.links.forEach(function (l) {
      var a = pos(sim.rovers[l[0]]), b = pos(sim.rovers[l[1]]);
      if (!isFinite(a.x) || !isFinite(b.x)) return;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });
    ctx.setLineDash([]);
  }
  function reducedMotion() { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  var FONT = '"Avenir Next", system-ui, -apple-system, "Segoe UI", sans-serif';

  root.AresRender = { Renderer: Renderer, CELL: S, IsoGeom: IsoGeom, ISO: { TW: TW, TH: TH, ZS: ZS } };
})(this);
