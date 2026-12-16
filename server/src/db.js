'use strict';
// SQLite storage through Node's built-in node:sqlite. One file, no server, easy to back up.
// The schema version lives in PRAGMA user_version:
//   1  the first server (anonymous players, one token each)
//   2  accounts: sessions, email/password/passkey login, entitlements, payment events
const { DatabaseSync } = require('node:sqlite');

const VERSION = 2;

const PLAYERS = `
CREATE TABLE IF NOT EXISTS players (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  email             TEXT UNIQUE,           -- lower case; NULL for a guest
  email_verified_at INTEGER,
  password_hash     TEXT,                  -- scrypt$N$r$p$salt$hash, or NULL
  tz_name           TEXT,                  -- IANA zone, e.g. Pacific/Auckland
  tz_set_at         INTEGER,
  deleted_at        INTEGER                -- a deleted account keeps only its id and this
);`;

const SCHEMA = `
${PLAYERS}
-- One ranked attempt a day: a ticket is issued at the first tee and never re-issued.
CREATE TABLE IF NOT EXISTS tickets (
  id          TEXT PRIMARY KEY,
  player_id   TEXT NOT NULL REFERENCES players(id),
  day         INTEGER NOT NULL,
  physics     TEXT NOT NULL,
  tz          INTEGER NOT NULL,            -- player's UTC offset in minutes when they started
  progress    TEXT NOT NULL DEFAULT '[]',  -- shots reported so far, per hole
  started_at  INTEGER NOT NULL,
  UNIQUE (player_id, day)
);
CREATE TABLE IF NOT EXISTS daily_rounds (
  player_id   TEXT NOT NULL REFERENCES players(id),
  day         INTEGER NOT NULL,
  week        INTEGER NOT NULL,
  total       INTEGER NOT NULL,
  par         INTEGER NOT NULL,
  scores      TEXT NOT NULL,     -- JSON [hole1, hole2]
  replay      TEXT NOT NULL,     -- JSON of the verified shots, for re-checks
  physics     TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  PRIMARY KEY (player_id, day)
);
CREATE INDEX IF NOT EXISTS daily_by_day ON daily_rounds(day, total, submitted_at);
CREATE INDEX IF NOT EXISTS daily_by_week ON daily_rounds(week);
CREATE TABLE IF NOT EXISTS challenges (
  code        TEXT PRIMARY KEY,
  start_day   INTEGER NOT NULL,
  owner_id    TEXT NOT NULL REFERENCES players(id),
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS back18_rounds (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL REFERENCES challenges(code),
  player_id   TEXT NOT NULL REFERENCES players(id),
  total       INTEGER NOT NULL,
  par         INTEGER NOT NULL,
  scores      TEXT NOT NULL,
  replay      TEXT NOT NULL,
  physics     TEXT NOT NULL,
  submitted_at INTEGER NOT NULL,
  UNIQUE (code, player_id)
);
CREATE INDEX IF NOT EXISTS back18_by_code ON back18_rounds(code, total, submitted_at);

-- A signed-in device. Only the SHA-256 of the token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  player_id    TEXT NOT NULL REFERENCES players(id),
  token_hash   TEXT NOT NULL UNIQUE,
  method       TEXT NOT NULL,              -- guest | email | password | passkey
  label        TEXT NOT NULL DEFAULT '',   -- browser, from the User-Agent
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_by_player ON sessions(player_id);
-- Magic links and 6-digit codes. Only hashes are stored.
CREATE TABLE IF NOT EXISTS login_codes (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL,
  purpose      TEXT NOT NULL,              -- login | change
  player_id    TEXT,                       -- guest to upgrade (login) or account changing address (change)
  link_hash    TEXT NOT NULL UNIQUE,
  code_hash    TEXT NOT NULL,
  pending_password TEXT,                   -- for a new account made with a password
  name         TEXT,
  attempts     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_codes_by_email ON login_codes(email);
CREATE TABLE IF NOT EXISTS passkeys (
  id           TEXT PRIMARY KEY,           -- credential id, base64url
  player_id    TEXT NOT NULL REFERENCES players(id),
  public_key   BLOB NOT NULL,              -- SPKI DER
  alg          INTEGER NOT NULL,           -- COSE: -7 ES256, -257 RS256
  sign_count   INTEGER NOT NULL DEFAULT 0,
  transports   TEXT NOT NULL DEFAULT '[]',
  name         TEXT NOT NULL DEFAULT 'Passkey',
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS passkeys_by_player ON passkeys(player_id);
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id           TEXT PRIMARY KEY,
  challenge    TEXT NOT NULL,
  kind         TEXT NOT NULL,              -- register | login
  player_id    TEXT,
  expires_at   INTEGER NOT NULL
);
-- What a player has unlocked. key is 'pro' (the bundle) or a single feature.
CREATE TABLE IF NOT EXISTS entitlements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id    TEXT NOT NULL REFERENCES players(id),
  key          TEXT NOT NULL,
  source       TEXT NOT NULL,              -- payment | admin | legacy
  ref          TEXT,                       -- payment reference, for refunds
  granted_at   INTEGER NOT NULL,
  expires_at   INTEGER,
  revoked_at   INTEGER
);
CREATE INDEX IF NOT EXISTS entitlements_by_player ON entitlements(player_id);
CREATE TABLE IF NOT EXISTS payment_events (
  id           TEXT PRIMARY KEY,           -- the provider's event id; makes the webhook idempotent
  type         TEXT NOT NULL,
  player_id    TEXT,
  sku          TEXT,
  ref          TEXT,
  received_at  INTEGER NOT NULL,
  payload      TEXT NOT NULL
);
`;

// Version 1 had players(id, token_hash, name, pro, created_at). Move each token into a guest session
// and each pro flag into an entitlement, then rebuild players without those columns.
function migrateFrom1(db, now) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(SCHEMA.replace(PLAYERS, ''));
    const old = db.prepare('SELECT id, token_hash, pro, created_at FROM players').all();
    const ses = db.prepare(`INSERT INTO sessions (id, player_id, token_hash, method, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, 'guest', ?, ?, ?)`);
    const ent = db.prepare(`INSERT INTO entitlements (player_id, key, source, granted_at) VALUES (?, 'pro', 'legacy', ?)`);
    for (const p of old) {
      ses.run(require('crypto').randomUUID(), p.id, p.token_hash, p.created_at, now, now + 400 * 86400e3);
      if (p.pro) ent.run(p.id, now);
    }
    db.exec(PLAYERS.replace('IF NOT EXISTS players', 'players_v2'));
    db.exec('INSERT INTO players_v2 (id, name, created_at) SELECT id, name, created_at FROM players');
    db.exec('DROP TABLE players');
    db.exec('ALTER TABLE players_v2 RENAME TO players');
    db.exec(`PRAGMA user_version = ${VERSION}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
}

function openDb(file, now = Date.now()) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  let v = db.prepare('PRAGMA user_version').get().user_version;
  const hasPlayers = !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'players'`).get();
  if (v === 0 && hasPlayers) v = 1;
  if (v === 1) migrateFrom1(db, now);
  else if (v === 0) { db.exec(SCHEMA); db.exec(`PRAGMA user_version = ${VERSION}`); }
  else if (v > VERSION) throw new Error(`Database schema ${v} is newer than this server (${VERSION})`);
  db.exec(SCHEMA); // no-op when current; keeps indexes in place

  const q = sql => db.prepare(sql);
  const s = {
    insertPlayer: q('INSERT INTO players (id, name, created_at) VALUES (?, ?, ?)'),
    insertAccount: q('INSERT INTO players (id, name, created_at, email, email_verified_at, password_hash) VALUES (?, ?, ?, ?, ?, ?)'),
    player: q('SELECT * FROM players WHERE id = ?'),
    playerByEmail: q('SELECT * FROM players WHERE email = ? AND deleted_at IS NULL'),
    renamePlayer: q('UPDATE players SET name = ? WHERE id = ?'),
    setEmail: q('UPDATE players SET email = ?, email_verified_at = ? WHERE id = ?'),
    setPassword: q('UPDATE players SET password_hash = ? WHERE id = ?'),
    setTz: q('UPDATE players SET tz_name = ?, tz_set_at = ? WHERE id = ?'),
    tombstone: q(`UPDATE players SET name = 'Deleted', email = NULL, email_verified_at = NULL, password_hash = NULL, tz_name = NULL, tz_set_at = NULL, deleted_at = ? WHERE id = ?`),

    insertSession: q('INSERT INTO sessions (id, player_id, token_hash, method, label, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    sessionByToken: q(`SELECT s.id AS sid, s.method, s.created_at AS session_created_at, s.last_seen_at, s.expires_at, p.*
                       FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ?`),
    touchSession: q('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?'),
    sessions: q('SELECT id, method, label, created_at, last_seen_at, expires_at FROM sessions WHERE player_id = ? ORDER BY last_seen_at DESC'),
    deleteSession: q('DELETE FROM sessions WHERE id = ? AND player_id = ?'),
    deleteSessions: q('DELETE FROM sessions WHERE player_id = ?'),
    deleteOtherSessions: q('DELETE FROM sessions WHERE player_id = ? AND id != ?'),

    insertCode: q(`INSERT INTO login_codes (id, email, purpose, player_id, link_hash, code_hash, pending_password, name, created_at, expires_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    codeByLink: q('SELECT * FROM login_codes WHERE link_hash = ?'),
    latestCode: q('SELECT * FROM login_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1'),
    codeAttempt: q('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?'),
    deleteCode: q('DELETE FROM login_codes WHERE id = ?'),
    deleteCodesFor: q('DELETE FROM login_codes WHERE email = ?'),

    insertPasskey: q('INSERT INTO passkeys (id, player_id, public_key, alg, sign_count, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    passkey: q('SELECT * FROM passkeys WHERE id = ?'),
    passkeys: q('SELECT id, name, transports, created_at, last_used_at FROM passkeys WHERE player_id = ? ORDER BY created_at'),
    usePasskey: q('UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?'),
    deletePasskey: q('DELETE FROM passkeys WHERE id = ? AND player_id = ?'),
    insertChallengeWA: q('INSERT INTO webauthn_challenges (id, challenge, kind, player_id, expires_at) VALUES (?, ?, ?, ?, ?)'),
    challengeWA: q('SELECT * FROM webauthn_challenges WHERE id = ?'),
    deleteChallengeWA: q('DELETE FROM webauthn_challenges WHERE id = ?'),

    entitlements: q('SELECT * FROM entitlements WHERE player_id = ? ORDER BY granted_at'),
    activeEntitlements: q('SELECT key FROM entitlements WHERE player_id = ? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)'),
    grant: q('INSERT INTO entitlements (player_id, key, source, ref, granted_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)'),
    revokeKey: q('UPDATE entitlements SET revoked_at = ? WHERE player_id = ? AND key = ? AND revoked_at IS NULL'),
    revokeRef: q('UPDATE entitlements SET revoked_at = ? WHERE player_id = ? AND ref = ? AND revoked_at IS NULL'),
    paymentEvent: q('SELECT * FROM payment_events WHERE id = ?'),
    insertPaymentEvent: q('INSERT INTO payment_events (id, type, player_id, sku, ref, received_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    paymentEvents: q('SELECT id, type, sku, ref, received_at FROM payment_events WHERE player_id = ? ORDER BY received_at'),

    ticket: q('SELECT * FROM tickets WHERE player_id = ? AND day = ?'),
    insertTicket: q('INSERT INTO tickets (id, player_id, day, physics, tz, started_at) VALUES (?, ?, ?, ?, ?, ?)'),
    setProgress: q('UPDATE tickets SET progress = ? WHERE id = ?'),

    round: q('SELECT * FROM daily_rounds WHERE player_id = ? AND day = ?'),
    insertRound: q(`INSERT INTO daily_rounds (player_id, day, week, total, par, scores, replay, physics, submitted_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    dayCount: q('SELECT COUNT(*) AS n FROM daily_rounds WHERE day = ?'),
    daySpread: q('SELECT total, COUNT(*) AS n FROM daily_rounds WHERE day = ? GROUP BY total ORDER BY total'),
    dayBetter: q('SELECT COUNT(*) AS n FROM daily_rounds WHERE day = ? AND total < ?'),
    dayPage: q(`SELECT r.player_id, p.name, r.total, r.par, r.scores, r.submitted_at
                FROM daily_rounds r JOIN players p ON p.id = r.player_id
                WHERE r.day = ? ORDER BY r.total, r.submitted_at LIMIT ? OFFSET ?`),
    weekRounds: q(`SELECT r.player_id, p.name, r.day, r.total, r.par
                   FROM daily_rounds r JOIN players p ON p.id = r.player_id WHERE r.week = ?`),

    insertChallenge: q('INSERT INTO challenges (code, start_day, owner_id, created_at) VALUES (?, ?, ?, ?)'),
    challenge: q(`SELECT c.code, c.start_day, c.owner_id, c.created_at, p.name AS owner_name
                  FROM challenges c JOIN players p ON p.id = c.owner_id WHERE c.code = ?`),
    back18Round: q('SELECT * FROM back18_rounds WHERE code = ? AND player_id = ?'),
    insertBack18: q(`INSERT INTO back18_rounds (code, player_id, total, par, scores, replay, physics, submitted_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    back18Board: q(`SELECT b.player_id, p.name, b.total, b.par, b.scores, b.submitted_at
                    FROM back18_rounds b JOIN players p ON p.id = b.player_id
                    WHERE b.code = ? ORDER BY b.total, b.submitted_at LIMIT ?`),

    // for export and deletion
    myRounds: q('SELECT day, total, par, scores, replay, physics, submitted_at FROM daily_rounds WHERE player_id = ? ORDER BY day'),
    myTickets: q('SELECT day, tz, started_at FROM tickets WHERE player_id = ? ORDER BY day'),
    myBack18: q('SELECT code, total, par, scores, replay, physics, submitted_at FROM back18_rounds WHERE player_id = ? ORDER BY submitted_at'),
    myChallenges: q('SELECT code, start_day, created_at FROM challenges WHERE owner_id = ? ORDER BY created_at'),
  };
  // Everything a deleted account leaves behind goes, except the id (other players' Back 18
  // challenges may point at it as owner; it now shows as "Deleted").
  const wipe = ['daily_rounds', 'tickets', 'back18_rounds', 'sessions', 'passkeys', 'entitlements', 'webauthn_challenges']
    .map(t => q(`DELETE FROM ${t} WHERE player_id = ?`));
  s.wipePlayer = { run: id => { for (const w of wipe) w.run(id); } };
  s.wipeCodes = q('DELETE FROM login_codes WHERE player_id = ?');
  const purge = [
    q('DELETE FROM login_codes WHERE expires_at < ?'),
    q('DELETE FROM webauthn_challenges WHERE expires_at < ?'),
    q('DELETE FROM sessions WHERE expires_at < ?'),
  ];
  return {
    db, s,
    purgeExpired: now => { for (const p of purge) p.run(now); },
    tx: fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    close: () => db.close(),
  };
}

module.exports = { openDb, VERSION };
