'use strict';
// v0.2.0: line-of-sight sensing, comms range (connected components), collision avoidance, mission events.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../app/engine.js');

/** A sim whose world is replaced by flat plain terrain (elevation 0), with fresh rover knowledge. */
function flatSim(cfg) {
  const sim = A.createSim(5, Object.assign({ mode: 'cooperative' }, cfg));
  const w = sim.world;
  w.elev.fill(0); w.cls.fill(A.PLAIN); w.targets = [];
  sim.rovers.forEach(r => r.known.cls.fill(A.UNKNOWN));
  sim.shared.cls.fill(A.UNKNOWN);
  return sim;
}
const known = (r, x, y) => r.known.cls[y * r.known.width + x] !== A.UNKNOWN;
const place = (r, x, y) => { r.x = x; r.y = y; };

test('lineOfSight: flat terrain is always visible; a ridge blocks cells behind it', () => {
  const sim = flatSim(); const w = sim.world, W = w.width;
  for (let x = 11; x <= 16; x++) assert.equal(A.lineOfSight(w, 10, 10, x, 13, 1.5), true);
  for (let y = 0; y < w.height; y++) w.elev[y * W + 13] = 10; // north-south wall at x = 13
  assert.equal(A.lineOfSight(w, 10, 10, 12, 10, 1.5), true, 'in front of the wall');
  assert.equal(A.lineOfSight(w, 10, 10, 13, 10, 1.5), true, 'the wall face itself');
  assert.equal(A.lineOfSight(w, 10, 10, 15, 10, 1.5), false, 'behind the wall');
  assert.equal(A.lineOfSight(w, 10, 10, 15, 12, 1.5), false, 'behind the wall, diagonal');
  assert.equal(A.lineOfSight(w, 10, 10, 7, 10, 1.5), true, 'other side is open');
});

test('LOS observation: flat terrain matches the v0.1 disc; a wall hides cells behind it', () => {
  const a = flatSim({ los: true }), b = flatSim({ los: false });
  [a, b].forEach(s => { place(s.rovers[0], 30, 30); A.observe(s, s.rovers[0]); });
  assert.deepEqual(Array.from(a.rovers[0].known.cls), Array.from(b.rovers[0].known.cls));
  const c = flatSim({ los: true }), W = c.world.width;
  for (let y = 0; y < c.world.height; y++) c.world.elev[y * W + 33] = 12;
  place(c.rovers[0], 30, 30); A.observe(c, c.rovers[0]);
  assert.ok(known(c.rovers[0], 32, 30) && known(c.rovers[0], 33, 30));
  assert.ok(!known(c.rovers[0], 35, 30) && !known(c.rovers[0], 34, 31));
  assert.ok(known(c.rovers[0], 25, 30), 'open side still observed');
});

test('comms range: out-of-range rovers do not share knowledge or reservations', () => {
  const sim = flatSim({ commsRange: 10 });
  place(sim.rovers[0], 10, 10); place(sim.rovers[1], 50, 50); place(sim.rovers[2], 85, 85);
  A.observeAll(sim);
  const g = sim.rovers.map(r => r.group);
  assert.equal(new Set(g).size, 3);
  assert.equal(sim.links.length, 0);
  assert.ok(known(sim.rovers[0], 10, 10) && !known(sim.rovers[1], 10, 10) && !known(sim.rovers[2], 10, 10));
});

test('comms relay: a middle rover connects two rovers that are out of direct range', () => {
  const sim = flatSim({ commsRange: 10 });
  place(sim.rovers[0], 10, 40); place(sim.rovers[1], 18, 40); place(sim.rovers[2], 26, 40);
  A.observeAll(sim);
  assert.equal(new Set(sim.rovers.map(r => r.group)).size, 1);
  assert.equal(sim.links.length, 2); // 0-1 and 1-2, not 0-2
  assert.deepEqual(Array.from(sim.rovers[0].known.cls), Array.from(sim.rovers[2].known.cls));
  assert.ok(known(sim.rovers[2], 10, 40), 'rover 2 learned rover 0 area via relay');
});

test('disconnected rovers keep local maps and merge on reconnection', () => {
  const sim = flatSim({ commsRange: 10 });
  place(sim.rovers[0], 10, 10); place(sim.rovers[1], 80, 80); place(sim.rovers[2], 80, 10);
  A.observeAll(sim);
  assert.ok(!known(sim.rovers[1], 10, 10));
  place(sim.rovers[1], 15, 10); // drive back into range of rover 0
  A.observeAll(sim);
  assert.ok(known(sim.rovers[1], 10, 10) && known(sim.rovers[0], 80, 80), 'both directions merged');
  assert.ok(!known(sim.rovers[2], 80, 80) || sim.rovers[2].group === sim.rovers[0].group);
});

test('comms blackout stops sharing until it ends, then rovers merge', () => {
  const sim = A.createSim(21, { mode: 'cooperative', commsRange: Infinity });
  A.commsBlackout(sim, 30);
  A.run(sim, 29);
  assert.ok(sim.rovers.every(r => !r.comms));
  assert.notDeepEqual(Array.from(sim.rovers[0].known.cls), Array.from(sim.rovers[2].known.cls));
  A.run(sim, 2);
  assert.deepEqual(Array.from(sim.rovers[0].known.cls), Array.from(sim.rovers[2].known.cls));
  assert.ok(sim.events.some(e => /BLACKOUT/.test(e.msg)));
});

test('collision avoidance: no two rovers ever share a cell', () => {
  for (const seed of [21, 101, 404]) for (const mode of ['cooperative', 'independent']) {
    const sim = A.createSim(seed, { mode });
    for (let t = 0; t < 200; t++) {
      A.step(sim);
      const cells = sim.rovers.map(r => r.y * sim.world.width + r.x);
      assert.equal(new Set(cells).size, cells.length, `seed ${seed} ${mode} tick ${sim.tick}`);
    }
  }
});

test('a rover blocked by a teammate yields, then re-plans instead of waiting forever', () => {
  for (const mode of ['cooperative', 'independent']) {
    const sim = A.run(A.createSim(101, { mode }), 120);
    sim.rovers.forEach(r => assert.ok(r.distance > 0, `${mode} ${r.name} moved`));
  }
});

test('team mission-complete event fires once when energy is exhausted', () => {
  const sim = A.run(A.createSim(21, { mode: 'cooperative', energy: 6 }), 120);
  assert.ok(sim.missionComplete);
  assert.match(sim.missionComplete.reason, /energy|frontier/);
  assert.equal(sim.events.filter(e => /TEAM MISSION COMPLETE/.test(e.msg)).length, 1);
});

test('v0.1 model toggle and comms sweep', () => {
  const c = A.experimentConfig({ model: 'v0.1', failure: null }, 'cooperative');
  assert.equal(c.los, false); assert.equal(c.commsRange, Infinity); assert.equal(c.avoidCollisions, false);
  const sw = A.commsSweep({ seeds: [3], steps: 30, ranges: [4, Infinity] });
  assert.equal(sw.rows.length, 2);
  sw.rows.forEach(r => assert.ok(r.coverageMean > 0 && r.coverageMean <= 1));
  const a = A.run(A.createSim(7, {}), 80), b = A.run(A.createSim(7, {}), 80);
  assert.deepEqual(A.summary(a), A.summary(b), 'v0.2 model is deterministic');
});
