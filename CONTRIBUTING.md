# Contributing

- There are no dependencies. Keep it that way: browser code uses classic `<script>` tags so `app/index.html` works over `file://`.
- Simulation logic goes in `app/engine.js`. It must stay headless (no DOM) and deterministic, so never use `Math.random` inside the simulation. Use `mulberry32`.
- `render.js` and `ui.js` may read simulation state but must not change it. The exceptions are the user actions `failRover` and the comms toggle.
- Planning code (`astar`, `costField`, `scoreCandidates`) must take knowledge grids only, never `sim.world`.
- Run `npm test` before you submit. Add a test for every behaviour change.
- If you change the strategy or the weights, rerun `node tools/experiment.js` and update the numbers in README.md. Report what you measured, not what you hoped for.
