#!/usr/bin/env node
'use strict';
// Headless Independent-vs-Cooperative experiment.
// Usage: node tools/experiment.js [--steps N] [--seeds 1,2,3] [--model v0.2|v0.1] [--sweep]
//   --model v0.1 : no line-of-sight, unlimited comms, no collision avoidance (writes results/experiment-v0.1.*)
//   --sweep      : cooperative-only comms-range sweep with the v0.2 model (writes results/comms-sweep.json)
const fs = require('fs'), path = require('path');
const A = require('../app/engine.js');
const args = process.argv.slice(2), opts = {};
let sweep = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--steps') opts.steps = parseInt(args[++i], 10);
  else if (args[i] === '--seeds') opts.seeds = args[++i].split(',').map(Number);
  else if (args[i] === '--model') opts.model = args[++i];
  else if (args[i] === '--sweep') sweep = true;
}
const dir = path.join(__dirname, '..', 'results');
fs.mkdirSync(dir, { recursive: true });
const t0 = Date.now();
const progress = (k, n) => process.stderr.write(`\r${k}/${n} runs`);

if (sweep) {
  const sw = A.commsSweep(opts, progress);
  process.stderr.write('\n');
  console.log('SIMULATION RESULTS (not real-world data) - comms-range sweep, cooperative mode, v0.2 sensing');
  console.log(`seeds=${sw.opts.seeds.join(',')} steps=${sw.opts.steps} failure=${JSON.stringify(sw.opts.failure)} (${Date.now() - t0} ms)`);
  sw.rows.forEach(r => console.log(String(r.commsRange === Infinity ? 'unlimited' : r.commsRange).padEnd(10), `${(100 * r.coverageMean).toFixed(1)}% ± ${(100 * r.coverageStd).toFixed(1)} (n=${r.n})`));
  const rows = sw.rows.map(r => Object.assign({}, r, { commsRange: r.commsRange === Infinity ? 'unlimited' : r.commsRange }));
  fs.writeFileSync(path.join(dir, 'comms-sweep.json'), JSON.stringify({ generatedBy: 'tools/experiment.js --sweep', opts: sw.opts, rows }, null, 1));
  console.log('Wrote results/comms-sweep.json');
  process.exit(0);
}

const out = A.runExperiment(opts, progress);
process.stderr.write('\n');
const suffix = out.opts.model === 'v0.1' ? '-v0.1' : '';
const text = A.describe(out.aggregate);
fs.writeFileSync(path.join(dir, `experiment${suffix}.json`), JSON.stringify({ generatedBy: 'tools/experiment.js', opts: out.opts, text, aggregate: out.aggregate, results: out.results }, null, 1));
fs.writeFileSync(path.join(dir, `experiment${suffix}.csv`), A.toCSV(out.results));
const ag = out.aggregate, f = (s, m = 1, d = 1) => s.mean === null ? 'n/a' : `${(s.mean * m).toFixed(d)} ± ${(s.std * m).toFixed(d)}`;
console.log('SIMULATION RESULTS (not real-world data)');
console.log(`model=${out.opts.model} seeds=${out.opts.seeds.join(',')} steps=${out.opts.steps} failure=${JSON.stringify(out.opts.failure)} (${Date.now() - t0} ms)`);
for (const k of ['coverageReachable', 'uniqueCells', 'totalDistance', 'energyUsed', 'repeatedVisits', 'redundantObservations', 'redundantDiscoveries', 'targetsFound', 't25', 't50', 't75', 'gainAfterFailure']) {
  const m = (k === 'coverageReachable' || k === 'gainAfterFailure') ? 100 : 1;
  console.log(k.padEnd(22), 'independent', f(ag.independent[k], m).padEnd(18), `(missing ${ag.independent[k].missing})`, ' cooperative', f(ag.cooperative[k], m), `(missing ${ag.cooperative[k].missing})`);
}
console.log(text);
console.log(`Wrote results/experiment${suffix}.json and results/experiment${suffix}.csv`);
