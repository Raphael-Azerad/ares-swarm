# Architecture

```
            +---------------- app/engine.js (headless, UMD) -----------------+
 seed ----> | generateWorld  ->  world (ground truth: elev, slope, cls,      |
            |                    reachable, targets, start)                   |
            |                                                               |
            | createSim -> sim { world, rovers[], shared, reservations,      |
            |                    visits, events, metrics }                   |
            | step(sim): failures -> per-rover status -> assignGoals         |
            |            -> movement (checked against truth) -> observeAll   |
            |            -> mergeShared (cooperative) -> recordMetrics       |
            +-------------------------------^-------------------------------+
                                            | reads state only
            app/render.js (canvas)   app/ui.js (DOM, camera, experiment chunks, exports)
            tests/*.test.js and tools/experiment.js use the same engine through require()
```

## Modules inside `engine.js`

The modules are sections of one file. That keeps `file://` loading simple with classic scripts.

| Section | Functions | Notes |
|---|---|---|
| PRNG/noise | `mulberry32`, `valueNoise`, `fbm` | Fully deterministic. The simulation never calls `Math.random` |
| Terrain (ground truth) | `generateWorld`, `floodFill` | fBm and ridge noise, plus crater profiles: a bowl `depth·(d²−1)` for d<1 and a Gaussian rim `rim·exp(−((d−1)/0.22)²)`. The class comes from slope and noise: plain (cost 1), sand (2.2), rock (1.6), blocked. Crater cores (d<0.42) are partly blocked. A 7×7 start pad is forced to plain. The reachable set is an 8-connected flood fill that does not cut corners |
| Knowledge | `createKnowledge` | `Int8Array`: −1 unknown, 0–3 class |
| Observation | `observe`, `lineOfSight`, `canSee` | The **only** place where truth is copied into knowledge. It reads a disc of radius `sensor` (6). With `cfg.los` (default on) each cell in the disc also needs a clear Bresenham sight line over the heightmap from the rover's ground + `mastHeight` (1.5) to the target cell's ground. Targets need the same line of sight |
| Navigation | `astar`, `costField` | 8-connected, octile heuristic, terrain costs, no corner cutting, deterministic ties (f, then h, then index), expansion cap (default 30 000), reports unreachable goals |
| Frontiers / strategy | `findFrontiers`, `clusterFrontiers`, `infoGain`, `scoreCandidates`, `assignGoals` | See below |
| Comms | `commsGroups`, `mergeShared`, `commsBlackout` | `commsGroups` builds a graph whose edges join live rovers within `cfg.commsRange` (default 28 cells; `Infinity` = v0.1) and labels its connected components with BFS (`r.group`, `sim.links`). `mergeShared` unions knowledge and discoveries **within each group only**; `sim.shared` is the union of what all linked groups have pooled (used by the Team view). Reservations are only visible inside a group. A blackout (`sim.blackoutUntil`) takes every link down |
| Mission / failure | `failRover`, `step`, `occupied`, `replanAround`, `checkMissionComplete` | Collision avoidance (`cfg.avoidCollisions`): a rover whose next cell holds another rover `yield`s; after 3 ticks it re-plans on a temporary copy of its map with teammates' cells blocked. `checkMissionComplete` logs one team event when every live rover is `mission-complete` or out of energy |
| Metrics / experiment | `coverage`, `summary`, `experimentPlan`, `runJob`, `aggregate`, `describe`, `toCSV` | |

## Key design decisions

- **Unknown cells are traversable with a penalty** (`UNKNOWN_COST = 1.5`) when planning. This is optimistic planning. Rovers re-check their route every tick and replan when a cell on it becomes a known obstacle (`routeBlocked`). Movement is also enforced against ground truth: if the next cell is really blocked, the move is refused, the obstacle is written into knowledge, and the rover replans. Because the sensor radius is 6, that fallback almost never fires.
- **The planner never sees the truth.** `astar(know, …)`, `costField(know, …)` and `scoreCandidates(know, rover, reservations, cfg)` take only a knowledge grid. A test plans a straight line through an unknown cell that is blocked in the ground truth, and the path goes through it. That shows the planner never read the truth.
- **Frontier clustering.** Frontier cells are known, non-blocked cells with a 4-neighbour that is unknown. They are grouped by 8-connected BFS into regions. Each region is then split greedily into spatial chunks (Chebyshev radius 5). Without this split, the ring-shaped frontier around the start became a single candidate, and in testing all three rovers chased the same point. Each chunk's goal is the member cell closest to the chunk's centroid.
- **Utility** (`WEIGHTS` in engine.js): `U = 1.0·gain − 1.2·pathCost − 60·overlap − 1e6·[energy infeasible]`. Here `gain` is the number of unknown cells within the sensor radius of the goal, counted in the rover's knowledge. `pathCost` comes from one Dijkstra cost field per decision, which is exact over known and unknown-penalty cells. `overlap = Σ max(0, (R − d)/R)` over other rovers' reservations, with R = 2.5 × sensor. A goal is infeasible when `pathCost · moveEnergy · 1.15 > energy`. Candidates with gain < 3 or size < 2 are skipped.
- **Commitment (anti-oscillation).** A rover keeps its goal until it arrives, the goal's information gain drops below 3 (other rovers may have seen the area), or the route cannot be repaired. It never switches just because another goal briefly scores higher.
- **Greedy assignment.** All rovers that need a goal in the same tick are handled in a loop. The loop picks the (rover, best candidate) pair with the highest utility, assigns it, adds the reservation, and re-scores the rest. In Independent mode the reservation list is always empty, so each rover is a competent solo explorer with the same utility function.
- **Energy.** Moving costs `terrainCost × stepLength × 0.32`. Every tick costs 0.04 for scanning, and investigating a target costs 4× that. Energy is clamped at ≥ 0. A depleted rover goes to `waiting`. Solar recharge is supported (`cfg.solar`) but off by default.
- **Failure.** The rover goes `offline`, its route, goal and reservation are cleared, and its comms go down. Its knowledge array and anything already merged into `shared` stay. The other rovers reassign on their next decision.
- **Determinism.** Iteration orders are fixed, the heap breaks ties by cell index, and candidates are sorted by utility, then y, then x.

## v0.1 vs v0.2 model

`MODEL_V1 = { los: false, commsRange: Infinity, avoidCollisions: false }`. `experimentConfig(opts, mode)` applies it when `opts.model === 'v0.1'`; with it, the v0.1.0 experiment numbers are reproduced exactly (checked: 78.1% vs 93.5%).

## States

`initializing → planning → traveling ⇄ replanning`, plus `yielding` (v0.2: waiting for a teammate to clear the next cell), `investigating` (3 ticks after a new target is discovered), `scanning` (no route this tick), `waiting` (no energy), `offline` (failed), and `mission-complete` (no feasible frontier; it re-checks every 25 ticks).

## Renderer

`render.js` precomputes a hillshaded texture at 8 px per cell. It samples elevation bilinearly, lights it from the north-west with a Lambert term, and applies a five-stop Martian colour ramp with class tints. Blocked ground is hatched. Fog is a W×H canvas, scaled up with smoothing so its edges look soft. Rover screen positions are interpolated between ticks. Reduced-motion turns off the pulse and spin animations.

### Isometric view (v0.2)

`IsoGeom` projects cell-space points `(u, v, z)` to iso pixels with `X = (u − v)·TW/2 + H·TW/2`, `Y = (u + v)·TH/2 + (hi − z)·ZS + PAD` (TW = 16, TH = 8, ZS = 2 px per elevation unit). Corner heights are the mean of the up-to-four cells around each grid corner, so each cell is a quad that joins its neighbours without gaps. The static layer (lit quads in painter's order, back to front by `x + y`, plus two front skirt walls) is drawn once into an offscreen canvas. The fog layer is a second offscreen canvas, redrawn only when the displayed knowledge count, view, selection or truth toggle changes: in painter's order, unknown cells paint fog and known cells erase (`destination-out`), so a known hill in front correctly hides fog behind it. Runs of same-state cells are batched into one path. Trails, routes, beacons, sensor ellipses (a ground circle of radius r becomes an ellipse with radii r·√2·TW/2 and r·√2·TH/2), comms links and rover glyphs (shadow, six wheels, extruded body, mast and camera, rotated by heading) are drawn each frame at their projected elevation; rovers are sorted by `x + y`. Picking uses each rover's projected position, so selection works in both views.
