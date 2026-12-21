'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { startServer, dailyRound, noonOf, back18Round } = require('./helpers');
const { makeAuthenticator } = require('./webauthn-helper');
const { createApp } = require('../src/app');
const days = require('../src/days');

const H = 3600e3, DAY = 86400e3;
const bearer = t => ({ Authorization: 'Bearer ' + t });

async function signIn(srv, email, extra = {}, token) {
  const st = await srv.call('POST', '/v1/auth/email/start', { email, ...extra }, token);
  assert.strictEqual(st.status, 202, JSON.stringify(st.body));
  const m = srv.lastMail(email.toLowerCase());
  const v = await srv.call('POST', '/v1/auth/email/verify', { email, code: m.code }, token);
  assert.strictEqual(v.status, 200, JSON.stringify(v.body));
  return v.body;
}

test('a guest upgrades to an account by email code and keeps its rounds', async () => {
  const srv = await startServer();
  try {
    const g = await srv.player('Dan');
    const st = await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, g.token);
    await srv.call('POST', '/v1/daily/10/submit', { ticketId: st.body.ticketId, ...dailyRound(10, 1) }, g.token);

    const v = await signIn(srv, 'Dan@Example.com', { password: 'correct horse' }, g.token);
    assert.strictEqual(v.upgraded, true);
    assert.strictEqual(v.playerId, g.playerId);
    assert.strictEqual(v.account.email, 'dan@example.com');
    assert.strictEqual(v.account.guest, false);
    assert.strictEqual(v.account.hasPassword, true);
    // the round came along, and the old guest token still works (same player)
    assert.strictEqual((await srv.call('GET', '/v1/daily/10/me', undefined, v.token)).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, g.token)).body.email, 'dan@example.com');

    // a second device signs in with the password and sees the same account
    const pw = await srv.call('POST', '/v1/auth/password/login', { email: 'dan@example.com', password: 'correct horse' });
    assert.strictEqual(pw.status, 200);
    assert.strictEqual(pw.body.playerId, g.playerId);
    assert.strictEqual((await srv.call('POST', '/v1/auth/password/login', { email: 'dan@example.com', password: 'wrong horse!' })).body.error, 'bad_credentials');
    assert.strictEqual((await srv.call('POST', '/v1/auth/password/login', { email: 'nobody@example.com', password: 'whatever12' })).body.error, 'bad_credentials');
  } finally { await srv.close(); }
});

test('magic link signs in; an existing email does not merge the guest', async () => {
  const srv = await startServer({ appUrl: 'https://fairway.example/' });
  try {
    const acct = await signIn(srv, 'ann@example.com', { name: 'Ann' });
    assert.strictEqual(acct.created, true);
    assert.strictEqual(acct.name, 'Ann');

    const g = await srv.player('Spare');
    await srv.call('POST', '/v1/auth/email/start', { email: 'ann@example.com' }, g.token);
    const m = srv.lastMail('ann@example.com');
    assert.match(m.text, /https:\/\/fairway\.example\/\?login=/);
    const v = await srv.call('POST', '/v1/auth/email/verify', { token: m.token }, g.token);
    assert.strictEqual(v.status, 200);
    assert.strictEqual(v.body.playerId, acct.playerId);
    assert.strictEqual(v.body.upgraded, false);
    assert.strictEqual(v.body.guestLeftBehind, true);
    // links work once
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/verify', { token: m.token })).body.error, 'bad_code');
  } finally { await srv.close(); }
});

test('codes: expire, die after 5 wrong tries, and only the newest works', async () => {
  const srv = await startServer();
  try {
    const email = 'cat@example.com';
    await srv.call('POST', '/v1/auth/email/start', { email });
    const first = srv.lastMail(email).code;
    await srv.call('POST', '/v1/auth/email/start', { email });
    const second = srv.lastMail(email).code;
    if (first !== second) assert.strictEqual((await srv.call('POST', '/v1/auth/email/verify', { email, code: first })).body.error, 'bad_code');
    const wrong = second === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await srv.call('POST', '/v1/auth/email/verify', { email, code: wrong });
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/verify', { email, code: second })).body.error, 'bad_code');

    await srv.call('POST', '/v1/auth/email/start', { email });
    const third = srv.lastMail(email).code;
    srv.setNow(srv.now() + 16 * 60e3);
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/verify', { email, code: third })).body.error, 'bad_code');

    assert.strictEqual((await srv.call('POST', '/v1/auth/email/start', { email: 'not an email' })).body.error, 'bad_email');
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/start', { email, password: 'short' })).body.error, 'weak_password');
  } finally { await srv.close(); }
});

test('sign-in emails are rate limited per address', async () => {
  const srv = await startServer({ rateLimits: { mailTo: [2, 3600e3] } });
  try {
    for (let i = 0; i < 2; i++) assert.strictEqual((await srv.call('POST', '/v1/auth/email/start', { email: 'x@example.com' })).status, 202);
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/start', { email: 'x@example.com' })).status, 429);
    assert.strictEqual((await srv.call('POST', '/v1/auth/email/start', { email: 'y@example.com' })).status, 202);
  } finally { await srv.close(); }
});

test('sessions: list, sign out one, sign out everywhere, expiry', async () => {
  const srv = await startServer({ sessionDays: 30 });
  try {
    const a = await signIn(srv, 'dee@example.com');
    const b = await signIn(srv, 'dee@example.com');
    const list = (await srv.call('GET', '/v1/account/sessions', undefined, a.token)).body.sessions;
    assert.strictEqual(list.length, 2);
    const other = list.find(x => !x.current);
    assert.strictEqual((await srv.call('DELETE', `/v1/account/sessions/${other.id}`, undefined, a.token)).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, b.token)).status, 401);
    assert.strictEqual((await srv.call('POST', '/v1/auth/logout', undefined, a.token)).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, a.token)).status, 401);

    const c = await signIn(srv, 'dee@example.com');
    srv.setNow(srv.now() + 29 * DAY);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, c.token)).status, 200); // slides the expiry on
    srv.setNow(srv.now() + 29 * DAY);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, c.token)).status, 200);
    srv.setNow(srv.now() + 31 * DAY);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, c.token)).status, 401);
  } finally { await srv.close(); }
});

test('profile: name filter, time zone set once a week, used for the daily round', async () => {
  const srv = await startServer();
  try {
    const a = await signIn(srv, 'eve@example.com');
    assert.strictEqual((await srv.call('PATCH', '/v1/account', { name: 'Admin' }, a.token)).body.error, 'bad_name');
    assert.strictEqual((await srv.call('PATCH', '/v1/account', { name: 'Sh1tShot' }, a.token)).body.error, 'bad_name');
    assert.strictEqual((await srv.call('PATCH', '/v1/account', { name: 'Eve' }, a.token)).body.name, 'Eve');

    assert.strictEqual((await srv.call('PATCH', '/v1/account', { tz: 'Mars/Olympus' }, a.token)).body.error, 'bad_tz');
    const set = await srv.call('PATCH', '/v1/account', { tz: 'pacific/auckland' }, a.token);
    assert.strictEqual(set.body.tz, 'Pacific/Auckland');
    const locked = await srv.call('PATCH', '/v1/account', { tz: 'Europe/London' }, a.token);
    assert.strictEqual(locked.status, 409); assert.strictEqual(locked.body.error, 'tz_locked');
    assert.strictEqual(locked.body.tzChangeableAt, set.body.tzChangeableAt);

    // noon UTC on day 10 is already day 11 in Auckland: the stored zone wins over the claimed offset
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, a.token)).body.error, 'day_closed');
    const st = await srv.call('POST', '/v1/daily/11/start', { tz: 0 }, a.token);
    assert.strictEqual(st.status, 201); assert.strictEqual(st.body.tz, 780); assert.strictEqual(st.body.zone, 'Pacific/Auckland');

    srv.setNow(srv.now() + 7 * DAY);
    assert.strictEqual((await srv.call('PATCH', '/v1/account', { tz: 'Europe/London' }, a.token)).body.tz, 'Europe/London');

    // a guest's zone is taken from X-FL-Zone at its first ranked start
    const g = await srv.player('Gus');
    const gs = await srv.call('POST', `/v1/daily/${days.localDay(srv.now(), -300)}/start`, {}, g.token, { 'X-FL-Zone': 'America/New_York' });
    assert.strictEqual(gs.status, 201, JSON.stringify(gs.body)); assert.strictEqual(gs.body.zone, 'America/New_York');
  } finally { await srv.close(); }
});

test('entitlements: Pro from the payment webhook unlocks the Back 18 and extra time', async () => {
  const secret = 'whsec_test';
  const srv = await startServer({ nowMs: noonOf(14), proRequired: true, paymentWebhookSecret: secret, checkoutUrl: 'https://buy.example/pro' });
  try {
    const g = await srv.player('Guest');
    assert.strictEqual((await srv.call('POST', '/v1/payments/checkout', {}, g.token)).body.error, 'account_required');
    const a = await signIn(srv, 'fay@example.com');
    const co = await srv.call('POST', '/v1/payments/checkout', {}, a.token);
    assert.strictEqual(new URL(co.body.url).searchParams.get('client_reference_id'), a.playerId);
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(12, 1), a.token)).status, 402);

    const hook = (ev, t = Math.floor(srv.now() / 1000), key = secret) => {
      const raw = JSON.stringify(ev);
      const sig = crypto.createHmac('sha256', key).update(`${t}.${raw}`).digest('hex');
      return fetch(srv.base + '/v1/payments/webhook', { method: 'POST', body: raw, headers: { 'Content-Type': 'application/json', 'X-FL-Signature': `t=${t},v1=${sig}` } }).then(async r => ({ status: r.status, body: await r.json() }));
    };
    const ev = { id: 'evt_1', type: 'entitlement.granted', playerId: a.playerId, sku: 'pro', ref: 'pay_1' };
    assert.strictEqual((await hook(ev, undefined, 'wrong')).status, 401);
    assert.strictEqual((await hook(ev, Math.floor(srv.now() / 1000) - 600)).status, 401);
    assert.strictEqual((await hook(ev)).status, 200);
    assert.strictEqual((await hook(ev)).body.duplicate, true);
    const acc = (await srv.call('GET', '/v1/account', undefined, a.token)).body;
    assert.strictEqual(acc.pro, true);
    assert.deepStrictEqual(acc.features.sort(), ['back18', 'character_creator', 'extra_time']);
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(12, 1), a.token)).status, 201);
    assert.strictEqual((await srv.call('POST', '/v1/payments/checkout', {}, a.token)).body.error, 'already_owned');

    // a refund takes it away again
    assert.strictEqual((await hook({ id: 'evt_2', type: 'entitlement.revoked', playerId: a.playerId, sku: 'pro', ref: 'pay_1' })).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, a.token)).body.pro, false);
  } finally { await srv.close(); }
});

test('payments are off without a secret, checkout without a URL', async () => {
  const srv = await startServer();
  try {
    const a = await signIn(srv, 'gil@example.com');
    assert.strictEqual((await srv.call('POST', '/v1/payments/checkout', {}, a.token)).status, 501);
    assert.strictEqual((await srv.call('POST', '/v1/payments/webhook', { id: 'x' })).status, 503);
  } finally { await srv.close(); }
});

test('passkeys: add one, sign in with it, refuse a bad signature or another origin', async () => {
  const rpId = 'fairway.example', origin = 'https://fairway.example';
  const srv = await startServer({ webauthn: { rpId, origins: [origin] } });
  try {
    const a = await signIn(srv, 'hal@example.com');
    const key = makeAuthenticator({ rpId, origin });
    let o = (await srv.call('POST', '/v1/auth/passkey/options', { kind: 'register' }, a.token)).body;
    const reg = await srv.call('POST', '/v1/auth/passkey/register', { challengeId: o.challengeId, credential: key.create(o.publicKey), name: 'Phone' }, a.token);
    assert.strictEqual(reg.status, 201, JSON.stringify(reg.body));
    assert.strictEqual(reg.body.account.passkeys, 1);

    o = (await srv.call('POST', '/v1/auth/passkey/options', {})).body;
    const li = await srv.call('POST', '/v1/auth/passkey/login', { challengeId: o.challengeId, credential: key.get(o.publicKey) });
    assert.strictEqual(li.status, 200, JSON.stringify(li.body));
    assert.strictEqual(li.body.playerId, a.playerId);
    // a challenge is used once
    assert.strictEqual((await srv.call('POST', '/v1/auth/passkey/login', { challengeId: o.challengeId, credential: key.get(o.publicKey) })).body.error, 'bad_challenge');

    o = (await srv.call('POST', '/v1/auth/passkey/options', {})).body;
    assert.strictEqual((await srv.call('POST', '/v1/auth/passkey/login', { challengeId: o.challengeId, credential: key.get(o.publicKey, { badSig: true }) })).body.error, 'bad_passkey');
    o = (await srv.call('POST', '/v1/auth/passkey/options', {})).body;
    assert.strictEqual((await srv.call('POST', '/v1/auth/passkey/login', { challengeId: o.challengeId, credential: key.get(o.publicKey, { origin: 'https://evil.example' }) })).body.error, 'bad_passkey');

    // guests can't add one; without config they're off
    const g = await srv.player('G');
    assert.strictEqual((await srv.call('POST', '/v1/auth/passkey/options', { kind: 'register' }, g.token)).body.error, 'account_required');
    const pk = (await srv.call('GET', '/v1/account/passkeys', undefined, a.token)).body.passkeys;
    assert.strictEqual((await srv.call('DELETE', `/v1/account/passkeys/${pk[0].id}`, undefined, a.token)).status, 200);
  } finally { await srv.close(); }
  const off = await startServer();
  try { assert.strictEqual((await off.call('POST', '/v1/auth/passkey/options', {})).status, 501); } finally { await off.close(); }
});

test('password change needs the current one or a fresh sign-in, and signs out other devices', async () => {
  const srv = await startServer();
  try {
    const a = await signIn(srv, 'ida@example.com', { password: 'first pass 1' });
    const other = await srv.call('POST', '/v1/auth/password/login', { email: 'ida@example.com', password: 'first pass 1' });
    srv.setNow(srv.now() + 20 * 60e3);
    assert.strictEqual((await srv.call('POST', '/v1/account/password', { password: 'second pass 2' }, a.token)).body.error, 'reauth_required');
    assert.strictEqual((await srv.call('POST', '/v1/account/password', { password: 'second pass 2', currentPassword: 'first pass 1' }, a.token)).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, other.body.token)).status, 401);
    assert.strictEqual((await srv.call('POST', '/v1/auth/password/login', { email: 'ida@example.com', password: 'second pass 2' })).status, 200);
  } finally { await srv.close(); }
});

test('changing email sends a code to the new address', async () => {
  const srv = await startServer();
  try {
    const a = await signIn(srv, 'jo@example.com');
    const b = await signIn(srv, 'kim@example.com');
    assert.strictEqual((await srv.call('POST', '/v1/account/email', { email: 'kim@example.com' }, a.token)).body.error, 'email_taken');
    assert.strictEqual((await srv.call('POST', '/v1/account/email', { email: 'jo2@example.com' }, a.token)).status, 202);
    const v = await srv.call('POST', '/v1/auth/email/verify', { email: 'jo2@example.com', code: srv.lastMail('jo2@example.com').code });
    assert.strictEqual(v.body.changed, true);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, a.token)).body.email, 'jo2@example.com');
    assert.ok(srv.lastMail('jo@example.com').subject.includes('changed'));
    assert.ok(b.token);
  } finally { await srv.close(); }
});

test('export has everything; delete wipes it and frees the email', async () => {
  const srv = await startServer();
  try {
    const a = await signIn(srv, 'lou@example.com', { name: 'Lou' });
    const st = await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, a.token);
    await srv.call('POST', '/v1/daily/10/submit', { ticketId: st.body.ticketId, ...dailyRound(10, 1) }, a.token);

    const res = await fetch(srv.base + '/v1/account/export', { headers: bearer(a.token) });
    assert.match(res.headers.get('content-disposition'), /attachment/);
    const ex = await res.json();
    assert.strictEqual(ex.account.email, 'lou@example.com');
    assert.strictEqual(ex.dailyRounds.length, 1);
    assert.ok(Array.isArray(ex.dailyRounds[0].replay));
    assert.ok(!JSON.stringify(ex).includes('token_hash'));

    assert.strictEqual((await srv.call('DELETE', '/v1/account', {}, a.token)).body.error, 'confirm_required');
    srv.setNow(srv.now() + 20 * 60e3);
    assert.strictEqual((await srv.call('DELETE', '/v1/account', { confirm: 'DELETE' }, a.token)).body.error, 'reauth_required');
    const again = await signIn(srv, 'lou@example.com');
    assert.strictEqual((await srv.call('DELETE', '/v1/account', { confirm: 'DELETE' }, again.token)).status, 200);
    assert.strictEqual((await srv.call('GET', '/v1/account', undefined, again.token)).status, 401);
    assert.strictEqual((await srv.call('GET', '/v1/daily/10/leaderboard')).body.players, 0);
    const fresh = await signIn(srv, 'lou@example.com');
    assert.strictEqual(fresh.created, true);
    assert.notStrictEqual(fresh.playerId, a.playerId);
    // a guest can delete itself without signing in again
    const g = await srv.player('Tmp');
    assert.strictEqual((await srv.call('DELETE', '/v1/account', { confirm: 'DELETE' }, g.token)).status, 200);
  } finally { await srv.close(); }
});

test('a version 1 database is migrated: tokens keep working, pro becomes an entitlement', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-')), file = path.join(dir, 'old.db');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE players (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pro INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE tickets (id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id), day INTEGER NOT NULL, physics TEXT NOT NULL, tz INTEGER NOT NULL, progress TEXT NOT NULL DEFAULT '[]', started_at INTEGER NOT NULL, UNIQUE (player_id, day));`);
  const tok = 'old-token-123';
  db.prepare('INSERT INTO players VALUES (?, ?, ?, ?, ?)').run('p1', crypto.createHash('sha256').update(tok).digest('hex'), 'Old', 1, 5);
  db.prepare(`INSERT INTO tickets (id, player_id, day, physics, tz, started_at) VALUES ('t1', 'p1', 3, 'web-4', 0, 6)`).run();
  db.close();
  const app = createApp({ dbFile: file, proRequired: true, now: () => noonOf(10) });
  const s = app._store.s;
  const p = s.sessionByToken.get(crypto.createHash('sha256').update(tok).digest('hex'));
  assert.strictEqual(p.id, 'p1'); assert.strictEqual(p.name, 'Old'); assert.strictEqual(p.method, 'guest');
  assert.deepStrictEqual(s.activeEntitlements.all('p1', noonOf(10)).map(e => e.key), ['pro']);
  assert.ok(s.ticket.get('p1', 3));
  app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
