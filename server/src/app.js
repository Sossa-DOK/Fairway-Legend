'use strict';
const crypto = require('crypto');
const FL = require('./core');
const days = require('./days');
const { VerifyError, verifyDaily, verifyBack18, legacyCode } = require('./verify');
const { openDb } = require('./db');
const { makeNameCheck } = require('./names');
const { canonZone, zoneOffset } = require('./zones');
const { registerAccounts, FEATURES, SKUS, TZ_LOCK } = require('./accounts');
const { WebAuthnError } = require('./webauthn');
const { createMailer } = require('./mailer');

const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  // fields are added to the error body, e.g. { round } on already_played
  constructor(status, code, message, fields) { super(message || code); this.status = status; this.code = code; this.fields = fields; }
}
const bad = (code, msg) => new HttpError(400, code, msg);

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
function newCode() { let s = ''; for (let i = 0; i < 6; i++) s += CODE_ALPHABET[crypto.randomInt(32)]; return 'B18-' + s; }
function normCode(c) {
  const s = String(c || '').toUpperCase().replace(/^B18-?/, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{6}$/.test(s) ? 'B18-' + s : null;
}
function intParam(v, name, lo, hi) {
  if (!/^-?\d+$/.test(String(v))) throw bad('bad_param', `${name} must be a whole number`);
  const n = Number(v);
  if (n < lo || n > hi) throw bad('bad_param', `${name} must be between ${lo} and ${hi}`);
  return n;
}
const holeScores = c => c.holes.map(h => ({ n: h.n, slot: h.slot, par: h.par, strokes: h.strokes, holed: h.holed, penalties: h.penalties, score: h.score }));
const replayOf = c => JSON.stringify(c.holes.map(h => ({ n: h.n, slot: h.slot, shots: h.shots })));

// Small in-memory fixed-window limiter. Good enough for one process; see README for more.
function limiter() {
  const hits = new Map();
  return (key, max, windowMs, now) => {
    let w = hits.get(key);
    if (!w || now >= w.reset) { w = { n: 0, reset: now + windowMs }; hits.set(key, w); }
    if (hits.size > 50000) for (const [k, v] of hits) if (now >= v.reset) hits.delete(k);
    return ++w.n <= max;
  };
}

function createApp(opts = {}) {
  const cfg = {
    dbFile: opts.dbFile || ':memory:',
    now: opts.now || (() => Date.now()),
    corsOrigins: opts.corsOrigins || ['*'],
    trustProxy: !!opts.trustProxy,
    proRequired: !!opts.proRequired,       // off: Pro features are free for everyone
    weekMissedPenalty: opts.weekMissedPenalty ?? 5,
    adminToken: opts.adminToken || '',
    appUrl: opts.appUrl ? new URL(opts.appUrl).toString() : '',      // the game's page; sign-in links point here
    webauthn: opts.webauthn && opts.webauthn.rpId ? { rpName: 'Fairway Legend', ...opts.webauthn } : null, // { rpId, origins: [] }
    checkoutUrl: opts.checkoutUrl || '',
    paymentWebhookSecret: opts.paymentWebhookSecret || '',
    guestSessionDays: opts.guestSessionDays || 400,
    sessionDays: opts.sessionDays || 90,
    rateLimits: Object.assign({
      players: [20, 3600e3], writes: [120, 60e3], reads: [600, 60e3],
      mailIp: [10, 3600e3], mailTo: [5, 3600e3],           // sign-in emails, per address and per IP
      verifyIp: [30, 900e3], pwIp: [20, 900e3], pwTo: [10, 900e3], passkeyIp: [60, 900e3],
    }, opts.rateLimits),
  };
  const store = openDb(cfg.dbFile, cfg.now()), s = store.s;
  const allow = limiter();
  const mailer = opts.mailer || createMailer({});
  const nameCheck = makeNameCheck(opts.nameBlocklist || []);
  function cleanName(v) {
    if (v === undefined || v === null || v === '') return 'Golfer';
    const why = nameCheck(v);
    if (why) throw bad('bad_name', why);
    return v;
  }
  function limit(key, kind, now) {
    const [max, win] = cfg.rateLimits[kind];
    if (!allow(kind + ':' + key, max, win, now)) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a while and try again');
  }

  // ---------- sessions ----------
  const ttl = method => (method === 'guest' ? cfg.guestSessionDays : cfg.sessionDays) * 86400e3;
  function newSession(playerId, method, req, now) {
    const token = crypto.randomBytes(32).toString('base64url');
    const ua = String((req && req.headers && req.headers['user-agent']) || '');
    const label = (/(Edg|Firefox|Chrome|Safari)\//.exec(ua) || [])[1] || '';
    const os = (/(Windows|Android|iPhone|iPad|Mac OS X|Linux)/.exec(ua) || [])[1] || '';
    s.insertSession.run(crypto.randomUUID(), playerId, sha256(token), method, [label.replace('Edg', 'Edge'), os.replace('Mac OS X', 'Mac')].filter(Boolean).join(' on '), now, now, now + ttl(method));
    return token;
  }
  // The signed-in player (a players row plus sid, method, session_created_at), or null.
  function auth(req, required = true) {
    const now = req.now ?? cfg.now();
    const m = /^Bearer\s+(\S+)$/i.exec((req.headers && req.headers.authorization) || '');
    let p = m && m[1].length < 200 ? s.sessionByToken.get(sha256(m[1])) : null;
    if (p && (p.expires_at <= now || p.deleted_at)) p = null;
    if (p && now - p.last_seen_at > 3600e3) s.touchSession.run(now, now + ttl(p.method), p.sid); // sliding expiry
    if (!p && required) throw new HttpError(401, 'unauthorized', 'Sign in first: send Authorization: Bearer <token>');
    return p || null;
  }
  // Features unlocked by entitlements ('pro' unlocks them all).
  function features(p, now) {
    const f = new Set();
    for (const e of s.activeEntitlements.all(p.id, now)) { if (e.key === 'pro') FEATURES.forEach(x => f.add(x)); else f.add(e.key); }
    return f;
  }
  const hasFeature = (p, f, now) => !cfg.proRequired || features(p, now ?? cfg.now()).has(f);
  function accountOut(p, now) {
    const f = features(p, now), keys = [...new Set(s.activeEntitlements.all(p.id, now).map(e => e.key))];
    return {
      playerId: p.id, name: p.name, guest: !p.email, email: p.email || null, hasPassword: !!p.password_hash,
      passkeys: s.passkeys.all(p.id).length, tz: p.tz_name || null, tzChangeableAt: p.tz_name ? p.tz_set_at + TZ_LOCK : null,
      pro: keys.includes('pro'), entitlements: keys, features: cfg.proRequired ? [...f] : FEATURES.slice(),
      createdAt: p.created_at, session: { method: p.method, createdAt: p.session_created_at },
    };
  }
  function dayInfo(n) {
    const h1 = FL.getHole(n, 1), h2 = FL.getHole(n, 2);
    return { day: n, week: days.weekStart(n), par: h1.par + h2.par, holes: [{ slot: 1, par: h1.par }, { slot: 2, par: h2.par }] };
  }
  // Latest time this ticket's round can still be played and submitted: the end of the player's
  // local day, plus the Pro extra time.
  const deadline = (t, p, now) => days.localDayEnd(t.day, t.tz) + (hasFeature(p, 'extra_time', now) ? days.PRO_EXTRA_MS : 0);
  function checkOpen(t, p, now) {
    if (now >= deadline(t, p, now)) {
      const proLate = !hasFeature(p, 'extra_time', now) && now < days.localDayEnd(t.day, t.tz) + days.PRO_EXTRA_MS;
      throw new HttpError(proLate ? 402 : 409, proLate ? 'pro_required' : 'day_closed',
        proLate ? `Day ${t.day} ended at your midnight. Pro players get 12 more hours to finish` : `Day ${t.day} is closed`);
    }
  }
  function standing(day, total) {
    const players = s.dayCount.get(day).n, better = s.dayBetter.get(day, total).n;
    const ties = s.daySpread.all(day).find(r => r.total === total);
    const t = ties ? ties.n : 0;
    return { rank: better + 1, players, topPercent: players ? Math.max(1, Math.round(100 * (better + t / 2) / players)) : 100 };
  }
  function roundOut(r) {
    const st = standing(r.day, r.total);
    return { day: r.day, total: r.total, par: r.par, toPar: r.total - r.par, holes: JSON.parse(r.scores), physics: r.physics, submittedAt: r.submitted_at, ...st };
  }

  // ---------- handlers ----------
  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn });

  route('GET', '/v1/health', ({ now }) => {
    return { ok: true, physics: FL.PHYS_VERSION, serverTime: now, newestDay: days.newestDay(now), tzRange: [days.MIN_TZ, days.MAX_TZ], proExtraHours: days.PRO_EXTRA_MS / 3600e3, proRequired: cfg.proRequired,
      accounts: { email: true, emailLinks: !!cfg.appUrl, password: true, passkeys: !!cfg.webauthn, rpId: cfg.webauthn ? cfg.webauthn.rpId : null, checkout: !!cfg.checkoutUrl } };
  });

  // A guest: no email, one session. POST /v1/auth/email/start upgrades it into an account.
  route('POST', '/v1/players', ({ req, body, now }) => {
    const name = cleanName(body.name);
    const id = crypto.randomUUID();
    s.insertPlayer.run(id, name, now);
    return [201, { playerId: id, token: newSession(id, 'guest', req, now), name }];
  });
  const meOut = (p, now) => { const a = accountOut(p, now); return { playerId: a.playerId, name: a.name, pro: a.pro, guest: a.guest }; };
  route('GET', '/v1/players/me', ({ req, now }) => meOut(auth(req), now));
  route('PATCH', '/v1/players/me', ({ req, body, now }) => {
    const p = auth(req), name = cleanName(body.name);
    s.renamePlayer.run(name, p.id);
    return meOut({ ...p, name }, now);
  });

  // Daily round: start (ticket) -> progress (optional, after every shot) -> submit
  route('GET', '/v1/daily/:day', ({ params, now }) => {
    const n = intParam(params.day, 'day', 1, days.newestDay(now));
    return dayInfo(n);
  });
  route('POST', '/v1/daily/:day/start', ({ req, params, body, now }) => {
    const p = auth(req);
    const n = intParam(params.day, 'day', 1, 1e6);
    if (s.round.get(p.id, n)) throw new HttpError(409, 'already_played', 'You have already played this day');
    let t = s.ticket.get(p.id, n), resumed = !!t;
    // A new round can only start on the player's own local day; a started one can be resumed until
    // its deadline, which is fixed by the offset given at the start.
    if (t) checkOpen(t, p, now);
    else {
      // The offset comes from the account's stored time zone when it has one (it can change once a
      // week). Otherwise from the zone the game sends (X-FL-Zone or body.zone), which is then stored;
      // otherwise from the bare offset (body.tz or X-FL-TZ), as before accounts.
      let zone = p.tz_name;
      if (!zone) {
        zone = canonZone(body.zone !== undefined ? body.zone : req.headers['x-fl-zone']);
        if (zone && days.isTz(zoneOffset(zone, now))) s.setTz.run(zone, now, p.id); else zone = null;
      }
      const hdr = req.headers['x-fl-tz'];
      const tz = zone ? zoneOffset(zone, now) : body.tz !== undefined ? body.tz : (hdr !== undefined && /^[+-]?\d+$/.test(hdr) ? Number(hdr) : undefined);
      if (!days.isTz(tz)) throw bad('bad_tz', `Send tz (or X-FL-TZ): the UTC offset in minutes, a multiple of 15 from ${days.MIN_TZ} to ${days.MAX_TZ}`);
      const today = days.localDay(now, tz);
      if (n !== today) throw new HttpError(409, 'day_closed', `${zone ? `In ${zone} (your account's time zone)` : `At UTC${tz < 0 ? '-' : '+'}${Math.abs(tz) / 60}`} it is day ${today}. Day ${n} is not open`);
      s.insertTicket.run(crypto.randomUUID(), p.id, n, FL.PHYS_VERSION, tz, now);
      t = s.ticket.get(p.id, n);
    }
    return [resumed ? 200 : 201, { ticketId: t.id, day: n, physics: t.physics, startedAt: t.started_at, tz: t.tz, deadline: deadline(t, p, now), zone: s.player.get(p.id).tz_name || null, progress: JSON.parse(t.progress), resumed, ...dayInfo(n) }];
  });
  route('PUT', '/v1/daily/:day/progress', ({ req, params, body, now }) => {
    const p = auth(req), n = intParam(params.day, 'day', 1, 1e6);
    const t = s.ticket.get(p.id, n);
    if (!t || t.id !== body.ticketId) throw new HttpError(404, 'no_ticket', 'No ticket for this day; call start first');
    if (s.round.get(p.id, n)) throw new HttpError(409, 'already_played', 'This round is already submitted');
    checkOpen(t, p, now);
    const holes = body.holes;
    if (!Array.isArray(holes) || holes.length > 2 || !holes.every(h => Array.isArray(h) && h.length <= FL.MAX_STROKES)) throw bad('bad_progress', 'holes must be up to two arrays of shots');
    const old = JSON.parse(t.progress);
    // progress can only grow: no taking a shot back
    for (let i = 0; i < old.length; i++) {
      const a = old[i], b = holes[i] || [];
      if (b.length < a.length || a.some((x, k) => JSON.stringify(x) !== JSON.stringify(b[k]))) throw new HttpError(409, 'progress_rewound', `Hole ${i + 1}: shots already recorded cannot change`);
    }
    s.setProgress.run(JSON.stringify(holes), t.id);
    return { ok: true, recorded: holes.map(h => h.length) };
  });
  route('POST', '/v1/daily/:day/submit', ({ req, params, body, now }) => {
    const p = auth(req), n = intParam(params.day, 'day', 1, 1e6);
    const t = s.ticket.get(p.id, n);
    if (!t || t.id !== body.ticketId) throw new HttpError(404, 'no_ticket', 'No ticket for this day; call start first');
    const prev = s.round.get(p.id, n);
    if (prev) throw new HttpError(409, 'already_played', 'This round is already submitted', { round: roundOut(prev) });
    checkOpen(t, p, now);
    const c = verifyDaily(n, body);
    const prog = JSON.parse(t.progress);
    prog.forEach((shots, i) => {
      const got = c.holes[i].shots;
      if (shots.some((x, k) => JSON.stringify(x) !== JSON.stringify(got[k]))) throw new HttpError(409, 'progress_mismatch', `Hole ${i + 1} does not match the shots already recorded`);
    });
    store.tx(() => s.insertRound.run(p.id, n, days.weekStart(n), c.total, c.par, JSON.stringify(holeScores(c)), replayOf(c), FL.PHYS_VERSION, now));
    return [201, roundOut(s.round.get(p.id, n))];
  });
  route('GET', '/v1/daily/:day/me', ({ req, params }) => {
    const p = auth(req), n = intParam(params.day, 'day', 1, 1e6);
    const r = s.round.get(p.id, n);
    if (!r) throw new HttpError(404, 'not_played', 'No round for this day');
    return roundOut(r);
  });
  route('GET', '/v1/daily/:day/leaderboard', ({ req, params, query, now }) => {
    const n = intParam(params.day, 'day', 1, days.newestDay(now));
    const limit = query.limit ? intParam(query.limit, 'limit', 1, 200) : 50;
    const offset = query.offset ? intParam(query.offset, 'offset', 0, 1e7) : 0;
    const me = auth(req, false);
    const rows = s.dayPage.all(n, limit, offset);
    const spread = {}; for (const r of s.daySpread.all(n)) spread[r.total] = r.n;
    const entries = rows.map(r => ({ rank: s.dayBetter.get(n, r.total).n + 1, name: r.name, total: r.total, toPar: r.total - r.par, holes: JSON.parse(r.scores).map(h => h.score), you: !!me && me.id === r.player_id }));
    const mine = me && s.round.get(me.id, n);
    return { ...dayInfo(n), players: s.dayCount.get(n).n, spread, entries, me: mine ? roundOut(mine) : null };
  });

  route('GET', '/v1/weekly/:day/leaderboard', ({ req, params, query, now }) => {
    const n = intParam(params.day, 'day', 1, days.newestDay(now)), wk = days.weekStart(n);
    const limit = query.limit ? intParam(query.limit, 'limit', 1, 200) : 50;
    const me = auth(req, false);
    // A day is closed once nobody, Pro included, can still submit it; missed closed days cost the penalty.
    const weekDays = []; for (let d = wk; d < wk + 7; d++) weekDays.push(d);
    const closed = weekDays.filter(d => d >= 1 && days.closedForAll(d, now));
    const by = new Map();
    for (const r of s.weekRounds.all(wk)) {
      let e = by.get(r.player_id);
      if (!e) by.set(r.player_id, e = { id: r.player_id, name: r.name, days: {}, played: 0, total: 0, toPar: 0 });
      e.days[r.day] = r.total - r.par; e.played++; e.total += r.total; e.toPar += r.total - r.par;
    }
    const list = [...by.values()].map(e => {
      const missed = closed.filter(d => !(d in e.days)).length;
      return { e, missed, score: e.toPar + missed * cfg.weekMissedPenalty };
    }).sort((a, b) => a.score - b.score || b.e.played - a.e.played || a.e.name.localeCompare(b.e.name));
    let rank = 0;
    const ranked = list.map((x, i) => {
      if (i === 0 || x.score !== list[i - 1].score) rank = i + 1;
      return { rank, name: x.e.name, score: x.score, toPar: x.e.toPar, played: x.e.played, missed: x.missed, days: weekDays.map(d => d in x.e.days ? x.e.days[d] : null), you: !!me && me.id === x.e.id };
    });
    return { weekStart: wk, weekEnd: wk + 6, days: weekDays, closedDays: closed, missedDayPenalty: cfg.weekMissedPenalty, players: ranked.length, entries: ranked.slice(0, limit), me: me ? ranked.find(r => r.you) || null : null };
  });

  // ---------- the Back 18 ----------
  function checkPro(p) { if (!hasFeature(p, 'back18')) throw new HttpError(402, 'pro_required', 'The Back 18 needs Fairway Legend Pro'); }
  function challengeOut(code, me, limit = 100) {
    const c = s.challenge.get(code);
    if (!c) throw new HttpError(404, 'no_challenge', 'No challenge with that code');
    const rows = s.back18Board.all(code, limit);
    let rank = 0;
    const entries = rows.map((r, i) => {
      if (i === 0 || r.total !== rows[i - 1].total) rank = i + 1;
      return { rank, name: r.name, total: r.total, toPar: r.total - r.par, holes: JSON.parse(r.scores).map(h => h.score), owner: r.player_id === c.owner_id, you: !!me && me.id === r.player_id };
    });
    const start = c.start_day;
    return { code, start, days: [start - 8, start], owner: c.owner_name, createdAt: c.created_at, players: entries.length, entries };
  }
  function back18Start(v, now) {
    let max = days.newestDay(now); while (max >= 1 && now < days.localDayEnd(max, days.MIN_TZ)) max--; // every day in it must be over in every time zone
    return intParam(v, 'start', 9, max);
  }
  route('POST', '/v1/back18', ({ req, body, now }) => {
    const p = auth(req); checkPro(p);
    const start = back18Start(body.start, now);
    const c = verifyBack18(start, body);
    const code = store.tx(() => {
      let code; do code = newCode(); while (s.challenge.get(code));
      s.insertChallenge.run(code, start, p.id, now);
      s.insertBack18.run(code, p.id, c.total, c.par, JSON.stringify(holeScores(c)), replayOf(c), FL.PHYS_VERSION, now);
      return code;
    });
    return [201, { code, start, total: c.total, par: c.par, toPar: c.toPar, holes: holeScores(c), legacyCode: legacyCode(start, c, p.name), challenge: challengeOut(code, p) }];
  });
  route('GET', '/v1/back18/:code', ({ req, params }) => {
    const code = normCode(params.code);
    if (!code) throw new HttpError(404, 'no_challenge', 'No challenge with that code');
    return challengeOut(code, auth(req, false));
  });
  route('POST', '/v1/back18/:code/rounds', ({ req, params, body, now }) => {
    const p = auth(req); checkPro(p);
    const code = normCode(params.code), ch = code && s.challenge.get(code);
    if (!ch) throw new HttpError(404, 'no_challenge', 'No challenge with that code');
    if (s.back18Round.get(code, p.id)) throw new HttpError(409, 'already_played', 'You have already played this challenge');
    const c = verifyBack18(ch.start_day, body);
    s.insertBack18.run(code, p.id, c.total, c.par, JSON.stringify(holeScores(c)), replayOf(c), FL.PHYS_VERSION, now);
    return [201, { code, total: c.total, par: c.par, toPar: c.toPar, holes: holeScores(c), challenge: challengeOut(code, p) }];
  });

  // ---------- accounts, sessions, entitlements, payments ----------
  registerAccounts({ route, s, store, cfg, HttpError, bad, auth, newSession, limit, cleanName, mailer, features, accountOut });

  // Manual grants (support, testers, refunds by hand). Disabled unless ADMIN_TOKEN is set.
  function admin(req) {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    const ok = cfg.adminToken && m && m[1].length === cfg.adminToken.length && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(cfg.adminToken));
    if (!ok) throw new HttpError(403, 'forbidden', 'Admin only');
  }
  function adminGrant(id, key, grant, now) {
    const p = s.player.get(id);
    if (!p || p.deleted_at) throw new HttpError(404, 'no_player', 'No such player');
    if (!SKUS.includes(key)) throw bad('bad_sku', 'key must be one of ' + SKUS.join(', '));
    const has = s.activeEntitlements.all(id, now).some(e => e.key === key);
    if (grant && !has) s.grant.run(id, key, 'admin', null, now, null);
    if (!grant) s.revokeKey.run(now, id, key);
  }
  route('POST', '/v1/admin/players/:id/pro', ({ req, params, body, now }) => {
    admin(req); adminGrant(params.id, 'pro', body.pro !== false, now);
    return { playerId: params.id, pro: body.pro !== false };
  });
  route('POST', '/v1/admin/players/:id/entitlements', ({ req, params, body, now }) => {
    admin(req); adminGrant(params.id, body.key, body.grant !== false, now);
    return { playerId: params.id, entitlements: [...new Set(s.activeEntitlements.all(params.id, now).map(e => e.key))] };
  });

  // ---------- HTTP plumbing ----------
  function cors(req, res) {
    const origin = req.headers.origin;
    const any = cfg.corsOrigins.includes('*');
    if (any) res.setHeader('Access-Control-Allow-Origin', '*');
    else if (origin && cfg.corsOrigins.includes(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-FL-TZ, X-FL-Zone');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  function send(res, status, obj, headers) {
    const b = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Length': Buffer.byteLength(b), ...headers });
    res.end(b);
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new HttpError(413, 'too_large', 'Body too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!size) return resolve({ body: {}, raw: '' });
        const raw = Buffer.concat(chunks).toString('utf8');
        let v; try { v = JSON.parse(raw); } catch { return reject(bad('bad_json', 'Body is not valid JSON')); }
        if (!v || typeof v !== 'object' || Array.isArray(v)) return reject(bad('bad_json', 'Body must be a JSON object'));
        resolve({ body: v, raw });
      });
      req.on('error', reject);
    });
  }
  function clientIp(req) {
    if (cfg.trustProxy && req.headers['x-forwarded-for']) return String(req.headers['x-forwarded-for']).split(',')[0].trim();
    return req.socket.remoteAddress || '?';
  }

  let lastPurge = 0;
  async function handle(req, res) {
    cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const url = new URL(req.url, 'http://x');
    const now = cfg.now();
    req.now = now;
    if (now - lastPurge > 600e3) { lastPurge = now; try { store.purgeExpired(now); } catch (e) { console.error(e); } }
    try {
      let match = null, allowed = [];
      for (const r of routes) {
        const m = r.re.exec(url.pathname);
        if (!m) continue;
        if (r.method === req.method) { match = { r, params: m.groups || {} }; break; }
        allowed.push(r.method);
      }
      if (!match) throw allowed.length ? new HttpError(405, 'method_not_allowed', 'Use ' + allowed.join(', ')) : new HttpError(404, 'not_found', 'No such endpoint');
      const ip = clientIp(req);
      const kind = req.method === 'GET' ? 'reads' : url.pathname === '/v1/players' ? 'players' : 'writes';
      const [max, win] = cfg.rateLimits[kind];
      if (!allow(kind + ':' + ip, max, win, now)) throw new HttpError(429, 'rate_limited', 'Too many requests, slow down');
      const { body, raw } = req.method === 'GET' ? { body: {}, raw: '' } : await readBody(req);
      const out = await match.r.fn({ req, params: match.params, query: Object.fromEntries(url.searchParams), body, raw, now, ip });
      const [status, obj, headers] = Array.isArray(out) ? out : [200, out];
      send(res, status, obj, headers);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.code, message: e.message, ...e.fields });
      else if (e instanceof VerifyError) send(res, 422, { error: e.code, message: e.message });
      else if (e instanceof WebAuthnError) send(res, 400, { error: e.code, message: 'Passkey check failed: ' + e.message });
      else { console.error(e); send(res, 500, { error: 'server_error', message: 'Something went wrong' }); }
    }
  }

  return { handle, close: () => store.close(), config: cfg, _store: store };
}

module.exports = { createApp, normCode };
