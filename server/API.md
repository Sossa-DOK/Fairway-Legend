# Fairway Legend server: client API

Base URL: wherever the server runs, e.g. `http://localhost:8787`. Everything is JSON. Every path starts with `/v1`.

**Auth.** `POST /v1/players` (a guest) and every sign-in (see [Accounts](#accounts)) return a `token`. Keep it
(the game stores it in localStorage next to `fld.v1`) and send it as `Authorization: Bearer <token>`.
Endpoints marked 🔒 need it; on leaderboards it's optional and marks your own entry with `"you": true`.
Tokens stop working when signed out, after 90 days unused for an account (400 for a guest), or when the
account is deleted: then you get `401` and should fall back to a new guest.

**Errors** look like `{ "error": "already_played", "message": "You have already played this day" }`.

| Status | When |
| --- | --- |
| 400 | Bad parameter, name or JSON (`bad_param`, `bad_name`, `bad_json`, `bad_progress`, `bad_tz`); accounts: `bad_email`, `weak_password`, `bad_code`, `bad_challenge`, `bad_passkey`, `confirm_required`, `same_email`, `bad_sku`, `bad_event` |
| 401 | Missing or unknown token (`unauthorized`); `bad_credentials`, `bad_passkey`, `bad_signature` |
| 402 | A Pro feature (Back 18, or finishing a round in the 12 extra hours), only when the server has `PRO_REQUIRED=1` (`pro_required`) |
| 403 | `account_required` (a guest tried something that needs an email), `reauth_required` (sign in again first), `forbidden` |
| 404 | `no_ticket`, `not_played`, `no_challenge`, `not_found`, `no_player` |
| 409 | `already_played`, `day_closed`, `progress_rewound`, `progress_mismatch`, `tz_locked`, `email_taken`, `passkey_exists`, `already_owned` |
| 422 | The replay failed verification: `physics_mismatch`, `bad_round`, `bad_hole`, `bad_shot`, `unfinished`, `extra_shots` |
| 429 | `rate_limited` |
| 501 / 502 / 503 | `passkeys_off`, `payments_not_configured` / `mail_failed` / `payments_off` |

A 422 does not use up the player's ticket, so a client bug can be fixed and the round sent again.

## Shapes

A **shot** is exactly what `core.js` records in `st.shots`: `{ "c": club 0–8, "a": aim 0–1023, "p": power, "e": snap timing error −100–100, "sx": striking point across the ball −3–3, "sy": striking point up the ball −3–3 }` (`sx` and `sy` are left out when 0),
all whole numbers. Power is 0–110 for clubs and 0–1100 (tenths of a percent) for the putter (`c` = 8).

A **day** is the hole number for the player's local date: `FL.holeNumberFor(new Date())`, the game's `TODAY`.

A **tz** is the player's UTC offset in minutes east of UTC: `-new Date().getTimezoneOffset()` (New Zealand
in summer is `780`). Real offsets only: −720 to 840, in steps of 15.

A **hole result** from the server: `{ "n": day, "slot": 1|2, "par", "strokes", "holed", "penalties", "score" }`.
`score` is `strokes`, or 11 if the hole wasn't finished (an X).

## Health

`GET /v1/health` → `{ "ok": true, "physics": "web-5", "serverTime": 1765843200000, "newestDay": 3, "tzRange": [-720, 840], "proExtraHours": 12, "proRequired": false,
"accounts": { "email": true, "emailLinks": true, "password": true, "passkeys": true, "rpId": "fairwaylegend.example", "checkout": false } }`

`accounts` says which sign-in methods to offer. `emailLinks` is false when emails carry only the code.

Check `physics` against `FL.PHYS_VERSION` on load. If they differ, play unranked and don't submit.
`newestDay` is the latest day any time zone has reached. `serverTime` lets the game warn if the device clock is far off.

## Players

`POST /v1/players` `{ "name": "Dan" }` (optional; 1–12 letters or digits, default `Golfer`; a few words
and reserved names like `admin` are refused with `bad_name`) → `201 { "playerId", "token", "name" }`. This is a **guest**.

🔒 `GET /v1/players/me` → `{ "playerId", "name", "pro", "guest" }`

🔒 `PATCH /v1/players/me` `{ "name": "Sossa" }` → `{ "playerId", "name", "pro", "guest" }`

These stay for older clients; `GET /v1/account` has more.

## Daily round

The game's ranked flow maps onto three calls.

**1. At the first tee** (where the game sets `save.ticket`):

🔒 `POST /v1/daily/:day/start` `{ "tz": 780 }` (or send the header `X-FL-TZ: 780` instead)
→ `201` new, or `200` with `"resumed": true` if already started:

```json
{ "ticketId": "…", "day": 2, "physics": "web-5", "startedAt": 1765843200000, "tz": 780, "deadline": 1765882800000, "resumed": false,
  "progress": [], "week": 1, "par": 7, "holes": [{ "slot": 1, "par": 4 }, { "slot": 2, "par": 3 }] }
```

`progress` holds the shots already recorded, one array per hole; a resumed round should replay them with
`FL.replayRound`. `zone` is the account's stored time zone, if any.

**Which offset counts.** If the account has a stored time zone, its current offset is used and `tz` is
ignored. If not, and the game sends a zone name (`X-FL-Zone: Pacific/Auckland`, or `"zone"` in the body),
that zone is stored and used. Otherwise `tz` / `X-FL-TZ` as before. `400 bad_tz` means the offset is missing or not a real one. `409 already_played` means the
day's round is in. `409 day_closed` means `:day` isn't today at that offset (new rounds) or the deadline has
passed (started rounds). The offset is stored on the ticket; a resume ignores any new one.

`deadline` is when this player's round must be in: their local midnight at the end of the day, plus 12 hours
for Pro. Show it as a countdown. After midnight a free player gets `402 pro_required` from `progress` and
`submit` while the extra 12 hours are still running, which is the moment to offer Pro. Nobody can *start*
a day's round after their local day ends, Pro included.

**2. After every shot (optional, recommended):**

🔒 `PUT /v1/daily/:day/progress` `{ "ticketId", "holes": [[shot, shot], [shot]] }` → `{ "ok": true, "recorded": [2, 1] }`

Send the whole of `save.ticket.holes` each time. Shots already recorded can't change (`409 progress_rewound`),
which is what stops a player reloading to retake a bad shot. If the call fails (offline), carry on and send
the next one; the final submit is what counts.

**3. At the result screen:**

🔒 `POST /v1/daily/:day/submit`

```json
{ "ticketId": "…", "physics": "web-5",
  "holes": [ { "slot": 1, "shots": [ … ] }, { "slot": 2, "shots": [ … ] } ] }
```

This is the game's "Copy replay data" object plus `ticketId`. Each hole's shots must end exactly where
the hole ends (holed or 10 strokes). Answer, `201`:

```json
{ "day": 2, "total": 8, "par": 7, "toPar": 1,
  "holes": [ { "n": 2, "slot": 1, "par": 4, "strokes": 5, "holed": true, "penalties": 0, "score": 5 }, … ],
  "physics": "web-5", "submittedAt": 1765843200000,
  "rank": 12, "players": 140, "topPercent": 9 }
```

Show the server's `total`, not the client's, if they ever differ. Submitting again gives `409 already_played`
with the stored result under `round`.

🔒 `GET /v1/daily/:day/me` → the same object, or `404 not_played`.

`GET /v1/daily/:day` → `{ "day", "week", "par", "holes": [{ "slot", "par" }, …] }`

## Daily leaderboard

`GET /v1/daily/:day/leaderboard?limit=50&offset=0` (limit up to 200)

```json
{ "day": 2, "week": 1, "par": 7, "holes": [ … ], "players": 140,
  "spread": { "6": 3, "7": 21, "8": 50, "9": 40, "10": 26 },
  "entries": [ { "rank": 1, "name": "Ann", "total": 6, "toPar": -1, "holes": [3, 3], "you": false }, … ],
  "me": { …the player's own result as from submit, or null } }
```

`spread` (total → players) replaces the simulated bot field in the result screen's chart once there are
enough real players. Days after the latest open day answer `400`, so tomorrow's holes stay secret.

## Weekly leaderboard

`GET /v1/weekly/:day/leaderboard?limit=50`, where `:day` is any day in the week (weeks run Monday to Sunday)

```json
{ "weekStart": 7, "weekEnd": 13, "days": [7, 8, 9, 10, 11, 12, 13],
  "closedDays": [7, 8], "missedDayPenalty": 4, "players": 52,
  "entries": [ { "rank": 1, "name": "Ann", "score": -3, "toPar": -3, "played": 3, "missed": 0,
                 "days": [-1, 0, -2, null, null, null, null], "you": false }, … ],
  "me": { …your entry, or null } }
```

Ranked by `score` = `toPar` + `missed` × `missedDayPenalty`. `days` is strokes to par for each day, `null` where
not played. Only days in `closedDays` (past every deadline in every time zone, Pro included) count as missed, at +5 each by default.

## The Back 18

A Back 18 is 18 holes: days `start − 8` to `start`, two holes each, in that order (`back18List(start)` in `ui.js`).
`start` must be at least 9, and every day in it must have ended in every time zone.

🔒 `POST /v1/back18` — play it and make a challenge

```json
{ "start": 12, "physics": "web-5",
  "holes": [ { "n": 4, "slot": 1, "shots": [ … ] }, { "n": 4, "slot": 2, "shots": [ … ] }, … 18 in all ] }
```

`n` and `slot` are optional but checked if sent. Answer, `201`:

```json
{ "code": "B18-7KQ2MX", "start": 12, "total": 80, "par": 72, "toPar": 8, "holes": [ … 18 hole results ],
  "legacyCode": "FL18-12-4.3.5…-Dan", "challenge": { …as GET below } }
```

Share `code`. `legacyCode` is the game's existing offline code, for players who aren't online.

`GET /v1/back18/:code` (case doesn't matter; O reads as 0, I and L as 1)

```json
{ "code": "B18-7KQ2MX", "start": 12, "days": [4, 12], "owner": "Dan", "createdAt": 1765843200000, "players": 3,
  "entries": [ { "rank": 1, "name": "Ann", "total": 78, "toPar": 6, "holes": [ … 18 scores ], "owner": false, "you": false }, … ] }
```

The game can use `entries` with `owner: true` as the card to play against, in place of a parsed FL18 code.

🔒 `POST /v1/back18/:code/rounds` — take the challenge on. Body as above without `start` (the challenge sets it).
→ `201 { "code", "total", "par", "toPar", "holes", "challenge": { … } }`. One round per player per challenge
(`409 already_played`).

## Accounts

A guest (from `POST /v1/players`) is a player with no email. Signing in with a **new** email from a guest
turns that guest into the account. Signing in to an email that **already** has an account moves the
device to that account; the guest's rounds stay with the guest (`guestLeftBehind: true`). Every sign-in
answers with a new `token` and the account:

```json
{ "token": "…", "playerId": "…", "name": "Dan", "created": false, "upgraded": true, "guestLeftBehind": false,
  "account": { …as GET /v1/account } }
```

### Email code or link (also makes accounts)

`POST /v1/auth/email/start` `{ "email", "password"?, "name"? }` (🔒 optional: send the guest's token so it
can be upgraded) → `202 { "sent": true, "expiresIn": 900 }`, whether or not the address has an account.
The email has a 6-digit code and, when the server has `APP_URL`, a link to `APP_URL?login=<token>`.
`password` (8–200 characters) is set only if this makes a new account. A new code replaces the old one.

`POST /v1/auth/email/verify` `{ "email", "code" }` or `{ "token" }` (from the link) → the sign-in answer
above. `400 bad_code` if wrong, used, replaced or older than 15 minutes; 5 wrong codes kill it.
The game should read `?login=` on load, call this, and remove it from the address bar.

### Password

`POST /v1/auth/password/login` `{ "email", "password" }` → the sign-in answer, or `401 bad_credentials`.

🔒 `POST /v1/account/password` `{ "password", "currentPassword"? }` → `{ "ok": true }`. Needs an email account.
`currentPassword` is needed if one is set, unless the session is under 15 minutes old (that is how a
forgotten password is reset: sign in with an email code, then set a new one). Signs out other devices.

🔒 `DELETE /v1/account/password` → `{ "ok": true }` (sign in by email or passkey only).

### Passkeys

Only when the server has `WEBAUTHN_RP_ID`. All binary values are base64url strings; convert to
`ArrayBuffer` for `navigator.credentials` and back (see `web/src/account.js`).

`POST /v1/auth/passkey/options` `{ "kind": "register" }` (🔒, email accounts only) or `{}` (sign in)
→ `{ "challengeId", "publicKey": { …options for navigator.credentials.create or .get } }`. 5 minutes, one use.

🔒 `POST /v1/auth/passkey/register` `{ "challengeId", "name"?, "credential": { "id", "rawId", "type", "transports",
"response": { "clientDataJSON", "attestationObject" } } }` → `201 { "passkey": { "id", "name", "createdAt" }, "account" }`

`POST /v1/auth/passkey/login` `{ "challengeId", "credential": { "id", "rawId", "type",
"response": { "clientDataJSON", "authenticatorData", "signature", "userHandle" } } }` → the sign-in answer.

🔒 `GET /v1/account/passkeys` → `{ "passkeys": [ { "id", "name", "transports", "createdAt", "lastUsedAt" } ] }`;
🔒 `DELETE /v1/account/passkeys/:id`.

### Profile

🔒 `GET /v1/account`

```json
{ "playerId": "…", "name": "Dan", "guest": false, "email": "dan@example.com", "hasPassword": true, "passkeys": 1,
  "tz": "Pacific/Auckland", "tzChangeableAt": 1766448000000,
  "pro": true, "entitlements": ["pro"], "features": ["back18", "extra_time", "character_creator"],
  "createdAt": 1765843200000, "session": { "method": "email", "createdAt": 1765843200000 } }
```

`features` is what the game should unlock (with `PRO_REQUIRED` off, that's everything).

🔒 `PATCH /v1/account` `{ "name"?, "tz"? }` → the account. `tz` is an IANA zone name. The first one is free;
after that it can change once every 7 days (`409 tz_locked` with `tzChangeableAt`).

🔒 `POST /v1/account/email` `{ "email" }` → `202`. Sends a code to the new address; verify it with
`POST /v1/auth/email/verify`, which answers `{ "changed": true, "email" }`. The old address gets a notice.

### Devices

🔒 `GET /v1/account/sessions` → `{ "sessions": [ { "id", "method", "label": "Chrome on Android", "createdAt", "lastSeenAt", "expiresAt", "current" } ] }`

🔒 `DELETE /v1/account/sessions/:id` · 🔒 `POST /v1/auth/logout` (this device) · 🔒 `POST /v1/auth/logout-all`

### Your data

🔒 `GET /v1/account/export` → a JSON download of everything stored about the player.

🔒 `DELETE /v1/account` `{ "confirm": "DELETE" }` → `{ "deleted": true }`. An email account needs a sign-in
from the last 15 minutes (`403 reauth_required`). Rounds, cards, devices, passkeys, Pro and email go;
the address can sign up again.

### Pro: checkout and the payment webhook (placeholder)

🔒 `POST /v1/payments/checkout` `{ "sku": "pro" }` → `{ "url" }` to send the player to. Email accounts only
(`403 account_required`); `409 already_owned`; `501 payments_not_configured` until `CHECKOUT_URL` is set.

`POST /v1/payments/webhook`, from your payment handler, not the game. Off (`503`) until
`PAYMENT_WEBHOOK_SECRET` is set. Header `X-FL-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`,
within 5 minutes. Body:

```json
{ "id": "evt_123", "type": "entitlement.granted", "playerId": "…", "sku": "pro", "ref": "pi_456" }
```

`type` is `entitlement.granted` or `entitlement.revoked` (revokes the grant with the same `ref`, or all of
that `sku`). `sku` is `pro`, `back18`, `extra_time` or `character_creator`. An `id` seen before answers
`{ "ok": true, "duplicate": true }` and changes nothing, so retries are safe.

## Admin

With `Authorization: Bearer <ADMIN_TOKEN>`; off unless the server has `ADMIN_TOKEN` set. For support and testers.

`POST /v1/admin/players/:playerId/pro` `{ "pro": true }` (or `false` to revoke).

`POST /v1/admin/players/:playerId/entitlements` `{ "key": "character_creator", "grant": true }` → `{ "playerId", "entitlements" }`.

## Wiring it into the game (sketch)

1. On load: if no token, `POST /v1/players`; keep `{ playerId, token }` in `save.server`. Fetch `/v1/health`.
   Keep `TODAY = FL.holeNumberFor(new Date())`; send `tz` (or `X-FL-TZ`) on `start` and count down to `deadline`.
2. `startRound('daily', …, true)`: call `start`; if `progress` comes back non-empty, use it in place of `save.ticket.holes`.
3. Each `takeShot` in a ranked round: `PUT progress` with `save.ticket.holes` (fire and forget).
4. `finishRound`: `submit`; show `rank`, `players` and `topPercent`; draw the chart from the leaderboard's `spread`
   when `players` ≥ 30 or so, else keep the bot field.
5. Home screen "This week": `GET /v1/weekly/:TODAY/leaderboard`.
6. `showBack18End`: `POST /v1/back18` (or `/rounds` when playing a code) and show the `B18-` code next to the FL18 one.
   "Take the challenge": accept either code; a `B18-` code looks up `start` and the owner's card with `GET /v1/back18/:code`.
