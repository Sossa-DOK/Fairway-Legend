# Fairway Legend server

A small backend for Fairway Legend Daily. It:

- takes ranked daily rounds and **re-simulates every shot** with the game's own `web/src/core.js`
  (the same check as `web/tools/verify-replay.js`), so a score is never taken from the client;
- holds players to **one ranked attempt a day** with tickets, and can record shots as they're played
  so a shot can't be taken back;
- keeps the **daily leaderboard** with the score spread, and the **weekly leaderboard** (Monday to Sunday);
- stores **Back 18 challenges** behind short codes like `B18-7KQ2MX`, with a verified card for every player
  who takes one on.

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
npm test              # 17 tests, about 2 seconds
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
| `CORS_ORIGINS` | `*` | Comma-separated origins allowed to call the API, e.g. `https://fairwaylegend.example,https://www.crazygames.com`. |
| `TRUST_PROXY` | off | Set `1` behind a reverse proxy so rate limits use `X-Forwarded-For`. |
| `PRO_REQUIRED` | off | Set `1` to keep Pro features (the Back 18 and 12 extra hours to finish the daily round) for Pro players only; others get `402 pro_required`. Off means everyone has them. |
| `ADMIN_TOKEN` | empty | Enables `POST /v1/admin/players/:id/pro`, the hook a payment webhook would call. |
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

## Not done yet

- **Accounts** are anonymous: a player is a random id and a secret token the game keeps in localStorage.
  Losing it means a new player. Linking to Steam, CrazyGames or email is future work.
- **Payments.** `PRO_REQUIRED` and the admin hook are there, but nothing sells Pro.
- **Abandoned rounds.** A started round that's never submitted just doesn't appear. It could be finalised
  from its recorded progress once the day closes.
- **Cheating by tool use.** Re-simulation proves the shots produce the score, not that a person played
  them; a bot that searches for perfect shots would pass. Timing checks on `progress` would raise the bar.
- **Names** are letters and digits only; there's no word filter.
- **Time zone honesty.** A player can claim any real offset, so by claiming UTC−12 someone in UTC gains up
  to 12 hours, or by claiming UTC+14 plays the next day's holes early. It can't give anyone a second attempt.
  If it matters later, the server could limit how often a player's offset changes.
