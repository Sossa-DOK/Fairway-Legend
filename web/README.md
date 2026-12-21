# Fairway Legend Daily (web build)

A browser version of the daily mode: two generated holes a day, one ranked attempt,
a behind-the-golfer 16-bit view, a three-click swing, a share card, streaks and a weekly card.
It is one HTML page with no dependencies.

## Files

| Path | What it is |
| --- | --- |
| `src/core.js` | Hole generator, ball physics, bot golfer and replay. Runs in the browser and in Node. |
| `src/golfer.js` | Golfer looks: six presets, hue-shifted colour ramps, the layered portrait sprite, KEY-colour recolouring and the saved choice (`fld.golfer.v1`). Visual only. |
| `src/ui.js` | Rendering (mode-7 style ground, sprites, golfer), swing meter, menus and screens, optional online play. |
| `src/audio.js` | Sound effects, chiptune music and course ambience, all made in code with Web Audio (no sound files). Short sounds are baked once into 22 kHz buffers; demo clips in `media/audio/` (`node tools/record-audio.js`). |
| `src/shell.html` | Page markup and CSS. `/*CORE*/` and `/*UI*/` are filled in by the build. |
| `src/account.js` | Sign-in and account screens (Settings → Account). Only shown when a server is set. |
| `src/portal.js` | Optional CrazyGames SDK hooks (gameplay start/stop, happytime). Does nothing unless the portal flag is set. |
| `src/build.py` | Builds `index.html` from the files above. `--portal crazygames` writes `crazygames/index.html` instead, with the SDK script tag. `--server https://api.your-site` makes that server the default for a build on your own site. |
| `tools/make-digits.py` | Rebuilds the embedded "FL Digits" font (clear 0-9 in front of Pixelify Sans) inside `src/shell.html`. |
| `src/courses/*.json` | Hand-built courses (Tidewater Links, 18 holes). One JSON file per course. |
| `src/courses.js` | Loads the course files (the build inlines them; Node reads the folder). |
| `src/editor.html` | The hole editor page. The build writes `editor.html` next to `index.html`. |
| `tools/course-check.js` | Checks a course: lengths, warnings, bot averages, and a fingerprint. `--png file.png` draws every hole. |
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

## Screens and controls

Title → menu. On a first visit, Press start goes straight to a warm-up hole (yesterday's first hole,
practice only) with tips on screen, then offers the ranked round. The menu has the ranked round, Practice (yesterday,
today after your ranked round, and an archive of the last year), The Back 18, Stats, How to play and
Settings. Menu or Esc pauses a hole. Leaving the tab pauses too.

Settings: mute, effects / music / ambience volume, hole flyover, power hint, vibration, the online
server address, and a reset. They are stored in `fld.v1` under `settings`.

Accessibility settings: **Timing assist** (slower meter, wider snap window; practice rounds only, never
ranked or the Back 18, and the HUD says "Practice · Assist"), **Reduce motion** (defaults to the system
setting), **Score shapes** (circle birdie, square bogey and so on, as well as colour), **Plain text** (a
system font instead of the pixel font, clearer at small sizes) and **Battery saver**. Keyboard-only play
works: Tab reaches every button, Enter or Space presses it, and Space, arrows and Esc play the hole.

## Performance

Menus and the flyover behind them draw at 30 fps. Play draws at the screen's rate, unless Battery saver
is on or the view takes over 14 ms to draw on this device; then it drops to 30 fps and a shorter tree
distance by itself. Ball flight plays back by time, so the frame rate never changes a shot. The page is one
~150 KB file with the Pixelify Sans font (SIL Open Font License 1.1) embedded, so it makes no outside
requests and works in a sandboxed, cross-origin iframe without storage (results then last for the visit).

Phones: upright, the controls sit at the bottom near your thumbs; sideways, the view is on the left and
the controls on the right. Wide desktop windows use the same side-by-side layout, so menus are never pushed below the fold.

## Motion

Long shots use a shot camera: the tee camera tilts up after the ball, then a quick dithered cut to a camera
behind the landing spot follows the bounce and roll. After each shot, the flyover and club changes, the camera
glides to the new address view (a fade if it's a long way). Banners, menus, toasts and the meter ease in and out.
All of it is drawn from the recorded flight frames and never feeds into a shot. Reduce motion turns off the
glides, fades and pans (the landing camera becomes a plain cut) and the CSS animations.

The golfer holds his address while the three-click meter runs. Once the shot is set he swings in one motion
(takeaway, top, downswing, impact, follow-through, finish) and the ball leaves at impact. How far he takes it back
follows the power, with a little overswing past 100%; putts are a short pendulum stroke. The pose comes from
keyframes in `ui.js` (`SWING_K`, `PUTT_K`) with smooth curves between them, and the figure is drawn to a small
canvas and outlined. The shot itself is worked out (and saved, in a ranked round) the moment you click; the swing
only decides when it is shown.

## Online play (optional)

Off by default. Set a server address in Settings, or open the page with `?server=https://your-server`.
The game then registers a player, books the ranked round at the first tee (`POST /v1/daily/:day/start`,
with the player's UTC offset in an `X-FL-TZ` header), sends progress after each shot, submits the
replay at the end, and shows the rank and the day's leaderboard. Stats shows the weekly board, and the
Back 18 posts a `B18-` challenge code. If the server is missing, unreachable or on a different physics
version, the game plays offline exactly as before. See `server/API.md`.

**Accounts.** With a server, the game starts as a guest. Settings → Account signs in or makes an
account with an emailed 6-digit code or link, a password, or a passkey. A new email turns this device's
guest into the account, rounds included. The account screen has the name, the time zone the daily holes
follow (it changes once a week), Pro, password and passkeys, signed-in devices, data download and
deletion. The game also sends the device's time zone name in `X-FL-Zone`. Opening a sign-in link
(`?login=…`) signs the page in and removes the token from the address bar. A build made with `--server`
connects to that server by default. A player who already saved an empty server address keeps it, so
they can still choose to play offline.

## Swing penalties and the striking point (physics web-5)

The snap (third click) is a timing error `e` from -100 (early: hook left) to 100 (late: slice right); a miss of
10% of the meter is the worst. A miss curves the ball and takes up to 12% off its speed. Past 100% power,
`strikeError` in `core.js` pulls the ball left (2.5 per % over) and multiplies any timing miss (up to 2.2x at
110%), and in the game the perfect window shrinks to nothing and the marker comes back faster.

The ball beside the Swing button sets the striking point: `sx` -3..3 (draw..fade) and `sy` -3..3
(backspin..topspin). Draws start right and curve left, fades the opposite. Topspin flies lower and rolls on;
backspin flies higher, checks up and can spin back on a green. Both are stored on the shot (left out when 0)
and replayed. The bot field that picks each day's hole still swings the web-4 way, so hole layouts and the
score spread did not change with web-5.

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
- `web-4`: the driver is calibrated off the tee (it was carrying 280 yd, not 235); wind moves long
  clubs more than wedges; par 4s start at 335 yd; when no re-roll passes, the closest hole is kept
  instead of the last one. Hole layouts and the bot field changed.

## Daily holes

- Day 1 is 15 Dec 2026, by the player's local date.
- Each day has two holes, seeded `fl-daily-N` and `fl-daily-Nb`. Pars follow the weekly curve
  (`DAY_PARS` in `core.js`).
- A bot plays every hole 160 times. If its average is outside par −0.3 to par +1.4, the hole is
  re-rolled with a `-1`, `-2` … suffix. The same bot rounds make up the score spread
  until real players exist.

## Courses and the hole editor

- **Courses** (home menu) plays a hand-built course: all 18, the front or back nine, or one hole.
  Progress is saved after every hole (`courseRun` in `fld.v1`), best scores in `courseBest`.
  Links: `index.html?course=tidewater` starts the 18, `&hole=7` starts one hole.
- Course holes are named `c:<course>:<index>` and go through the same `getHole`, physics and replay as the daily
  holes. Nothing about the daily holes or the physics changed (still web-5, same determinism fingerprint).
- A hole is plain JSON: size, tee, pin, wind, green slope, a **route** (centre line from tee to green with a fairway
  and rough width at each point), one or more green ovals, and **shapes** painted in order (bunkers, water, trees,
  rough, fairway, out of bounds) as ovals, polygons or lines. The full format is described above `buildHole` in `core.js`.
- **The hole editor** (`editor.html`, also linked from Courses) draws holes with the mouse, shows yardages, warns about
  problems, tests a hole against 160 bots, and plays it straight away. Holes are kept in the browser
  (`fl.myholes.v1`) and show up in the game as the course "My holes".
- To add holes for everyone: Export in the editor, paste into a course file in `src/courses/` (or a new file with
  `id`, `name`, `about`, `holes`), run `node web/tools/course-check.js <id>`, then build.
- Rules for a hole: the route's points must go up the screen (the bot, aim helper and flyover read the centre line by
  height); the pin must be on the green. Bot averages within par −0.3 to par +1.4 match the daily holes.

## Not built yet

- Friends leagues.
- Accounts and payments (the Back 18 is marked Pro but is free for now).
- Streaks and results live in the browser's localStorage (`fld.v1`).

## CrazyGames build

```sh
python3 web/src/build.py --portal crazygames   # writes web/crazygames/index.html
```

That build loads the CrazyGames SDK v3 and calls `gameplayStart` while a hole is being played and
`gameplayStop` on menus, pauses and hidden tabs, plus `happytime` on a birdie or better. Any other build,
or the same page with the SDK missing or in its `disabled` environment, plays as normal. To try the
hooks elsewhere, open the page with `?portal=crazygames` (add `&useLocalSdk=true` off localhost).

## Sound

Nothing is downloaded: `src/audio.js` builds every sound in code. Short sounds are "baked" into 22 kHz sample buffers the first time they play (a 16-bit console feel), and the common ones are baked in the background once audio starts.

- **Strikes** change with the club family (woods crack, irons click, wedges are softer), with strike quality (`FL.strikeError`, so overswing and mistimed snaps sound worse: duller, off-key, with a sting), with the striking point (fat or thin) and with the lie (tee, fairway divot, rough, sand).
- **Ball**: putter tock scaled by power, ball roll that follows the ball's speed and surface, landings per surface, bunker, trees, water and the cup rattle.
- **Gallery**: polite claps for par, a cheer for birdie, a roar with whistles for eagle or better, "ooh" on a near-miss putt, "aww" for water, OB and double bogey. The course sounds dip while they react.
- **Music**: pulse lead with vibrato and echo, FM slap bass and electric piano, drums; an arpeggio joins every second loop.
- **Ambience**: gusting wind (whistles above 9 mph), three kinds of bird, a far-off gallery murmur and the odd distant applause.
- Effects and Music sliders are in Pause as well as Settings. Sound never touches the physics.
- The strike plays at the swing's impact frame (`anim.cue`, set in `takeShot`), with a swish just before it on full swings.
