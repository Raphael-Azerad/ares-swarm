# ARES Swarm

Send three Mars rovers across unknown terrain and measure whether sharing a map improves coverage.

![ARES Swarm in action](screenshots/demo.gif)

[**Try the live demo →**](https://raphael-azerad.github.io/ares-swarm/app/) · [MIT license](LICENSE)

**Run locally** · [Download ZIP](https://github.com/Raphael-Azerad/ares-swarm/archive/refs/heads/main.zip), extract it and open `app/index.html` in a browser. No account or server required.

**Try this** · Watch the team split up, simulate a rover failure and switch to the map. Run the same seed in independent mode to compare coverage.

[Still image](screenshots/hero.png) · [Architecture](ARCHITECTURE.md) · [Learn by building](LEARNING.md) · [First contributions](GOOD-FIRST-ISSUES.md) · [Changelog](CHANGELOG.md)

---

Three simulated Mars rovers (**Ares**, **Atlas**, **Nova**) explore unknown, procedurally generated terrain from a mission-control screen. Each rover sees only what its sensors have observed, plans with A*, and picks exploration goals with a frontier-utility function. You can switch between **Independent** mode (no sharing) and **Cooperative** mode (shared map, reserved goals, greedy assignment), inject rover failures and comms blackouts, and run a headless experiment that compares the two modes on the same seeds.

**v0.2.0** adds a 2.5D isometric terrain view of the real heightmap (default; the top-down map is one click away), line-of-sight sensing over the terrain, a comms-range model in which rovers only share while connected (directly or relayed), rover collision avoidance, a team mission-complete event, and a live coverage sparkline.

Everything is dependency-free: HTML/CSS/JS in the browser and plain Node for tests and the CLI.

## Run it

- Double-click **`Start ARES.command`** (macOS), or open `app/index.html` directly in a browser. It works over `file://`; no server is needed.
- The demo starts running at once on the curated seed 4207 in Cooperative mode.

## Controls

| Control | What it does |
|---|---|
| Pause / Start, Step, Reset | Run, single-step or restart the current mission |
| Speed | Simulation ticks per second (1–60) |
| Mode | Cooperative or Independent (restarts the mission on the same seed) |
| Comms | Turns the cooperative data link off or on. With it off, nothing is shared |
| Comms range | Link range in cells (4–99; 100 = unlimited). Rovers share inside a connected group (direct or relayed); separated rovers keep local maps and merge when they reconnect. Dashed cyan lines show live links |
| Line-of-sight sensing | On (default): a cell is observed only if terrain does not rise above the sight line from the 1.5-unit sensor mast. Off = v0.1 disc sensing. Restarts the mission |
| Comms blackout (40 t) | Cuts all links for 40 ticks (cooperative mode) |
| Seed + Regenerate, ⟳ | Build a new terrain from a seed, or from a random seed |
| Simulate failure | Takes the selected rover offline. Its reservation is released and its knowledge is kept |
| Run experiment (+ model select) | Runs 10 seeds × 2 modes with the v0.2 model or the v0.1 model, headless in small chunks, with a progress bar, then shows tables, a chart and a written summary. The modal also has a comms-range sweep |
| Mission JSON / Map PNG / CSV / JSON | Real downloads made with Blob and `a[download]` |
| Terrain 3D / Map | Isometric 2.5D view (default) or top-down map. In both: drag to pan, scroll or use +/− to zoom, click a rover to select it, Follow, Overview. Arrow keys, +/− and Space work when the map has focus |
| View | Observer (ground truth), Team knowledge, or the selected rover's knowledge. Layer toggles: paths, sensors, true terrain under fog |

## Tests and experiment

```bash
npm test                      # = node --test tests/*.test.js  (26 tests)
node tools/experiment.js      # v0.2 model -> results/experiment.json and results/experiment.csv
node tools/experiment.js --model v0.1   # v0.1 model -> results/experiment-v0.1.*
node tools/experiment.js --sweep        # comms-range sweep -> results/comms-sweep.json
node tools/experiment.js --steps 300 --seeds 1,2,3
```

## Measured result (simulation only)

These numbers come from `node tools/experiment.js` with default settings: seeds 101…1010 (n = 10), 400 ticks, Atlas fails at tick 200, energy 320 and sensor radius 6 for every rover. Values are mean ± sample standard deviation.

**v0.2 model** (line-of-sight sensing, comms range 28 cells, collision avoidance):

| Metric | Independent | Cooperative |
|---|---|---|
| Final reachable coverage | 66.6% ± 8.9 | 82.0% ± 9.1 |
| Repeated cell visits | 185.0 ± 130.7 | 65.7 ± 21.7 |
| Redundant cell observations | 3618 ± 894 | 642 ± 422 |
| Targets found (unique) | 5.1 ± 1.9 | 6.3 ± 1.4 |
| Ticks to 50% coverage | 214.1 ± 49.5 (1 run never reached it) | 158.2 ± 31.6 |
| Ticks to 75% coverage | 377.5 ± 16.3 (8 runs never reached it) | 297.2 ± 45.8 (1 run never reached it) |

Mean paired coverage difference: +15.3 percentage points (standard error 2.3); cooperative was higher on 10 of 10 seeds. Both modes cover less than under v0.1 because terrain now hides cells behind ridges and crater rims.

**v0.1 model** (`--model v0.1`: disc sensing, unlimited comms, no collision avoidance) reproduces the v0.1.0 numbers exactly: 78.1% ± 6.0 vs 93.5% ± 1.4, paired difference +15.4 pp (SE 1.9), 10 of 10 seeds.

**Comms-range sweep** (`--sweep`, cooperative only, v0.2 sensing, same seeds): range 4 → 64.8% ± 12.9, 8 → 74.3% ± 7.5, 16 → 78.8% ± 6.5, 28 → 82.0% ± 9.1, 48 → 85.0% ± 8.5, unlimited → 85.3% ± 8.0. At range 4 the cooperative team did slightly *worse* on average than independent rovers (66.6%), so the advantage depends on being able to talk.

This is a small study of one simplified model, and it says nothing about real rovers.

## Limitations

- **Simple world model.** Terrain is a fictional grid. Energy units are not physically calibrated, and rovers move one cell per tick.
- **Greedy coordination.** Target assignment is greedy with reservations, not an optimal or auction-based allocation.
- **Simplified sensing and comms.** Line-of-sight is a ray over the heightmap from a fixed mast height. Comms is a hard range cutoff with relays; there is no signal loss, latency or bandwidth model.
- **Sensor and comms circles are flat.** They are drawn on the rover's elevation plane and don't drape over the terrain or show which cells line-of-sight hides.
- **Team view pauses during a blackout.** The Team knowledge view only grows while rovers are linked, but coverage metrics (the union of every rover's map) keep counting.
- **Clicking in the 3D view ignores elevation.** A click is mapped back to a grid cell on a flat mid-plane. This only affects the camera hand-over between views.
- **Frame rate checked on one machine.** It was about 60 fps in Chromium on an Apple M3 and hasn't been measured on slower hardware.

## Project layout

```
app/engine.js      headless simulation (terrain, knowledge, A*, frontiers, strategy, comms, metrics, experiment)
app/render.js      canvas renderer: isometric 2.5D terrain view + top-down map (terrain, fog, rovers, trails, routes, links); reads state only
app/ui.js          mission-control wiring, camera, experiment runner, exports
app/index.html     page; classic <script> tags so file:// works
tests/             node:test suite
tools/experiment.js  headless CLI experiment
results/           experiment output from the CLI
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and [LEARNING.md](LEARNING.md) for a guided explanation with exercises.

## License

The original code is available under the [MIT license](LICENSE). Third-party data and assets are excluded and remain subject to their own terms.
