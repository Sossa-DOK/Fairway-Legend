'use strict';
const test = require('node:test');
const assert = require('node:assert');
const FL = require('../src/core');
const { normCode } = require('../src/app');
const { startServer, dailyRound, back18Round, noonOf } = require('./helpers');

async function playDaily(srv, token, day, round) {
  const st = await srv.call('POST', `/v1/daily/${day}/start`, { tz: 0 }, token);
  assert.ok(st.status === 201 || st.status === 200, JSON.stringify(st.body));
  return srv.call('POST', `/v1/daily/${day}/submit`, { ticketId: st.body.ticketId, ...round }, token);
}

test('health and day info', async () => {
  const srv = await startServer();
  try {
    const h = await srv.call('GET', '/v1/health');
    assert.deepStrictEqual(h.body, { ok: true, physics: FL.PHYS_VERSION, serverTime: noonOf(10), newestDay: 11, tzRange: [-720, 840], proExtraHours: 12, proRequired: false,
      accounts: { email: true, emailLinks: false, password: true, passkeys: false, rpId: null, checkout: false } });
    const d = await srv.call('GET', '/v1/daily/10');
    assert.strictEqual(d.body.par, FL.getHole(10, 1).par + FL.getHole(10, 2).par);
    assert.strictEqual((await srv.call('GET', '/v1/daily/11')).status, 200); // already 01:00 on day 11 at UTC+13
    assert.strictEqual((await srv.call('GET', '/v1/daily/12')).status, 400); // nobody has reached day 12
    assert.strictEqual((await srv.call('GET', '/v1/nope')).status, 404);
    assert.strictEqual((await srv.call('DELETE', '/v1/health')).status, 405);
  } finally { await srv.close(); }
});

test('players: create, rename, auth', async () => {
  const srv = await startServer();
  try {
    const p = await srv.player('Dan');
    assert.ok(p.token && p.playerId);
    assert.strictEqual((await srv.call('GET', '/v1/players/me', undefined, p.token)).body.name, 'Dan');
    assert.strictEqual((await srv.call('PATCH', '/v1/players/me', { name: 'Sossa' }, p.token)).body.name, 'Sossa');
    assert.strictEqual((await srv.call('PATCH', '/v1/players/me', { name: 'bad name!' }, p.token)).status, 400);
    assert.strictEqual((await srv.call('GET', '/v1/players/me')).status, 401);
    assert.strictEqual((await srv.call('GET', '/v1/players/me', undefined, 'wrong')).status, 401);
    assert.strictEqual((await srv.player()).name, 'Golfer');
  } finally { await srv.close(); }
});

test('daily round: one ranked attempt, verified, ranked', async () => {
  const srv = await startServer();
  try {
    const a = await srv.player('Ann'), b = await srv.player('Ben'), c = await srv.player('Cat');
    const ra = dailyRound(10, 1), rb = dailyRound(10, 2), rc = dailyRound(10, 3);
    const sa = await playDaily(srv, a.token, 10, ra);
    assert.strictEqual(sa.status, 201, JSON.stringify(sa.body));
    assert.strictEqual(sa.body.rank, 1);
    assert.strictEqual(sa.body.players, 1);
    await playDaily(srv, b.token, 10, rb);
    await playDaily(srv, c.token, 10, rc);

    // second attempt is refused, at start and at submit
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, a.token)).body.error, 'already_played');

    const lb = await srv.call('GET', '/v1/daily/10/leaderboard', undefined, b.token);
    assert.strictEqual(lb.status, 200);
    assert.strictEqual(lb.body.players, 3);
    const totals = lb.body.entries.map(e => e.total);
    assert.deepStrictEqual(totals, totals.slice().sort((x, y) => x - y));
    assert.strictEqual(Object.values(lb.body.spread).reduce((x, y) => x + y, 0), 3);
    assert.strictEqual(lb.body.entries.filter(e => e.you).length, 1);
    assert.strictEqual(lb.body.me.total, lb.body.entries.find(e => e.you).total);
    // ties share a rank
    for (const e of lb.body.entries) assert.strictEqual(e.rank, 1 + totals.filter(t => t < e.total).length);

    const me = await srv.call('GET', '/v1/daily/10/me', undefined, c.token);
    assert.strictEqual(me.body.holes.length, 2);
    assert.strictEqual((await srv.call('GET', '/v1/daily/9/me', undefined, c.token)).status, 404);
  } finally { await srv.close(); }
});

test('daily round: ticket rules and progress cannot be rewound', async () => {
  const srv = await startServer();
  try {
    const p = await srv.player('Dan');
    const round = dailyRound(10, 5);
    // no ticket
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/submit', { ticketId: 'x', ...round }, p.token)).status, 404);
    // day not open
    // only the player's own local day can be started
    assert.strictEqual((await srv.call('POST', '/v1/daily/9/start', { tz: 0 }, p.token)).body.error, 'day_closed');
    assert.strictEqual((await srv.call('POST', '/v1/daily/11/start', { tz: 0 }, p.token)).body.error, 'day_closed');
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', {}, p.token)).body.error, 'bad_tz');

    const st = await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, p.token);
    assert.strictEqual(st.status, 201);
    const again = await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, p.token);
    assert.strictEqual(again.status, 200);
    assert.strictEqual(again.body.resumed, true);
    assert.strictEqual(again.body.ticketId, st.body.ticketId);

    const t = st.body.ticketId, h1 = round.holes[0].shots;
    assert.strictEqual((await srv.call('PUT', '/v1/daily/10/progress', { ticketId: t, holes: [h1.slice(0, 2)] }, p.token)).status, 200);
    // taking the second shot back is refused
    const redo = [h1[0], { ...h1[1], p: h1[1].p - 1 }];
    assert.strictEqual((await srv.call('PUT', '/v1/daily/10/progress', { ticketId: t, holes: [redo] }, p.token)).body.error, 'progress_rewound');
    // the resume answer hands back what was recorded
    assert.deepStrictEqual((await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, p.token)).body.progress, [h1.slice(0, 2)]);
    // a final round that differs from recorded progress is refused
    const other = dailyRound(10, 77);
    if (JSON.stringify(other.holes[0].shots.slice(0, 2)) !== JSON.stringify(h1.slice(0, 2))) {
      assert.strictEqual((await srv.call('POST', '/v1/daily/10/submit', { ticketId: t, ...other }, p.token)).body.error, 'progress_mismatch');
    }
    // a bad replay is a 422 and does not use up the ticket
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/submit', { ticketId: t, ...round, physics: 'web-0' }, p.token)).status, 422);
    const ok = await srv.call('POST', '/v1/daily/10/submit', { ticketId: t, ...round }, p.token);
    assert.strictEqual(ok.status, 201);
    const dup = await srv.call('POST', '/v1/daily/10/submit', { ticketId: t, ...round }, p.token);
    assert.strictEqual(dup.status, 409);
    assert.strictEqual(dup.body.round.total, ok.body.total);
  } finally { await srv.close(); }
});

test('daily round: the day follows the player\'s local midnight', async () => {
  const H = 3600e3, M = 60e3;
  const srv = await startServer(); // 12:00 UTC on day 10
  try {
    const nz = await srv.player('Kiwi'), hi = await srv.player('Hawaii'), x = await srv.player('X');
    // UTC+13: it's 01:00 on day 11 there, so day 11 is open and day 10 has gone
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz: 780 }, nz.token)).body.error, 'day_closed');
    const tn = await srv.call('POST', '/v1/daily/11/start', { tz: 780 }, nz.token);
    assert.strictEqual(tn.status, 201);
    assert.strictEqual(tn.body.tz, 780);
    assert.strictEqual(tn.body.deadline, noonOf(11) + 12 * H - 780 * M + 12 * H); // local midnight + 12 h (Pro is free while the switch is off)
    // UTC-10: 02:00 on day 10
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz: -600 }, hi.token)).status, 201);
    // offsets that don't exist are refused
    for (const tz of [900, -780, 7, '0', null]) assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz }, x.token)).body.error, 'bad_tz', String(tz));
    // the X-FL-TZ header works in place of tz in the body
    assert.strictEqual((await srv.call('POST', '/v1/daily/11/start', {}, x.token, { 'X-FL-TZ': '+780' })).body.tz, 780);
    // the offset is fixed when the round starts: resuming ignores a new one
    assert.strictEqual((await srv.call('POST', '/v1/daily/11/start', { tz: -720 }, nz.token)).body.tz, 780);
  } finally { await srv.close(); }
});

test('daily round: cut-off at local midnight, 12 extra hours to finish for Pro', async () => {
  const H = 3600e3, M = 60e3, tz = 780, endOf10 = noonOf(10) + 12 * H - tz * M; // midnight ending day 10 at UTC+13
  const srv = await startServer({ nowMs: endOf10 - 2 * H, proRequired: true, adminToken: 'secret-admin' });
  try {
    const free = await srv.player('Free'), pro = await srv.player('Pro'), late = await srv.player('Late');
    assert.strictEqual((await srv.call('POST', `/v1/admin/players/${pro.playerId}/pro`, {}, 'secret-admin')).status, 200);
    const tf = (await srv.call('POST', '/v1/daily/10/start', { tz }, free.token)).body;
    const tp = (await srv.call('POST', '/v1/daily/10/start', { tz }, pro.token)).body;
    assert.strictEqual(tf.deadline, endOf10);
    assert.strictEqual(tp.deadline, endOf10 + 12 * H);
    const round = dailyRound(10, 4);

    srv.setNow(endOf10 + 1 * H); // 01:00 the next local day
    // nobody can start yesterday's round, Pro included
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz }, late.token)).body.error, 'day_closed');
    // a free player missed the cut-off; the answer says Pro would have had time
    const f = await srv.call('POST', '/v1/daily/10/submit', { ticketId: tf.ticketId, ...round }, free.token);
    assert.strictEqual(f.status, 402); assert.strictEqual(f.body.error, 'pro_required');
    assert.strictEqual((await srv.call('PUT', '/v1/daily/10/progress', { ticketId: tf.ticketId, holes: [] }, free.token)).status, 402);
    // Pro can resume and finish
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/start', { tz }, pro.token)).body.resumed, true);
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/submit', { ticketId: tp.ticketId, ...round }, pro.token)).status, 201);

    srv.setNow(endOf10 + 12 * H); // the extra time is over for everyone
    const f2 = await srv.call('POST', '/v1/daily/10/submit', { ticketId: tf.ticketId, ...round }, free.token);
    assert.strictEqual(f2.body.error, 'day_closed');
  } finally { await srv.close(); }
});
test('with the Pro switch off, everyone gets the extra 12 hours', async () => {
  const srv = await startServer();
  try {
    const p = await srv.player('Dan');
    const t = (await srv.call('POST', '/v1/daily/10/start', { tz: 0 }, p.token)).body;
    srv.setNow(noonOf(11) - 1000); // 11:59:59 UTC the next day
    assert.strictEqual((await srv.call('POST', '/v1/daily/10/submit', { ticketId: t.ticketId, ...dailyRound(10) }, p.token)).status, 201);
  } finally { await srv.close(); }
});

test('weekly leaderboard adds up the week and charges missed days', async () => {
  // Week of day 14 (a Monday) .. 20. Play it out with three players.
  const srv = await startServer({ nowMs: noonOf(14) });
  try {
    const a = await srv.player('Ann'), b = await srv.player('Ben');
    const tp = {};
    for (const day of [14, 15, 16]) {
      srv.setNow(noonOf(day));
      const ra = await playDaily(srv, a.token, day, dailyRound(day, day));
      tp.a = (tp.a || 0) + ra.body.toPar;
      if (day === 14) { const rb = await playDaily(srv, b.token, day, dailyRound(day, day + 50)); tp.b = rb.body.toPar; }
    }
    srv.setNow(noonOf(18) - 1000); // days 14-16 are closed; day 17's extra 12 hours run to noon on day 18
    const wk = await srv.call('GET', '/v1/weekly/18/leaderboard', undefined, b.token);
    assert.strictEqual(wk.status, 200);
    assert.strictEqual(wk.body.weekStart, 14);
    assert.deepStrictEqual(wk.body.closedDays, [14, 15, 16]);
    assert.strictEqual(wk.body.missedDayPenalty, 5);
    const ann = wk.body.entries.find(e => e.name === 'Ann'), ben = wk.body.entries.find(e => e.name === 'Ben');
    assert.strictEqual(ann.played, 3); assert.strictEqual(ann.toPar, tp.a); assert.strictEqual(ann.score, tp.a);
    assert.strictEqual(ben.played, 1); assert.strictEqual(ben.missed, 2); assert.strictEqual(ben.score, tp.b + 10);
    assert.strictEqual(wk.body.me.name, 'Ben');
    assert.strictEqual(ann.days.length, 7);
    // any day in the week gives the same board
    assert.strictEqual((await srv.call('GET', '/v1/weekly/15/leaderboard')).body.weekStart, 14);
  } finally { await srv.close(); }
});

test('the Back 18: create a challenge, look it up, take it on', async () => {
  const srv = await startServer({ nowMs: noonOf(14) });
  try {
    const a = await srv.player('Ann'), b = await srv.player('Ben');
    const made = await srv.call('POST', '/v1/back18', back18Round(13, 1), a.token);
    assert.strictEqual(made.status, 201, JSON.stringify(made.body));
    assert.match(made.body.code, /^B18-[0-9A-HJKMNP-TV-Z]{6}$/);
    assert.match(made.body.legacyCode, /^FL18-13-/);
    assert.strictEqual(made.body.holes.length, 18);

    const look = await srv.call('GET', '/v1/back18/' + made.body.code.toLowerCase());
    assert.strictEqual(look.status, 200);
    assert.strictEqual(look.body.owner, 'Ann');
    assert.deepStrictEqual(look.body.days, [5, 13]);

    const took = await srv.call('POST', `/v1/back18/${made.body.code}/rounds`, back18Round(13, 2), b.token);
    assert.strictEqual(took.status, 201, JSON.stringify(took.body));
    assert.strictEqual(took.body.challenge.players, 2);
    assert.strictEqual(took.body.challenge.entries.filter(e => e.you).length, 1);
    assert.strictEqual((await srv.call('POST', `/v1/back18/${made.body.code}/rounds`, back18Round(13, 3), b.token)).body.error, 'already_played');

    // holes from a different start don't count for this challenge
    assert.strictEqual((await srv.call('POST', `/v1/back18/${made.body.code}/rounds`, back18Round(12, 2), (await srv.player('Cat')).token)).status, 422);
    // today's holes can't be in a Back 18 yet, and day 1 is the earliest
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(15, 1), a.token)).status, 400);
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(8, 1), a.token)).status, 400);
    assert.strictEqual((await srv.call('GET', '/v1/back18/B18-ZZZZZZ')).status, 404);
    assert.strictEqual((await srv.call('GET', '/v1/back18/hello')).status, 404);
  } finally { await srv.close(); }
});

test('the Back 18 behind the Pro flag, granted by the admin hook', async () => {
  const srv = await startServer({ nowMs: noonOf(14), proRequired: true, adminToken: 'secret-admin' });
  try {
    const a = await srv.player('Ann');
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(13, 1), a.token)).status, 402);
    assert.strictEqual((await srv.call('POST', `/v1/admin/players/${a.playerId}/pro`, {}, 'wrong-token!')).status, 403);
    assert.strictEqual((await srv.call('POST', `/v1/admin/players/${a.playerId}/pro`, {}, 'secret-admin')).status, 200);
    assert.strictEqual((await srv.call('POST', '/v1/back18', back18Round(13, 1), a.token)).status, 201);
  } finally { await srv.close(); }
});

test('rate limits and bad bodies', async () => {
  const srv = await startServer({ rateLimits: { players: [2, 3600e3] } });
  try {
    await srv.player('A'); await srv.player('B');
    assert.strictEqual((await srv.call('POST', '/v1/players', { name: 'C' })).status, 429);
    const res = await fetch(srv.base + '/v1/health', { method: 'OPTIONS' });
    assert.strictEqual(res.status, 204);
    assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
    const bad = await fetch(srv.base + '/v1/players/me', { method: 'PATCH', body: '{nope' });
    assert.strictEqual(bad.status, 400);
  } finally { await srv.close(); }
});

test('challenge codes forgive case and look-alike letters', () => {
  assert.strictEqual(normCode('b18-abc0de'), 'B18-ABC0DE');
  assert.strictEqual(normCode('B18-AB0OIL'), 'B18-AB0011');
  assert.strictEqual(normCode('ABCDEF'), 'B18-ABCDEF');
  assert.strictEqual(normCode('B18-ABCDEU'), null);
});
