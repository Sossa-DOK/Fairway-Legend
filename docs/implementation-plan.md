# Fairway Legend implementation plan

> **Schedule change, 21 Dec 2026:** Dan moved the launch and first player test to **11 February 2027**. Everything before it (hole bank, server, web wired to the server, a short closed beta) fits in the weeks up to that date; the steps below are re-dated to match. CrazyGames was dropped on 16 Dec 2026 in favour of self-hosting.

As of 21 Dec 2026. The live, editable copy is the [Claude doc](https://claude.ai/artifact/5yG76e7FLW7YNVWmHWYqeQ); this file is a snapshot.

## Summary

Launch Fairway Legend Daily on your own website (target: **11 February 2027**, after a short closed beta), then bring the full game with a Daily mode to Steam (target: late 2027). CrazyGames is dropped. The game, the leaderboard server, the replay check and player accounts are built; what's left is a domain and a host, payments, and the Steam port.

**Where it stands (16 Dec 2026).**

- The web game is in `web/` and deploys to GitHub Pages on every push to `main`. Physics are `web-5` (deterministic: only `+ - * /` and `sqrt` on doubles, trig from a table, a seeded integer RNG), with swing penalties, draw, fade and spin. There are six selectable golfers, a Pro character creator, and a hand-built 18-hole course (Tidewater Links) with a hole editor.
- The server in `server/` is built and tested (32 tests): tickets, one ranked attempt a day, the replay check using the game's own `core.js`, daily and weekly boards (+5 for a missed day), Back 18 challenge codes, Pro rules (Back 18 and 12 extra hours), player accounts. It is not deployed anywhere yet.
- The game already talks to the server when a server URL is set; otherwise it plays offline with the bot score spread.
- Player accounts and login are built and merged ([PR 15](https://github.com/Sossa-DOK/Fairway-Legend/pull/15)); its setup list is in `server/README.md` under What you need to set up.
- The Godot prototype (fortnightly challenges, multiplayer design) is not in the repo.

**Order of work.** Accounts, then put it on your domain (the Get it going list below), a closed beta, payments, public launch, then Steam and multiplayer.

## Key decisions

**Godot vs web: keep both, with one rules engine.** `web/src/core.js` becomes the single source of truth for holes, physics and scoring. The web game and the server both run that same file, so the server's replay check can't drift from the web client. The Steam game stays in Godot, and its Daily mode uses a GDScript port of `core.js` that must pass a parity test against the JavaScript version before it can submit ranked rounds.

| Option | Good | Bad | Verdict |
| --- | --- | --- | --- |
| JS for the Daily, Godot for Steam (port `core.js` to GDScript) | Fast web load; Godot keeps the full game; server runs the same JS as the web | Two copies of the physics to keep identical | Recommended |
| Godot everywhere (web export) | One codebase | 20–40 MB download, slow on phones, threads/headers fuss; server needs headless Godot | Drop for the Daily |
| JS everywhere (wrap web build for Steam with Electron or Tauri) | One codebase, no port | Throws away the Godot game and its multiplayer design | Fallback if the port fails parity |

**Web home: your own website, not CrazyGames.** You keep the share links, the player accounts and the payments. The price is that you bring your own players, so the share card and the domain carry the launch. The CrazyGames build option in `web/src/build.py` can stay unused.

**Backend: one Node process plus SQLite, already built.** The server `require`s the game's `core.js`, so the replay check can't drift from the web game. It uses no npm packages, which keeps upkeep near zero. It runs as a single process with one database file on a small disk.

**Payments: a merchant of record on the web, Steam's own checkout on Steam.** Selling a digital extra worldwide means collecting overseas VAT and GST, and the EU charges it from the first sale. A merchant of record such as Paddle handles that for about 5% plus 50c a sale. Pro is a one-off unlock that the server records against the player's account.

**Multiplayer: async first.** Golf is turn-based and the physics are deterministic, so a match only needs to send each player's shot inputs. Challenge codes already work this way. Live play comes last.

## Phased plan

Ten phases, each made of steps you can finish in an evening or a weekend. A phase ends at a gate: a check you run before moving on. Weekend counts are rough hobby-pace guesses.

1. **Server MVP (done, 16 Dec 2026).** Tickets, replay check, daily and weekly boards, Back 18 codes, Pro rules. The game calls it when a server URL is set.
2. **Accounts and login (done, Dec 2026).** Optional email login that links a device's player to an account, so streaks and Pro follow a person. See Accounts and login.
   - Gate: log in on a phone and a laptop and see the same streak on both.
3. **Go live on your domain (1 weekend, late Dec 2026–early Jan 2027).** Follow Get it going: domain, GitHub Pages on the domain, server on Fly.io at `api.` your domain, backups, email.
   - [ ] Game build points at `https://api.<domain>` by default.
   - [ ] Server `CORS_ORIGINS` set to your domain only.
   - Gate: a ranked round played on your domain shows up on the board from another device.
4. **Lock determinism (1 weekend, Jan 2027).**
   - [ ] Golden file of `check-determinism.js` output for days 1–60; CI fails if it changes without a `PHYS_VERSION` bump.
   - [ ] 20 recorded real rounds as golden replays, re-scored in CI.
   - [ ] CI runs `npm test` in `server/` on every PR.
   - Gate: a deliberate one-line physics change turns CI red.
5. **Hole bank (1 weekend, Jan 2027).** Hand-built holes now exist (course mode, hole editor): the bank can mix them with generated holes.
   - [ ] Script writes each day's holes to `holes/NNNN.json`; past days never regenerate.
   - [ ] Override file to swap a hole by hand.
   - Gate: changing the generator leaves every past day's file untouched.
6. **Closed beta (2 weeks, late Jan to 10 Feb 2027).** Friends and family on the real domain, with `PRO_REQUIRED` off. Track day-2 and day-7 return.
   - Gate: day-7 return at or above the target you set before the beta (suggest 25%).
7. **Public launch (11 Feb 2027).** Post in golf and web-game communities, watch the server for a week.
   - Gate: the server holds up through the first week with no lost rounds.
8. **Pro payments (2 weekends, Feb–Mar 2027).** Paddle checkout and webhook, then turn on `PRO_REQUIRED`. See Back 18 Pro payments.
   - Gate: a sandbox purchase unlocks Pro on a second device after login; a refund removes it.
9. **Steam (6–8 weekends, Jun–Oct 2027).** Port `core.js` to GDScript, parity test, Daily mode in the Godot game, Steamworks, store page, Next Fest demo.
   - Gate: the Godot port re-scores all golden replays exactly, and a Steam player lands on the same board as web players.
10. **Multiplayer (after Steam launch).** Async head-to-head first, then live rounds. See Multiplayer.
    - Gate: two players finish a live 9-hole match and both clients show the same card.

## Backend, leaderboards and accounts

The server in `server/` is built. It hands out one ticket per player per day, re-scores every round from its shot inputs with the game's own `core.js`, and serves the boards. It never trusts a score the client sends. The full API is in `server/API.md`.

| Area | How it works now |
| --- | --- |
| Daily round | `POST /v1/daily/:day/start` issues one ticket; shots can be saved as they're played, so a shot can't be taken back; `submit` re-scores the round. A failed check (422) doesn't use up the ticket |
| Days | Each player's local date. The game sends its UTC offset; the day must be today at that offset, and the offset is fixed on the ticket. Hard cut-off at local midnight, plus 12 hours for Pro |
| Daily board | Score spread and top list, ties share a place. An unfinished hole counts 11 |
| Weekly board | Strokes to par, Monday to Sunday; a missed day counts +5 |
| Back 18 | Verified cards behind short codes like `B18-7KQ2MX` |
| Physics version | A round from a different `PHYS_VERSION` is refused; deploy server and game together |
| Storage | One SQLite file through `node:sqlite`; no npm packages |

**Accounts and login (built, merged in PR 15).** The guest player stays, so nobody has to sign up to play. Logging in with a magic link or 6-digit email code (15 minutes, sent through Resend) turns that guest into an account. A password and passkeys are options. If the email already has an account, the device signs in to it and the guest's rounds are not merged, so nobody can play a day on throwaway guests and keep the best. The account stores an IANA time zone that can change once every 7 days. There is a sessions table, account export and delete, and rate limits on login.

**Pro as entitlements.** Pro is a set of entitlements: Back 18, extra time and the character creator. A signed payment webhook (`POST /v1/payments/webhook`, HMAC, one grant per event ID) grants it. `ADMIN_TOKEN` stays for manual grants.

## Back 18 Pro payments

Sell Pro as a one-off unlock (suggest US$2.99), not a subscription. Pro gives the Back 18, 12 extra hours to finish the daily round and the character creator. On your website, Paddle sells it as merchant of record; on Steam it's included in the game's price.

| Store | How Pro is sold | Server work | When |
| --- | --- | --- | --- |
| Your website | Paddle checkout overlay, one-time price. Paddle handles overseas VAT and GST and refunds ([Paddle for games](https://www.paddle.com/solutions/paddle-for-games)) | Paddle webhook calls `POST /v1/payments/webhook`, which grants the Pro entitlements to the logged-in account | Phase 7 |
| Your website, fallback | Stripe Checkout. Lower fees, but you register for and file overseas VAT and GST yourself | Same webhook endpoint, a Stripe handler behind it | Only if Paddle turns you down |
| Steam | Included in the paid game. Any in-game sale must go through the Steam wallet ([docs](https://partner.steamgames.com/doc/features/microtransactions)) | Check the Steam ticket and app ownership at login | Phase 9 |

**Paddle, decided 23 Dec 2026.** The accounts server is ready for Stripe today: set `CHECKOUT_URL` to a Stripe Payment Link and it adds the player's account and email. Dan chose Paddle because it files the overseas VAT and GST. It needs a small Paddle handler behind the payment webhook and a checkout overlay in the game before payments go live. Stripe stays only as the fallback.

**Buying needs an account.** The buy button asks the player to log in first, so Pro lands on an account rather than a browser that might be cleared.

**The paywall is soft on purpose.** Back 18 holes are past daily holes, and the client can generate them, so a determined player can always play them for free. What Pro buys, and what the server enforces, is the shared part: an extra 12 hours after local midnight to play yesterday's ranked holes, posting a verified Back 18 card, challenge boards with friends, and the full archive of past days. Don't spend effort hiding holes from the client.

**Steps.**

- [ ] Paddle account, verified, with a sandbox product "Fairway Legend Pro" (Dan; see Get it going).
- [ ] Paddle handler behind `POST /v1/payments/webhook`: check the signature, grant on payment, revoke on refund.
- [ ] Unlock screen in the game: log in, then open Paddle's checkout overlay with the account ID attached.
- [ ] Sandbox test on two devices, then switch to live keys.
- [ ] Turn on `PRO_REQUIRED=1` at public launch.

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

The biggest risk is the Godot port scoring a shot differently from `core.js`; the second is a physics change quietly rewriting days already played. Both are caught by golden replays in CI, so phase 4 comes before the public launch.

| Risk | What goes wrong | Fix |
| --- | --- | --- |
| Godot port uses `Vector2` | Godot vectors are 32-bit floats by default; `core.js` uses 64-bit. Shots drift by millimetres, then miss cups | Port with plain `float` variables (64-bit in GDScript), never `Vector2`, in the physics |
| Rounding rules differ | JS `Math.round(-2.5)` is -2; Godot `round(-2.5)` is -3 | Write `js_round(x) = floor(x + 0.5)` in GDScript and use it everywhere |
| Integer maths differ | The seed hash relies on `Math.imul` and `>>> 0` (32-bit); GDScript ints are 64-bit | Mask with `& 0xFFFFFFFF` after every multiply and xor; test the hash on 10,000 strings |
| A physics or generator change rewrites history | Past holes, Back 18 cards and challenge codes stop matching | Hole bank (phase 5) freezes past days; bump `PHYS_VERSION`; server keeps every old `core-web-N.js` to re-score old rounds |
| Mid-day client update | A player on the old version submits after the new one ships | Each day is pinned to the version it opened with; the server re-scores with that version |
| Time zones | Each player's day runs local midnight to midnight, so day N is open somewhere for about 50 hours (UTC+14 to UTC−12), and a player could fake their time zone to get an early look or an extra go | Server checks the ticket's day against the player's stored offset, refuses anything outside that local day (Pro: plus 12 hours), and allows one offset change a week. A day's board closes when the last zone's day ends. Keep `holeNumberFor` on the local date, as it is now. |
| Seeds are public | Anyone can generate tomorrow's hole and search for perfect shots offline | Hole bank served by the server at ticket time, with a secret salt added to seeds from launch; flag rounds with impossible accuracy or a very short play time for review |
| Tampered inputs | Out-of-range power or aim gives superhuman shots | Clamp every input to the swing meter's legal range before replay; reject rounds over 10 strokes a hole |
| New maths sneaks into `core.js` | Someone adds `Math.sin` or `Math.pow`, which can differ between browsers | CI lint step fails on any `Math.` call outside the allowed list |

**Parity test for the Godot port.** A headless Godot script reads the same golden replays and day 1–60 fingerprints as the JS checks and must print identical output. Run it in CI on Linux and Windows. Ranked Steam rounds stay off until it's green, and the server re-scores Steam rounds with the JS engine anyway.

## Hosting and deploy

The game stays on GitHub Pages under your domain, and the server runs on Fly.io in Sydney at `api.` your domain. All of it costs about US$4 a month plus the domain, before payment fees.

| Piece | Where | Cost |
| --- | --- | --- |
| Domain and DNS | Cloudflare Registrar and DNS (sells domains at cost); a `.nz` name needs a NZ registrar instead | About US$10–12 a year for a `.com` |
| Game (static page) | GitHub Pages with a custom domain and free HTTPS. Already deploys on every push to `main`; needs the repo to stay public | Free |
| Server | Fly.io, Sydney region, one shared-CPU machine with 256 MB, built from `server/Dockerfile` ([pricing](https://fly.io/pricing.md)) | About US$2.80 a month |
| Database | The SQLite file on a 1 GB Fly volume, with Fly's daily volume snapshots, plus a weekly copy you download | About US$0.15 a month |
| Login email | Resend free plan: 3,000 emails a month, 100 a day ([pricing](https://resend.com/pricing.md)) | Free until it grows |
| Payments | Paddle as merchant of record | About 5% plus 50c a sale |

**Addresses.** `https://<domain>` is the game, `https://api.<domain>` is the server. The server is set with `CORS_ORIGINS=https://<domain>`, `APP_URL=https://<domain>` for login links, `WEBAUTHN_RP_ID=<domain>` for passkeys, and `TRUST_PROXY=1`.

**Deploying.** The game deploys itself on every push to `main`. The server deploys with `fly deploy` from the repository root, or from a GitHub Action once a Fly deploy token is saved as a repository secret. A `PHYS_VERSION` change must ship to both together; in between, players on the old version play unranked.

**Keeping it up.** One machine is the intended setup (SQLite and the rate limiter assume one process). Set Fly to keep it running rather than stop when idle, so the first player of the day doesn't wait. Add a free uptime check on `/v1/health`.

## Get it going

These steps need your accounts and your card, so only you can do them. Do them in order; each one takes 10–30 minutes. After step 3, tell this project the domain and the rest of the wiring gets done for you.

1. **Pick the name and buy the domain.** Make a Cloudflare account, then buy the domain in Cloudflare Registrar. Check the name is free on Steam and social media at the same time.
2. **Point the domain at the game.** In the GitHub repo, go to Settings, then Pages, and enter the domain under Custom domain. In Cloudflare DNS, add four `A` records for the bare domain (185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153) and a `CNAME` for `www` to `sossa-dok.github.io`. Set both to DNS only (grey cloud), then tick Enforce HTTPS in GitHub once it's offered.
3. **Create the Fly.io account.** Sign up, add a card, and install `flyctl` on your computer. Run `fly auth login`. Then run `fly tokens create deploy` and save the token in the GitHub repo under Settings, then Secrets and variables, then Actions, as `FLY_API_TOKEN`.
4. **Tell this project the domain.** Claude adds the deploy workflow, the Fly config (Sydney, 1 GB volume), the server settings, and builds the game with `build.py --server https://api.<domain>` so it uses your server by default, in a PR for you to merge.
5. **Point `api.` at the server.** After the first deploy, run `fly certs add api.<domain>` and add the `CNAME` it shows in Cloudflare, again DNS only.
6. **Set up login email.** Make a Resend account, add the domain, and add the DNS records Resend lists in Cloudflare. Create an API key and save it on the server as `RESEND_API_KEY` (with `MAIL_PROVIDER=resend` and `MAIL_FROM`) using `fly secrets set`. The full list of server settings is under What you need to set up in `server/README.md`.
7. **Check it.** Open `https://<domain>`, play a ranked round, log in with your email on a second device and check your round is on the board.
8. **Payments, when the beta is done.** Make a Paddle account and complete its seller verification, which can take a few days. Create a sandbox product "Fairway Legend Pro" and pass the webhook secret to the server as `PAYMENT_WEBHOOK_SECRET`.

## Steam launch checklist

- [ ] Steam Direct fee (US$100) and store page live as Coming Soon well before release, to collect wishlists
- [ ] GodotSteam for achievements, Steam ID login and lobbies
- [ ] Daily mode in the Godot main menu, using the ported engine; parity test green
- [ ] Demo in a Steam Next Fest
- [ ] Pro features included in the price (no in-game purchases)
