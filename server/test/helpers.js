'use strict';
// Test helpers: a seeded bot that plays real holes, and a throwaway server.
const http = require('http');
const FL = require('../src/core');
const { createApp } = require('../src/app');
const days = require('../src/days');

const LIE_POWER = [0.55, 0.86, 1, 1, 0.62, 1, 1, 1]; // copy of core.js; only used to aim the test bot

// Same idea as core.js's botShot: aim at the pin, pick the club that reaches, add a little noise.
function botShot(h, st, r) {
  const dx = h.pin.x - st.x, dy = h.pin.y - st.y, d = Math.sqrt(dx * dx + dy * dy);
  const noise = () => (r() + r() + r() - 1.5) / 1.5;
  if (st.lie === FL.T.GREEN || (st.lie === FL.T.FRINGE && d < 12)) {
    const p = FL.powerFor(FL.PUTT, d + 0.6);
    return { c: FL.PUTTER, a: FL.wrapA(FL.iatan2(dx, dy) + Math.round(noise() * 3)), p: Math.max(1, Math.min(1100, Math.round(p * (1 + noise() * 0.08)))), e: 0 };
  }
  const lf = LIE_POWER[st.lie] || 1;
  let c = -1, p = 100, a;
  for (let k = FL.PUTTER - 1; k >= 0; k--) { if (k === 0 && st.lie !== FL.T.TEE) continue; if (FL.CARRY[k][100] * lf >= d - 6) { c = k; break; } }
  if (c >= 0) { p = FL.powerFor(FL.CARRY[c], (d - 4) / lf); a = FL.iatan2(dx, dy); }
  else {
    c = st.lie === FL.T.TEE ? 0 : (st.lie === FL.T.FAIR ? 1 : 3);
    const reach = FL.TOTAL[c][100] * lf;
    let ty = st.y - reach; if (ty < h.greenY) ty = h.greenY;
    for (let i = 0; i < 6; i++) { const tx = h.centerX(ty), ddx = tx - st.x, ddy = ty - st.y; if (Math.sqrt(ddx * ddx + ddy * ddy) > reach) ty += 8; }
    a = FL.iatan2(h.centerX(ty) - st.x, ty - st.y);
  }
  // some shots shaped or spun, so replays carry the striking point (sx, sy)
  const sx = Math.round(noise() * 2), sy = Math.round(noise() * 2);
  return { c, a: FL.wrapA(a + Math.round(noise() * 3)), p: Math.max(5, Math.min(104, Math.round(p + noise() * 4))), e: Math.round(noise() * 25), sx, sy };
}

// Plays hole (n, slot) and returns { shots, strokes, holed }.
function playHole(n, slot, seed = 1) {
  const h = FL.getHole(n, slot), st = FL.newRound(h), r = FL.rng(seed);
  while (!st.done) FL.applyShot(h, st, botShot(h, st, r), false);
  return { slot, n, shots: st.shots.map(s => Object.assign({ c: s.c, a: s.a, p: s.p, e: s.e || 0 }, s.sx ? { sx: s.sx } : {}, s.sy ? { sy: s.sy } : {})), strokes: st.strokes, holed: st.holed };
}
// A hole given up on: ten tiny putts from the tee. Scores X (11).
function giveUp(n, slot) { return { slot, n, shots: Array.from({ length: 10 }, () => ({ c: FL.PUTTER, a: 0, p: 0, e: 0 })) }; }

function dailyRound(day, seed = 1) {
  return { physics: FL.PHYS_VERSION, holes: [playHole(day, 1, seed), playHole(day, 2, seed + 1000)].map(({ slot, shots }) => ({ slot, shots })) };
}
function back18Round(start, seed = 1) {
  const holes = [];
  for (let d = start - 8; d <= start; d++) for (const slot of [1, 2]) { const p = playHole(d, slot, seed + d * 10 + slot); holes.push({ n: d, slot, shots: p.shots }); }
  return { start, physics: FL.PHYS_VERSION, holes };
}

// Midday UTC on day n.
const noonOf = n => days.LAUNCH_UTC + (n - 1) * days.DAY_MS + days.DAY_MS / 2;

async function startServer(opts = {}) {
  let nowMs = opts.nowMs ?? noonOf(10);
  // Emails land here instead of being sent; lastMail(to) gives { code, token } from the newest one.
  const mail = [];
  const mailer = { kind: 'test', async send(m) { mail.push(m); } };
  const app = createApp({ mailer, ...opts, now: () => nowMs });
  const server = http.createServer((q, s) => app.handle(q, s));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function call(method, path, body, token, extra = {}) {
    const headers = { 'Content-Type': 'application/json', ...extra };
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  async function player(name) { return (await call('POST', '/v1/players', { name })).body; }
  return {
    call, player, base, mail, app,
    lastMail(to) {
      const m = [...mail].reverse().find(x => x.to === to);
      if (!m) return null;
      return { ...m, code: (/code is (\d{6})/.exec(m.text) || [])[1], token: (/login=([\w-]+)/.exec(m.text) || [])[1] };
    },
    now: () => nowMs,
    setNow: ms => { nowMs = ms; },
    close: () => new Promise(r => server.close(() => { app.close(); r(); })),
  };
}

module.exports = { playHole, giveUp, dailyRound, back18Round, startServer, noonOf };
