# Fairway Legend implementation plan

> **Schedule change, 21 Dec 2026:** Dan moved the launch and first player test to **11 February 2027**. Everything before it (hole bank, server, web wired to the server, a short closed beta) fits in the weeks up to that date; the steps below are re-dated to match. CrazyGames was dropped on 16 Dec 2026 in favour of self-hosting.

As of 16 Dec 2026. The live, editable copy is the [Claude doc](https://claude.ai/artifact/5yG76e7FLW7YNVWmHWYqeQ); this file is a snapshot.

## Summary

Launch Fairway Legend Daily on the web first (target: **11 February 2027**, on Dan's own site), then bring the full game with a Daily mode to Steam (target: late 2027). The browser game already plays end to end, so the work left is a server, accounts, payments and the Steam port, in that order.

**Where it stands today (16 Dec 2026).**

- A plain JavaScript web build is in the repo under `web/`: two generated holes a day, one ranked attempt, the PGA Tour '96-style behind-the-golfer view and three-click swing, share card, local streaks, a weekly card and the Back 18 with challenge codes.
- Physics are deterministic (`PHYS_VERSION` `web-5`): only `+ - * /` and `sqrt` on doubles, trig from a table, a seeded integer RNG. `web/tools/verify-replay.js` re-scores a round from its inputs, which is what the server will run.
- Everything shared is still faked or local: the score spread comes from 160 bot rounds, streaks sit in localStorage, Back 18 is marked Pro but free.
- The Godot prototype (fortnightly challenges, multiplayer design) is not in the repo.

**Order of work.** Lock determinism with tests, add the server, run a closed beta, launch on CrazyGames, then add accounts and Pro, then Steam, then live multiplayer. Each step below is one or two hobby weekends and ends with a check you can run.

## Key decisions

**Godot vs web: keep both, with one rules engine.** `web/src/core.js` becomes the single source of truth for holes, physics and scoring. The web game and the server both run that same file, so the server's replay check can't drift from the web client. The Steam game stays in Godot, and its Daily mode uses a GDScript port of `core.js` that must pass a parity test against the JavaScript version before it can submit ranked rounds.

| Option | Good | Bad | Verdict |
| --- | --- | --- | --- |
| JS for the Daily, Godot for Steam (port `core.js` to GDScript) | Fast web load; Godot keeps the full game; server runs the same JS as the web | Two copies of the physics to keep identical | Recommended |
| Godot everywhere (web export) | One codebase | 20–40 MB download, slow on phones, threads/headers fuss; server needs headless Godot | Drop for the Daily |
| JS everywhere (wrap web build for Steam with Electron or Tauri) | One codebase, no port | Throws away the Godot game and its multiplayer design | Fallback if the port fails parity |

**Backend: one small Node service plus SQLite.** Node can `require` `core.js` directly, so verification is the existing `verify-replay.js` behind an HTTP endpoint. SQLite on one small VPS (about US$5 a month) is plenty for tens of thousands of rounds a day. Run it on danserver for the beta and move to the VPS before public launch.

**Payments: buy once, per store.** Each store makes you use its own checkout, so Pro is sold three ways and recorded against one account on the server.

**Multiplayer: async first.** Golf is turn-based and the physics are deterministic, so a match only needs to send each player's shot inputs. Challenge codes already work this way. Live play comes last.

## Phased plan

Nine phases, each made of steps you can finish in an evening or a weekend. A phase ends at a gate: a check you run before moving on. Weekend counts are rough hobby-pace guesses.

1. **Lock determinism (1 weekend, Dec 2026).**
   - [ ] Save `check-determinism.js` output for days 1–60 as a golden file; fail CI if it changes without a `PHYS_VERSION` bump.
   - [ ] Record 20 real rounds (Copy replay data) as golden replays; CI re-scores them with `verify-replay.js`.
   - [ ] GitHub Action: build `web/index.html`, run both checks on every PR.
   - Gate: CI is green, and a deliberate one-line physics change turns it red.
2. **Hole bank (1 weekend, Jan 2027).** Hand-built holes now exist (course mode, hole editor): the bank can mix them with generated holes.
   - [ ] Script that writes each day's two holes (params, par, bot spread) to `holes/NNNN.json`.
   - [ ] Game loads the bank file when present, else generates. Past days never regenerate.
   - [ ] Override file to swap a hole by hand.
   - Gate: changing the generator leaves every past day's bank file untouched.
3. **Server MVP (2–3 weekends, Jan 2027).** Tickets, round submit, replay check, today's spread, top 50. See Backend and leaderboards.
   - Gate: 1,000 recorded rounds submit and re-score to exactly the client's numbers; a second ticket for the same day is refused.
4. **Web wired to server (1 weekend, late Jan 2027).**
   - [ ] Ranked round asks for a ticket at the first tee and submits the replay at the end.
   - [ ] Spread and top 50 come from the server; bot spread stays as the offline fallback.
   - [ ] Streaks saved on the server against the device ID, local copy kept.
   - [ ] Send the time-zone offset with each ticket request (decided: the end of the player's local day is a hard cut-off); weekly card counts a missed day as +5.
   - Gate: play from two browsers and both appear on the same board.
5. **Closed beta (2 weeks, late Jan to 10 Feb 2027).** Friends and family on danserver. Track day-2 and day-7 return.
   - Gate: day-7 return at or above the target you set before the beta (suggest 25%).
6. **Own-site launch (11 Feb 2027).** Move the server to its host, point the domain at the game, open it to players. See Launch checklists.
   - Gate: accepted on CrazyGames; the server holds up through the first week.
7. **Accounts, Pro and weekly board (3 weekends, Apr–May 2027).** Optional login, the Back 18 Pro unlock on the web, weekly leaderboard, friends leagues.
   - Gate: a test purchase unlocks Pro on a second device after login; a refund removes it.
8. **Steam (6–8 weekends, Jun–Oct 2027).** Port `core.js` to GDScript, parity test, Daily mode in the Godot game, Steamworks, store page, Next Fest demo.
   - Gate: the Godot port re-scores all golden replays exactly, and a Steam player lands on the same daily board as web players.
9. **Multiplayer (after Steam launch).** Async head-to-head first, then live rounds. See Multiplayer.
   - Gate: two players finish a live 9-hole match and both clients show the same card.

## Backend and leaderboards

The server's job is small: hand out one ticket per player per day, re-score each round from its inputs, and serve boards. It never trusts a score the client sends.

**Endpoints.**

| Method and path | Does |
| --- | --- |
| `POST /api/player` | Makes an anonymous player: device key plus nickname. Returns a player token. |
| `POST /api/ticket` | Body: day N. Refuses a second ticket for that player and day. Only the player's own local day is accepted: the end of their local day is a hard cut-off. The client sends its time-zone offset, which the server stores and lets change at most once a week. Pro players also get day N−1 for the first 12 hours after their local midnight. |
| `POST /api/round` | Body: ticket, `physics`, shot inputs per hole. Re-scores with `core.js`, stores the result, returns the verified score and rank. |
| `GET /api/day/:n` | Score spread, top 50, player count. Cached for 30 seconds. |
| `GET /api/week/:w` | Weekly board: total over the week's 7 days, relative to par. A missed day counts as +5. |
| `GET /api/league/:code` | Friends board for a league code. |
| `GET /api/me` | Streaks, history, Pro flag. |

**Tables (SQLite).** `players` (id, device key hash, nickname, account id, created), `tickets` (player, day, issued at), `rounds` (player, day, physics version, inputs JSON, strokes, penalties, longest holed shot, verified at), `leagues` and `league_members`, `accounts` and `purchases` from phase 7.

**Ranking.** Strokes over both holes, then fewest penalties, then longest holed shot, then shared rank, as in the planning doc. The spread is a count of rounds per score relative to par, so it's one `GROUP BY`.

**Streaks.** A day counts if the player submitted a verified round for their local day N. The server keeps current and best streak per player and recomputes them from `rounds` if they ever disagree.

**Abuse limits.** One player token per device key, rate limits on `/api/player` and `/api/round`, nicknames filtered against a word list, inputs clamped to legal ranges before replay.

**Hosting.** Beta on danserver behind a Cloudflare Tunnel. Launch on a small VPS with nightly SQLite backups to object storage. A crash loses nobody's streak, because tickets and rounds are written before the reply.

## Back 18 Pro payments

Sell Pro as a one-off unlock (suggest US$2.99), not a subscription. Each store requires its own checkout, so the server keeps one `purchases` table and any of the three sources sets the Pro flag on an account.

| Store | How Pro is sold | Server work | When |
| --- | --- | --- | --- |
| Own site | Stripe Checkout, one-time price | Stripe webhook marks the account Pro; refund webhook removes it | Phase 7 |
| CrazyGames | Xsolla, through the CrazyGames SDK. Invite-only and for signed-in CrazyGames users only ([docs](https://docs.crazygames.com/sdk/in-game-purchases/)) | Xsolla webhook keyed on the CrazyGames user ID | Apply after launch; until then Back 18 is free or unlocked by a rewarded ad |
| Steam | Included in the paid game, so no in-game purchase. Steam requires its own wallet for any in-game sale ([docs](https://partner.steamgames.com/doc/features/microtransactions)) | Check the Steam ticket and app ownership on login | Phase 8 |

**Accounts.** Pro needs something to attach to that outlives a browser. Add email magic-link login on the own site, and use the CrazyGames and Steam IDs on those platforms. A short link code joins a device to an account, which also fixes lost streaks.

**The paywall is soft on purpose.** Back 18 holes are past daily holes, and the client can generate them, so a determined player can always play them for free. What Pro buys, and what the server enforces, is the shared part: an extra 12 hours after local midnight to play yesterday's ranked holes, posting a verified Back 18 card, challenge boards with friends, and the full archive of past days. Don't spend effort hiding holes from the client.

**Steps.**

- [ ] Add `accounts` and `purchases` tables, and `GET /api/me` returns `pro`.
- [ ] Email magic-link login (one table of one-time tokens, a mail provider's free tier).
- [ ] Stripe Checkout in test mode, webhook, and an unlock screen.
- [ ] Server verifies Back 18 challenge cards and lists them on a challenge board.
- [ ] Late-play extension: `/api/ticket` accepts day N−1 for Pro accounts until noon in their time zone, and the board for day N−1 stays open 12 hours longer.
- [ ] Apply to CrazyGames for in-game purchases once the game has traffic there.

## Multiplayer

Build multiplayer on shot inputs, not positions. Every client already re-simulates a shot exactly from its inputs (club, aim, power, error), so a match only has to pass those few numbers around, and the server can verify the whole match with the same replay check.

| Stage | What players get | What's sent | Needs |
| --- | --- | --- | --- |
| 1. Challenge codes (built) | Beat a friend's Back 18 card | Scores in a code | Nothing |
| 2. Async head-to-head | Play the same 9 or 18 holes on your own time; ghost ball shows the rival's shots | Full shot inputs stored on the server | Server MVP, accounts |
| 3. Live turn-based | 2–4 players take turns in one round | One shot's inputs per turn over a WebSocket relay | Stage 2, a match room on the server |
| 4. Steam lobbies | Invite friends from Steam | Steam lobby joins the stage 3 room | Steam build |

**Rules that keep it simple.** The server owns the match: it picks the holes, orders the turns, re-simulates each shot as it arrives and broadcasts the result. Clients animate what the server confirmed. A dropped player gets a 60-second turn timer, then their turn is skipped. Web and Steam players can share a match because both run the same physics (once the Godot port passes parity).

**Steps for stage 2.** Store shot inputs per hole (already sent for ranked rounds), add a `matches` table, a "challenge a friend" link, and a ghost-ball replay on the second player's screen.

## Replay-verification risks

The biggest risk is the Godot port scoring a shot differently from `core.js`; the second is a physics change quietly rewriting days already played. Both are caught by golden replays in CI, so phase 1 comes before anything else.

| Risk | What goes wrong | Fix |
| --- | --- | --- |
| Godot port uses `Vector2` | Godot vectors are 32-bit floats by default; `core.js` uses 64-bit. Shots drift by millimetres, then miss cups | Port with plain `float` variables (64-bit in GDScript), never `Vector2`, in the physics |
| Rounding rules differ | JS `Math.round(-2.5)` is -2; Godot `round(-2.5)` is -3 | Write `js_round(x) = floor(x + 0.5)` in GDScript and use it everywhere |
| Integer maths differ | The seed hash relies on `Math.imul` and `>>> 0` (32-bit); GDScript ints are 64-bit | Mask with `& 0xFFFFFFFF` after every multiply and xor; test the hash on 10,000 strings |
| A physics or generator change rewrites history | Past holes, Back 18 cards and challenge codes stop matching | Hole bank (phase 2) freezes past days; bump `PHYS_VERSION`; server keeps every old `core-web-N.js` to re-score old rounds |
| Mid-day client update | A player on the old version submits after the new one ships | Each day is pinned to the version it opened with; the server re-scores with that version |
| Time zones | Each player's day runs local midnight to midnight, so day N is open somewhere for about 50 hours (UTC+14 to UTC−12), and a player could fake their time zone to get an early look or an extra go | Server checks the ticket's day against the player's stored offset, refuses anything outside that local day (Pro: plus 12 hours), and allows one offset change a week. A day's board closes when the last zone's day ends. Keep `holeNumberFor` on the local date, as it is now. |
| Seeds are public | Anyone can generate tomorrow's hole and search for perfect shots offline | Hole bank served by the server at ticket time, with a secret salt added to seeds from launch; flag rounds with impossible accuracy or a very short play time for review |
| Tampered inputs | Out-of-range power or aim gives superhuman shots | Clamp every input to the swing meter's legal range before replay; reject rounds over 10 strokes a hole |
| New maths sneaks into `core.js` | Someone adds `Math.sin` or `Math.pow`, which can differ between browsers | CI lint step fails on any `Math.` call outside the allowed list |

**Parity test for the Godot port.** A headless Godot script reads the same golden replays and day 1–60 fingerprints as the JS checks and must print identical output. Run it in CI on Linux and Windows. Ranked Steam rounds stay off until it's green, and the server re-scores Steam rounds with the JS engine anyway.

## Launch checklists

**CrazyGames (phase 6).** Submit on the Basic tier first: no CrazyGames ads or login, and no external ads or logins allowed ([requirements](https://docs.crazygames.com/requirements/intro/)). Move to the Full tier once the SDK is in.

- [ ] Initial download under 50 MB (the web build is about 80 KB, so fine)
- [ ] CrazyGames HTML5 SDK added; `gameplayStart` and `gameplayStop` events around each round
- [ ] Mute setting, and the game lands straight in play (skip the title screen there)
- [ ] No outbound links to the own site or Steam on the Basic tier
- [ ] Full tier: progress linked to the CrazyGames account, their username shown on boards
- [ ] Privacy notice for new players, since the server stores a device ID and nickname
- [ ] Tested on a mid-range Android phone and an iPhone

**Own site.**

- [ ] Domain and a `/daily` page; share cards link there
- [ ] Server on the VPS with backups; status page or at least uptime alerts
- [ ] Privacy policy and terms (needed for Stripe too)

**Steam (phase 8).**

- [ ] Steam Direct fee (US$100) and store page live as Coming Soon well before release, to collect wishlists
- [ ] GodotSteam for achievements, Steam ID login and lobbies
- [ ] Daily mode in the Godot main menu, using the ported engine; parity test green
- [ ] Demo in a Steam Next Fest
- [ ] Pro features included in the price (no in-game purchases)
