# Fairway Legend server

A small backend for Fairway Legend Daily. It:

- takes ranked daily rounds and **re-simulates every shot** with the game's own `web/src/core.js`
  (the same check as `web/tools/verify-replay.js`), so a score is never taken from the client;
- holds players to **one ranked attempt a day** with tickets, and can record shots as they're played
  so a shot can't be taken back;
- keeps the **daily leaderboard** with the score spread, and the **weekly leaderboard** (Monday to Sunday);
- stores **Back 18 challenges** behind short codes like `B18-7KQ2MX`, with a verified card for every player
  who takes one on;
- runs **player accounts**: guests that upgrade to an account, sign-in by emailed code or link, password or
  passkey, sessions per device, profile and time zone, Pro entitlements fed by a payment webhook, data
  export and account deletion. See [Accounts](#accounts) below.

The client API is in [API.md](API.md).

## Stack

- Node.js 22.13 or newer, nothing from npm. HTTP is `node:http`, storage is `node:sqlite`
  (one SQLite file), tests are `node:test`.
- `src/core.js` requires `../web/src/core.js` directly. There is no copy of the physics in `server/`,
  so the server always runs the same simulation as the game in this repository.

Why this stack: it has no dependencies to keep up to date, it runs on the smallest VM any host sells,
and one SQLite file is easy to back up. Building a day's two holes takes about 20 ms of CPU (the bot
field plays each hole 160 times) and is cached after that, so one small process handles a lot of rounds.
Serverless platforms with tight per-request CPU limits are a poor fit for that first build, which is why
this is a plain long-running process.

## Run it

```sh
cd server
npm test              # 30 tests, about 3 seconds
npm start             # http://localhost:8787, database in ./fairway.db
curl localhost:8787/v1/health
```

With Docker (build from the repository root so the image gets `web/src/core.js`):

```sh
docker build -f server/Dockerfile -t fairway-server .
docker run -p 8787:8787 -v fairway-data:/data fairway-server
```

## Settings

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `0.0.0.0` | Where to listen. |
| `DB_FILE` | `fairway.db` | SQLite file. Put it on a persistent disk. |
| `CORS_ORIGINS` | `*` | Comma-separated origins allowed to call the API. On your own site set it to the game's origin, e.g. `https://fairwaylegend.example`. |
| `TRUST_PROXY` | off | Set `1` behind a reverse proxy so rate limits use `X-Forwarded-For`. |
| `PRO_REQUIRED` | off | Set `1` to keep Pro features (the Back 18 and 12 extra hours to finish the daily round) for Pro players only; others get `402 pro_required`. Off means everyone has them. |
| `ADMIN_TOKEN` | empty | Enables the admin grants: `POST /v1/admin/players/:id/pro` and `/entitlements`. For support and testers. |
| `APP_URL` | empty | The game's page, e.g. `https://fairwaylegend.example/`. Sign-in emails link to it with `?login=…`. Empty: emails carry the code only. |
| `MAIL_PROVIDER` | empty | `resend` sends sign-in emails through Resend. Empty prints them to the log (for your own machine only). |
| `RESEND_API_KEY` | empty | Resend API key (needs `MAIL_PROVIDER=resend`). |
| `MAIL_FROM` | empty | Sender, e.g. `Fairway Legend <login@mail.fairwaylegend.example>`, on a domain verified in Resend. |
| `WEBAUTHN_RP_ID` | empty | Turns passkeys on. The game's domain, e.g. `fairwaylegend.example` (no scheme, no port). |
| `WEBAUTHN_ORIGINS` | `https://<RP_ID>` | Comma-separated page origins allowed to use passkeys. |
| `SESSION_DAYS` | `90` | How long an account's sign-in lasts without use (each use extends it). Guests: 400 days. |
| `CHECKOUT_URL` | empty | Where "Get Pro" sends a signed-in player, e.g. a Stripe Payment Link. The server adds `client_reference_id` (the player id) and `prefilled_email`. Empty: buying is off (`501`). |
| `PAYMENT_WEBHOOK_SECRET` | empty | Turns on `POST /v1/payments/webhook` and is the HMAC key its events are signed with. |
| `NAME_BLOCKLIST_FILE` | empty | A file of extra words (whitespace-separated) to refuse in display names. |
| `WEEK_MISSED_PENALTY` | `5` | Strokes over par a missed day counts for on the weekly board. |

## Hosting

Any host that runs a Docker image or a Node process and gives it a small persistent disk will do:
a small VM, Fly.io or Railway with a volume, or a Raspberry Pi behind a tunnel. One process is the
intended setup (SQLite and the in-memory rate limiter both assume it). Back up the database file with
`sqlite3 fairway.db ".backup backup.db"` while it runs. Nothing has been deployed.

## Rules the server applies

- **Days follow each player's local date.** Day #1 is 15 Dec 2026, the same as `FL.holeNumberFor` in the game.
  The new holes arrive at the player's local midnight, and the hard cut-off is the end of their local day.
  The game sends its UTC offset when a round starts; only real offsets (UTC−12 to UTC+14, in 15-minute steps)
  are accepted, and the day it asks for must be today at that offset. The offset is fixed on the ticket, so
  the deadline can't be moved later. Leaderboards for days no time zone has reached yet are hidden.
- **Pro: 12 extra hours.** A round started on its day must be submitted by the player's local midnight, or
  12 hours after it for Pro players. A free player who is late gets `402 pro_required`, so the game can offer Pro.
- **One attempt.** `start` issues one ticket per player per day and never another. If the game sends its
  shots with `progress` as they're played, the final round has to begin with exactly those shots.
- **Scores.** A hole not finished in 10 strokes is an X and counts 11, the same as the game's score spread.
  Rank ties share a place (1, 2, 2, 4).
- **Weekly board.** Sum of strokes to par over the week. Each day you missed that can no longer be
  submitted (by anyone, Pro included) counts `WEEK_MISSED_PENALTY`, +5 by default (Dan's call), so a player
  can't top the week by playing only their best day.
- **Physics version.** A replay whose `physics` differs from `core.js`'s `PHYS_VERSION` is refused with
  `422 physics_mismatch`. When `PHYS_VERSION` changes, deploy the server and the game together.

## Accounts

How it fits together (endpoints in [API.md](API.md#accounts)):

- **Guests first.** `POST /v1/players` still makes a player with no email, so nobody has to sign in to play.
  The game keeps the token in localStorage.
- **Making an account or signing in** is one flow: `POST /v1/auth/email/start` emails a 6-digit code and
  a link (15 minutes, one use, only the newest works, 5 wrong tries kill it). The answer is the same
  whether the address has an account or not, so it can't be used to find out who plays.
  - New address, sent from a guest: the guest **becomes** the account, rounds and all.
  - Address that already has an account: the device signs in to it. The guest's rounds are **not**
    merged in, because merging would let someone play each day on spare guests and keep the best round.
  - A password sent with the first code is set on the new account. Later, `POST /v1/auth/password/login`.
  - Passkeys (WebAuthn) can be added to an account and used to sign in. No attestation check.
- **Sessions**: one per device, 32 random bytes, only the SHA-256 stored. They slide: 90 days for
  accounts, 400 for guests. A player can list them, sign one out, or sign out everywhere. Setting a new
  password signs out every other device.
- **Re-authentication**: deleting an account, or changing a password without the current one, needs a
  sign-in from the last 15 minutes.
- **Profile**: display name (letters and digits, 12 at most, with a word filter and reserved names), email
  (changing it sends a code to the new address and a notice to the old one), and a **time zone**.
- **Time zone**: an IANA name such as `Pacific/Auckland`. A guest's is set from the game's `X-FL-Zone`
  header at its first ranked round. Once set, the daily round uses the stored zone's offset, not the one
  the client claims, and it can change once every 7 days. That closes most of the "claim UTC−12 for 12
  more hours" trick below. Daylight saving is handled by the zone.
- **Entitlements** are rows in `entitlements`: `pro` (the bundle: `back18`, `extra_time`,
  `character_creator`) or a single feature, from `payment`, `admin` or `legacy`, with optional expiry
  and revocation. With `PRO_REQUIRED=1` the server checks them for the Back 18 and the extra 12 hours; the
  character creator is checked by the game from `features` on `GET /v1/account`.
- **Payments (placeholder)**: no payment provider is wired in. `POST /v1/payments/checkout` hands back
  `CHECKOUT_URL` with the player id attached. `POST /v1/payments/webhook` takes signed, idempotent
  `entitlement.granted` / `entitlement.revoked` events. A Stripe (or Paddle, Lemon Squeezy, Xsolla) handler
  would turn the provider's own event into one of these, e.g. Stripe's `checkout.session.completed` →
  `{ id: event.id, type: "entitlement.granted", playerId: session.client_reference_id, sku: "pro", ref: session.payment_intent }`,
  and `charge.refunded` → `entitlement.revoked` with the same `ref`. Guests must make an account
  before buying, so a purchase is never tied to a token that can be lost.
- **Data export**: `GET /v1/account/export` is every row about the player (profile, devices, passkeys,
  entitlements, payment events, tickets, rounds with replays, Back 18 cards) as one JSON download.
- **Deletion**: `DELETE /v1/account` removes the player's rounds, tickets, Back 18 cards, sessions,
  passkeys, entitlements and email. The player id stays as a "Deleted" placeholder, so Back 18 challenges
  they made still work for the friends who played them. Payment event records are kept for accounting.
  The email address can be used again straight away.
- **Abuse protection**: per-IP limits on every call (as before), plus sign-in emails (5 an hour per
  address, 10 per IP), code checks (30 per 15 minutes per IP), password tries (10 per 15 minutes per
  address, 20 per IP), passkey tries, and guest creation (20 an hour per IP). Unknown emails take as long
  to fail a password as known ones. Codes, links and tokens are stored only as hashes; passwords use scrypt.
  Responses send `nosniff` and `no-referrer`.
- **Migration**: a database from the first server (schema 1) is upgraded on start: each old token becomes
  a guest session (players keep working) and `pro = 1` becomes a `legacy` Pro entitlement.

### What you need to set up to run accounts for real

Nothing has been created or deployed. To go live on your own site you need:

1. **A domain** for the game (e.g. `fairwaylegend.example`) and an API address (e.g. `api.fairwaylegend.example`).
2. **A host** for this server: anything that runs the Docker image or Node 22.13+ with a small
   persistent disk for `DB_FILE`, behind HTTPS (set `TRUST_PROXY=1` behind a proxy). One process.
3. **An email sender**: a Resend account with your domain verified (it gives you DNS records: SPF and
   DKIM, and a DMARC record is wise), then `MAIL_PROVIDER=resend`, `RESEND_API_KEY`, `MAIL_FROM`.
   The free tier (3,000 emails a month at the time of writing) covers a small launch.
4. **Secrets** to set on the host, never in the repository: `RESEND_API_KEY`, `ADMIN_TOKEN` (long and
   random, e.g. `openssl rand -base64 32`), and later `PAYMENT_WEBHOOK_SECRET`.
5. **Settings**: `APP_URL=https://fairwaylegend.example/`, `CORS_ORIGINS=https://fairwaylegend.example`,
   `WEBAUTHN_RP_ID=fairwaylegend.example`, `DB_FILE=/data/fairway.db`.
6. **The game build**: `python3 web/src/build.py --server https://api.fairwaylegend.example` so players
   are online without touching Settings.
7. **Backups** of the database file (see Hosting), and a privacy page saying what's stored: email,
   display name, time zone, rounds, devices (browser and OS name), and how to export or delete.
8. Later, **payments**: a provider account, a product, `CHECKOUT_URL`, and a small webhook handler that
   verifies the provider's signature and forwards to `/v1/payments/webhook` (see above).

## Not done yet

- **Steam and portal sign-in** (Steam, CrazyGames) aren't linked to accounts yet.
- **Payments.** Only the placeholder interface above; nothing sells Pro yet.
- **Rate limits are in memory**, so they reset when the server restarts and assume one process.
- **Disposable email addresses** aren't blocked; one person can still make several accounts.
- **Abandoned rounds.** A started round that's never submitted just doesn't appear. It could be finalised
  from its recorded progress once the day closes.
- **Cheating by tool use.** Re-simulation proves the shots produce the score, not that a person played
  them; a bot that searches for perfect shots would pass. Timing checks on `progress` would raise the bar.
- **Names**: the word filter is small and simple; there's no reporting or moderation tool.
- **Time zone honesty.** The first zone is still the client's claim, so a new player can pick UTC−12 or
  UTC+14 on day one. After that the stored zone holds for a week. It can never give a second attempt.
