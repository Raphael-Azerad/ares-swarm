# Changelog

## 0.2.0

Verified with `npm test` (26 pass, 0 fail), `node --check` on all app files, and a fake-DOM smoke test. The browser rendering has not been looked at by the author of this change.

- 2.5D isometric terrain view (default) of the real heightmap. Lit quads come from corner heights, coloured with a Martian ramp by class. A cached static layer plus a cached fog layer use painter's order with `destination-out` occlusion. Front skirt walls. Rover glyphs (wheels, body, mast) at their elevation and heading. Trails, routes, objective flags, target beacons and sensor ellipses are projected. Pan, zoom, follow and click-select work. "Terrain 3D" / "Map" toggle.
- Line-of-sight sensing over the heightmap (Bresenham, 1.5-unit mast), on by default, with a UI toggle.
- Comms range model. Connected components with relay; sharing and reservations only within a group; merge on reconnection; links drawn in both views; range slider; 40-tick comms blackout event.
- Collision avoidance. A rover whose next cell is occupied yields (new `yielding` state), then re-plans around teammates after 3 ticks.
- Team "mission complete" event (no reachable frontier, energy exhausted, or all offline).
- Coverage-vs-time sparkline (this run, plus experiment means once an experiment has run).
- Experiment model select (v0.2 / v0.1). CLI `--model v0.1` and `--sweep` (comms-range sweep, also in the experiment modal).
- UI: consistent control typography, a stronger focus ring, layouts for 1280×800 and 390 px.
- Tests: 15 → 26 (LOS, comms range/relay/reconnect/blackout, collisions, stuck-rover regression, mission complete, v0.1 toggle and sweep, UI smoke).

## 0.1.0

- Seeded terrain generation: fBm and ridge noise, crater bowl and rim profiles, plain/sand/rock/blocked classes, flood-filled reachable set, a guaranteed start pad, and 6–10 named geological targets on reachable cells.
- Per-rover knowledge maps. Observation within a sensor radius of 6 is the only path from truth to knowledge.
- A* (8-connected, octile, terrain costs, no corner cutting, deterministic ties, expansion cap, unreachable detection) with replanning when a route becomes blocked.
- Frontier detection, BFS regions split into spatial chunks, an information-gain/cost/overlap/energy utility, and goal commitment.
- Independent and Cooperative modes. Cooperative mode has a shared map, shared discoveries, reservations, greedy assignment, and a comms on/off toggle.
- Energy model with depletion to `waiting`. Operator-injected and scheduled rover failures.
- Canvas mission-control UI: hillshaded terrain, fog of war, view modes, trails, sensors, routes, pan/zoom/follow, rover cards and an event timeline.
- Chunked in-browser experiment (10 seeds × 2 modes) with tables, a chart and a summary. CLI `tools/experiment.js`.
- Exports: mission JSON, map PNG, experiment CSV and JSON.
- 15 `node:test` tests.
