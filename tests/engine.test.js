'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../app/engine.js');

function grid(rows) { // '.' plain, 's' sand, '#' blocked, '?' unknown
  const H = rows.length, W = rows[0].length, k = A.createKnowledge(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ch = rows[y][x]; k.cls[y * W + x] = ch === '#' ? A.BLOCKED : ch === 's' ? A.SAND : ch === '?' ? A.UNKNOWN : A.PLAIN;
  }
  return k;
}

test('same seed produces identical terrain; different seeds differ', () => {
  const a = A.generateWorld(123), b = A.generateWorld(123), c = A.generateWorld(124);
  assert.deepEqual(Array.from(a.cls), Array.from(b.cls));
  assert.deepEqual(a.targets, b.targets);
  assert.notDeepEqual(Array.from(a.cls), Array.from(c.cls));
});

test('start area traversable, targets reachable, 6-10 targets', () => {
  for (const seed of [1, 42, A.DEFAULT_SEED]) {
    const w = A.generateWorld(seed);
    assert.notEqual(w.cls[w.start.y * w.width + w.start.x], A.BLOCKED);
    assert.ok(w.targets.length >= 6 && w.targets.length <= 10);
    for (const t of w.targets) assert.equal(w.reachable[t.y * w.width + t.x], 1);
    assert.ok(w.reachableCount > 1000);
  }
});

test('same initial conditions produce an identical run', () => {
  const s1 = A.run(A.createSim(77, { mode: 'cooperative' }), 120), s2 = A.run(A.createSim(77, { mode: 'cooperative' }), 120);
  assert.deepEqual(s1.rovers.map(r => r.history), s2.rovers.map(r => r.history));
  assert.deepEqual(s1.events, s2.events);
});

test('A* finds optimal cost on a small known grid', () => {
  const k = grid(['.....', '.###.', '.....']);
  const r = A.astar(k, 0, 1, 4, 1);
  assert.ok(r.found);
  // Corner cutting is forbidden, so the optimum is (0,0),(1,0)..(4,0),(4,1): 6 orthogonal plain steps.
  const field = A.costField(k, 0, 1);
  assert.ok(Math.abs(r.cost - field[1 * 5 + 4]) < 1e-9);
  assert.ok(Math.abs(r.cost - 6) < 1e-9);
});

test('A* prefers cheaper terrain and reports unreachable goals', () => {
  const k = grid(['sssss', '.....', '.....']);
  const r = A.astar(k, 0, 0, 4, 0); // straight: 4*2.2=8.8; detour via plain: 2*sqrt2*... ~6.5
  assert.ok(r.path.some(p => p.y === 1), 'detours through plain to avoid sand');
  const k2 = grid(['.#.', '.#.', '.#.']);
  const u = A.astar(k2, 0, 0, 2, 0);
  assert.equal(u.found, false);
  assert.equal(u.reason, 'unreachable');
});

test('A* never traverses obstacles and never cuts corners', () => {
  const k = grid(['..#..', '.#...', '...#.', '#....']);
  const r = A.astar(k, 0, 0, 4, 3);
  assert.ok(r.found);
  for (let i = 1; i < r.path.length; i++) {
    const a = r.path[i - 1], b = r.path[i];
    assert.notEqual(k.cls[b.y * 5 + b.x], A.BLOCKED);
    if (a.x !== b.x && a.y !== b.y) {
      assert.notEqual(k.cls[a.y * 5 + b.x], A.BLOCKED);
      assert.notEqual(k.cls[b.y * 5 + a.x], A.BLOCKED);
    }
  }
});

test('A* expansion cap is respected', () => {
  const k = A.createKnowledge(60, 60); k.cls.fill(A.PLAIN);
  const r = A.astar(k, 0, 0, 59, 59, { maxExpansions: 10 });
  assert.equal(r.found, false); assert.equal(r.reason, 'expansion-cap');
});

test('planner uses only knowledge: plans through unknown cells that are truly blocked', () => {
  const sim = A.createSim(5, {});
  const w = sim.world, W = w.width;
  const k = A.createKnowledge(w.width, w.height); // all unknown
  // find a truly-blocked cell and plan a straight line across it using knowledge only
  let bi = -1; for (let i = 0; i < w.cls.length; i++) { const x = i % W; if (w.cls[i] === A.BLOCKED && x > 2 && x < W - 3) { bi = i; break; } }
  const bx = bi % W, by = (bi / W) | 0;
  const r = A.astar(k, bx - 2, by, bx + 2, by);
  assert.ok(r.found);
  assert.ok(r.path.some(p => p.x === bx && p.y === by), 'path goes through truth-blocked but unknown cell');
  // scoreCandidates signature takes knowledge, not the world
  assert.equal(A.scoreCandidates.length, 4);
});

test('physical rovers never stand on blocked terrain; energy never negative; coverage <= 100%', () => {
  for (const mode of ['independent', 'cooperative']) {
    const sim = A.createSim(9, { mode, energy: 60 });
    for (let t = 0; t < 300; t++) {
      A.step(sim);
      for (const r of sim.rovers) {
        assert.notEqual(sim.world.cls[r.y * sim.world.width + r.x], A.BLOCKED);
        assert.ok(r.energy >= 0);
      }
      const c = A.coverage(sim); assert.ok(c.reachable <= 1 && c.all <= 1);
    }
    assert.ok(sim.rovers.some(r => r.state === 'waiting'), 'low energy budget eventually depletes');
  }
});

test('offline rovers do not move; reservation released; knowledge retained', () => {
  const sim = A.run(A.createSim(11, { mode: 'cooperative' }), 40);
  const r = sim.rovers[1];
  const known = Array.from(r.known.cls).filter(v => v !== A.UNKNOWN).length;
  const sharedBefore = Array.from(sim.shared.cls).filter(v => v !== A.UNKNOWN).length;
  A.failRover(sim, 1, 'test');
  assert.ok(!sim.reservations.some(x => x.rover === 1));
  const pos = [r.x, r.y];
  A.run(sim, 60);
  assert.deepEqual([r.x, r.y], pos);
  assert.equal(r.state, 'offline');
  assert.equal(Array.from(r.known.cls).filter(v => v !== A.UNKNOWN).length, known);
  assert.ok(Array.from(sim.shared.cls).filter(v => v !== A.UNKNOWN).length >= sharedBefore);
  assert.ok(sim.events.some(e => e.kind === 'failure'));
});

test('explored knowledge is never lost', () => {
  const sim = A.createSim(13, { mode: 'independent' });
  let prev = sim.rovers.map(r => Int8Array.from(r.known.cls));
  for (let t = 0; t < 80; t++) {
    A.step(sim);
    sim.rovers.forEach((r, k) => { for (let i = 0; i < prev[k].length; i++) if (prev[k][i] !== A.UNKNOWN) assert.equal(r.known.cls[i], prev[k][i]); });
    prev = sim.rovers.map(r => Int8Array.from(r.known.cls));
  }
});

test('cooperative sharing propagates; independent rovers stay isolated', () => {
  const coop = A.run(A.createSim(21, { mode: 'cooperative', commsRange: Infinity }), 60); // unlimited range: one group
  assert.deepEqual(Array.from(coop.rovers[0].known.cls), Array.from(coop.rovers[2].known.cls));
  const ind = A.run(A.createSim(21, { mode: 'independent' }), 60);
  // each independent rover only knows cells within its sensor radius of its own trajectory
  for (const r of ind.rovers) {
    const W = ind.world.width;
    for (let i = 0; i < r.known.cls.length; i++) {
      if (r.known.cls[i] === A.UNKNOWN) continue;
      const x = i % W, y = (i / W) | 0;
      assert.ok(r.history.some(p => (p.x - x) ** 2 + (p.y - y) ** 2 <= r.sensor * r.sensor), 'cell known without own observation');
    }
  }
  assert.equal(ind.reservations.length, 0);
});

test('comms loss stops sharing in cooperative mode', () => {
  const sim = A.createSim(21, { mode: 'cooperative', commsEnabled: false });
  A.run(sim, 40);
  assert.notDeepEqual(Array.from(sim.rovers[0].known.cls), Array.from(sim.rovers[2].known.cls));
});

test('experiment uses identical initial conditions for both modes', () => {
  const plan = A.experimentPlan({ seeds: [3, 4], steps: 30 });
  assert.equal(plan.jobs.length, 4);
  const sims = plan.jobs.map(j => A.createSim(j.seed, { mode: j.mode, failure: plan.opts.failure }));
  for (const seed of [3, 4]) {
    const [i, c] = sims.filter((s, k) => plan.jobs[k].seed === seed);
    assert.deepEqual(Array.from(i.world.cls), Array.from(c.world.cls));
    assert.deepEqual(i.rovers.map(r => [r.x, r.y, r.energy, r.sensor]), c.rovers.map(r => [r.x, r.y, r.energy, r.sensor]));
    assert.deepEqual(i.cfg.failure, c.cfg.failure);
  }
  for (let k = 0; k < plan.jobs.length; k++) A.runJob(plan, k);
  const agg = A.aggregate(plan.results);
  assert.equal(agg.pairs, 2);
  assert.ok(A.toCSV(plan.results).split('\n').length >= 5);
  assert.match(A.describe(agg), /paired seeds/);
});

test('frontier clusters are known-free cells adjacent to unknown', () => {
  const k = grid(['...??', '...??', '#..??']);
  const cl = A.clusterFrontiers(k);
  assert.equal(cl.length, 1);
  for (const i of cl[0].cells) assert.equal(i % 5, 2);
  assert.equal(A.infoGain(k, 2, 1, 1), 1);
});
