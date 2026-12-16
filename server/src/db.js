'use strict';
// SQLite storage through Node's built-in node:sqlite. One file, no server, easy to back up.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS players (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  pro         INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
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
`;

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const q = sql => db.prepare(sql);
  const s = {
    insertPlayer: q('INSERT INTO players (id, token_hash, name, created_at) VALUES (?, ?, ?, ?)'),
    playerByToken: q('SELECT id, name, pro FROM players WHERE token_hash = ?'),
    renamePlayer: q('UPDATE players SET name = ? WHERE id = ?'),
    setPro: q('UPDATE players SET pro = ? WHERE id = ?'),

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
  };
  return { db, s, tx: fn => { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }, close: () => db.close() };
}

module.exports = { openDb };
