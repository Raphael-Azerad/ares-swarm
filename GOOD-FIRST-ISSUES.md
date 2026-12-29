# Good first issues

## 1. Line-of-sight sensing
- **Problem:** `observe` reveals every cell in a disc, even behind crater walls.
- **Why:** Real sensors are occluded. Line of sight would make crater rims matter tactically.
- **Files:** `app/engine.js` (`observe`), `tests/engine.test.js`.
- **Expected:** A cell is revealed only if the Bresenham line from the rover reaches it without crossing a blocked cell. Add an option `cfg.lineOfSight` (default false so the current numbers stay valid).
- **Acceptance:** With the option on, a cell directly behind a blocked wall stays unknown.
- **Tests:** Build a sim, place a wall next to a rover by editing `world.cls` before the first `observe`, and assert the cell behind it is still unknown.

## 2. Show per-rover discoveries on hover
- **Problem:** The rover cards show only a discovery count.
- **Why:** Mission operators want to know *what* was found and by whom.
- **Files:** `app/ui.js` (`updateUI`), `app/styles.css`.
- **Expected:** The card lists the target names from `sim.world.targets` for each id in `rover.discoveries`.
- **Acceptance:** The names appear and update live and are readable by screen readers (use text, not only a title attribute).
- **Tests:** UI only. Check manually. Engine tests are unaffected.

## 3. Confidence interval in the experiment summary
- **Problem:** `describe()` reports the standard error but not a confidence interval.
- **Why:** An interval like "15.4 ± 4.3 pp (95% t-interval)" is easier to read.
- **Files:** `app/engine.js` (`aggregate`, `describe`), `tests/engine.test.js`.
- **Expected:** Use the t critical value for n−1 degrees of freedom (a small lookup table for n ≤ 30 is fine).
- **Acceptance:** The CLI and the UI both print the interval.
- **Tests:** For differences [10, 20, 15] (n = 3, t = 4.303), the half-width is 4.303·5/√3 ≈ 12.42.
