# Fairway Legend Daily (web build)

A browser version of the daily mode: two generated holes a day, one ranked attempt,
a behind-the-golfer 16-bit view, a three-click swing, a share card, streaks and a weekly card.
It is one HTML page with no dependencies.

## Files

| Path | What it is |
| --- | --- |
| `src/core.js` | Hole generator, ball physics, bot golfer and replay. Runs in the browser and in Node. |
| `src/ui.js` | Rendering (mode-7 style ground, sprites, golfer), swing meter, screens. |
| `src/shell.html` | Page markup and CSS. `/*CORE*/` and `/*UI*/` are filled in by the build. |
| `src/build.py` | Builds `index.html` from the three files above. |
| `index.html` | The built game. Open it in a browser. |
| `tools/verify-replay.js` | Re-simulates a round from its replay data, as a server would. |
| `tools/check-determinism.js` | Prints a fingerprint of holes, bot fields and shots. Compare it across machines. |

## Build and run

```sh
python3 web/src/build.py          # writes web/index.html
open web/index.html               # or any browser
node web/tools/verify-replay.js replay.json
node web/tools/check-determinism.js
```

## Determinism rules (keep replay verification working)

`core.js` only uses `+ - * /`, `Math.sqrt`, `floor`, `round`, `abs`, `min` and `max` on numbers.
No `Math.sin`, `cos`, `atan2`, `pow`, `exp`, `hypot` or `random`: their results can differ between
browsers and engines. Trig comes from a table built with plain arithmetic, and randomness comes from
a seeded integer generator. Physics runs at a fixed 60 steps a second.

Bump `PHYS_VERSION` whenever a change alters any hole layout or shot result. Replays carry the
version, and `verify-replay.js` refuses a mismatch.

- `web-1`: first version.
- `web-2`: putter power stored in tenths of a percent (0–1100).
- `web-3`: two holes a day; hole layouts changed.

## Daily holes

- Day 1 is 15 Dec 2026, by the player's local date.
- Each day has two holes, seeded `fl-daily-N` and `fl-daily-Nb`. Pars follow the weekly curve
  (`DAY_PARS` in `core.js`).
- A bot plays every hole 160 times. If its average is outside par −0.3 to par +1.4, the hole is
  re-rolled with a `-1`, `-2` … suffix. The same bot rounds make up the score spread
  until real players exist.

## Not built yet

- Server: tickets, the replay check, the shared daily and weekly leaderboards, friends leagues.
- Accounts and payments (the Back 18 is marked Pro but is free for now).
- Streaks and results live in the browser's localStorage (`fld.v1`).
