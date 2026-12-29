# Learning with ARES SWARM

This guide walks through the real code in `app/engine.js` and the maths behind it. Read it with the file open.

## 1. The big idea in one paragraph

A rover does not know the map. It has a *knowledge map* where every cell is unknown, free (with a cost), or an obstacle. Each tick it **observes** cells near it. When it needs a goal, it picks a spot at the edge of what it knows (a **frontier**) where it expects to learn the most for the least travel. It plans a route there with **A***, drives, and repeats. In cooperative mode the rovers pool their maps and avoid each other's goals. The experiment then measures whether pooling actually helps.

## 2. Walk through the files

1. `generateWorld(seed)`: builds the hidden ground truth. Elevation comes from fractal noise (`fbm`) plus crater profiles. From the slope and noise it assigns `cls[i]` to plain, sand, rock or blocked. `floodFill` marks which cells can be reached from the start. Coverage is measured against those cells only, because cells nobody can reach should not count against the rovers.
2. `createSim(seed, cfg)`: places the three rovers beside the start, gives each an empty knowledge map, and runs a first observation.
3. `step(sim)`: one tick. It (a) applies scheduled failures, (b) decides which rovers need a goal, (c) runs `assignGoals`, (d) moves each rover one cell along its route, enforced by ground truth, (e) runs `observeAll`, which in cooperative mode includes `mergeShared`, and (f) runs `recordMetrics`.
4. `astar(know, sx, sy, gx, gy)`: the route planner. It receives **only** a knowledge grid.
5. `clusterFrontiers(know)`, `infoGain`, `scoreCandidates`: goal selection.
6. `runJob` / `aggregate` / `describe`: the experiment.

## 3. Grids as graphs

Each cell is a node. A node has up to 8 neighbours. Orthogonal steps have length 1 and diagonal steps have length √2. The cost of entering a cell is `length × terrainCost`, with plain = 1, rock = 1.6, sand = 2.2 and unknown = 1.5 (an optimistic guess). Blocked cells are not nodes at all.

**No corner cutting:** a diagonal move from (x,y) to (x+1,y+1) is allowed only if (x+1,y) and (x,y+1) are both passable. Otherwise the rover would squeeze between two rocks that touch at a corner.

## 4. A* and admissible heuristics

A* expands nodes in order of `f = g + h`. Here `g` is the cost so far and `h` estimates the remaining cost. If `h` never overestimates (it is **admissible**), the first time the goal is taken off the queue its cost is optimal.

We use the **octile distance**: `h = max(dx,dy) + (√2 − 1)·min(dx,dy)`. That is the exact path length on an empty 8-connected grid where every step costs 1. Every real cell costs at least 1, so actual paths can only cost more, and `h` is admissible.

**Worked example** (from the code, a 4×3 grid with a wall at (1,1) and (2,1)):

```
y=0  . . . .
y=1  S # # G
y=2  . . . .
```
The straight line is blocked. Diagonals from S to (1,0) would cut the wall's corner, so they are forbidden. The optimal path is S→(0,0)→(1,0)→(2,0)→(3,0)→G: 5 plain steps, cost 5. At the start, `h(S) = 3`, which is less than 5, so the heuristic is admissible. `astar` returns cost 5.

Ties are broken by lower `f`, then lower `h`, then lower cell index, so runs are reproducible.

## 5. Frontier exploration

A **frontier cell** is a known, non-blocked cell with an unknown 4-neighbour. Driving to one is guaranteed to reveal something new. Neighbouring frontier cells are grouped into regions by BFS. Each region is split into spatial chunks of radius 5, and each chunk's goal is the member cell nearest its centroid.

**Estimated information gain** = the number of *unknown* cells in the rover's own knowledge within the sensor radius r = 6 of the goal. A disc of radius 6 holds 113 cells. A goal on a straight frontier edge typically scores about 40–60.

## 6. The utility function

```
U = 1.0·gain − 1.2·pathCost − 60·overlap − 1e6·[pathCost·0.32·1.15 > energy]
```
**Worked example:** goal A has gain 50 and cost 20, so U = 50 − 24 = 26. Goal B has gain 60 and cost 40, so U = 60 − 48 = 12. The rover picks A. Now suppose another rover has reserved a goal 5 cells from A. With R = 15, overlap = (15−5)/15 ≈ 0.67, and U(A) = 26 − 40 = −14. B wins, and the rovers spread out.

The energy term makes unaffordable goals effectively impossible. The 15% margin keeps a reserve.

## 7. Greedy assignment

When several rovers need goals in the same tick, the loop runs: score every rover's best candidate → assign the single best (rover, goal) pair → add its reservation → re-score the others. This is not globally optimal (the Hungarian algorithm would be), but it is simple, deterministic, and fast enough to run every tick.

## 8. Comparing two strategies honestly

Both modes run on the **same seeds, starts, energy, sensors, duration and failure schedule** (a test checks this). For each metric we report the mean and the sample standard deviation `s = sqrt(Σ(x−x̄)²/(n−1))`.

Because the same seed is used for both modes, we also look at **paired differences** `dᵢ = coopᵢ − indᵢ`. The standard error of their mean is `s_d/√n`.

**Worked example** with three made-up seeds (illustration only): coverage differences of 10, 20 and 15 points. The mean is 15 and `s_d` = 5, so SE = 5/√3 ≈ 2.9. A mean more than about twice its SE suggests the difference is not just noise *for this model and these seeds*. It does not prove anything about real rovers, and n = 10 is small. `describe()` writes its summary following exactly this rule.

## 8b. New in v0.2: line of sight, comms graphs, isometric projection

**Line-of-sight raycast.** `lineOfSight(world, x0, y0, x1, y1, mast)` walks Bresenham's line from the rover cell to the target cell. The eye height is `elev(rover) + mast` (mast = 1.5). For each intermediate cell at fraction `t = step / totalSteps` along the line, the straight sight line has height `eye + (elev(target) − eye)·t`. If the terrain there is higher, the target is hidden. Worked example: the rover stands on ground at 0, so the eye is at 1.5. The target is 4 cells east, also at 0. The cell 2 steps along is a ridge at height 2. At t = 2/4 the sight line is at 1.5 + (0 − 1.5)·0.5 = 0.75. Since 2 > 0.75, the target is not observed. On flat ground no cell is ever above the line, so LOS gives exactly the v0.1 disc (a test checks this).

**Comms as connected components.** Build a graph: one node per live rover, one edge for each pair within `commsRange`. Knowledge is pooled inside each connected component (found with BFS), so A–B–C share even when A and C are out of direct range: B relays. A rover outside every link keeps its own map. When it comes back into range, the next merge takes the union, so nothing is lost. Example with range 10: A at x = 10, B at 18, C at 26 (same row). A–B = 8 and B–C = 8 are edges; A–C = 16 is not. There is one component {A, B, C}, and A's map reaches C through B.

**Isometric projection.** A cell-space point `(u, v)` at elevation `z` maps to `X = (u − v)·TW/2 + H·TW/2`, `Y = (u + v)·TH/2 + (hi − z)·ZS + PAD`, with TW = 16, TH = 8, ZS = 2, PAD = 24. Moving +1 in u goes right-down and +1 in v goes left-down; higher ground moves up the screen. Worked example: H = 96, hi = 30, cell (10, 4) whose centre is (u, v) = (10.5, 4.5), at z = 12. X = 6·8 + 96·8 = 816. Y = 15·4 + 18·2 + 24 = 120. Cells are drawn in order of increasing `x + y` (painter's algorithm), so nearer cells, which are lower on screen, cover farther ones. A ground circle of radius r cells becomes an axis-aligned ellipse with radii r·√2·TW/2 and r·√2·TH/2. To invert a click, the view ignores elevation and solves on the mid-elevation plane: `u = (X' + Y')/2`, `v = (Y' − X')/2`, where `X' = (X − H·TW/2)/(TW/2)` and `Y' = (Y − offset)/(TH/2)`.

## 9. Exercises

1. **Change the heuristic.** Replace octile with Manhattan distance (`dx+dy`) in `astar`. Run `npm test`. Which test breaks, and why?
   *Hint:* is `dx+dy` still a lower bound when diagonal moves are allowed?
2. **Line of sight (now built in as `lineOfSight`; try the simpler variant).** Make `observe` skip cells hidden behind blocked cells. Use Bresenham's line from the rover to each cell.
   *Hint:* walk the line and stop at the first `BLOCKED` cell in the ground truth (observation is allowed to read truth).
3. **Tune the overlap weight.** Set `WEIGHTS.overlap` to 0 and rerun `node tools/experiment.js`. What happens to repeated visits in cooperative mode?
   *Hint:* compare the repeatedVisits rows before and after.
4. **Solar power.** Set `solar: 0.05` in `DEFAULT_CONFIG`. Is energy still never above max? Write a test for it.
   *Hint:* look at the `Math.min` in `step`.
5. **Hungarian assignment.** Replace the greedy loop in `assignGoals` with optimal assignment over the top-k candidates of each rover.
   *Hint:* with 3 rovers and k = 5, brute force over permutations is fine.

## 10. Solutions

1. `dx+dy` overestimates diagonal paths (it gives 2 for one diagonal step that costs √2), so it is not admissible. A* may then return suboptimal paths. The "optimal cost" test may or may not fail on a tiny grid, but the guarantee is gone. Octile is the tight admissible bound.
2. In `observe`, for each cell in the disc, step along the line from (r.x, r.y). If an intermediate cell is `BLOCKED` in `w.cls`, `continue` without revealing the cell. Coverage will drop a little, and crater walls will cast "shadows".
3. Without the overlap penalty, rovers that share a map still differ in position, so they often pick different goals anyway. But when they are close together they converge on the same frontier, and repeated visits and redundant observations rise. Measure it rather than assume.
4. `r.energy = Math.min(r.maxEnergy, r.energy + cfg.solar)` already caps it. Test: run 500 ticks with `solar: 1` and assert `r.energy <= r.maxEnergy` every tick.
5. For each rover, collect its top 5 candidates from `scoreCandidates`. Enumerate every injective assignment (rover → candidate, with candidates at least 2.5·r apart) and pick the one with the highest total utility. Then call `planRoute` for each assigned rover.

## 11. Interview questions

1. **Why is A* with an admissible heuristic optimal?** When the goal is popped, every node still in the queue has f ≥ the goal's g. Since h underestimates, no unexplored path can be cheaper.
2. **Admissible vs consistent?** Consistent means `h(n) ≤ c(n,n') + h(n')` for every edge. Consistent implies admissible, and it means a node never needs to be reopened. Octile with step costs ≥ 1 is consistent.
3. **Why forbid corner cutting?** The rover has physical width. Passing diagonally between two touching obstacles would mean driving through them.
4. **What is a frontier?** The boundary between known free space and unknown space. Visiting one always reveals new cells, so exploration is finished when no reachable frontier is left.
5. **Why cluster frontiers?** Thousands of frontier cells are too many to score, and neighbouring cells reveal almost the same area. Clusters give a few meaningful candidates.
6. **Why is unknown space traversable in planning?** Optimism lets the rover plan into unexplored areas. It replans as soon as an obstacle is seen, so the route stays safe. Treating unknown space as blocked would make every frontier unreachable except along known paths.
7. **How do you prevent oscillation?** Commit to a goal until it is reached, exhausted, or blocked. Do not switch on small changes in utility.
8. **Is greedy assignment optimal?** No. It can lock in a pair that blocks a better combination. The Hungarian algorithm is optimal for linear costs, and greedy is a cheap approximation.
9. **How do you show the planner does not cheat?** Pass it only the knowledge object, then plan through a cell that is blocked in the truth but unknown in knowledge. The path uses that cell.
10. **Why paired comparisons?** Each seed's terrain is hard or easy for both modes. Pairing removes that shared variation, so the difference is measured more precisely than by comparing two independent means.
